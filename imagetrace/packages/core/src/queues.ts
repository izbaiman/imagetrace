import { z } from "zod";

/** Queue names shared by the web app (producer) and worker (consumer). */
export const QUEUES = {
  searchOrchestrate: "search-orchestrate",
  providerSearch: "provider-search",
  matchProcess: "match-process",
  matchAnalyze: "match-analyze",
  searchFinalize: "search-finalize",
  maintenance: "maintenance",
} as const;

export type QueueName = (typeof QUEUES)[keyof typeof QUEUES];

export const searchEventsChannel = (searchId: string) => `search:${searchId}` as const;

// Job payloads are validated on consumption: Redis contents are not trusted blindly.
export const orchestrateJobSchema = z.object({ searchId: z.uuid() });
export type OrchestrateJob = z.infer<typeof orchestrateJobSchema>;

export const providerSearchJobSchema = z.object({
  searchId: z.uuid(),
  runId: z.uuid(),
  providerKey: z.string().min(1),
});
export type ProviderSearchJob = z.infer<typeof providerSearchJobSchema>;

export const matchProcessJobSchema = z.object({ searchId: z.uuid(), matchId: z.uuid() });
export type MatchProcessJob = z.infer<typeof matchProcessJobSchema>;

export const finalizeJobSchema = z.object({ searchId: z.uuid() });
export type FinalizeJob = z.infer<typeof finalizeJobSchema>;

/** BullMQ custom job ids must not contain ":". */
export const jobIds = {
  orchestrate: (searchId: string, nonce: string) => `orchestrate-${searchId}-${nonce}`,
  providerSearch: (runId: string, attempt: number) => `provider-${runId}-${attempt}`,
  matchProcess: (matchId: string) => `process-${matchId}`,
};
