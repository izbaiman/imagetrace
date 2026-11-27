import "server-only";
import { randomUUID } from "node:crypto";
import { getServerEnv } from "@imagetrace/config/env";
import {
  EXTENSION_BY_MIME,
  type ImageVariant,
  importUrlsSchema,
  LINK_IMPORT_KEY,
  MAX_IMPORT_URLS_PER_REQUEST,
  MAX_IMPORT_URLS_PER_SEARCH,
  newObjectKey,
  processUpload,
  type ReverseImageProvider,
  sanitizeFilename,
  searchPrefix,
} from "@imagetrace/core";
import { ZodError } from "zod";
import { getDb, type Prisma, upsertProviderRows } from "@imagetrace/db";
import {
  AppError,
  type ImageMatchDto,
  type ImageVariantName,
  type Page,
  type SearchDto,
  type SearchStatusDto,
} from "@imagetrace/shared";
import { logger } from "../logger";
import { getProviderRegistry } from "../providers";
import { enqueueSearch } from "../queues";
import { getStorage } from "../storage";
import { toMatchDto, toSearchDto, toStatusDto } from "./mappers";

const notFound = () => new AppError("NOT_FOUND", "Search not found.");

async function syncProviderRows(providers: ReverseImageProvider[]): Promise<void> {
  await upsertProviderRows(
    getDb(),
    providers.map((p) => ({
      key: p.info.key,
      displayName: p.info.displayName,
      sendsImageExternally: p.info.sendsImageExternally,
      isMock: p.info.isMock,
      privacyNote: p.info.privacyNote,
      docsUrl: p.info.docsUrl,
      enabled: p.isConfigured(),
    })),
  );
}

interface ResolvedProvider {
  key: string;
  params: Prisma.InputJsonValue | null;
}

/**
 * Validates the user's provider selection and each provider's parameters against the live
 * registry. An empty selection is allowed: the user can still add links via assisted search.
 */
async function resolveProviders(keys: string[], rawParams: Record<string, unknown>): Promise<ResolvedProvider[]> {
  const registry = getProviderRegistry();
  const chosen = keys.map((k) => registry.get(k));
  const invalid = keys.filter((_, i) => !chosen[i]?.isConfigured() || !chosen[i]?.info.selectable);
  if (invalid.length > 0) {
    throw new AppError("VALIDATION_ERROR", "Unknown or unavailable search providers.", { providers: invalid });
  }
  const resolved = chosen.map((p) => {
    try {
      const params = p!.parseParams(rawParams[p!.info.key]);
      return { key: p!.info.key, params: params === null ? null : (params as Prisma.InputJsonValue) };
    } catch (err) {
      if (err instanceof ZodError) {
        throw new AppError("VALIDATION_ERROR", `Invalid settings for ${p!.info.displayName}.`, {
          provider: p!.info.key,
          issues: err.issues.map((i) => i.message),
        });
      }
      throw err;
    }
  });
  await syncProviderRows(chosen as ReverseImageProvider[]);
  return resolved;
}

/** Hands the search to the worker. If Redis is down, the search stays PENDING and can be retried. */
async function queueSearch(searchId: string): Promise<boolean> {
  try {
    await enqueueSearch(searchId);
    await getDb().imageSearch.update({ where: { id: searchId }, data: { status: "QUEUED" } });
    return true;
  } catch (err) {
    logger.error({ err, searchId }, "failed to enqueue search");
    return false;
  }
}

export interface CreateSearchInput {
  userId: string;
  bytes: Buffer;
  filename: string | null;
  providerKeys: string[];
  /** Raw, untrusted per-provider parameters keyed by provider key. */
  providerParams: Record<string, unknown>;
}

