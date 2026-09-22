import { createLogger } from "@imagetrace/config/logger";
import { describe, expect, it, vi } from "vitest";
import { ProviderError } from "../errors";
import type { FetchLike } from "../http";
import type { ImageInput } from "../types";
import { mapWebDetection } from "./map";
import { GoogleVisionProvider } from "./provider";

// Fixture follows the documented response shape; URLs use reserved example domains.
const FIXTURE = {
  responses: [
    {
      webDetection: {
        webEntities: [{ entityId: "/m/x", description: "Thing" }],
        fullMatchingImages: [{ url: "https://cdn.example.com/a.jpg" }, { url: "https://img.example.net/orphan.jpg" }],
        partialMatchingImages: [{ url: "https://img.example.org/crop.jpg" }],
        pagesWithMatchingImages: [
          {
            url: "https://news.example.com/story",
            pageTitle: "Breaking &amp; <b>big</b> news",
            fullMatchingImages: [{ url: "https://cdn.example.com/a.jpg" }],
            score: 0.9,
          },
          {
            url: "https://blog.example.org/post",
            partialMatchingImages: [{ url: "https://img.example.org/crop.jpg" }],
          },
          { url: "https://forum.example.com/t/1", pageTitle: "Thread" },
        ],
        visuallySimilarImages: [{ url: "https://similar.example.com/s.jpg" }],
        bestGuessLabels: [{ label: "thing", languageCode: "en" }],
      },
    },
  ],
};

const image: ImageInput = { bytes: Buffer.from("img"), mimeType: "image/jpeg", width: 10, height: 10, sha256: "0".repeat(64), dHash: "0".repeat(16), pHash: "0".repeat(16) };
const ctx = () => ({ signal: new AbortController().signal, logger: createLogger("test", "silent"), params: null });

function provider(fetchImpl: FetchLike) {
  return new GoogleVisionProvider({
    enabled: true,
    credentialsFile: undefined,
    maxResults: 50,
    fetch: fetchImpl,
    getAuthHeaders: async () => new Headers({ Authorization: "Bearer test-token" }),
  });
}

const jsonResponse = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

describe("mapWebDetection", () => {
  const results = mapWebDetection(FIXTURE.responses[0]!.webDetection);

  it("maps page/image pairs with plain-text titles", () => {
    const story = results.find((r) => r.pageUrl === "https://news.example.com/story");
    expect(story).toMatchObject({
      imageUrl: "https://cdn.example.com/a.jpg",
      title: "Breaking & big news",
      providerMatchKind: "page.fullMatchingImages",
      matchTypeHint: null,
    });
  });

  it("keeps pages without listed images", () => {
    expect(results.find((r) => r.pageUrl === "https://forum.example.com/t/1")?.imageUrl).toBeNull();
  });

  it("adds standalone images only when not already attached to a page", () => {
    const standalone = results.filter((r) => r.pageUrl === null && r.providerMatchKind !== "visuallySimilarImages");
    expect(standalone.map((r) => r.imageUrl)).toEqual(["https://img.example.net/orphan.jpg"]);
  });

  it("labels visually similar images as SIMILAR and ignores deprecated scores", () => {
    expect(results.find((r) => r.providerMatchKind === "visuallySimilarImages")?.matchTypeHint).toBe("SIMILAR");
    expect(results.every((r) => r.providerScore === null)).toBe(true);
  });
});

describe("GoogleVisionProvider.search", () => {
  it("sends a WEB_DETECTION request with base64 content and auth header", async () => {
    const fetchImpl = vi.fn<FetchLike>(async () => jsonResponse(200, FIXTURE));
    const results = await provider(fetchImpl).search(image, ctx());

    expect(results.length).toBeGreaterThan(0);
    const [url, init] = fetchImpl.mock.calls[0]!;
    expect(url).toBe("https://vision.googleapis.com/v1/images:annotate");
    expect(init.method).toBe("POST");
    expect(new Headers(init.headers).get("authorization")).toBe("Bearer test-token");
    const body = JSON.parse(init.body as string);
    expect(body.requests[0].image.content).toBe(Buffer.from("img").toString("base64"));
    expect(body.requests[0].features).toEqual([{ type: "WEB_DETECTION", maxResults: 50 }]);
  });

  it.each([
    [403, "PERMISSION_DENIED", "AUTH_FAILED", false],
    [429, "RESOURCE_EXHAUSTED", "RATE_LIMITED", true],
    [400, "INVALID_ARGUMENT", "REQUEST_REJECTED", false],
    [503, "UNAVAILABLE", "UPSTREAM_ERROR", true],
  ] as const)("maps HTTP %i %s to %s", async (status, rpc, code, retryable) => {
    const p = provider(async () => jsonResponse(status, { error: { code: status, status: rpc, message: "project 123 secret detail" } }));
    const err = (await p.search(image, ctx()).catch((e: unknown) => e)) as ProviderError;
    expect(err).toBeInstanceOf(ProviderError);
    expect(err.code).toBe(code);
    expect(err.retryable).toBe(retryable);
    expect(err.message).not.toContain("secret detail");
  });

  it("explains BILLING_DISABLED without leaking project details", async () => {
    const p = provider(async () =>
      jsonResponse(403, {
        error: {
          code: 403,
          status: "PERMISSION_DENIED",
          message: "This API method requires billing to be enabled. Please enable billing on project #123456789",
          details: [{ "@type": "type.googleapis.com/google.rpc.ErrorInfo", reason: "BILLING_DISABLED" }],
        },
      }),
    );
    const err = (await p.search(image, ctx()).catch((e: unknown) => e)) as ProviderError;
    expect(err.code).toBe("AUTH_FAILED");
    expect(err.retryable).toBe(false);
    expect(err.message).toMatch(/Billing is not enabled/);
    expect(err.message).not.toContain("123456789");
  });

  it("rejects malformed responses", async () => {
    const err = (await provider(async () => jsonResponse(200, { unexpected: true })).search(image, ctx()).catch((e: unknown) => e)) as ProviderError;
    expect(err.code).toBe("INVALID_RESPONSE");
  });

  it("surfaces a per-image error when no annotations are present", async () => {
    const p = provider(async () => jsonResponse(200, { responses: [{ error: { code: 3, status: "INVALID_ARGUMENT", message: "Bad image data." } }] }));
    const err = (await p.search(image, ctx()).catch((e: unknown) => e)) as ProviderError;
    expect(err.code).toBe("REQUEST_REJECTED");
  });

  it("returns an empty list when nothing matched", async () => {
    const results = await provider(async () => jsonResponse(200, { responses: [{}] })).search(image, ctx());
    expect(results).toEqual([]);
  });

  it("reports AUTH_FAILED when credentials cannot be loaded", async () => {
    const p = new GoogleVisionProvider({
      enabled: true,
      credentialsFile: undefined,
      maxResults: 10,
      fetch: async () => jsonResponse(200, FIXTURE),
      getAuthHeaders: async () => {
        throw new Error("no creds");
      },
    });
    const err = (await p.search(image, ctx()).catch((e: unknown) => e)) as ProviderError;
    expect(err.code).toBe("AUTH_FAILED");
  });
});
