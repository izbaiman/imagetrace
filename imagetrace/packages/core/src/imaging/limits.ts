export const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;
/** Decompression-bomb guard: reject images above this many pixels before full decode. */
export const MAX_INPUT_PIXELS = 40_000_000;
/** Longest edge of the variant sent to search providers. */
export const NORMALIZED_MAX_EDGE = 2048;
export const THUMB_MAX_EDGE = 512;

export const ACCEPTED_MIME_TYPES = ["image/jpeg", "image/png", "image/webp", "image/gif"] as const;
export type AcceptedMimeType = (typeof ACCEPTED_MIME_TYPES)[number];
