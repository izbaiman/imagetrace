import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { FetchError } from "./errors";
import { isPublicAddress } from "./ip";
import { RobotsPolicy } from "./robots";
import { SafeFetcher } from "./safe-fetch";

describe("isPublicAddress", () => {
  it.each([
    "127.0.0.1",
    "10.1.2.3",
    "172.16.0.1",
    "192.168.1.1",
    "169.254.169.254",
    "100.64.0.1",
    "0.0.0.0",
    "224.0.0.1",
    "255.255.255.255",
    "::1",
    "::",
    "fe80::1",
    "fd00::1",
    "::ffff:127.0.0.1",
    "::ffff:10.0.0.1",
    "64:ff9b::a00:1",
    "2002:7f00:1::",
    "not-an-ip",
  ])("blocks %s", (ip) => {
    expect(isPublicAddress(ip)).toBe(false);
  });

  it.each(["93.184.215.14", "1.1.1.1", "2606:4700:4700::1111"])("allows %s", (ip) => {
    expect(isPublicAddress(ip)).toBe(true);
  });
});

describe("SafeFetcher.validateUrl", () => {
  const fetcher = new SafeFetcher({ userAgent: "test" });

  it.each([
    ["file:///etc/passwd", "INVALID_URL"],
    ["gopher://example.com/", "INVALID_URL"],
    ["javascript:alert(1)", "INVALID_URL"],
    ["http://user:pass@example.com/", "INVALID_URL"],
    ["http://example.com:8080/", "BLOCKED_PORT"],
    ["http://example.com:22/", "BLOCKED_PORT"],
    ["http://localhost/", "BLOCKED_ADDRESS"],
    ["http://127.0.0.1/", "BLOCKED_ADDRESS"],
    ["http://[::1]/", "BLOCKED_ADDRESS"],
    ["http://169.254.169.254/latest/meta-data/", "BLOCKED_ADDRESS"],
    ["http://10.0.0.1/", "BLOCKED_ADDRESS"],
    ["http://metadata.google.internal/", "BLOCKED_ADDRESS"],
  ])("rejects %s (%s)", (url, reason) => {
    expect(() => fetcher.validateUrl(url)).toThrowError(expect.objectContaining({ reason }));
  });

  it("blocks a hostname that resolves to loopback at connect time (DNS check)", async () => {
    // "localhost." bypasses the name check on purpose; the connection-level lookup must still block it.
    const err = await fetcher.fetch("http://localhost./", { kind: "html", maxBytes: 1000 }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(FetchError);
    expect((err as FetchError).reason).toBe("BLOCKED_ADDRESS");
  });
});

describe("SafeFetcher against a local server", () => {
  let server: Server;
  let base: string;
  // Local test server lives on loopback, so private networks must be allowed here only.
  const fetcher = new SafeFetcher({ userAgent: "ImageTraceBot/test", dangerouslyAllowPrivateNetworks: true, maxRedirects: 2 });

  beforeAll(async () => {
    server = createServer((req, res) => {
      switch (req.url) {
        case "/page":
          res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end(`<p>${req.headers["user-agent"]}</p>`);
          break;
        case "/big":
          res.writeHead(200, { "Content-Type": "text/html" }).end("x".repeat(5000));
          break;
        case "/pdf":
          res.writeHead(200, { "Content-Type": "application/pdf" }).end("%PDF");
          break;
        case "/r1":
          res.writeHead(302, { Location: "/r2" }).end();
          break;
        case "/r2":
          res.writeHead(302, { Location: "/r3" }).end();
          break;
        case "/r3":
          res.writeHead(302, { Location: "/page" }).end();
          break;
        case "/to-bad-port":
          res.writeHead(302, { Location: "http://example.com:6379/" }).end();
          break;
        case "/to-file":
          res.writeHead(302, { Location: "file:///etc/passwd" }).end();
          break;
        case "/robots.txt":
          res.writeHead(200, { "Content-Type": "text/plain" }).end("User-agent: ImageTraceBot\nDisallow: /private\nCrawl-delay: 2\n\nUser-agent: *\nDisallow: /");
          break;
        default:
          res.writeHead(404).end();
      }
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(async () => {
    await fetcher.close();
    await new Promise((r) => server.close(r));
  });

  // The test server uses a random non-default port; allow it by stubbing validateUrl's port rule.
  const localFetch = (path: string, kind: "html" | "text" = "html", maxBytes = 1000) => {
    const orig = fetcher.validateUrl.bind(fetcher);
    fetcher.validateUrl = (raw: string) => {
      const u = new URL(raw);
      if (u.hostname === "127.0.0.1") return u;
      return orig(raw);
    };
    return fetcher.fetch(`${base}${path}`, { kind, maxBytes }).finally(() => {
      fetcher.validateUrl = orig;
    });
  };

  it("sends the bot user agent", async () => {
    const res = await localFetch("/page");
    expect(res.body.toString()).toContain("ImageTraceBot/test");
  });

  it("enforces the size cap", async () => {
    await expect(localFetch("/big")).rejects.toMatchObject({ reason: "TOO_LARGE" });
  });

  it("enforces the content-type allowlist", async () => {
    await expect(localFetch("/pdf")).rejects.toMatchObject({ reason: "UNSUPPORTED_TYPE" });
  });

  it("limits redirect hops", async () => {
    await expect(localFetch("/r1")).rejects.toMatchObject({ reason: "TOO_MANY_REDIRECTS" });
  });

  it("re-validates redirect targets", async () => {
    await expect(localFetch("/to-bad-port")).rejects.toMatchObject({ reason: "BLOCKED_PORT" });
    await expect(localFetch("/to-file")).rejects.toMatchObject({ reason: "INVALID_URL" });
  });

  it("reports HTTP errors with status", async () => {
    await expect(localFetch("/missing")).rejects.toMatchObject({ reason: "HTTP_ERROR", status: 404 });
  });

  it("obeys robots.txt rules and crawl-delay for our token", async () => {
    const orig = fetcher.validateUrl.bind(fetcher);
    fetcher.validateUrl = (raw: string) => new URL(raw);
    try {
      const robots = new RobotsPolicy(fetcher, "ImageTraceBot");
      expect(await robots.isAllowed(`${base}/public/page`)).toBe(true);
      expect(await robots.isAllowed(`${base}/private/page`)).toBe(false);
      expect(await robots.crawlDelayMs(`${base}/`)).toBe(2000);
      const other = new RobotsPolicy(fetcher, "OtherBot");
      expect(await other.isAllowed(`${base}/public/page`)).toBe(false);
    } finally {
      fetcher.validateUrl = orig;
    }
  });
});
