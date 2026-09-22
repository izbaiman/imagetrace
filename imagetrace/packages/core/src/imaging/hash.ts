import sharp from "sharp";

/** 64-bit perceptual hashes encoded as 16 hex characters. */

function bitsToHex(bits: boolean[]): string {
  let hex = "";
  for (let i = 0; i < bits.length; i += 4) {
    const nibble = (bits[i] ? 8 : 0) | (bits[i + 1] ? 4 : 0) | (bits[i + 2] ? 2 : 0) | (bits[i + 3] ? 1 : 0);
    hex += nibble.toString(16);
  }
  return hex;
}

async function grayscalePixels(input: Buffer, width: number, height: number): Promise<Uint8Array> {
  const { data } = await sharp(input)
    .flatten({ background: "#ffffff" })
    .grayscale()
    .resize(width, height, { fit: "fill", kernel: "lanczos3" })
    .raw()
    .toBuffer({ resolveWithObject: true });
  return new Uint8Array(data);
}

/** Difference hash: compares horizontally adjacent pixels on a 9x8 grid. */
export async function dHash(input: Buffer): Promise<string> {
  const px = await grayscalePixels(input, 9, 8);
  const bits: boolean[] = [];
  for (let y = 0; y < 8; y++) {
    for (let x = 0; x < 8; x++) {
      bits.push(px[y * 9 + x]! > px[y * 9 + x + 1]!);
    }
  }
  return bitsToHex(bits);
}

const DCT_SIZE = 32;
const LOW_FREQ = 8;

function dct1d(input: Float64Array): Float64Array {
  const n = input.length;
  const out = new Float64Array(n);
  for (let k = 0; k < n; k++) {
    let sum = 0;
    for (let i = 0; i < n; i++) {
      sum += input[i]! * Math.cos((Math.PI * (2 * i + 1) * k) / (2 * n));
    }
    out[k] = sum;
  }
  return out;
}

/** DCT-based perceptual hash over the low-frequency 8x8 block of a 32x32 image. */
export async function pHash(input: Buffer): Promise<string> {
  const px = await grayscalePixels(input, DCT_SIZE, DCT_SIZE);

  // Separable 2D DCT: rows, then columns.
  const rows: Float64Array[] = [];
  for (let y = 0; y < DCT_SIZE; y++) {
    const row = new Float64Array(DCT_SIZE);
    for (let x = 0; x < DCT_SIZE; x++) row[x] = px[y * DCT_SIZE + x]!;
    rows.push(dct1d(row));
  }
  const coeffs: number[] = [];
  const cols: Float64Array[] = [];
  for (let x = 0; x < LOW_FREQ; x++) {
    const col = new Float64Array(DCT_SIZE);
    for (let y = 0; y < DCT_SIZE; y++) col[y] = rows[y]![x]!;
    cols.push(dct1d(col));
  }
  for (let y = 0; y < LOW_FREQ; y++) {
    for (let x = 0; x < LOW_FREQ; x++) coeffs.push(cols[x]![y]!);
  }

  // Median excludes the DC term, which only reflects overall brightness.
  const sorted = coeffs.slice(1).sort((a, b) => a - b);
  const median = (sorted[31]! + sorted[32]!) / 2;
  return bitsToHex(coeffs.map((c) => c > median));
}

export function hammingDistance(a: string, b: string): number {
  if (a.length !== b.length) {
    throw new Error("Hashes must have equal length");
  }
  let distance = 0;
  for (let i = 0; i < a.length; i++) {
    let xor = parseInt(a[i]!, 16) ^ parseInt(b[i]!, 16);
    while (xor) {
      distance += xor & 1;
      xor >>= 1;
    }
  }
  return distance;
}
