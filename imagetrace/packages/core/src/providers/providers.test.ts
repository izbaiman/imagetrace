import { createLogger } from "@imagetrace/config/logger";
import { describe, expect, it } from "vitest";
import { dedupeKey } from "../urls";
import { ProviderError, toProviderError } from "./errors";
import { MockProvider } from "./mock";
import { createProviderRegistry, type ProviderEnv } from "./registry";
import type { ImageInput } from "./types";

const image: ImageInput = {
  bytes: Buffer.from("x"),
  mimeType: "image/jpeg",
  width: 10,
  height: 10,
  sha256: "a".repeat(64),
  dHash: "0".repeat(16),
  pHash: "0".repeat(16),
};
const ctx = () => ({ signal: new AbortController().signal, logger: createLogger("test", "silent"), params: null });
const env = (overrides: Partial<ProviderEnv> = {}): ProviderEnv => ({
  NODE_ENV: "development",
  APP_URL: "http://localhost:3000",
  CRAWLER_ENABLED: false,
  CRAWLER_MAX_PAGES_PER_SITE: 20,
  MOCK_PROVIDER_ENABLED: true,
  MOCK_PROVIDER_DELAY_MS: 0,
  MOCK_PROVIDER_FAIL: false,
  GOOGLE_VISION_ENABLED: false,
  GOOGLE_APPLICATION_CREDENTIALS: undefined,
  GOOGLE_VISION_MAX_RESULTS: 50,
  ...overrides,
});

describe("provider registry", () => {
  it("never registers the mock provider in production", () => {
    const registry = createProviderRegistry(env({ NODE_ENV: "production", MOCK_PROVIDER_ENABLED: true }));
    expect(registry.get("mock")).toBeUndefined();
  });

  it("registers but does not make available a disabled mock", () => {
    const registry = createProviderRegistry(env({ MOCK_PROVIDER_ENABLED: false }));
    expect(registry.get("mock")).toBeDefined();
    expect(registry.available()).toHaveLength(0);
  });

  it("keeps Google Vision unavailable unless enabled with an existing credentials file", () => {
    expect(createProviderRegistry(env({ GOOGLE_VISION_ENABLED: true })).get("google-vision")?.isConfigured()).toBe(false);
    expect(
      createProviderRegistry(
        env({ GOOGLE_VISION_ENABLED: true, GOOGLE_APPLICATION_CREDENTIALS: "C:/does/not/exist.json" }),
      ).get("google-vision")?.isConfigured(),
    ).toBe(false);
    expect(
      createProviderRegistry(env({ GOOGLE_VISION_ENABLED: false, GOOGLE_APPLICATION_CREDENTIALS: __filename }))
        .get("google-vision")
        ?.isConfigured(),
    ).toBe(false);
  });

  it("exposes the mock in development", () => {
    const registry = createProviderRegistry(env());
    expect(registry.selectableInfo().map((p) => p.key)).toEqual(["mock"]);
  });
});

describe("MockProvider", () => {
  const provider = new MockProvider({ enabled: true, delayMs: 0, fail: false });

  it("returns deterministic, clearly labeled results on reserved domains", async () => {
    const a = await provider.search(image, ctx());
    const b = await provider.search(image, ctx());
    expect(a).toEqual(b);
    for (const r of a) {
      expect(r.source).toBe("mock");
      expect(r.title).toMatch(/^\[MOCK\]/);
      expect(r.rawProviderData.mock).toBe(true);
      expect(new URL(r.pageUrl!).hostname).toMatch(/\.example\.(com|org|net)$/);
    }
  });

  it("includes a duplicate that dedupes to an existing result", async () => {
    const results = await provider.search(image, ctx());
    const keys = results.map((r) => dedupeKey(r.pageUrl, r.imageUrl));
    expect(new Set(keys).size).toBe(results.length - 1);
  });

  it("can simulate a retryable failure", async () => {
    const failing = new MockProvider({ enabled: true, delayMs: 0, fail: true });
    const err = await failing.search(image, ctx()).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ProviderError);
    expect((err as ProviderError).retryable).toBe(true);
  });

  it("honors cancellation", async () => {
    const slow = new MockProvider({ enabled: true, delayMs: 5_000, fail: false });
    const controller = new AbortController();
    const pending = slow.search(image, { signal: controller.signal, logger: createLogger("test", "silent"), params: null });
    controller.abort();
    const err = toProviderError("mock", await pending.catch((e: unknown) => e));
    expect(err.code).toBe("TIMEOUT");
  });
});
