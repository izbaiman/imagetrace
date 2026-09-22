import { lookup as dnsLookup, type LookupAddress, type LookupOptions } from "node:dns";
import { isIP } from "node:net";
import { Agent, fetch as undiciFetch } from "undici";
import { FetchError } from "./errors";
import { isPublicAddress } from "./ip";

export type ContentKind = "html" | "image" | "text";

const ACCEPT_HEADER: Record<ContentKind, string> = {
  html: "text/html,application/xhtml+xml;q=0.9",
  image: "image/avif,image/webp,image/png,image/jpeg,image/gif;q=0.9",
  text: "text/plain",
};

function contentTypeAllowed(kind: ContentKind, contentType: string): boolean {
  const type = contentType.split(";")[0]!.trim().toLowerCase();
  switch (kind) {
    case "html":
      return type === "text/html" || type === "application/xhtml+xml";
    case "image":
      // SVG is excluded: it is a document format and cannot be perceptually hashed.
      return type.startsWith("image/") && type !== "image/svg+xml";
    case "text":
      return type === "text/plain" || type === "";
  }
}

export interface SafeFetchOptions {
  kind: ContentKind;
  maxBytes: number;
  timeoutMs?: number;
  signal?: AbortSignal;
}

export interface SafeFetchResult {
  /** URL after redirects. */
  url: string;
  status: number;
  contentType: string;
  body: Buffer;
}

export interface SafeFetcherConfig {
  userAgent: string;
  maxRedirects?: number;
  /**
   * TESTS ONLY: allow loopback/private targets so tests can use a local server.
   * Never wire this to configuration or environment variables.
   */
  dangerouslyAllowPrivateNetworks?: boolean;
}

/**
 * Outbound HTTP for untrusted URLs (provider results, user-submitted links, crawled links).
 *
 * SSRF defenses:
 * - http/https only, default ports only, no embedded credentials
 * - every DNS answer is checked and the socket connects only to a validated address
 *   (validation happens inside the connection's own lookup, so DNS rebinding cannot swap it)
 * - IP-literal hosts are validated directly (the OS skips lookup for them)
 * - redirects are followed manually, each hop re-validated, with a hop limit
 * - total timeout, header/body timeouts, and a hard response-size cap
 * - no cookies or credentials are ever sent
 */
export class SafeFetcher {
  private readonly agent: Agent;
  private readonly maxRedirects: number;
  private readonly allowPrivate: boolean;

  constructor(private readonly config: SafeFetcherConfig) {
    this.maxRedirects = config.maxRedirects ?? 3;
    this.allowPrivate = config.dangerouslyAllowPrivateNetworks === true;
    const allowPrivate = this.allowPrivate;

    const safeLookup = (
      hostname: string,
      options: LookupOptions,
      callback: (err: NodeJS.ErrnoException | null, address: string | LookupAddress[], family?: number) => void,
    ) => {
      dnsLookup(hostname, { ...options, all: true }, (err, addresses) => {
        if (err) return callback(err, "");
        const list = addresses as LookupAddress[];
        const bad = list.find((a) => !allowPrivate && !isPublicAddress(a.address));
        if (list.length === 0 || bad) {
          const blockedErr: NodeJS.ErrnoException = new Error(`Blocked non-public address for ${hostname}`);
          blockedErr.code = "EBLOCKEDADDRESS";
          return callback(blockedErr, "");
        }
        if (options.all) return callback(null, list);
        return callback(null, list[0]!.address, list[0]!.family);
      });
    };

    this.agent = new Agent({
      connect: { timeout: 5_000, lookup: safeLookup },
      headersTimeout: 10_000,
      bodyTimeout: 10_000,
    });
  }

  /** Throws FetchError if the URL may not be requested at all (before any network I/O). */
  validateUrl(raw: string): URL {
    let url: URL;
    try {
      url = new URL(raw);
    } catch {
      throw new FetchError("INVALID_URL", "Not a valid URL.");
    }
    if (url.protocol !== "http:" && url.protocol !== "https:") {
      throw new FetchError("INVALID_URL", "Only http and https URLs are allowed.");
    }
    if (url.username || url.password) {
      throw new FetchError("INVALID_URL", "URLs with credentials are not allowed.");
    }
    if (url.port !== "" && url.port !== "80" && url.port !== "443") {
      throw new FetchError("BLOCKED_PORT", "Only default web ports are allowed.");
    }
    const host = url.hostname.replace(/^\[|\]$/g, "");
    if (!host || host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") || host.endsWith(".internal")) {
      if (!this.allowPrivate) throw new FetchError("BLOCKED_ADDRESS", "Local hostnames are not allowed.");
    }
    if (isIP(host) && !this.allowPrivate && !isPublicAddress(host)) {
      throw new FetchError("BLOCKED_ADDRESS", "Non-public IP addresses are not allowed.");
    }
    return url;
  }