export async function createSearch(input: CreateSearchInput): Promise<SearchDto> {
  const resolved = await resolveProviders([...new Set(input.providerKeys)], input.providerParams);
  const providerKeys = resolved.map((r) => r.key);

  const processed = await processUpload(input.bytes);
  const searchId = randomUUID();
  const storage = getStorage();
  const keyFor = (role: "master" | "normalized" | "thumb", v: ImageVariant) =>
    newObjectKey(searchId, role, EXTENSION_BY_MIME[v.mimeType] as "jpg" | "png" | "webp");

  const masterKey = keyFor("master", processed.master);
  const normalizedKey = keyFor("normalized", processed.normalized);
  const thumbKey = keyFor("thumb", processed.thumbnail);

  try {
    await Promise.all([
      storage.put(masterKey, processed.master.bytes, processed.master.mimeType),
      storage.put(normalizedKey, processed.normalized.bytes, processed.normalized.mimeType),
      storage.put(thumbKey, processed.thumbnail.bytes, processed.thumbnail.mimeType),
    ]);

    const retentionMs = getServerEnv().SEARCH_RETENTION_DAYS * 24 * 60 * 60 * 1000;
    const search = await getDb().imageSearch.create({
      data: {
        id: searchId,
        userId: input.userId,
        status: "PENDING",
        providerKeys,
        expiresAt: new Date(Date.now() + retentionMs),
        image: {
          create: {
            storageKey: masterKey,
            normalizedKey,
            thumbKey,
            originalName: sanitizeFilename(input.filename),
            mimeType: processed.master.mimeType,
            byteSize: processed.originalByteSize,
            width: processed.master.width,
            height: processed.master.height,
            sha256: processed.sha256,
            dHash: processed.dHash,
            pHash: processed.pHash,
          },
        },
        runs: {
          create: resolved.map((r) => ({ providerKey: r.key, ...(r.params === null ? {} : { params: r.params }) })),
        },
      },
      include: { image: true },
    });

    logger.info({ searchId, userId: input.userId, providers: providerKeys }, "search created");
    if (resolved.length === 0) return toSearchDto(search);
    const queued = await queueSearch(searchId);
    return toSearchDto(queued ? { ...search, status: "QUEUED" } : search);
  } catch (err) {
    // Never leave orphaned image files behind.
    await storage.deletePrefix(searchPrefix(searchId)).catch((cleanupErr: unknown) => {
      logger.error({ err: cleanupErr, searchId }, "failed to clean up storage after create error");
    });
    throw err;
  }
}

export async function getSearch(userId: string, searchId: string): Promise<SearchDto> {
  const search = await getDb().imageSearch.findFirst({
    where: { id: searchId, userId },
    include: { image: true },
  });
  if (!search) throw notFound();
  return toSearchDto(search);
}

export async function listSearches(
  userId: string,
  opts: { cursor?: string | undefined; limit: number },
): Promise<Page<SearchDto>> {
  const rows = await getDb().imageSearch.findMany({
    where: { userId },
    include: { image: true },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: opts.limit + 1,
    ...(opts.cursor ? { cursor: { id: opts.cursor }, skip: 1 } : {}),
  });
  const hasMore = rows.length > opts.limit;
  const items = rows.slice(0, opts.limit).map(toSearchDto);
  return { items, nextCursor: hasMore ? (items.at(-1)?.id ?? null) : null };
}

export async function getSearchStatus(userId: string, searchId: string): Promise<SearchStatusDto> {
  const search = await getDb().imageSearch.findFirst({
    where: { id: searchId, userId },
    include: { runs: { orderBy: { providerKey: "asc" }, include: { provider: true } } },
  });
  if (!search) throw notFound();
  const processedCount = await getDb().imageMatch.count({ where: { searchId, processStatus: { not: "PENDING" } } });
  return toStatusDto(search, processedCount);
}

/**
 * Adds links the user found themselves (assisted search). They are verified by the worker:
 * each page is fetched through the SSRF-safe fetcher and checked for the user's image.
 */
export async function importLinks(userId: string, searchId: string, rawUrls: unknown): Promise<SearchStatusDto> {
  const provider = getProviderRegistry().get(LINK_IMPORT_KEY);
  if (!provider?.isConfigured()) {
    throw new AppError("SERVICE_UNAVAILABLE", "Link verification is disabled on this server.");
  }
  const parsed = importUrlsSchema.safeParse(rawUrls);
  if (!parsed.success) {
    throw new AppError("VALIDATION_ERROR", "Enter valid http(s) links, one per line.", {
      issues: parsed.error.issues.slice(0, 5).map((i) => `${i.path.join(".")}: ${i.message}`),
    });
  }
  if (parsed.data.length > MAX_IMPORT_URLS_PER_REQUEST) {
    throw new AppError("VALIDATION_ERROR", `Add at most ${MAX_IMPORT_URLS_PER_REQUEST} links at a time.`);
  }

  const search = await getDb().imageSearch.findFirst({
    where: { id: searchId, userId },
    include: { runs: { where: { providerKey: LINK_IMPORT_KEY } } },
  });
  if (!search) throw notFound();
  const existing = search.runs[0];
  if (existing && (existing.status === "QUEUED" || existing.status === "RUNNING")) {
    throw new AppError("CONFLICT", "Links are still being checked. Add more once that finishes.");
  }

  const previous = (existing?.params as { urls?: string[] } | null)?.urls ?? [];
  const urls = [...new Set([...previous, ...parsed.data])];
  if (urls.length > MAX_IMPORT_URLS_PER_SEARCH) {
    throw new AppError("VALIDATION_ERROR", `A search can have at most ${MAX_IMPORT_URLS_PER_SEARCH} added links.`);
  }
  const params = provider.parseParams({ urls }) as Prisma.InputJsonValue;

  await syncProviderRows([provider]);
  await getDb().searchRun.upsert({
    where: { searchId_providerKey: { searchId, providerKey: LINK_IMPORT_KEY } },
    create: { searchId, providerKey: LINK_IMPORT_KEY, params },
    update: { params, status: "QUEUED", errorCode: null, errorMessage: null, finishedAt: null },
  });
  if (!(await queueSearch(searchId))) {
    throw new AppError("SERVICE_UNAVAILABLE", "The search queue is unavailable. Try again shortly.");
  }
  logger.info({ searchId, userId, added: parsed.data.length, total: urls.length }, "links imported");
  return getSearchStatus(userId, searchId);
}

