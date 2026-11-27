import { z } from "zod";
import type { ImageCrawler } from "../crawl";
import { normalizeUrl } from "../urls";
import { hitToResult, referenceFrom } from "./crawl-shared";
import { ProviderError } from "./errors";
import type { ImageInput, ProviderContext, ProviderInfo, ReverseImageProvider, ReverseImageResult } from "./types";

export const SITE_CRAWLER_KEY = "site-crawler";

/** Plain-language reasons shown to the user (their own input, so safe to echo). */
const SKIP_REASONS: Record<string, string> = {
  ROBOTS_DISALLOWED: "its robots.txt does not allow automated access",
  BLOCKED_ADDRESS: "not a public website",
  BLOCKED_PORT: "non-standard port",
  INVALID_URL: "invalid address",
  TIMEOUT: "did not respond in time",
  HTTP_ERROR: "returned an error page",
  UNSUPPORTED_TYPE: "not a web page",
  TOO_LARGE: "page too large",
  TOO_MANY_REDIRECTS: "too many redirects",
  NETWORK: "unreachable from this server",
};
export const MAX_WATCHED_SITES = 5;

export const siteCrawlerParamsSchema = z.object({
  sites: z
    .array(
      z
        .string()
        .trim()
        .max(2048)
        // Bare domains get https://; any other explicit scheme is rejected by normalizeUrl below.
        .transform((s) => (/^[a-z][a-z0-9+.-]*:/i.test(s) ? s : `https://${s}`))
        .refine((s) => normalizeUrl(s) !== null, "must be a valid http(s) website address"),
    )
    .min(1, "enter at least one website")
    .max(MAX_WATCHED_SITES, `at most ${MAX_WATCHED_SITES} websites`)
    .transform((list) => [...new Set(list.map((s) => normalizeUrl(s)!))]),
});
export type SiteCrawlerParams = z.infer<typeof siteCrawlerParamsSchema>;

/**
 * Crawls websites the user lists and compares every image found to the user's image locally.
 * The user's image never leaves this server; we download the sites' public images instead.
 */
export class SiteCrawlerProvider implements ReverseImageProvider {
  readonly info: ProviderInfo = {
    key: SITE_CRAWLER_KEY,
    displayName: "Watched websites (crawler)",
    sendsImageExternally: false,
    privacyNote:
      "Your image never leaves this server. ImageTrace visits the websites you list as \"ImageTraceBot\", obeys their robots.txt, " +
      "limits its request rate, and compares their public images to yours locally. Those websites will see requests from this server. " +
      "Only pages reachable by links from the address you enter are checked (up to 20 pages per site).",
    docsUrl: "/bot",
    requiredEnv: [],
    isMock: false,
    selectable: true,
    timeoutMs: 10 * 60_000,
  };

  constructor(
    private readonly crawler: ImageCrawler,
    private readonly enabled: boolean,
  ) {}

  isConfigured(): boolean {
    return this.enabled;
  }

  parseParams(raw: unknown): SiteCrawlerParams {
    return siteCrawlerParamsSchema.parse(raw);
  }

  async search(image: ImageInput, ctx: ProviderContext): Promise<ReverseImageResult[]> {
    const { sites } = this.parseParams(ctx.params);
    const reference = await referenceFrom(image);
    const results: ReverseImageResult[] = [];
    const unreachable: string[] = [];

    for (const site of sites) {
      const { hits, seedOutcome } = await this.crawler.crawlSite(site, reference, ctx.signal, ctx.logger);
      if (seedOutcome.status === "skipped") {
        unreachable.push(`${new URL(site).hostname} (${SKIP_REASONS[seedOutcome.reason] ?? seedOutcome.reason})`);
      }
      for (const hit of hits) results.push(hitToResult(this.info.key, "crawl:hash-match", hit, { seed: site }));
    }

    if (unreachable.length === sites.length) {
      ctx.logger.warn({ unreachable }, "site-crawler: no site could be checked");
      throw new ProviderError(this.info.key, "REQUEST_REJECTED", `No website could be checked: ${unreachable.join("; ")}.`);
    }
    return results;
  }
}
