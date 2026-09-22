import { z } from "zod";

/** `KEY=` (present but blank) in .env means "not set", not "invalid". */
const optionalString = z.preprocess((v) => (typeof v === "string" && v.trim() === "" ? undefined : v), z.string().trim().min(1).optional());

const serverEnvSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  LOG_LEVEL: z.enum(["fatal", "error", "warn", "info", "debug", "trace"]).default("info"),
  APP_URL: z.url(),
  DATABASE_URL: z.string().regex(/^postgres(ql)?:\/\//, "must be a postgres:// URL"),
  REDIS_URL: z.string().regex(/^rediss?:\/\//, "must be a redis:// or rediss:// URL"),
  BETTER_AUTH_SECRET: z.string().min(32, "must be at least 32 characters"),
  STORAGE_DRIVER: z.enum(["local"]).default("local"),
  /** Relative paths resolve against the process cwd (apps/web or apps/worker). */
  STORAGE_LOCAL_DIR: z.string().min(1).default("../../storage"),
  SEARCH_RATE_LIMIT_PER_HOUR: z.coerce.number().int().positive().default(10),
  /** Searches and their images are deleted automatically after this many days. */
  SEARCH_RETENTION_DAYS: z.coerce.number().int().min(1).max(365).default(30),

  /** Mock provider: never registered when NODE_ENV=production, regardless of these values. */
  MOCK_PROVIDER_ENABLED: z.stringbool().default(true),
  MOCK_PROVIDER_DELAY_MS: z.coerce.number().int().min(0).max(30_000).default(1500),
  MOCK_PROVIDER_FAIL: z.stringbool().default(false),

  /** Google Cloud Vision Web Detection. Explicit opt-in: it sends user images to Google. */
  GOOGLE_VISION_ENABLED: z.stringbool().default(false),
  /** Absolute path to a service-account JSON key (standard Google ADC variable). */
  GOOGLE_APPLICATION_CREDENTIALS: optionalString,
  GOOGLE_VISION_MAX_RESULTS: z.coerce.number().int().min(1).max(100).default(50),

  /** Watched-websites crawler and link verification (outbound requests to public sites). */
  CRAWLER_ENABLED: z.stringbool().default(true),
  CRAWLER_MAX_PAGES_PER_SITE: z.coerce.number().int().min(1).max(100).default(20),
});

export type ServerEnv = z.infer<typeof serverEnvSchema>;

export class EnvValidationError extends Error {
  constructor(public readonly issues: string[]) {
    super(`Invalid environment configuration:\n  - ${issues.join("\n  - ")}`);
    this.name = "EnvValidationError";
  }
}

export function parseServerEnv(source: Record<string, string | undefined>): ServerEnv {
  const result = serverEnvSchema.safeParse(source);
  if (!result.success) {
    // Report variable names and messages only, never values (they may be secrets).
    const issues = result.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`);
    throw new EnvValidationError(issues);
  }
  return result.data;
}

let cached: ServerEnv | undefined;

/** Validated server environment. Throws on first access if configuration is invalid. */
export function getServerEnv(): ServerEnv {
  cached ??= parseServerEnv(process.env);
  return cached;
}
