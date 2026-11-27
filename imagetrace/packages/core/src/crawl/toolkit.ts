import { HostRateLimiter, RobotsPolicy, SafeFetcher } from "../fetch";
import { type CrawlLimits, DEFAULT_CRAWL_LIMITS, ImageCrawler } from "./crawler";

export const BOT_TOKEN = "ImageTraceBot";

export function botUserAgent(appUrl: string): string {
  return `${BOT_TOKEN}/0.1 (+${new URL("/bot", appUrl).toString()})`;
}

/**
 * One fetcher + robots cache + rate limiter per process, shared by every component that
 * touches the web, so per-host politeness limits hold across providers and match processing.
 */
export interface WebToolkit {
  fetcher: SafeFetcher;
  robots: RobotsPolicy;
  limiter: HostRateLimiter;
  crawler: ImageCrawler;
}

export function createWebToolkit(
  opts: { appUrl: string; limits?: Partial<CrawlLimits>; fetcher?: SafeFetcher },
): WebToolkit {
  const fetcher = opts.fetcher ?? new SafeFetcher({ userAgent: botUserAgent(opts.appUrl) });
  const robots = new RobotsPolicy(fetcher, BOT_TOKEN);
  const limiter = new HostRateLimiter(1_000);
  const crawler = new ImageCrawler({ fetcher, robots, limiter, botToken: BOT_TOKEN }, { ...DEFAULT_CRAWL_LIMITS, ...opts.limits });
  return { fetcher, robots, limiter, crawler };
}
