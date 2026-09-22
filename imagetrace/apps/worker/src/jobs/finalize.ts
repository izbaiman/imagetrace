import { finalizeJobSchema } from "@imagetrace/core";
import type { Job } from "bullmq";
import type { WorkerContext } from "../context";
import { publishEvent } from "../events";

/**
 * Idempotent: completes the search once every provider run is terminal.
 * (Page processing and AI analysis stages will gate this in later phases.)
 */
export async function finalize(ctx: WorkerContext, job: Job): Promise<void> {
  const { searchId } = finalizeJobSchema.parse(job.data);
  const search = await ctx.db.imageSearch.findUnique({ where: { id: searchId }, include: { runs: true } });
  if (!search) return;

  if (search.runs.some((r) => r.status === "QUEUED" || r.status === "RUNNING")) return;

  const succeeded = search.runs.filter((r) => r.status === "SUCCEEDED").length;
  const failed = search.runs.filter((r) => r.status === "FAILED").length;
  const status = failed === 0 ? "COMPLETED" : succeeded > 0 ? "PARTIAL" : "FAILED";

  const updated = await ctx.db.imageSearch.updateMany({
    where: { id: searchId, status: { in: ["QUEUED", "SEARCHING", "PROCESSING", "ANALYZING"] } },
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
