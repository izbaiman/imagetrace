import type { ServerEnv } from "@imagetrace/config/env";
import { DEFAULT_CRAWL_LIMITS, ImageCrawler } from "../crawl";
import { HostRateLimiter, RobotsPolicy, SafeFetcher } from "../fetch";
import { GoogleVisionProvider } from "./google-vision";
import { LinkImportProvider } from "./link-import";
import { MockProvider } from "./mock";
import { SiteCrawlerProvider } from "./site-crawler";
import type { ProviderInfo, ReverseImageProvider } from "./types";

export type ProviderEnv = Pick<
  ServerEnv,
  | "NODE_ENV"
  | "APP_URL"
  | "MOCK_PROVIDER_ENABLED"
  | "MOCK_PROVIDER_DELAY_MS"
  | "MOCK_PROVIDER_FAIL"
  | "GOOGLE_VISION_ENABLED"
  | "GOOGLE_APPLICATION_CREDENTIALS"
  | "GOOGLE_VISION_MAX_RESULTS"
  | "CRAWLER_ENABLED"
  | "CRAWLER_MAX_PAGES_PER_SITE"
>;

export const BOT_TOKEN = "ImageTraceBot";

export function botUserAgent(appUrl: string): string {
  return `${BOT_TOKEN}/0.1 (+${new URL("/bot", appUrl).toString()})`;
}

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

  /** Providers a user can pick in the upload form. */
  selectableInfo(): ProviderInfo[] {
    return this.available()
      .filter((p) => p.info.selectable)
      .map((p) => p.info);
  }
}

export interface RegistryOverrides {
  /** Tests inject a fetcher that may reach a local server. */
  fetcher?: SafeFetcher;
}

export function createProviderRegistry(env: ProviderEnv, overrides: RegistryOverrides = {}): ProviderRegistry {
  const fetcher = overrides.fetcher ?? new SafeFetcher({ userAgent: botUserAgent(env.APP_URL) });
  const crawler = new ImageCrawler(
    { fetcher, robots: new RobotsPolicy(fetcher, BOT_TOKEN), limiter: new HostRateLimiter(1_000), botToken: BOT_TOKEN },
    { ...DEFAULT_CRAWL_LIMITS, maxPagesPerSite: env.CRAWLER_MAX_PAGES_PER_SITE },
  );

  const providers: ReverseImageProvider[] = [
    new SiteCrawlerProvider(crawler, env.CRAWLER_ENABLED),
    new LinkImportProvider(crawler, env.CRAWLER_ENABLED),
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
