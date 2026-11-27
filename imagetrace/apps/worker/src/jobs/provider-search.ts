import { type ImageInput, jobIds, ProviderError, providerSearchJobSchema, toProviderError } from "@imagetrace/core";
import type { Job } from "bullmq";
import type { WorkerContext } from "../context";
import { publishEvent } from "../events";
import { persistResults } from "../persist-results";
import { MATCH_PROCESS_JOB_OPTIONS } from "./match-process";

export const PROVIDER_JOB_OPTIONS = {
  attempts: 3,
  backoff: { type: "exponential", delay: 5_000 },
} as const;

async function markFailed(ctx: WorkerContext, runId: string, searchId: string, providerKey: string, err: ProviderError) {
  await ctx.db.searchRun.update({
    where: { id: runId },
    data: { status: "FAILED", errorCode: err.code, errorMessage: err.message, finishedAt: new Date() },
  });
  await publishEvent(ctx, searchId, { type: "run-status", providerKey, status: "FAILED" });
  await ctx.queues.searchFinalize.add("finalize", { searchId });
}

/**
 * Called when a job fails for a non-provider reason (e.g. DB outage) and BullMQ has no
 * attempts left, so the run cannot stay RUNNING forever.
 */
export async function onProviderJobExhausted(ctx: WorkerContext, job: Job, error: Error): Promise<void> {
  const parsed = providerSearchJobSchema.safeParse(job.data);
  if (!parsed.success) return;
  const { searchId, runId, providerKey } = parsed.data;
  ctx.log.error({ searchId, runId, providerKey, err: error.message }, "provider job exhausted retries");
  await ctx.db.searchRun
    .updateMany({
      where: { id: runId, status: { in: ["QUEUED", "RUNNING"] } },
      data: { status: "FAILED", errorCode: "UPSTREAM_ERROR", errorMessage: "The search could not be completed.", finishedAt: new Date() },
    })
    .catch(() => undefined);
  await publishEvent(ctx, searchId, { type: "run-status", providerKey, status: "FAILED" });
  await ctx.queues.searchFinalize.add("finalize", { searchId });
}

/** Calls one provider for one search. Retryable failures are rethrown so BullMQ retries with backoff. */
export async function providerSearch(ctx: WorkerContext, job: Job): Promise<void> {
  const { searchId, runId, providerKey } = providerSearchJobSchema.parse(job.data);
  const log = ctx.log.child({ searchId, runId, providerKey, attempt: job.attemptsMade + 1 });

  const run = await ctx.db.searchRun.findUnique({
    where: { id: runId },
    include: { search: { include: { image: true } } },
  });
  if (!run || !run.search.image) {
    log.info("run or image no longer exists; skipping");
    return;
  }
  if (run.status === "SUCCEEDED" || run.status === "SKIPPED") return;

  const provider = ctx.providers.get(providerKey);
  if (!provider?.isConfigured()) {
    await markFailed(ctx, runId, searchId, providerKey, new ProviderError(providerKey, "NOT_CONFIGURED", "This provider is not configured."));
    return;
  }

  await ctx.db.searchRun.update({
    where: { id: runId },
    data: { status: "RUNNING", startedAt: run.startedAt ?? new Date(), attempt: { increment: 1 }, errorCode: null, errorMessage: null },
  });
  await publishEvent(ctx, searchId, { type: "run-status", providerKey, status: "RUNNING" });

  const image = run.search.image;
  const stored = await ctx.storage.get(image.normalizedKey);
  if (!stored) {
    await markFailed(ctx, runId, searchId, providerKey, new ProviderError(providerKey, "INVALID_RESPONSE", "Stored image is missing."));
    return;
  }
  const input: ImageInput = {
    bytes: stored.bytes,
    mimeType: stored.contentType as ImageInput["mimeType"],
    width: image.width,
    height: image.height,
    sha256: image.sha256,
    dHash: image.dHash,
    pHash: image.pHash,
  };

  let params: unknown;
  try {
    params = provider.parseParams(run.params);
  } catch {
    await markFailed(ctx, runId, searchId, providerKey, new ProviderError(providerKey, "REQUEST_REJECTED", "The search settings for this provider are invalid."));
    return;
  }

  let results;
  try {
    results = await provider.search(input, { signal: AbortSignal.timeout(provider.info.timeoutMs), logger: log, params });
  } catch (raw) {
    const err = toProviderError(providerKey, raw);
    const attempts = job.opts.attempts ?? 1;
    const isLastAttempt = job.attemptsMade + 1 >= attempts;
    if (err.retryable && !isLastAttempt) {
      log.warn({ code: err.code }, "provider failed; will retry");
      throw err;
    }
    // Rejections caused by the user's input (e.g. sites that forbid bots) are expected, not server faults.
    if (err.code === "REQUEST_REJECTED" || err.code === "NOT_CONFIGURED") {
      log.warn({ code: err.code, reason: err.message }, "provider could not run for this search");
    } else {
      log.error({ code: err.code, err: raw }, "provider failed permanently");
    }
    await markFailed(ctx, runId, searchId, providerKey, err);
    return;
  }

  const { stored: stored_count, pendingMatchIds } = await persistResults(ctx, { searchId, runId, providerKey, results });
  if (pendingMatchIds.length > 0) {
    await ctx.queues.matchProcess.addBulk(
      pendingMatchIds.map((matchId) => ({
        name: "process",
        data: { searchId, matchId },
        opts: { ...MATCH_PROCESS_JOB_OPTIONS, jobId: jobIds.matchProcess(matchId) },
      })),
    );
  }
  await ctx.db.searchRun.update({
    where: { id: runId },
    data: { status: "SUCCEEDED", resultCount: stored_count, finishedAt: new Date() },
  });
  log.info({ resultCount: stored_count }, "provider search succeeded");

  const matchCount = await ctx.db.imageMatch.count({ where: { searchId } });
  await publishEvent(ctx, searchId, { type: "run-status", providerKey, status: "SUCCEEDED", resultCount: stored_count });
  await publishEvent(ctx, searchId, { type: "matches", matchCount });
  await ctx.queues.searchFinalize.add("finalize", { searchId });
}
