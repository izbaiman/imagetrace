import type { ServerEnv } from "@imagetrace/config/env";
import { GoogleVisionProvider } from "./google-vision";
import { MockProvider } from "./mock";
import type { ProviderInfo, ReverseImageProvider } from "./types";

export type ProviderEnv = Pick<
  ServerEnv,
  | "NODE_ENV"
  | "MOCK_PROVIDER_ENABLED"
  | "MOCK_PROVIDER_DELAY_MS"
  | "MOCK_PROVIDER_FAIL"
  | "GOOGLE_VISION_ENABLED"
  | "GOOGLE_APPLICATION_CREDENTIALS"
  | "GOOGLE_VISION_MAX_RESULTS"
>;

export class ProviderRegistry {
  private readonly byKey: Map<string, ReverseImageProvider>;

  constructor(providers: ReverseImageProvider[]) {
    this.byKey = new Map(providers.map((p) => [p.info.key, p]));
    if (this.byKey.size !== providers.length) {
      throw new Error("Duplicate provider keys in registry");
    }
  }

  /** Every registered provider, configured or not. */
  all(): ReverseImageProvider[] {
    return [...this.byKey.values()];
  }

  /** Providers that can run right now (credentials present). */
  available(): ReverseImageProvider[] {
    return this.all().filter((p) => p.isConfigured());
  }

  get(key: string): ReverseImageProvider | undefined {
    return this.byKey.get(key);
  }

  availableInfo(): ProviderInfo[] {
    return this.available().map((p) => p.info);
  }
}

export function createProviderRegistry(env: ProviderEnv): ProviderRegistry {
  const providers: ReverseImageProvider[] = [
    new GoogleVisionProvider({
      enabled: env.GOOGLE_VISION_ENABLED,
      credentialsFile: env.GOOGLE_APPLICATION_CREDENTIALS,
      maxResults: env.GOOGLE_VISION_MAX_RESULTS,
    }),
  ];

  // Hard guard: synthetic results must never be served in production.
  if (env.NODE_ENV !== "production") {
    providers.push(
      new MockProvider({
        enabled: env.MOCK_PROVIDER_ENABLED,
        delayMs: env.MOCK_PROVIDER_DELAY_MS,
        fail: env.MOCK_PROVIDER_FAIL,
      }),
    );
  }

  return new ProviderRegistry(providers);
}
