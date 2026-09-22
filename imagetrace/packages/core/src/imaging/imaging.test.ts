import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { ImageValidationError } from "./errors";
import { sanitizeFilename } from "./filename";
import { dHash, hammingDistance, pHash } from "./hash";
import { processUpload } from "./process";

/** Deterministic test image: diagonal gradient with a dark square (non-uniform, so hashes are meaningful). */
async function makeImage(width: number, height: number, format: "jpeg" | "png" = "jpeg"): Promise<Buffer> {
  const channels = 3;
  const raw = Buffer.alloc(width * height * channels);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * channels;
      const inSquare = x > width * 0.2 && x < width * 0.5 && y > height * 0.3 && y < height * 0.7;
      const v = inSquare ? 20 : Math.round(((x / width + y / height) / 2) * 255);
      raw[i] = v;
      raw[i + 1] = 255 - v;
      raw[i + 2] = (v * 3) % 256;
    }
  }
  const img = sharp(raw, { raw: { width, height, channels } });
  return format === "png" ? img.png().toBuffer() : img.jpeg({ quality: 92 }).toBuffer();
}

async function expectValidationError(p: Promise<unknown>, code: string) {
  await expect(p).rejects.toBeInstanceOf(ImageValidationError);
  await expect(p).rejects.toMatchObject({ code });
}

describe("processUpload", () => {
  it("re-encodes and produces variants and hashes", async () => {
    const result = await processUpload(await makeImage(3000, 2000));
    expect(result.detectedMimeType).toBe("image/jpeg");
    expect(result.master.width).toBe(3000);
    expect(Math.max(result.normalized.width, result.normalized.height)).toBe(2048);
    expect(Math.max(result.thumbnail.width, result.thumbnail.height)).toBe(512);
    expect(result.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(result.dHash).toMatch(/^[0-9a-f]{16}$/);
    expect(result.pHash).toMatch(/^[0-9a-f]{16}$/);
  });

  it("strips EXIF metadata including GPS", async () => {
    const withExif = await sharp(await makeImage(400, 300))
      .withExif({ IFD0: { Artist: "secret-person" }, IFD3: { GPSLatitudeRef: "N" } })
      .jpeg()
      .toBuffer();
    expect((await sharp(withExif).metadata()).exif).toBeDefined();

    const result = await processUpload(withExif);
    for (const v of [result.master, result.normalized, result.thumbnail]) {
      const meta = await sharp(v.bytes).metadata();
      expect(meta.exif).toBeUndefined();
      expect(v.bytes.includes(Buffer.from("secret-person"))).toBe(false);
    }
  });

  it("rejects non-images regardless of claimed type", async () => {
    await expectValidationError(processUpload(Buffer.from("<html><script>alert(1)</script></html>")), "UNSUPPORTED_TYPE");
  });

  it("rejects an empty file", async () => {
    await expectValidationError(processUpload(Buffer.alloc(0)), "EMPTY_FILE");
  });

  it("rejects files over the size limit", async () => {
    await expectValidationError(processUpload(Buffer.alloc(10 * 1024 * 1024 + 1)), "FILE_TOO_LARGE");
  });

  it("rejects a truncated image", async () => {
    const png = await makeImage(200, 200, "png");
    await expectValidationError(processUpload(png.subarray(0, Math.floor(png.length / 2))), "CORRUPT_IMAGE");
  });
});

describe("perceptual hashes", () => {
  it("are stable across resize and recompression, and differ for different images", async () => {
    const original = await makeImage(800, 600);
    const resized = await sharp(original).resize(400, 300).jpeg({ quality: 60 }).toBuffer();
    const different = await sharp(original).flop().negate().toBuffer();

    for (const hash of [dHash, pHash]) {
      const [a, b, c] = await Promise.all([hash(original), hash(resized), hash(different)]);
      expect(hammingDistance(a, b)).toBeLessThanOrEqual(6);
      expect(hammingDistance(a, c)).toBeGreaterThan(20);
    }
  });

  it("hammingDistance counts differing bits", () => {
    expect(hammingDistance("0000000000000000", "0000000000000000")).toBe(0);
    expect(hammingDistance("0000000000000000", "000000000000000f")).toBe(4);
    expect(hammingDistance("ffffffffffffffff", "0000000000000000")).toBe(64);
  });
});

describe("sanitizeFilename", () => {
  it("removes directories, control and bidi characters", () => {
    expect(sanitizeFilename("../../etc/passwd")).toBe("passwd");
    expect(sanitizeFilename("C:\\Users\\me\\photo.jpg")).toBe("photo.jpg");
    expect(sanitizeFilename("evil\u202Egpj.exe")).toBe("evilgpj.exe");
    expect(sanitizeFilename("a\u0000b.png")).toBe("ab.png");
    expect(sanitizeFilename("...hidden")).toBe("hidden");
  });

  it("returns null for empty results", () => {
    expect(sanitizeFilename("")).toBeNull();
    expect(sanitizeFilename("///")).toBeNull();
    expect(sanitizeFilename(undefined)).toBeNull();
  });
});
