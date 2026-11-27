import { getServerEnv } from "@imagetrace/config/env";
import { createLogger } from "@imagetrace/config/logger";
import { QUEUES } from "@imagetrace/core";
import { upsertProviderRows } from "@imagetrace/db";
import { type Job, Worker } from "bullmq";
import { Redis } from "ioredis";
import { createContext, type WorkerContext } from "./context";
import { finalize } from "./jobs/finalize";
import { orchestrate } from "./jobs/orchestrate";
import { onMatchProcessExhausted, processMatch } from "./jobs/match-process";
import { onProviderJobExhausted, providerSearch } from "./jobs/provider-search";

const log = createLogger("worker");

function startWorker(
  ctx: WorkerContext,
  connection: Redis,
  queue: string,
  concurrency: number,
  processor: (ctx: WorkerContext, job: Job) => Promise<void>,
): Worker {
  const worker = new Worker(queue, (job) => processor(ctx, job), { connection, concurrency });
  worker.on("failed", (job, err) => {
    log.warn({ queue, jobId: job?.id, attemptsMade: job?.attemptsMade, err: err.message }, "job attempt failed");
  });
  worker.on("error", (err) => log.error({ queue, err }, "worker error"));
  return worker;
}

async function main(): Promise<void> {
  const env = getServerEnv();
  // BullMQ workers require maxRetriesPerRequest: null on their connection.
  const redis = new Redis(env.REDIS_URL, { maxRetriesPerRequest: null });
  const ctx = createContext(env, log, redis);

  await ctx.db.$queryRaw`SELECT 1`;
  await redis.ping();

  await upsertProviderRows(
    ctx.db,
    ctx.providers.all().map((p) => ({
      key: p.info.key,
      displayName: p.info.displayName,
      sendsImageExternally: p.info.sendsImageExternally,
      isMock: p.info.isMock,
      privacyNote: p.info.privacyNote,
      docsUrl: p.info.docsUrl,
      enabled: p.isConfigured(),
    })),
  );
  const availableProviders = ctx.providers.available().map((p) => p.info.key);

  const providerWorker = startWorker(ctx, redis, QUEUES.providerSearch, 5, providerSearch);
  providerWorker.on("failed", (job, err) => {
    if (job && job.attemptsMade >= (job.opts.attempts ?? 1)) void onProviderJobExhausted(ctx, job, err);
  });

  const matchWorker = startWorker(ctx, redis, QUEUES.matchProcess, 4, processMatch);
  matchWorker.on("failed", (job, err) => {
    if (job && job.attemptsMade >= (job.opts.attempts ?? 1)) void onMatchProcessExhausted(ctx, job, err);
  });

  const workers = [
    startWorker(ctx, redis, QUEUES.searchOrchestrate, 5, orchestrate),
    providerWorker,
    matchWorker,
    startWorker(ctx, redis, QUEUES.searchFinalize, 5, finalize),
  ];
  log.info(
    { env: env.NODE_ENV, providers: availableProviders },
    "worker ready",
  );

  let shuttingDown = false;
  const shutdown = async (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    log.info({ signal }, "shutting down; waiting for active jobs");
    await Promise.allSettled(workers.map((w) => w.close()));
    await Promise.allSettled(Object.values(ctx.queues).map((q) => q.close()));
    await ctx.web.fetcher.close().catch(() => undefined);
    await Promise.allSettled([redis.quit(), ctx.db.$disconnect()]);
    process.exit(0);
  };
  process.on("SIGINT", () => void shutdown("SIGINT"));
  process.on("SIGTERM", () => void shutdown("SIGTERM"));
}

main().catch((err: unknown) => {
  log.fatal({ err }, "worker failed to start");
  process.exit(1);
});
