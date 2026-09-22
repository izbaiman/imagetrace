import { z } from "zod";
import type { ImageCrawler } from "../crawl";
import { normalizeUrl } from "../urls";
import { hitToResult, referenceFrom } from "./crawl-shared";
import type { ImageInput, ProviderContext, ProviderInfo, ReverseImageProvider, ReverseImageResult } from "./types";

export const LINK_IMPORT_KEY = "link-import";
export const MAX_IMPORT_URLS_PER_REQUEST = 50;
export const MAX_IMPORT_URLS_PER_SEARCH = 200;

export const importUrlsSchema = z
  .array(
    z
      .string()
      .trim()
      .max(2048)
      .refine((s) => normalizeUrl(s) !== null, "must be a valid http(s) URL"),
  )
  .min(1)
  .transform((list) => [...new Set(list.map((s) => normalizeUrl(s)!))]);

export const linkImportParamsSchema = z.object({
  urls: importUrlsSchema.pipe(z.array(z.string()).max(MAX_IMPORT_URLS_PER_SEARCH)),
});

/**
 * Verifies links the user found themselves (e.g. via Google Lens in their own browser):
 * each page is fetched and its images are compared to the user's image. Every submitted
 * link is reported, with whether the image was actually found there.
 */
export class LinkImportProvider implements ReverseImageProvider {
  readonly info: ProviderInfo = {
    key: LINK_IMPORT_KEY,
    displayName: "Links you added (verified)",
    sendsImageExternally: false,
    privacyNote:
      "ImageTrace visits only the links you paste, obeying robots.txt, and checks locally whether your image appears on each page. " +
      "Your image is not sent anywhere by ImageTrace.",
    docsUrl: "/bot",
    requiredEnv: [],
    isMock: false,
    selectable: false,
    timeoutMs: 10 * 60_000,
  };

  constructor(
    private readonly crawler: ImageCrawler,
    private readonly enabled: boolean,
  ) {}

  isConfigured(): boolean {
    return this.enabled;
  }

  parseParams(raw: unknown) {
    return linkImportParamsSchema.parse(raw);
  }

  async search(image: ImageInput, ctx: ProviderContext): Promise<ReverseImageResult[]> {
    const { urls } = this.parseParams(ctx.params);
    const reference = await referenceFrom(image);
    const results: ReverseImageResult[] = [];

    for (const url of urls) {
      // Fresh state per page: each link is judged on its own.
      const outcome = await this.crawler.checkPage(url, reference, this.crawler.newRunState(), ctx.signal, ctx.logger);
      if (outcome.status === "checked" && outcome.hits.length > 0) {
        for (const hit of outcome.hits) {
          results.push(hitToResult(this.info.key, "import:verified", hit, { submittedUrl: url }));
        }
        continue;
      }
      const kind = outcome.status === "checked" ? "import:image-not-found" : `import:not-checked:${outcome.reason}`;
      results.push({
        source: this.info.key,
        pageUrl: url,
        imageUrl: null,
        title: outcome.status === "checked" ? outcome.title : null,
        providerMatchKind: kind,
        matchTypeHint: null,
        providerScore: null,
        providerScoreKind: null,
        rawProviderData: { submittedUrl: url, ...(outcome.status === "checked" ? { imagesChecked: outcome.imagesChecked } : { reason: outcome.reason }) },
      });
    }
    return results;
  }
}
