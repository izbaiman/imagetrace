export type ProviderErrorCode =
  | "NOT_CONFIGURED"
  | "AUTH_FAILED"
  | "RATE_LIMITED"
  | "QUOTA_EXCEEDED"
  | "TIMEOUT"
  | "UPSTREAM_ERROR"
  | "REQUEST_REJECTED"
  | "INVALID_RESPONSE";

const RETRYABLE: ReadonlySet<ProviderErrorCode> = new Set(["RATE_LIMITED", "TIMEOUT", "UPSTREAM_ERROR"]);

export class ProviderError extends Error {
  constructor(
    public readonly providerKey: string,
    public readonly code: ProviderErrorCode,
    message: string,
    options?: { cause?: unknown },
  ) {
    super(message, options);
    this.name = "ProviderError";
  }

  get retryable(): boolean {
    return RETRYABLE.has(this.code);
  }
}

/** Maps any thrown value to a ProviderError so callers handle one error type. */
export function toProviderError(providerKey: string, err: unknown): ProviderError {
  if (err instanceof ProviderError) return err;
  if (err instanceof Error && (err.name === "AbortError" || err.name === "TimeoutError")) {
    return new ProviderError(providerKey, "TIMEOUT", "The provider did not respond in time.", { cause: err });
  }
  return new ProviderError(providerKey, "UPSTREAM_ERROR", "The provider request failed.", { cause: err });
}
