import "server-only";
import { getServerEnv } from "@imagetrace/config/env";
import { Redis } from "ioredis";

const globalForRedis = globalThis as unknown as { __imagetraceRedis?: Redis };

/** Shared Redis client for the web process; commands fail after one reconnect attempt. */
export function getRedis(): Redis {
  globalForRedis.__imagetraceRedis ??= new Redis(getServerEnv().REDIS_URL, {
    maxRetriesPerRequest: 1,
    connectTimeout: 2_000,
  });
  return globalForRedis.__imagetraceRedis;
}
