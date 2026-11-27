import { createHash } from "node:crypto";
import {
  BOT_TOKEN,
  type Comparison,
  colorSignature,
  compareToReference,
  domainOf,
  EXTRACTOR_VERSION,
  type ExtractedPage,
  extractPage,
  FetchError,
  makeThumbnail,
  matchProcessJobSchema,
  newObjectKey,
  normalizeUrl,
  parsePage,
  type ReferenceImage,
} from "@imagetrace/core";
import type { FetchStatus, MatchProcessStatus, Prisma } from "@imagetrace/db";
import type { Job } from "bullmq";
import type { WorkerContext } from "../context";
import { publishEvent } from "../events";

export const MATCH_PROCESS_JOB_OPTIONS = {
  attempts: 2,
  backoff: { type: "exponential", delay: 10_000 },
} as const;

const JOB_TIMEOUT_MS = 120_000;
const MAX_PAGE_IMAGES_TO_CHECK = 30;
const CONTENT_CACHE_MS = 24 * 60 * 60 * 1000;
const THUMB_EDGE = 256;

const FETCH_STATUS_BY_REASON: Record<FetchError["reason"], FetchStatus> = {
  ROBOTS_DISALLOWED: "BLOCKED_ROBOTS",
  BLOCKED_ADDRESS: "DISALLOWED_URL",
  BLOCKED_PORT: "DISALLOWED_URL",
  INVALID_URL: "DISALLOWED_URL",
  TOO_MANY_REDIRECTS: "FAILED",
  TIMEOUT: "TIMEOUT",
  TOO_LARGE: "TOO_LARGE",
  HTTP_ERROR: "HTTP_ERROR",
  UNSUPPORTED_TYPE: "UNSUPPORTED",
  NETWORK: "FAILED",
};

const NOTE_BY_REASON: Record<FetchError["reason"], string> = {
  ROBOTS_DISALLOWED: "the site's robots.txt does not allow automated access",
  BLOCKED_ADDRESS: "not a public website",
  BLOCKED_PORT: "non-standard port",
  INVALID_URL: "invalid address",
  TOO_MANY_REDIRECTS: "too many redirects",
  TIMEOUT: "the site did not respond in time",
  TOO_LARGE: "too large to download",
  HTTP_ERROR: "the site returned an error",
  UNSUPPORTED_TYPE: "not a web page or image",
  NETWORK: "the site could not be reached",
};

const hash = (s: string) => createHash("sha256").update(s).digest("hex");
const reasonOf = (err: unknown) => (err instanceof FetchError ? err.reason : "NETWORK");

async function loadReference(ctx: WorkerContext, image: { normalizedKey: string; sha256: string; dHash: string; pHash: string; width: number; height: number }): Promise<ReferenceImage> {
  const stored = await ctx.storage.get(image.normalizedKey);
  return {
    sha256: image.sha256,
    dHash: image.dHash,
    pHash: image.pHash,
    width: image.width,
    height: image.height,
    ...(stored ? { colorSignature: await colorSignature(stored.bytes) } : {}),
  };
}

async function finish(ctx: WorkerContext, searchId: string, matchId: string, status: MatchProcessStatus, note: string | null, data: Prisma.ImageMatchUpdateInput = {}) {
  await ctx.db.imageMatch.update({
    where: { id: matchId },
    data: { ...data, processStatus: status, processNote: note, processedAt: new Date() },
  });
  const processed = await ctx.db.imageMatch.count({ where: { searchId, processStatus: { not: "PENDING" } } });
  await publishEvent(ctx, searchId, { type: "processing", processed });
  await ctx.queues.searchFinalize.add("finalize", { searchId });
}

/**
 * Stage 2 for every match: fetch the page (politely, SSRF-safe), extract SOURCE DATA,
 * verify the image by local comparison when not yet verified, and store a small private thumbnail.
 */
