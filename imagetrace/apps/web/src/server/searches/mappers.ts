import "server-only";
import type { ImageMatch, ImageSearch, SearchProvider, SearchRun, UploadedImage } from "@imagetrace/db";
import type { ImageMatchDto, SearchDto, SearchStatusDto } from "@imagetrace/shared";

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

export function toStatusDto(search: ImageSearch & { runs: (SearchRun & { provider: SearchProvider })[] }): SearchStatusDto {
  return {
    id: search.id,
    status: search.status,
    matchCount: search.matchCount,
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

export type MatchWithResults = ImageMatch & {
  results: { title: string | null; run: { providerKey: string; provider: { isMock: boolean } } }[];
};

export function toMatchDto(match: MatchWithResults): ImageMatchDto {
  return {
    id: match.id,
    isMock: match.results.some((r) => r.run.provider.isMock),
    title: match.results.find((r) => r.title)?.title ?? null,
    pageUrl: match.pageUrl,
    imageUrl: match.imageUrl,
    domain: match.domain,
    matchType: match.matchType,
    matchBasis: match.matchBasis,
    hashDistance: match.hashDistance,
    discoveredAt: match.discoveredAt.toISOString(),
    providers: [...new Set(match.results.map((r) => r.run.providerKey))],
  };
}
