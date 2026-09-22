import { setTimeout as sleep } from "node:timers/promises";
import type { MatchType } from "@imagetrace/shared";
import { ProviderError } from "./errors";
import type { ImageInput, ProviderContext, ReverseImageProvider, ReverseImageResult } from "./types";

export interface MockProviderOptions {
  enabled: boolean;
  delayMs: number;
  /** Simulate an upstream failure to exercise error handling and retries. */
  fail: boolean;
}

const MOCK_NOTICE = "DEVELOPMENT MOCK DATA - not a real search result";

// RFC 2606 reserved domains: guaranteed never to belong to a real site.
const TEMPLATES: { host: string; path: string; kind: string; hint: MatchType; score: number }[] = [
  { host: "news.example.com", path: "/2026/09/story", kind: "mock-full", hint: "EXACT", score: 0.99 },
  { host: "blog.example.org", path: "/posts/photo-essay", kind: "mock-full", hint: "EXACT", score: 0.97 },
  { host: "shop.example.net", path: "/product/123", kind: "mock-partial", hint: "CROPPED", score: 0.81 },
  { host: "forum.example.com", path: "/thread/42", kind: "mock-partial", hint: "MODIFIED", score: 0.74 },
  { host: "gallery.example.org", path: "/album/7", kind: "mock-similar", hint: "SIMILAR", score: 0.55 },
];

/**
 * Development-only provider returning deterministic, clearly labeled synthetic results
 * on reserved example domains. It never contacts the network. The registry refuses to
 * register it in production.
 */
export class MockProvider implements ReverseImageProvider {
  readonly info = {
    key: "mock",
    displayName: "Mock provider (development only)",
    sendsImageExternally: false,
    privacyNote:
      "Runs locally for development. Your image is not sent anywhere. Results are synthetic and point to reserved example.* domains.",
    docsUrl: null,
    requiredEnv: [],
    isMock: true,
    selectable: true,
    timeoutMs: 10_000,
  };

  constructor(private readonly options: MockProviderOptions) {}

  isConfigured(): boolean {
    return this.options.enabled;
  }

  parseParams(): null {
    return null;
  }

  async search(image: ImageInput, ctx: ProviderContext): Promise<ReverseImageResult[]> {
    if (this.options.delayMs > 0) {
      await sleep(this.options.delayMs, undefined, { signal: ctx.signal });
    }
    if (this.options.fail) {
      throw new ProviderError(this.info.key, "UPSTREAM_ERROR", "Simulated mock provider failure.");
    }

    // Deterministic per image: the first hex digit of sha256 picks how many results to return.
    const count = 3 + (parseInt(image.sha256[0] ?? "0", 16) % (TEMPLATES.length - 2));
    const token = image.sha256.slice(0, 12);
    const results: ReverseImageResult[] = TEMPLATES.slice(0, count).map((t, i) => ({
      source: this.info.key,
      pageUrl: `https://${t.host}${t.path}?mock=${token}`,
      imageUrl: `https://${t.host}/images/${token}-${i}.jpg`,
      title: `[MOCK] Example page ${i + 1} on ${t.host}`,
      providerMatchKind: t.kind,
      matchTypeHint: t.hint,
      providerScore: t.score,
      providerScoreKind: "mock-synthetic-0-1",
      rawProviderData: { mock: true, notice: MOCK_NOTICE, template: i },
    }));

    // Duplicate of the first hit with tracking params: exercises deduplication.
    const first = results[0];
    if (first?.pageUrl) {
      results.push({ ...first, pageUrl: `${first.pageUrl}&utm_source=mock#dup`, rawProviderData: { ...first.rawProviderData, duplicate: true } });
    }
    return results;
  }
}
