import { createHash } from "node:crypto";
import type { MatchType } from "@imagetrace/shared";
import sharp from "sharp";
import { dHash, hammingDistance, pHash } from "./hash";
import { MAX_INPUT_PIXELS } from "./limits";

export interface ReferenceImage {
  sha256: string;
  dHash: string;
  pHash: string;
  width: number;
  height: number;
  /** From colorSignature(); lets filters/color changes be told apart from plain copies. */
  colorSignature?: Uint8Array;
}

const SIGNATURE_EDGE = 16;
/** Mean absolute RGB difference (0-255) above which a hash match counts as MODIFIED. */
const COLOR_MAD_MAX = 8;

/**
 * Tiny RGB thumbnail. Perceptual hashes deliberately ignore color and brightness,
 * so this is what detects filters, tints and exposure changes.
 */
export async function colorSignature(input: Buffer): Promise<Uint8Array> {
  const { data } = await sharp(input, { limitInputPixels: MAX_INPUT_PIXELS, animated: false })
    .rotate()
    .flatten({ background: "#ffffff" })
    .removeAlpha()
    .resize(SIGNATURE_EDGE, SIGNATURE_EDGE, { fit: "fill" })
    .raw()
    .toBuffer({ resolveWithObject: true });
  return new Uint8Array(data);
}

/** Small WebP preview of a discovered image (metadata stripped by re-encoding). */
export async function makeThumbnail(input: Buffer, edge = 256): Promise<Buffer> {
  return sharp(input, { limitInputPixels: MAX_INPUT_PIXELS, animated: false })
    .rotate()
    .resize(edge, edge, { fit: "inside", withoutEnlargement: true })
    .webp({ quality: 70 })
    .toBuffer();
}

function meanAbsDiff(a: Uint8Array, b: Uint8Array): number {
  const n = Math.min(a.length, b.length);
  let sum = 0;
  for (let i = 0; i < n; i++) sum += Math.abs(a[i]! - b[i]!);
  return n === 0 ? 0 : sum / n;
}

export interface Comparison {
  isMatch: boolean;
  matchType: MatchType | null;
  dHashDistance: number;
  pHashDistance: number;
  width: number;
  height: number;
  /** Human-readable evidence, stored as matchBasis. */
  basis: string;
}

/** Candidates smaller than this on either side are icons/thumbnails too small to judge. */
const MIN_EDGE = 48;

/*
 * Thresholds on 64-bit hashes. Chosen conservatively to avoid false positives:
 * a match needs both hashes reasonably close, or one hash nearly identical.
 * Perceptual hashes cannot reliably detect heavy crops or images embedded in screenshots.
 */
const MATCH_BOTH_MAX = 12;
const MATCH_EITHER_MAX = 4;
/**
 * "Same picture, only rescaled/recompressed": pHash is very stable under resizing, while dHash
 * commonly moves 6-10 bits from resampling + JPEG (observed live: resize to 70% at q80 -> pHash 0, dHash 8).
 * Color/filter edits are caught separately by the color signature.
 */
const NEAR_IDENTICAL_PHASH_MAX = 4;
const NEAR_IDENTICAL_DHASH_MAX = 10;
const ASPECT_TOLERANCE = 0.02;

/**
 * Compares a downloaded candidate image to the user's image.
 * Returns null when the candidate cannot be decoded or is too small to compare.
 */
export async function compareToReference(candidate: Buffer, reference: ReferenceImage): Promise<Comparison | null> {
  let width: number | undefined;
  let height: number | undefined;
  try {
    const meta = await sharp(candidate, { limitInputPixels: MAX_INPUT_PIXELS, animated: false }).metadata();
    width = meta.autoOrient?.width ?? meta.width;
    height = meta.autoOrient?.height ?? meta.height;
  } catch {
    return null;
  }
  if (!width || !height || width < MIN_EDGE || height < MIN_EDGE) return null;

  let d: string;
  let p: string;
  try {
    [d, p] = await Promise.all([dHash(candidate), pHash(candidate)]);
  } catch {
    return null;
  }
  const dDist = hammingDistance(d, reference.dHash);
  const pDist = hammingDistance(p, reference.pHash);
  const sameBytes = createHash("sha256").update(candidate).digest("hex") === reference.sha256;
  const isMatch = sameBytes || (dDist <= MATCH_BOTH_MAX && pDist <= MATCH_BOTH_MAX) || Math.min(dDist, pDist) <= MATCH_EITHER_MAX;

  let matchType: MatchType | null = null;
  let colorDiff: number | null = null;
  if (isMatch) {
    const refAspect = reference.width / reference.height;
    const aspectDiff = Math.abs(width / height - refAspect) / refAspect;
    const nearIdentical = pDist <= NEAR_IDENTICAL_PHASH_MAX && dDist <= NEAR_IDENTICAL_DHASH_MAX;
    if (reference.colorSignature && !sameBytes) {
      colorDiff = meanAbsDiff(await colorSignature(candidate).catch(() => new Uint8Array()), reference.colorSignature);
    }
    const colorChanged = colorDiff !== null && colorDiff > COLOR_MAD_MAX;

    if (sameBytes) matchType = "EXACT";
    else if (aspectDiff > ASPECT_TOLERANCE) matchType = "CROPPED";
    else if (!nearIdentical || colorChanged) matchType = "MODIFIED";
    else matchType = width === reference.width && height === reference.height ? "EXACT" : "RESIZED";
  }

  const evidence = sameBytes
    ? "sha256-identical"
    : `pHash=${pDist},dHash=${dDist}${colorDiff === null ? "" : `,colorDiff=${colorDiff.toFixed(1)}`}`;
  return {
    isMatch,
    matchType,
    dHashDistance: dDist,
    pHashDistance: pDist,
    width,
    height,
    basis: `local:${evidence},${width}x${height}`,
  };
}
