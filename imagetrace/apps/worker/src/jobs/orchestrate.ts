import { jobIds, orchestrateJobSchema } from "@imagetrace/core";
import type { Job } from "bullmq";
import type { WorkerContext } from "../context";
import { publishEvent } from "../events";
import { PROVIDER_JOB_OPTIONS } from "./provider-search";

/** Fans a search out into one provider-search job per queued run. */
export async function orchestrate(ctx: WorkerContext, job: Job): Promise<void> {
  const { searchId } = orchestrateJobSchema.parse(job.data);
  const search = await ctx.db.imageSearch.findUnique({
    where: { id: searchId },
    include: { runs: { where: { status: "QUEUED" } } },
  });
  if (!search) {
    ctx.log.info({ searchId }, "orchestrate: search no longer exists");
    return;
  }

  if (search.runs.length === 0) {
    await ctx.queues.searchFinalize.add("finalize", { searchId });
    return;
  }

  await ctx.db.imageSearch.update({
    where: { id: searchId },
    data: { status: "SEARCHING", completedAt: null, errorMessage: null },
  });
  await publishEvent(ctx, searchId, { type: "search-status", status: "SEARCHING" });

  await ctx.queues.providerSearch.addBulk(
    search.runs.map((run) => ({
      name: run.providerKey,
      data: { searchId, runId: run.id, providerKey: run.providerKey },
      opts: { ...PROVIDER_JOB_OPTIONS, jobId: jobIds.providerSearch(run.id, run.attempt) },
    })),
  );
  ctx.log.info({ searchId, providers: search.runs.map((r) => r.providerKey) }, "provider jobs enqueued");
}
