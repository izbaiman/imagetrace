import "server-only";
import { ImageValidationError } from "@imagetrace/core";
import { AppError } from "@imagetrace/shared";
import { NextResponse } from "next/server";
import { ZodError } from "zod";
import { logger } from "./logger";

function toAppError(err: unknown): AppError | null {
  if (err instanceof AppError) return err;
  if (err instanceof ZodError) {
    return new AppError(
      "VALIDATION_ERROR",
      "Request validation failed.",
      err.issues.map((i) => ({ path: i.path.join("."), message: i.message })),
    );
  }
  if (err instanceof ImageValidationError) {
    const code =
      err.code === "FILE_TOO_LARGE"
        ? "PAYLOAD_TOO_LARGE"
        : err.code === "UNSUPPORTED_TYPE"
          ? "UNSUPPORTED_MEDIA_TYPE"
          : "VALIDATION_ERROR";
    return new AppError(code, err.message, { reason: err.code });
  }
  return null;
}

/** Converts any thrown value into a typed API error response without leaking internals. */
export function errorResponse(err: unknown): NextResponse {
  const appError = toAppError(err);
  if (appError) {
    const headers = new Headers();
    const retryAfter = (appError.details as { retryAfterSeconds?: number } | undefined)?.retryAfterSeconds;
    if (appError.code === "RATE_LIMITED" && retryAfter) headers.set("Retry-After", String(retryAfter));
    return NextResponse.json(appError.toBody(), { status: appError.status, headers });
  }
  logger.error({ err }, "unhandled API error");
  const internal = new AppError("INTERNAL_ERROR", "An unexpected error occurred.");
  return NextResponse.json(internal.toBody(), { status: internal.status });
}

/** Wraps a route handler so every failure becomes a typed error response. */
export function handler<Args extends unknown[]>(
  fn: (...args: Args) => Promise<Response>,
): (...args: Args) => Promise<Response> {
  return async (...args: Args) => {
    try {
      return await fn(...args);
    } catch (err) {
      return errorResponse(err);
    }
  };
}
