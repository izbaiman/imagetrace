import type { ServerEnv } from "@imagetrace/config/env";
import type { Logger } from "@imagetrace/config/logger";
import {
  createProviderRegistry,
  createStorage,
  createWebToolkit,
  QUEUES,
  type ProviderRegistry,
  type StorageAdapter,
  type WebToolkit,
} from "@imagetrace/core";
import { getDb, type PrismaClient } from "@imagetrace/db";
import { Queue } from "bullmq";
import type { Redis } from "ioredis";

export interface WorkerContext {
  env: ServerEnv;
  log: Logger;
  db: PrismaClient;
  redis: Redis;
  storage: StorageAdapter;
  web: WebToolkit;
  providers: ProviderRegistry;
  queues: {
    providerSearch: Queue;
    matchProcess: Queue;
    searchFinalize: Queue;
  };
}

export const DEFAULT_JOB_OPTIONS = {
  removeOnComplete: { age: 3600, count: 1000 },
  removeOnFail: { age: 24 * 3600 },
} as const;

export function createContext(env: ServerEnv, log: Logger, redis: Redis): WorkerContext {
  const web = createWebToolkit({ appUrl: env.APP_URL, limits: { maxPagesPerSite: env.CRAWLER_MAX_PAGES_PER_SITE } });
  const queue = (name: string) => new Queue(name, { connection: redis, defaultJobOptions: DEFAULT_JOB_OPTIONS });
  return {
    env,
    log,
    db: getDb(),
    redis,
    storage: createStorage(env),
    web,
    providers: createProviderRegistry(env, { toolkit: web }),
    queues: {
      providerSearch: queue(QUEUES.providerSearch),
      matchProcess: queue(QUEUES.matchProcess),
      searchFinalize: queue(QUEUES.searchFinalize),
    },
  };
}
