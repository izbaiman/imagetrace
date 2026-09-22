import { htmlFragmentToText } from "../../text";
import type { ReverseImageResult } from "../types";
import type { WebDetection } from "./schema";

export const GOOGLE_VISION_KEY = "google-vision";
const MAX_RESULTS = 300;

/**
 * Converts a Web Detection response into raw results.
 *
 * Match-type hints are deliberately conservative: Google documents "full" matches as possibly
 * including resized copies and "partial" matches as sharing key-point features, so neither maps
 * to a single MatchType. Those stay null until local hash comparison classifies them.
 * Google's score fields are documented as deprecated and are not used.
 */
export function mapWebDetection(web: WebDetection): ReverseImageResult[] {
  const results: ReverseImageResult[] = [];
  const imagesOnPages = new Set<string>();

  const base = (partial: Omit<ReverseImageResult, "source" | "providerScore" | "providerScoreKind">): ReverseImageResult => ({
    source: GOOGLE_VISION_KEY,
    providerScore: null,
    providerScoreKind: null,
    ...partial,
  });

  for (const page of web.pagesWithMatchingImages ?? []) {
    if (!page.url) continue;
    const title = htmlFragmentToText(page.pageTitle);
    const images = [
      ...(page.fullMatchingImages ?? []).map((i) => ({ url: i.url, kind: "page.fullMatchingImages" })),
      ...(page.partialMatchingImages ?? []).map((i) => ({ url: i.url, kind: "page.partialMatchingImages" })),
    ].filter((i): i is { url: string; kind: string } => Boolean(i.url));

    if (images.length === 0) {
      results.push(
        base({
          pageUrl: page.url,
          imageUrl: null,
          title,
          providerMatchKind: "pagesWithMatchingImages",
          matchTypeHint: null,
          rawProviderData: { page: { url: page.url, pageTitle: page.pageTitle ?? null } },
        }),
      );
      continue;
    }
    for (const img of images) {
      imagesOnPages.add(img.url);
      results.push(
        base({
          pageUrl: page.url,
          imageUrl: img.url,
          title,
          providerMatchKind: img.kind,
          matchTypeHint: null,
          rawProviderData: { page: { url: page.url, pageTitle: page.pageTitle ?? null }, image: img.url },
        }),
      );
    }
  }

  // Matching images Google could not attach to a page: the hosting page is unknown.
  const standalone: [WebDetection["fullMatchingImages"], string][] = [
    [web.fullMatchingImages, "fullMatchingImages"],
    [web.partialMatchingImages, "partialMatchingImages"],
  ];
  for (const [list, kind] of standalone) {
    for (const img of list ?? []) {
      if (!img.url || imagesOnPages.has(img.url)) continue;
      imagesOnPages.add(img.url);
      results.push(
        base({ pageUrl: null, imageUrl: img.url, title: null, providerMatchKind: kind, matchTypeHint: null, rawProviderData: { image: img.url } }),
      );
    }
  }

  // Visually similar images are, by definition, not copies of the query image.
  for (const img of web.visuallySimilarImages ?? []) {
    if (!img.url || imagesOnPages.has(img.url)) continue;
    results.push(
      base({
        pageUrl: null,
        imageUrl: img.url,
        title: null,
        providerMatchKind: "visuallySimilarImages",
        matchTypeHint: "SIMILAR",
        rawProviderData: { image: img.url },
      }),
    );
  }

  return results.slice(0, MAX_RESULTS);
}
