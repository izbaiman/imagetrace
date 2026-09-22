export type FetchErrorReason =
  | "INVALID_URL"
  | "BLOCKED_ADDRESS"
  | "BLOCKED_PORT"
  | "ROBOTS_DISALLOWED"
  | "TOO_MANY_REDIRECTS"
  | "TIMEOUT"
  | "TOO_LARGE"
  | "HTTP_ERROR"
  | "UNSUPPORTED_TYPE"
  | "NETWORK";

export class FetchError extends Error {
  constructor(
    public readonly reason: FetchErrorReason,
    message: string,
    public readonly status?: number,
    options?: { cause?: unknown },
  ) {
    super(message, options);
    this.name = "FetchError";
  }
}
