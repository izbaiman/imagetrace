import { fileTypeFromBuffer } from "file-type";
import { ImageValidationError } from "./errors";
import { ACCEPTED_MIME_TYPES, type AcceptedMimeType, MAX_UPLOAD_BYTES } from "./limits";

function isAccepted(mime: string): mime is AcceptedMimeType {
  return (ACCEPTED_MIME_TYPES as readonly string[]).includes(mime);
}

/**
 * Determines the real image type from magic bytes. The client-declared MIME type
 * and filename extension are ignored because they are attacker-controlled.
 */
export async function detectImageType(bytes: Uint8Array): Promise<AcceptedMimeType> {
  if (bytes.byteLength === 0) {
    throw new ImageValidationError("EMPTY_FILE", "The file is empty.");
  }
  if (bytes.byteLength > MAX_UPLOAD_BYTES) {
    throw new ImageValidationError("FILE_TOO_LARGE", "The file exceeds the 10 MB limit.");
  }
  const detected = await fileTypeFromBuffer(bytes);
  if (!detected || !isAccepted(detected.mime)) {
    throw new ImageValidationError(
      "UNSUPPORTED_TYPE",
      "Only JPEG, PNG, WebP and GIF images are supported.",
    );
  }
  return detected.mime;
}
