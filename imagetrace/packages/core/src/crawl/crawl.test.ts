import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { createLogger } from "@imagetrace/config/logger";
import sharp from "sharp";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { HostRateLimiter, RobotsPolicy, SafeFetcher } from "../fetch";
import { processUpload } from "../imaging";
import { LinkImportProvider, SiteCrawlerProvider, type ImageInput } from "../providers";
import { ImageCrawler } from "./crawler";
import { parsePage } from "./parse-page";

const log = createLogger("test", "silent");

async function makePhoto(width: number, height: number): Promise<Buffer> {
  const raw = Buffer.alloc(width * height * 3);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 3;
      const inSquare = x > width * 0.2 && x < width * 0.55 && y > height * 0.25 && y < height * 0.7;
      const v = inSquare ? 30 : Math.round(((x / width) * 0.7 + (y / height) * 0.3) * 255);
      raw[i] = v;
      raw[i + 1] = (v * 2) % 256;
      raw[i + 2] = 255 - v;
    }
  }
  return sharp(raw, { raw: { width, height, channels: 3 } }).jpeg({ quality: 90 }).toBuffer();
}

describe("parsePage", () => {
  it("extracts images from img/srcset/og and same-page links, ignoring unsafe URLs", () => {
    const html = `<!doctype html><html><head><title> My  Page </title>
      <meta property="og:image" content="/og.jpg">
      <link rel="canonical" href="https://site.example/page"></head><body>
      <img src="a.jpg" alt="Alt A"><img src="data:image/png;base64,xx"><img src="icon.svg">
      <img srcset="s.jpg 320w, l.jpg 1200w" alt="responsive">
      <img data-src="lazy.jpg">
      <a href="/next">next</a><a href="javascript:alert(1)">x</a><a href="/doc.pdf">pdf</a>
      <a href="/skip" rel="nofollow">skip</a></body></html>`;
    const page = parsePage(html, "https://site.example/dir/page", "ImageTraceBot");
    expect(page.title).toBe("My Page");
    expect(page.canonicalUrl).toBe("https://site.example/page");
    expect(page.images.map((i) => i.url)).toEqual([
      "https://site.example/og.jpg",
      "https://site.example/dir/a.jpg",
      "https://site.example/dir/l.jpg",
      "https://site.example/dir/lazy.jpg",
    ]);
    expect(page.images[1]?.alt).toBe("Alt A");
    expect(page.links).toEqual(["https://site.example/next"]);
  });

  it("honors meta robots nofollow", () => {
    const page = parsePage(`<meta name="robots" content="noindex, nofollow"><a href="/x">x</a>`, "https://s.example/", "ImageTraceBot");
    expect(page.noFollow).toBe(true);
    expect(page.links).toEqual([]);
  });
});

describe("crawler providers against a local site", () => {
  let server: Server;
  let base: string;
  let input: ImageInput;
  let crawler: ImageCrawler;
  let fetcher: SafeFetcher;

  beforeAll(async () => {
    const original = await makePhoto(1200, 800);
    const processed = await processUpload(original);
    input = {
      bytes: processed.normalized.bytes,
      mimeType: "image/jpeg",
      width: processed.master.width,
      height: processed.master.height,
      sha256: processed.sha256,
      dHash: processed.dHash,
      pHash: processed.pHash,
    };
    const resized = await sharp(original).resize(840, 560).jpeg({ quality: 80 }).toBuffer();
    const brighter = await sharp(original).modulate({ brightness: 1.25, saturation: 0.6 }).jpeg().toBuffer();
    const unrelated = await sharp(await makePhoto(1200, 800)).flop().negate().toBuffer();

    server = createServer((req, res) => {
      const html = (body: string) => res.writeHead(200, { "Content-Type": "text/html" }).end(body);
      const jpg = (b: Buffer) => res.writeHead(200, { "Content-Type": "image/jpeg" }).end(b);
      switch (req.url) {
        case "/robots.txt":
          return res.writeHead(200, { "Content-Type": "text/plain" }).end("User-agent: *\nDisallow: /secret\n");
        case "/":
          return html(`<title>Home</title><img src="/img/unrelated.jpg"><a href="/post">post</a><a href="/secret">s</a>`);
        case "/post":
          return html(`<title>A post</title><img src="/img/resized.jpg" alt="copied photo"><img src="/img/brighter.jpg"><a href="/deep">d</a>`);
        case "/secret":
          return html(`<img src="/img/original.jpg">`);
        case "/img/original.jpg":
          return jpg(original);
        case "/img/resized.jpg":
          return jpg(resized);
        case "/img/brighter.jpg":
          return jpg(brighter);
        case "/img/unrelated.jpg":
          return jpg(unrelated);
        default:
          return res.writeHead(404).end();
      }
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

    fetcher = new SafeFetcher({ userAgent: "ImageTraceBot/test", dangerouslyAllowPrivateNetworks: true });
    fetcher.validateUrl = (raw: string) => new URL(raw); // test server uses a random port
    crawler = new ImageCrawler({ fetcher, robots: new RobotsPolicy(fetcher, "ImageTraceBot"), limiter: new HostRateLimiter(0), botToken: "ImageTraceBot" });
  });

  afterAll(async () => {
    await fetcher.close();
    await new Promise((r) => server.close(r));
  });

  const ctx = (params: unknown) => ({ signal: AbortSignal.timeout(20_000), logger: log, params });

  it("site crawler finds resized and modified copies, skips unrelated images and robots-disallowed pages", async () => {
    const provider = new SiteCrawlerProvider(crawler, true);
    const results = await provider.search(input, ctx({ sites: [base] }));
    const byImage = Object.fromEntries(results.map((r) => [new URL(r.imageUrl!).pathname, r]));

    expect(byImage["/img/resized.jpg"]).toMatchObject({ matchTypeHint: "RESIZED", title: "A post" });
    expect(byImage["/img/resized.jpg"]?.rawProviderData.altText).toBe("copied photo");
    expect(byImage["/img/brighter.jpg"]?.matchTypeHint).toBe("MODIFIED");
    expect(byImage["/img/unrelated.jpg"]).toBeUndefined();
    expect(byImage["/img/original.jpg"]).toBeUndefined(); // only linked from /secret (robots-disallowed)
  });

  it("link import reports verified and not-found links", async () => {
    const provider = new LinkImportProvider(crawler, true);
    const results = await provider.search(input, ctx({ urls: [`${base}/post`, `${base}/`, `${base}/secret`] }));
    const kinds = results.map((r) => `${new URL(r.pageUrl!).pathname}:${r.providerMatchKind}`);
    expect(kinds).toContain("/post:import:verified");
    expect(kinds).toContain("/:import:image-not-found");
    expect(kinds).toContain("/secret:import:not-checked:ROBOTS_DISALLOWED");
  });

  it("site crawler validates parameters", () => {
    const provider = new SiteCrawlerProvider(crawler, true);
    expect(() => provider.parseParams({ sites: [] })).toThrow();
    expect(() => provider.parseParams({ sites: ["ftp://x.example"] })).toThrow();
    expect(provider.parseParams({ sites: ["example.com/path#x"] })).toEqual({ sites: ["https://example.com/path"] });
  });
});
