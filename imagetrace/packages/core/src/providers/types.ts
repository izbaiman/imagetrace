import type { Logger } from "@imagetrace/config/logger";
import type { MatchType } from "@imagetrace/shared";

export interface ImageInput {
  /** Normalized, metadata-stripped bytes. Never the user's original file. */
  bytes: Buffer;
  mimeType: "image/jpeg" | "image/png" | "image/webp";
  /** Dimensions of the full-resolution (metadata-stripped) master image. */
  width: number;
  height: number;
  sha256: string;
  dHash: string;
  pHash: string;
}

/** One raw hit from a provider. Only facts the provider observed; enrichment happens later. */
export interface ReverseImageResult {
  source: string;
  pageUrl: string | null;
  imageUrl: string | null;
  title: string | null;
  /** The provider's own label, e.g. "fullMatchingImages". */
  providerMatchKind: string | null;
  /** Provisional classification; null when the provider's evidence does not determine one. */
  matchTypeHint: MatchType | null;
  providerScore: number | null;
  /** What providerScore means for this provider. Never compared across providers. */
  providerScoreKind: string | null;
  /** Extra evidence strings merged into the match's matchBasis. */
  extraBasis?: string[];
  rawProviderData: Record<string, unknown>;
}

export interface ProviderInfo {
  key: string;
  displayName: string;
  /** True when the user's image leaves our infrastructure. Drives the consent UI. */
  sendsImageExternally: boolean;
  /** Plain-language statement shown before the user consents. */
  privacyNote: string;
  docsUrl: string | null;
  /** Environment variables that must be set for this provider to be available. */
  requiredEnv: string[];
  /** Development-only provider whose results are synthetic. */
  isMock: boolean;
  /** Offered in the upload form. False for providers started another way (e.g. link import). */
  selectable: boolean;
  timeoutMs: number;
}

export interface ProviderContext {
  signal: AbortSignal;
  logger: Logger;
  /** Per-search parameters, already validated by parseParams. */
  params: unknown;
}

export interface ReverseImageProvider {
  readonly info: ProviderInfo;
  isConfigured(): boolean;
  /**
   * Validates per-search parameters from untrusted input. Throws a ZodError when invalid.
   * Providers without parameters return null.
   */
  parseParams(raw: unknown): unknown;
  search(image: ImageInput, ctx: ProviderContext): Promise<ReverseImageResult[]>;
}
