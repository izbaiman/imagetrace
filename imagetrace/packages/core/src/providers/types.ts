import type { Logger } from "@imagetrace/config/logger";
import type { MatchType } from "@imagetrace/shared";

export interface ImageInput {
  /** Normalized, metadata-stripped bytes. Never the user's original file. */
  bytes: Buffer;
  mimeType: "image/jpeg" | "image/png" | "image/webp";
  width: number;
  height: number;
  sha256: string;
}

/** One raw hit from a provider. Only facts the provider returned; enrichment happens later. */
export interface ReverseImageResult {
  source: string;
  pageUrl: string | null;
  imageUrl: string | null;
  title: string | null;
  /** The provider's own label, e.g. "fullMatchingImages". */
  providerMatchKind: string | null;
  /** Provisional classification derived from the provider's label; refined by local hashing later. */
  matchTypeHint: MatchType | null;
  providerScore: number | null;
  /** What providerScore means for this provider. Never compared across providers. */
  providerScoreKind: string | null;
  rawProviderData: Record<string, unknown>;
}

export interface ProviderInfo {
  key: string;
  displayName: string;
  /** True when the image leaves our infrastructure. Drives the consent UI. */
  sendsImageExternally: boolean;
  /** Plain-language statement shown before the user consents. */
  privacyNote: string;
  docsUrl: string | null;
  /** Environment variables that must be set for this provider to be available. */
  requiredEnv: string[];
  /** Development-only provider whose results are synthetic. */
  isMock: boolean;
  timeoutMs: number;
}

export interface ProviderContext {
  signal: AbortSignal;
  logger: Logger;
}

export interface ReverseImageProvider {
  readonly info: ProviderInfo;
  isConfigured(): boolean;
  search(image: ImageInput, ctx: ProviderContext): Promise<ReverseImageResult[]>;
}