/**
 * Re-queues failed provider runs, or a search that never reached the queue.
 * Successful runs are kept, so retrying never duplicates results.
 */
export async function retrySearch(userId: string, searchId: string): Promise<SearchStatusDto> {
  const search = await getDb().imageSearch.findFirst({
    where: { id: searchId, userId },
    include: { runs: true },
  });
  if (!search) throw notFound();

  const failedRuns = search.runs.filter((r) => r.status === "FAILED");
  const neverQueued = search.status === "PENDING" && search.runs.some((r) => r.status === "QUEUED");
  if (failedRuns.length === 0 && !neverQueued) {
    throw new AppError("CONFLICT", "There is nothing to retry for this search.");
  }

  await getDb().searchRun.updateMany({
    where: { id: { in: failedRuns.map((r) => r.id) } },
    data: { status: "QUEUED", errorCode: null, errorMessage: null, finishedAt: null },
  });
  if (!(await queueSearch(searchId))) {
    throw new AppError("SERVICE_UNAVAILABLE", "The search queue is unavailable. Try again shortly.");
  }
  logger.info({ searchId, userId, retriedRuns: failedRuns.length }, "search retried");
  return getSearchStatus(userId, searchId);
}

export async function listResults(
  userId: string,
  searchId: string,
  opts: { cursor?: string | undefined; limit: number; matchType?: ImageMatchDto["matchType"] | undefined; domain?: string | undefined },
): Promise<Page<ImageMatchDto>> {
  const owned = await getDb().imageSearch.count({ where: { id: searchId, userId } });
  if (!owned) throw notFound();

  const where: Prisma.ImageMatchWhereInput = {
    searchId,
    ...(opts.matchType ? { matchType: opts.matchType } : {}),
    ...(opts.domain ? { domain: opts.domain.toLowerCase() } : {}),
  };
  const rows = await getDb().imageMatch.findMany({
    where,
    include: {
      content: true,
      results: {
        select: { title: true, run: { select: { providerKey: true, provider: { select: { isMock: true } } } } },
      },
    },
    orderBy: [{ discoveredAt: "desc" }, { id: "desc" }],
    take: opts.limit + 1,
    ...(opts.cursor ? { cursor: { id: opts.cursor }, skip: 1 } : {}),
  });
  const hasMore = rows.length > opts.limit;
  const items = rows.slice(0, opts.limit).map(toMatchDto);
  return { items, nextCursor: hasMore ? (items.at(-1)?.id ?? null) : null };
}

export async function getSearchImage(
  userId: string,
  searchId: string,
  variant: ImageVariantName,
): Promise<{ bytes: Buffer; contentType: string }> {
  const image = await getDb().uploadedImage.findFirst({
    where: { searchId, search: { userId } },
    select: { thumbKey: true, normalizedKey: true },
  });
  if (!image) throw notFound();
  const obj = await getStorage().get(variant === "thumb" ? image.thumbKey : image.normalizedKey);
  if (!obj) throw notFound();
  return obj;
}

/** Private thumbnail of a discovered copy; only the search owner can read it. */
export async function getMatchThumbnail(userId: string, searchId: string, matchId: string): Promise<{ bytes: Buffer; contentType: string }> {
  const match = await getDb().imageMatch.findFirst({
    where: { id: matchId, searchId, search: { userId } },
    select: { thumbKey: true },
  });
  if (!match?.thumbKey) throw new AppError("NOT_FOUND", "Thumbnail not found.");
  const obj = await getStorage().get(match.thumbKey);
  if (!obj) throw new AppError("NOT_FOUND", "Thumbnail not found.");
  return obj;
}

/** Deletes files first: if the DB delete then fails, no private image remains on disk. */
export async function deleteSearch(userId: string, searchId: string): Promise<void> {
  const owned = await getDb().imageSearch.count({ where: { id: searchId, userId } });
  if (!owned) throw notFound();
  await getStorage().deletePrefix(searchPrefix(searchId));
  await getDb().imageSearch.delete({ where: { id: searchId } });
  logger.info({ searchId, userId }, "search deleted");
}
