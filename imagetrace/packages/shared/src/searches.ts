import { z } from "zod";

export const SEARCH_STATUSES = [
  "PENDING",
  "QUEUED",
  "SEARCHING",
  "PROCESSING",
  "ANALYZING",
  "COMPLETED",
  "PARTIAL",
  "FAILED",
  "CANCELLED",
] as const;
export type SearchStatus = (typeof SEARCH_STATUSES)[number];

export const TERMINAL_STATUSES: readonly SearchStatus[] = ["COMPLETED", "PARTIAL", "FAILED", "CANCELLED"];

export const MATCH_TYPES = ["EXACT", "RESIZED", "CROPPED", "MODIFIED", "CONTAINED", "SIMILAR", "UNKNOWN"] as const;
export type MatchType = (typeof MATCH_TYPES)[number];

export const providerKeySchema = z.string().regex(/^[a-z0-9-]{1,40}$/, "invalid provider key");

export const searchIdSchema = z.uuid();

/** Non-file fields of the multipart body for POST /api/searches. */
export const createSearchFieldsSchema = z.object({
  providers: z.array(providerKeySchema).max(10).default([]),
});

export const imageVariantSchema = z.enum(["thumb", "normalized"]);
export type ImageVariantName = z.infer<typeof imageVariantSchema>;

export const searchImageDtoSchema = z.object({
  originalName: z.string().nullable(),
  mimeType: z.string(),
  byteSize: z.number().int(),
  width: z.number().int(),
  height: z.number().int(),
  thumbUrl: z.string(),
});

export const searchDtoSchema = z.object({
  id: z.uuid(),
  status: z.enum(SEARCH_STATUSES),
  providerKeys: z.array(z.string()),
  matchCount: z.number().int(),
  analyzedCount: z.number().int(),
  errorMessage: z.string().nullable(),
  createdAt: z.iso.datetime(),
  completedAt: z.iso.datetime().nullable(),
  expiresAt: z.iso.datetime().nullable(),
  image: searchImageDtoSchema.nullable(),
});
export type SearchDto = z.infer<typeof searchDtoSchema>;

export const providerDtoSchema = z.object({
  key: z.string(),
  displayName: z.string(),
  sendsImageExternally: z.boolean(),
  privacyNote: z.string(),
  docsUrl: z.string().nullable(),
  isMock: z.boolean(),
  /** Extra input the user must give when choosing this provider. */
  input: z.enum(["none", "websites"]),
});
export type ProviderDto = z.infer<typeof providerDtoSchema>;

export const searchRunDtoSchema = z.object({
  providerKey: z.string(),
  displayName: z.string(),
  isMock: z.boolean(),
  status: z.enum(["QUEUED", "RUNNING", "SUCCEEDED", "FAILED", "SKIPPED"]),
  resultCount: z.number().int(),
  errorMessage: z.string().nullable(),
  startedAt: z.iso.datetime().nullable(),
  finishedAt: z.iso.datetime().nullable(),
});

export const searchStatusDtoSchema = z.object({
  id: z.uuid(),
  status: z.enum(SEARCH_STATUSES),
  matchCount: z.number().int(),
  /** Matches whose page analysis has finished (done, skipped or failed). */
  processedCount: z.number().int(),
  analyzedCount: z.number().int(),
  runs: z.array(searchRunDtoSchema),
});
export type SearchStatusDto = z.infer<typeof searchStatusDtoSchema>;

export const paginationQuerySchema = z.object({
  cursor: z.uuid().optional(),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});

export const resultsQuerySchema = paginationQuerySchema.extend({
  matchType: z.enum(MATCH_TYPES).optional(),
  domain: z.string().max(253).optional(),
});

/** SOURCE DATA: read from the page by deterministic parsers. Never AI-generated. */
export const sourceDataDtoSchema = z.object({
  title: z.string().nullable(),
  siteName: z.string().nullable(),
  description: z.string().nullable(),
  canonicalUrl: z.string().nullable(),
  author: z.string().nullable(),
  publishedAt: z.iso.datetime().nullable(),
  imageFound: z.boolean(),
  /** How the page uses the image: a visible <img>, its social preview (og/twitter), or unknown. */
  imagePlacement: z.enum(["in-page", "social-preview", "unknown"]),
  altText: z.string().nullable(),
  caption: z.string().nullable(),
  surroundingText: z.string().nullable(),
  hashtags: z.array(z.string()),
});
export type SourceDataDto = z.infer<typeof sourceDataDtoSchema>;

export const imageMatchDtoSchema = z.object({
  id: z.uuid(),
  /** True when any contributing provider is a development mock: the result is synthetic. */
  isMock: z.boolean(),
  /** Title as reported by a provider (source data). */
  title: z.string().nullable(),
  pageUrl: z.string().nullable(),
  imageUrl: z.string().nullable(),
  domain: z.string().nullable(),
  matchType: z.enum(MATCH_TYPES),
  matchBasis: z.array(z.string()),
  hashDistance: z.number().int().nullable(),
  discoveredAt: z.iso.datetime(),
  providers: z.array(z.string()),
  processStatus: z.enum(["PENDING", "DONE", "SKIPPED", "FAILED"]),
  processNote: z.string().nullable(),
  /** Private thumbnail of the discovered copy (only for verified matches). */
  thumbUrl: z.string().nullable(),
  source: sourceDataDtoSchema.nullable(),
});
export type ImageMatchDto = z.infer<typeof imageMatchDtoSchema>;

export function pageSchema<T extends z.ZodType>(item: T) {
  return z.object({ items: z.array(item), nextCursor: z.uuid().nullable() });
}
export type Page<T> = { items: T[]; nextCursor: string | null };
