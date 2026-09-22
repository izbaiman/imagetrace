import type { ServerEnv } from "@imagetrace/config/env";
import type { Logger } from "@imagetrace/config/logger";
import { createProviderRegistry, createStorage, QUEUES, type ProviderRegistry, type StorageAdapter } from "@imagetrace/core";
import { getDb, type PrismaClient } from "@imagetrace/db";
import { Queue } from "bullmq";
import type { Redis } from "ioredis";

export interface WorkerContext {
  env: ServerEnv;
  log: Logger;
  db: PrismaClient;
  redis: Redis;
  storage: StorageAdapter;
  providers: ProviderRegistry;
  queues: {
    providerSearch: Queue;
    searchFinalize: Queue;
  };
}

export const DEFAULT_JOB_OPTIONS = {
  removeOnComplete: { age: 3600, count: 1000 },
  removeOnFail: { age: 24 * 3600 },
} as const;

export function createContext(env: ServerEnv, log: Logger, redis: Redis): WorkerContext {
  return {
    env,
    log,
    db: getDb(),
    redis,
    storage: createStorage(env),
    providers: createProviderRegistry(env),
    queues: {
      providerSearch: new Queue(QUEUES.providerSearch, { connection: redis, defaultJobOptions: DEFAULT_JOB_OPTIONS }),
      searchFinalize: new Queue(QUEUES.searchFinalize, { connection: redis, defaultJobOptions: DEFAULT_JOB_OPTIONS }),
    },
  };
}
