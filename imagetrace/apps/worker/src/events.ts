import { searchEventsChannel } from "@imagetrace/core";
import type { WorkerContext } from "./context";

export type SearchEvent =
  | { type: "search-status"; status: string }
  | { type: "run-status"; providerKey: string; status: string; resultCount?: number }
  | { type: "matches"; matchCount: number }
  | { type: "processing"; processed: number };

/** Best-effort progress notification; clients recover via GET /status if one is missed. */
export async function publishEvent(ctx: WorkerContext, searchId: string, event: SearchEvent): Promise<void> {
  try {
    await ctx.redis.publish(searchEventsChannel(searchId), JSON.stringify({ searchId, ...event, at: new Date().toISOString() }));
  } catch (err) {
    ctx.log.warn({ err, searchId }, "failed to publish search event");
  }
}
