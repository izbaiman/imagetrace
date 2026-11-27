import "server-only";
import type { ExtractedContent, ImageMatch, ImageSearch, SearchProvider, SearchRun, UploadedImage } from "@imagetrace/db";
import type { ImageMatchDto, SearchDto, SearchStatusDto, SourceDataDto } from "@imagetrace/shared";

const iso = (d: Date | null) => (d ? d.toISOString() : null);

export function toSearchDto(search: ImageSearch & { image: UploadedImage | null }): SearchDto {
  return {
    id: search.id,
    status: search.status,
    providerKeys: search.providerKeys,
    matchCount: search.matchCount,
    analyzedCount: search.analyzedCount,
    errorMessage: search.errorMessage,
    createdAt: search.createdAt.toISOString(),
    completedAt: iso(search.completedAt),
    expiresAt: iso(search.expiresAt),
    image: search.image
      ? {
          originalName: search.image.originalName,
          mimeType: search.image.mimeType,
          byteSize: search.image.byteSize,
          width: search.image.width,
          height: search.image.height,
          thumbUrl: `/api/searches/${search.id}/image?variant=thumb`,
        }
      : null,
  };
}

export function toStatusDto(
  search: ImageSearch & { runs: (SearchRun & { provider: SearchProvider })[] },
  processedCount: number,
): SearchStatusDto {
  return {
    id: search.id,
    status: search.status,
    matchCount: search.matchCount,
    processedCount,
    analyzedCount: search.analyzedCount,
    runs: search.runs.map((r) => ({
      providerKey: r.providerKey,
      displayName: r.provider.displayName,
      isMock: r.provider.isMock,
      status: r.status,
      resultCount: r.resultCount,
      errorMessage: r.errorMessage,
      startedAt: iso(r.startedAt),
      finishedAt: iso(r.finishedAt),
    })),
  };
}

function sameUrl(a: unknown, b: string | null): boolean {
  if (typeof a !== "string" || !b) return false;
  try {
    const norm = (u: string) => {
      const x = new URL(u);
      x.hash = "";
      x.search = "";
      return x.toString().toLowerCase();
    };
    return norm(a) === norm(b);
  } catch {
    return false;
  }
}

function placement(c: ExtractedContent, imageUrl: string | null): SourceDataDto["imagePlacement"] {
  if (c.imageFound) return "in-page";
  const og = (c.ogData ?? {}) as Record<string, unknown>;
  const tw = (c.twitterData ?? {}) as Record<string, unknown>;
  if ([og.image, og["image:url"], og["image:secure_url"], tw.image].some((u) => sameUrl(u, imageUrl))) return "social-preview";
  return "unknown";
}

function toSourceDto(c: ExtractedContent, imageUrl: string | null): SourceDataDto {
  return {
    imagePlacement: placement(c, imageUrl),
    title: c.title,
    siteName: c.siteName,
    description: c.description,
    canonicalUrl: c.canonicalUrl,
    author: c.author,
    publishedAt: iso(c.publishedAt),
    imageFound: c.imageFound,
    altText: c.altText,
    caption: c.caption,
    surroundingText: c.surroundingText,
    hashtags: c.hashtags,
  };
}

export type MatchWithResults = ImageMatch & {
  content: ExtractedContent | null;
  results: { title: string | null; run: { providerKey: string; provider: { isMock: boolean } } }[];
};

export function toMatchDto(match: MatchWithResults): ImageMatchDto {
  return {
    id: match.id,
    isMock: match.results.some((r) => r.run.provider.isMock),
    title: match.content?.title ?? match.results.find((r) => r.title)?.title ?? null,
    pageUrl: match.pageUrl,
    imageUrl: match.imageUrl,
    domain: match.domain,
    matchType: match.matchType,
    matchBasis: match.matchBasis,
    hashDistance: match.hashDistance,
    discoveredAt: match.discoveredAt.toISOString(),
    providers: [...new Set(match.results.map((r) => r.run.providerKey))],
    processStatus: match.processStatus,
    processNote: match.processNote,
    thumbUrl: match.thumbKey ? `/api/searches/${match.searchId}/matches/${match.id}/thumb` : null,
    source: match.content ? toSourceDto(match.content, match.imageUrl) : null,
  };
}
