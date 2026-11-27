import { finalizeJobSchema } from "@imagetrace/core";
import type { Job } from "bullmq";
import type { WorkerContext } from "../context";
import { publishEvent } from "../events";

const ACTIVE = ["QUEUED", "SEARCHING", "PROCESSING", "ANALYZING"] as const;

/**
 * Idempotent state machine, run after every provider/match step:
 * providers still running -> no change; matches awaiting page analysis -> PROCESSING;
 * everything done -> COMPLETED / PARTIAL / FAILED.
 */
export async function finalize(ctx: WorkerContext, job: Job): Promise<void> {
  const { searchId } = finalizeJobSchema.parse(job.data);
  const search = await ctx.db.imageSearch.findUnique({ where: { id: searchId }, include: { runs: true } });
  if (!search) return;

  if (search.runs.some((r) => r.status === "QUEUED" || r.status === "RUNNING")) return;

  const pending = await ctx.db.imageMatch.count({ where: { searchId, processStatus: "PENDING" } });
  if (pending > 0) {
    const moved = await ctx.db.imageSearch.updateMany({
      where: { id: searchId, status: { in: ["QUEUED", "SEARCHING"] } },
      data: { status: "PROCESSING" },
    });
    if (moved.count > 0) await publishEvent(ctx, searchId, { type: "search-status", status: "PROCESSING" });
    return;
  }

  const succeeded = search.runs.filter((r) => r.status === "SUCCEEDED").length;
  const failed = search.runs.filter((r) => r.status === "FAILED").length;
  const status = failed === 0 ? "COMPLETED" : succeeded > 0 ? "PARTIAL" : "FAILED";

  const updated = await ctx.db.imageSearch.updateMany({
    where: { id: searchId, status: { in: [...ACTIVE] } },
    data: {
      status,
      completedAt: new Date(),
      errorMessage: status === "FAILED" ? "All selected providers failed." : null,
    },
  });
  if (updated.count > 0) {
    ctx.log.info({ searchId, status, succeeded, failed }, "search finalized");
    await publishEvent(ctx, searchId, { type: "search-status", status });
  }
}