export async function processMatch(ctx: WorkerContext, job: Job): Promise<void> {
  const { searchId, matchId } = matchProcessJobSchema.parse(job.data);
  const log = ctx.log.child({ searchId, matchId });
  const match = await ctx.db.imageMatch.findFirst({
    where: { id: matchId, searchId },
    include: {
      search: { include: { image: true } },
      results: { select: { run: { select: { provider: { select: { isMock: true } } } } } },
    },
  });
  if (!match?.search.image) return;
  if (match.processStatus !== "PENDING") return;

  if (match.results.length > 0 && match.results.every((r) => r.run.provider.isMock)) {
    await finish(ctx, searchId, matchId, "SKIPPED", "Synthetic development result: not fetched.");
    return;
  }

  const signal = AbortSignal.timeout(JOB_TIMEOUT_MS);
  const { crawler } = ctx.web;
  const pageUrl = normalizeUrl(match.pageUrl);
  let imageUrl = normalizeUrl(match.imageUrl);
  const alreadyVerified = match.matchBasis.some((b) => b.startsWith("local:"));
  const notes: string[] = [];

  // Content cache: public page data shared across searches, refreshed daily.
  const pageRow = pageUrl ? await ctx.db.discoveredPage.findUnique({ where: { urlHash: hash(pageUrl) } }) : null;
  const imageKey = imageUrl ? hash(imageUrl) : "";
  const cachedContent =
    pageRow && pageRow.fetchedAt && Date.now() - pageRow.fetchedAt.getTime() < CONTENT_CACHE_MS
      ? await ctx.db.extractedContent.findUnique({
          where: { pageId_imageKey_extractorVersion: { pageId: pageRow.id, imageKey, extractorVersion: EXTRACTOR_VERSION } },
        })
      : null;

  // 1. Page
  let page: { html: string; finalUrl: string } | null = null;
  let fetchStatus: FetchStatus | null = null;
  let httpStatus: number | null = null;
  if (pageUrl && !cachedContent) {
    try {
      page = await crawler.fetchPage(pageUrl, signal);
      fetchStatus = "FETCHED";
    } catch (err) {
      if (signal.aborted) throw err;
      fetchStatus = FETCH_STATUS_BY_REASON[reasonOf(err)];
      httpStatus = err instanceof FetchError ? (err.status ?? null) : null;
      notes.push(`Page not read: ${NOTE_BY_REASON[reasonOf(err)]}.`);
    }
  }

  // 2. Image verification by local comparison
  const reference = await loadReference(ctx, match.search.image);
  let comparison: Comparison | null = null;
  let candidate: Buffer | null = null;
  if (imageUrl) {
    try {
      candidate = await crawler.fetchImage(imageUrl, signal);
      comparison = await compareToReference(candidate, reference);
      if (!comparison) notes.push("Image could not be decoded for comparison.");
    } catch (err) {
      if (signal.aborted) throw err;
      notes.push(`Image not downloaded: ${NOTE_BY_REASON[reasonOf(err)]}.`);
    }
  } else if (page) {
    // No image URL (e.g. a page-only provider result): look for the image on the page.
    const images = parsePage(page.html, page.finalUrl, BOT_TOKEN).images.slice(0, MAX_PAGE_IMAGES_TO_CHECK);
    for (const img of images) {
      try {
        const bytes = await crawler.fetchImage(img.url, signal);
        const c = await compareToReference(bytes, reference);
        if (c?.isMatch) {
          imageUrl = img.url;
          comparison = c;
          candidate = bytes;
          break;
        }
      } catch (err) {
        if (signal.aborted) throw err;
      }
    }
    if (!comparison) notes.push("Your image was not found among the images on this page.");
  }

  // 3. Extraction (SOURCE DATA)
  let extracted: ExtractedPage | null = null;
  if (page) extracted = extractPage(page.html, page.finalUrl, imageUrl);

  // 4. Persist page + content
  let pageId: string | null = pageRow?.id ?? null;
  let contentId: string | null = cachedContent?.id ?? null;
  if (pageUrl && fetchStatus) {
    const saved = await ctx.db.discoveredPage.upsert({
      where: { urlHash: hash(pageUrl) },
      create: {
        urlHash: hash(pageUrl),
        url: pageUrl,
        domain: domainOf(pageUrl) ?? "",
        canonicalUrl: extracted?.canonicalUrl ?? null,
        fetchStatus,
        httpStatus,
        fetchedAt: new Date(),
      },
      update: { fetchStatus, httpStatus, fetchedAt: new Date(), ...(extracted ? { canonicalUrl: extracted.canonicalUrl } : {}) },
    });
    pageId = saved.id;
  }
  if (pageId && extracted) {
    const finalKey = imageUrl ? hash(imageUrl) : "";
    const content = {
      title: extracted.title,
      ogData: extracted.og as Prisma.InputJsonValue,
      twitterData: extracted.twitter as Prisma.InputJsonValue,
      jsonLd: extracted.jsonLd as Prisma.InputJsonValue,
      altText: extracted.altText,
      caption: extracted.caption,
      surroundingText: extracted.surroundingText,
      author: extracted.author,
      publishedAt: extracted.publishedAt,
      hashtags: extracted.hashtags,
      canonicalUrl: extracted.canonicalUrl,
      siteName: extracted.siteName,
      description: extracted.description,
      lang: extracted.lang,
      imageFound: extracted.imageFound,
    };
    const saved = await ctx.db.extractedContent.upsert({
      where: { pageId_imageKey_extractorVersion: { pageId, imageKey: finalKey, extractorVersion: EXTRACTOR_VERSION } },
      create: { pageId, imageKey: finalKey, extractorVersion: EXTRACTOR_VERSION, ...content },
      update: content,
    });
    contentId = saved.id;
  }

  // 5. Thumbnail of a verified copy (private, deleted with the search)
  let thumbKey: string | null = null;
  if (candidate && comparison?.isMatch && !match.thumbKey) {
    try {
      const thumb = await makeThumbnail(candidate, THUMB_EDGE);
      thumbKey = newObjectKey(searchId, "match", "webp");
      await ctx.storage.put(thumbKey, thumb, "image/webp");
    } catch (err) {
      log.warn({ err }, "thumbnail failed");
      thumbKey = null;
    }
  }

  // 6. Update the match
  const data: Prisma.ImageMatchUpdateInput = {
    ...(pageId ? { page: { connect: { id: pageId } } } : {}),
    ...(contentId ? { content: { connect: { id: contentId } } } : {}),
    ...(thumbKey ? { thumbKey } : {}),
    ...(imageUrl && !match.imageUrl ? { imageUrl } : {}),
  };
  if (comparison && !alreadyVerified) {
    if (comparison.isMatch) {
      data.matchType = comparison.matchType ?? "UNKNOWN";
      data.hashDistance = comparison.pHashDistance;
      data.matchBasis = { push: comparison.basis };
    } else {
      // The provider listed it, but the downloaded image is not a copy of the user's image.
      data.hashDistance = comparison.pHashDistance;
      data.matchBasis = { push: comparison.basis.replace(/^local:/, "local-no-match:") };
      if (match.matchType === "UNKNOWN") data.matchType = "SIMILAR";
    }
  }

  const nothingFetched = !page && !cachedContent && !candidate;
  const status: MatchProcessStatus = nothingFetched && notes.length > 0 ? "SKIPPED" : "DONE";
  log.info({ status, fetchStatus, verified: comparison?.isMatch ?? null, notes }, "match processed");
  await finish(ctx, searchId, matchId, status, notes.length ? notes.join(" ") : null, data);
}

/** Retries exhausted on an unexpected error: record it so the search can still finish. */
export async function onMatchProcessExhausted(ctx: WorkerContext, job: Job, error: Error): Promise<void> {
  const parsed = matchProcessJobSchema.safeParse(job.data);
  if (!parsed.success) return;
  ctx.log.error({ ...parsed.data, err: error.message }, "match processing exhausted retries");
  await ctx.db.imageMatch
    .updateMany({
      where: { id: parsed.data.matchId, processStatus: "PENDING" },
      data: { processStatus: "FAILED", processNote: "Page analysis failed.", processedAt: new Date() },
    })
    .catch(() => undefined);
  await ctx.queues.searchFinalize.add("finalize", { searchId: parsed.data.searchId });
}
