import "server-only";
import { AppError } from "@imagetrace/shared";
import { getRedis } from "./redis";

/**
 * Fixed-window counter in Redis. Throws RATE_LIMITED when `limit` is exceeded.
 * Fails closed if Redis is unavailable (the error propagates as a 500).
 */
export async function enforceRateLimit(bucket: string, limit: number, windowSeconds: number): Promise<void> {
  const window = Math.floor(Date.now() / 1000 / windowSeconds);
  const key = `ratelimit:${bucket}:${window}`;
  const redis = getRedis();
  const [[, count]] = (await redis.multi().incr(key).expire(key, windowSeconds).exec()) as [[unknown, number]];
  if (count > limit) {
    const retryAfterSeconds = windowSeconds - (Math.floor(Date.now() / 1000) % windowSeconds);
    throw new AppError("RATE_LIMITED", "Too many requests. Try again later.", { retryAfterSeconds });
  }
}
