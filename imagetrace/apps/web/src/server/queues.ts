import "server-only";
import { randomUUID } from "node:crypto";
import { getServerEnv } from "@imagetrace/config/env";
import { jobIds, QUEUES } from "@imagetrace/core";
import { Queue } from "bullmq";
import { Redis } from "ioredis";

const globalForQueues = globalThis as unknown as { __imagetraceOrchestrateQueue?: Queue };

function getOrchestrateQueue(): Queue {
  globalForQueues.__imagetraceOrchestrateQueue ??= new Queue(QUEUES.searchOrchestrate, {
    connection: new Redis(getServerEnv().REDIS_URL, { maxRetriesPerRequest: 1, connectTimeout: 2_000 }),
    defaultJobOptions: {
      attempts: 3,
      backoff: { type: "exponential", delay: 2_000 },
      removeOnComplete: { age: 3600, count: 1000 },
      removeOnFail: { age: 24 * 3600 },
    },
  });
  return globalForQueues.__imagetraceOrchestrateQueue;
}

export async function enqueueSearch(searchId: string): Promise<void> {
  await getOrchestrateQueue().add("orchestrate", { searchId }, { jobId: jobIds.orchestrate(searchId, randomUUID()) });
}
