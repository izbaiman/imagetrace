import "server-only";
import { getServerEnv } from "@imagetrace/config/env";
import { AppError } from "@imagetrace/shared";

/**
 * CSRF defense for cookie-authenticated mutations: browsers always send Origin on
 * cross-origin POST/DELETE, so requiring it to equal our own origin blocks forged requests.
 */
export function assertSameOrigin(request: Request): void {
  const origin = request.headers.get("origin");
  const expected = new URL(getServerEnv().APP_URL).origin;
  if (origin !== expected) {
    throw new AppError("FORBIDDEN", "Cross-origin request rejected.");
  }
}
