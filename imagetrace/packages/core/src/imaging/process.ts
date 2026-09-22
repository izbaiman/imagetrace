import { createHash } from "node:crypto";
import sharp, { type Metadata, type Sharp } from "sharp";
import { detectImageType } from "./detect";
import { ImageValidationError } from "./errors";
import { dHash, pHash } from "./hash";
import { type AcceptedMimeType, MAX_INPUT_PIXELS, NORMALIZED_MAX_EDGE, THUMB_MAX_EDGE } from "./limits";

export type StoredMimeType = "image/jpeg" | "image/png" | "image/webp";

export interface ImageVariant {
  bytes: Buffer;
  mimeType: StoredMimeType;
  width: number;
  height: number;
}

export interface ProcessedImage {
  detectedMimeType: AcceptedMimeType;
  /** sha256 of the bytes exactly as uploaded. */
  sha256: string;
  originalByteSize: number;
  /** Full-resolution re-encode with all metadata (EXIF/GPS/XMP/ICC comments) removed. */
  master: ImageVariant;
  /** Downscaled variant sent to external search providers. */
  normalized: ImageVariant;
  thumbnail: ImageVariant;
  dHash: string;
  pHash: string;
}

export const EXTENSION_BY_MIME: Record<StoredMimeType, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
};

function base(input: Buffer): Sharp {
  // animated: false -> first frame only; failOn "error" rejects truncated/corrupt data.
  return sharp(input, { limitInputPixels: MAX_INPUT_PIXELS, animated: false, failOn: "error" }).rotate();
}

async function encode(pipeline: Sharp, hasAlpha: boolean): Promise<ImageVariant> {
  const out = hasAlpha
    ? pipeline.png({ compressionLevel: 9 })
    : pipeline.jpeg({ quality: 90, mozjpeg: true });
  const { data, info } = await out.toBuffer({ resolveWithObject: true });
  return {
    bytes: data,
    mimeType: hasAlpha ? "image/png" : "image/jpeg",
    width: info.width,
    height: info.height,
  };
}

/**
 * Validates and re-encodes an untrusted upload. Re-encoding guarantees the stored
 * bytes are a clean image (no appended payloads) and strips all metadata; sharp
 * omits metadata unless explicitly asked to keep it.
 */
export async function processUpload(bytes: Buffer): Promise<ProcessedImage> {
  const detectedMimeType = await detectImageType(bytes);

  let metadata: Metadata;
  try {
    metadata = await sharp(bytes, { limitInputPixels: MAX_INPUT_PIXELS, animated: false }).metadata();
  } catch (err) {
    const message = err instanceof Error ? err.message : "";
    if (/pixel limit/i.test(message)) {
      throw new ImageValidationError("TOO_MANY_PIXELS", "The image dimensions are too large.");
    }
    throw new ImageValidationError("CORRUPT_IMAGE", "The image could not be decoded.");
  }
  if (!metadata.width || !metadata.height) {
    throw new ImageValidationError("CORRUPT_IMAGE", "The image has no readable dimensions.");
  }
  if (metadata.width * metadata.height > MAX_INPUT_PIXELS) {
    throw new ImageValidationError("TOO_MANY_PIXELS", "The image dimensions are too large.");
  }
  const hasAlpha = metadata.hasAlpha === true;

  try {
    const master = await encode(base(bytes), hasAlpha);
    const normalized = await encode(
      base(bytes).resize(NORMALIZED_MAX_EDGE, NORMALIZED_MAX_EDGE, { fit: "inside", withoutEnlargement: true }),
      hasAlpha,
    );
    const thumbOut = await base(bytes)
      .resize(THUMB_MAX_EDGE, THUMB_MAX_EDGE, { fit: "inside", withoutEnlargement: true })
      .webp({ quality: 80 })
      .toBuffer({ resolveWithObject: true });
    const thumbnail: ImageVariant = {
      bytes: thumbOut.data,
      mimeType: "image/webp",
      width: thumbOut.info.width,
      height: thumbOut.info.height,
    };

    const [d, p] = await Promise.all([dHash(normalized.bytes), pHash(normalized.bytes)]);

    return {
      detectedMimeType,
      sha256: createHash("sha256").update(bytes).digest("hex"),
      originalByteSize: bytes.byteLength,
      master,
      normalized,
      thumbnail,
      dHash: d,
      pHash: p,
    };
  } catch (err) {
    if (err instanceof ImageValidationError) throw err;
    throw new ImageValidationError("CORRUPT_IMAGE", "The image could not be decoded.");
  }
}
