import { getDb } from "@imagetrace/db";
import type { HealthResponse } from "@imagetrace/shared";
import { NextResponse } from "next/server";
import { logger } from "@/server/logger";
import { getRedis } from "@/server/redis";

export const dynamic = "force-dynamic";

const CHECK_TIMEOUT_MS = 3_000;

async function check(name: string, fn: () => Promise<unknown>): Promise<"ok" | "error"> {
  try {
    await Promise.race([
      fn(),
      new Promise((_, reject) =>
        setTimeout(() => reject(new Error(`${name} check timed out`)), CHECK_TIMEOUT_MS),
      ),
    ]);
    return "ok";
  } catch (err) {
    logger.warn({ err, dependency: name }, "health check failed");
    return "error";
  }
}

export async function GET(): Promise<NextResponse<HealthResponse>> {
  const [database, redis] = await Promise.all([
    check("database", () => getDb().$queryRaw`SELECT 1`),
    check("redis", () => getRedis().ping()),
  ]);
  const healthy = database === "ok" && redis === "ok";
  const body: HealthResponse = {
    status: healthy ? "ok" : "degraded",
    checks: { database, redis },
    time: new Date().toISOString(),
  };
  return NextResponse.json(body, { status: healthy ? 200 : 503 });
}
