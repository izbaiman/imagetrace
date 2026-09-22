export type ImageValidationCode =
  | "EMPTY_FILE"
  | "FILE_TOO_LARGE"
  | "UNSUPPORTED_TYPE"
  | "TOO_MANY_PIXELS"
  | "CORRUPT_IMAGE";

export class ImageValidationError extends Error {
  constructor(
    public readonly code: ImageValidationCode,
    message: string,
  ) {
    super(message);
    this.name = "ImageValidationError";
  }
}
