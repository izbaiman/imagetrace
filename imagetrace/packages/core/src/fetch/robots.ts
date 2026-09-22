import robotsParser from "robots-parser";
import { FetchError } from "./errors";
import type { SafeFetcher } from "./safe-fetch";

type Robot = ReturnType<typeof robotsParser>;

interface CacheEntry {
  expires: number;
  /** null = everything allowed (no usable robots.txt); "deny" = everything disallowed. */
  robot: Robot | null | "deny";
}

const ALLOW_TTL_MS = 24 * 60 * 60 * 1000;
const DENY_TTL_MS = 60 * 60 * 1000;
const MAX_ROBOTS_BYTES = 512 * 1024;
const MAX_CACHE = 2_000;
const MAX_CRAWL_DELAY_MS = 10_000;

/**
 * robots.txt policy following RFC 9309:
 * - 2xx: obey the rules for our user-agent token
 * - 4xx (incl. 404): no restrictions
 * - 5xx / unreachable: assume complete disallow (retried after an hour)
 */
export class RobotsPolicy {
  private readonly cache = new Map<string, CacheEntry>();

  constructor(
    private readonly fetcher: SafeFetcher,
    /** Product token matched against User-agent lines, e.g. "ImageTraceBot". */
    private readonly agentToken: string,
  ) {}

  private async load(origin: string, signal?: AbortSignal): Promise<CacheEntry> {
    const cached = this.cache.get(origin);
    if (cached && cached.expires > Date.now()) return cached;

    const robotsUrl = `${origin}/robots.txt`;
    let entry: CacheEntry;
    try {
      const res = await this.fetcher.fetch(robotsUrl, { kind: "text", maxBytes: MAX_ROBOTS_BYTES, timeoutMs: 10_000, ...(signal ? { signal } : {}) });
      entry = { expires: Date.now() + ALLOW_TTL_MS, robot: robotsParser(robotsUrl, res.body.toString("utf8")) };
    } catch (err) {
      const status = err instanceof FetchError ? err.status : undefined;
      if (err instanceof FetchError && (err.reason === "UNSUPPORTED_TYPE" || (status !== undefined && status >= 400 && status < 500))) {
        entry = { expires: Date.now() + ALLOW_TTL_MS, robot: null };
      } else if (err instanceof FetchError && (err.reason === "BLOCKED_ADDRESS" || err.reason === "INVALID_URL" || err.reason === "BLOCKED_PORT")) {
        throw err;
      } else {
        entry = { expires: Date.now() + DENY_TTL_MS, robot: "deny" };
      }
    }
    if (this.cache.size >= MAX_CACHE) this.cache.delete(this.cache.keys().next().value!);
    this.cache.set(origin, entry);
    return entry;
  }

  async isAllowed(url: string, signal?: AbortSignal): Promise<boolean> {
    const entry = await this.load(new URL(url).origin, signal);
    if (entry.robot === "deny") return false;
    if (entry.robot === null) return true;
    return entry.robot.isAllowed(url, this.agentToken) !== false;
  }

  /** Crawl-delay for our agent in ms (capped), or undefined when none is set. */
  async crawlDelayMs(url: string, signal?: AbortSignal): Promise<number | undefined> {
    const entry = await this.load(new URL(url).origin, signal);
    if (entry.robot === null || entry.robot === "deny") return undefined;
    const seconds = entry.robot.getCrawlDelay(this.agentToken);
    return seconds === undefined ? undefined : Math.min(seconds * 1000, MAX_CRAWL_DELAY_MS);
  }
}
