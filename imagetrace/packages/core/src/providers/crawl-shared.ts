import type { ImageHit } from "../crawl";
import { colorSignature, type ReferenceImage } from "../imaging";
import type { ImageInput, ReverseImageResult } from "./types";

export async function referenceFrom(image: ImageInput): Promise<ReferenceImage> {
  return {
    sha256: image.sha256,
    dHash: image.dHash,
    pHash: image.pHash,
    width: image.width,
    height: image.height,
    colorSignature: await colorSignature(image.bytes),
  };
}

/** A verified local hash match -> raw provider result. */
export function hitToResult(source: string, kind: string, hit: ImageHit, extra: Record<string, unknown> = {}): ReverseImageResult {
  const c = hit.comparison;
  return {
    source,
    pageUrl: hit.pageUrl,
    imageUrl: hit.image.url,
    title: hit.pageTitle,
    providerMatchKind: kind,
    matchTypeHint: c.matchType,
    providerScore: c.pHashDistance,
    providerScoreKind: "local-phash-hamming-64 (0 = identical, lower is closer)",
    extraBasis: [c.basis],
    rawProviderData: {
      ...extra,
      imageSource: hit.image.source,
      altText: hit.image.alt,
      candidateWidth: c.width,
      candidateHeight: c.height,
      pHashDistance: c.pHashDistance,
      dHashDistance: c.dHashDistance,
    },
  };
}