  async fetch(rawUrl: string, options: SafeFetchOptions): Promise<SafeFetchResult> {
    const timeout = AbortSignal.timeout(options.timeoutMs ?? 15_000);
    const signal = options.signal ? AbortSignal.any([options.signal, timeout]) : timeout;
    let current = this.validateUrl(rawUrl);

    for (let hop = 0; ; hop++) {
      let response: Awaited<ReturnType<typeof undiciFetch>>;
      try {
        response = await undiciFetch(current, {
          method: "GET",
          redirect: "manual",
          dispatcher: this.agent,
          signal,
          headers: { "User-Agent": this.config.userAgent, Accept: ACCEPT_HEADER[options.kind] },
        });
      } catch (err) {
        throw this.classifyNetworkError(err);
      }

      if (response.status >= 300 && response.status < 400 && response.headers.get("location")) {
        await response.body?.cancel().catch(() => undefined);
        if (hop >= this.maxRedirects) throw new FetchError("TOO_MANY_REDIRECTS", "Too many redirects.");
        current = this.validateUrl(new URL(response.headers.get("location")!, current).toString());
        continue;
      }

      if (!response.ok) {
        await response.body?.cancel().catch(() => undefined);
        throw new FetchError("HTTP_ERROR", `HTTP ${response.status}`, response.status);
      }
      const contentType = response.headers.get("content-type") ?? "";
      if (!contentTypeAllowed(options.kind, contentType)) {
        await response.body?.cancel().catch(() => undefined);
        throw new FetchError("UNSUPPORTED_TYPE", `Unexpected content type: ${contentType.slice(0, 80)}`);
      }
      // Cast: undici's stream type differs from the DOM lib's when compiled inside the web app.
      const stream = response.body as ReadableStream<Uint8Array> | null;
      const body = await readBodyCapped(stream, response.headers.get("content-length"), options.maxBytes).catch(
        (err: unknown) => {
          throw err instanceof FetchError ? err : this.classifyNetworkError(err);
        },
      );
      return { url: current.toString(), status: response.status, contentType, body };
    }
  }

  private classifyNetworkError(err: unknown): FetchError {
    const e = err as { name?: string; code?: string; cause?: { code?: string; name?: string } };
    const code = e.cause?.code ?? e.code;
    if (e.name === "TimeoutError" || e.name === "AbortError" || e.cause?.name === "TimeoutError") {
      return new FetchError("TIMEOUT", "The request timed out.", undefined, { cause: err });
    }
    if (code === "EBLOCKEDADDRESS") {
      return new FetchError("BLOCKED_ADDRESS", "The host resolves to a non-public address.", undefined, { cause: err });
    }
    if (code === "UND_ERR_HEADERS_TIMEOUT" || code === "UND_ERR_BODY_TIMEOUT" || code === "UND_ERR_CONNECT_TIMEOUT") {
      return new FetchError("TIMEOUT", "The request timed out.", undefined, { cause: err });
    }
    return new FetchError("NETWORK", "The site could not be reached.", undefined, { cause: err });
  }

  async close(): Promise<void> {
    await this.agent.close();
  }
}

async function readBodyCapped(
  body: ReadableStream<Uint8Array> | null,
  declaredLength: string | null,
  maxBytes: number,
): Promise<Buffer> {
  const declared = Number(declaredLength);
  if (declaredLength && Number.isFinite(declared) && declared > maxBytes) {
    await body?.cancel().catch(() => undefined);
    throw new FetchError("TOO_LARGE", "The response is too large.");
  }
  if (!body) return Buffer.alloc(0);
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    // Counts decompressed bytes, so compression bombs are capped too.
    if (total > maxBytes) {
      await reader.cancel().catch(() => undefined);
      throw new FetchError("TOO_LARGE", "The response is too large.");
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks);
}
