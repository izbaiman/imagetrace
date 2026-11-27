import type { Logger } from "@imagetrace/config/logger";
import { FetchError, type HostRateLimiter, type RobotsPolicy, type SafeFetcher } from "../fetch";
import { type Comparison, compareToReference, type ReferenceImage } from "../imaging";
import { normalizeUrl } from "../urls";
import { type PageImage, parsePage } from "./parse-page";

export interface CrawlLimits {
  maxPagesPerSite: number;
  maxImagesPerSite: number;
  maxImagesPerPage: number;
  maxDepth: number;
  htmlMaxBytes: number;
  imageMaxBytes: number;
}

export const DEFAULT_CRAWL_LIMITS: CrawlLimits = {
  maxPagesPerSite: 20,
  maxImagesPerSite: 150,
  maxImagesPerPage: 40,
  maxDepth: 2,
  htmlMaxBytes: 2 * 1024 * 1024,
  imageMaxBytes: 8 * 1024 * 1024,
};

export interface CrawlerDeps {
  fetcher: SafeFetcher;
  robots: RobotsPolicy;
  limiter: HostRateLimiter;
  botToken: string;
}

export interface ImageHit {
  pageUrl: string;
  pageTitle: string | null;
  image: PageImage;
  comparison: Comparison;
}

export type PageOutcome =
  | { status: "checked"; pageUrl: string; title: string | null; hits: ImageHit[]; imagesChecked: number; links: string[] }
  | { status: "skipped"; pageUrl: string; reason: "ROBOTS_DISALLOWED" | FetchError["reason"] };

interface RunState {
  /** Per-run cache: the same image often appears on many pages. */
  imageResults: Map<string, Comparison | null>;
  imagesChecked: number;
}

/**
 * Polite crawler that looks for the reference image on pages. It fetches only through
 * SafeFetcher, obeys robots.txt (pages and images) and crawl-delay, and rate-limits per host.
 */
export class ImageCrawler {
  constructor(
    private readonly deps: CrawlerDeps,
    private readonly limits: CrawlLimits = DEFAULT_CRAWL_LIMITS,
  ) {}

  newRunState(): RunState {
    return { imageResults: new Map(), imagesChecked: 0 };
  }

  /** Fetches an HTML page politely (robots.txt, crawl-delay, per-host rate limit). Throws FetchError. */
  async fetchPage(url: string, signal: AbortSignal): Promise<{ html: string; finalUrl: string }> {
    const res = await this.politeFetch(url, "html", signal);
    return { html: res.body.toString("utf8"), finalUrl: res.url };
  }

  /** Fetches an image politely. Throws FetchError. */
  async fetchImage(url: string, signal: AbortSignal): Promise<Buffer> {
    return (await this.politeFetch(url, "image", signal)).body;
  }

  private async politeFetch(url: string, kind: "html" | "image", signal: AbortSignal) {
    if (!(await this.deps.robots.isAllowed(url, signal))) {
      throw new FetchError("ROBOTS_DISALLOWED", "Disallowed by robots.txt");
    }
    const delay = await this.deps.robots.crawlDelayMs(url, signal);
    await this.deps.limiter.wait(new URL(url).host, delay, signal);
    return this.deps.fetcher.fetch(url, {
      kind,
      maxBytes: kind === "html" ? this.limits.htmlMaxBytes : this.limits.imageMaxBytes,
      signal,
    });
  }

  private async checkImage(url: string, reference: ReferenceImage, state: RunState, signal: AbortSignal, log: Logger) {
    if (state.imageResults.has(url)) return state.imageResults.get(url) ?? null;
    if (state.imagesChecked >= this.limits.maxImagesPerSite) return null;
    state.imagesChecked++;
    let result: Comparison | null = null;
    try {
      const res = await this.politeFetch(url, "image", signal);
      result = await compareToReference(res.body, reference);
    } catch (err) {
      if (signal.aborted) throw err;
      log.debug({ url, reason: err instanceof FetchError ? err.reason : "error" }, "crawler: image skipped");
    }
    state.imageResults.set(url, result);
    return result;
  }

  /** Fetches one page and compares every image on it to the reference. */
  async checkPage(pageUrl: string, reference: ReferenceImage, state: RunState, signal: AbortSignal, log: Logger): Promise<PageOutcome> {
    let html: string;
    let finalUrl: string;
    try {
      const res = await this.politeFetch(pageUrl, "html", signal);
      html = res.body.toString("utf8");
      finalUrl = res.url;
    } catch (err) {
      if (signal.aborted) throw err;
      const reason = err instanceof FetchError ? err.reason : "NETWORK";
      log.info({ pageUrl, reason }, "crawler: page skipped");
      return { status: "skipped", pageUrl, reason };
    }

    const page = parsePage(html, finalUrl, this.deps.botToken);
    const hits: ImageHit[] = [];
    for (const image of page.images.slice(0, this.limits.maxImagesPerPage)) {
      const comparison = await this.checkImage(image.url, reference, state, signal, log);
      if (comparison?.isMatch) hits.push({ pageUrl: finalUrl, pageTitle: page.title, image, comparison });
    }
    return { status: "checked", pageUrl: finalUrl, title: page.title, hits, imagesChecked: state.imagesChecked, links: page.links };
  }

  /** Breadth-first crawl of one site starting at `seed`, staying on the seed's host. */
  async crawlSite(seed: string, reference: ReferenceImage, signal: AbortSignal, log: Logger): Promise<{ hits: ImageHit[]; pagesChecked: number; seedOutcome: PageOutcome }> {
    const start = normalizeUrl(seed);
    if (!start) throw new FetchError("INVALID_URL", "Not a valid URL.");
    const host = new URL(start).hostname.replace(/^www\./, "");
    const sameSite = (u: string) => new URL(u).hostname.replace(/^www\./, "") === host;

    const state = this.newRunState();
    const visited = new Set<string>([start]);
    const queue: { url: string; depth: number }[] = [{ url: start, depth: 0 }];
    const hits: ImageHit[] = [];
    let pagesChecked = 0;
    let seedOutcome: PageOutcome | undefined;

    while (queue.length > 0 && pagesChecked < this.limits.maxPagesPerSite) {
      signal.throwIfAborted();
      const { url, depth } = queue.shift()!;
      const outcome = await this.checkPage(url, reference, state, signal, log);
      seedOutcome ??= outcome;
      pagesChecked++;
      if (outcome.status !== "checked") continue;
      hits.push(...outcome.hits);
      if (depth >= this.limits.maxDepth) continue;
      for (const link of outcome.links) {
        if (!visited.has(link) && sameSite(link)) {
          visited.add(link);
          queue.push({ url: link, depth: depth + 1 });
        }
      }
    }
    log.info({ seed: start, pagesChecked, imagesChecked: state.imagesChecked, hits: hits.length }, "crawler: site done");
    return { hits, pagesChecked, seedOutcome: seedOutcome! };
  }
}
