import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "./generated/prisma/client";

export * from "./generated/prisma/client";
export * from "./providers";

function createClient(): PrismaClient {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) {
    throw new Error("DATABASE_URL is not set");
  }
  return new PrismaClient({ adapter: new PrismaPg({ connectionString }) });
}

// One client per process; survives Next.js dev hot reloads.
const globalForPrisma = globalThis as unknown as { __imagetracePrisma?: PrismaClient };

export function getDb(): PrismaClient {
  const cached = globalForPrisma.__imagetracePrisma as { $disconnect(): Promise<void> } | undefined;
  // After `prisma generate`, hot reload loads a new PrismaClient class; a client cached from the
  // old class would not know new columns, so replace it instead of reusing it.
  if (cached && !(cached instanceof PrismaClient)) {
    void cached.$disconnect().catch(() => undefined);
    globalForPrisma.__imagetracePrisma = undefined;
  }
  globalForPrisma.__imagetracePrisma ??= createClient();
  return globalForPrisma.__imagetracePrisma;
}

/** Prisma error codes we handle explicitly. */
export const PRISMA_ERRORS = {
  uniqueViolation: "P2002",
  foreignKeyViolation: "P2003",
  recordNotFound: "P2025",
} as const;

export function prismaErrorCode(err: unknown): string | undefined {
  if (typeof err === "object" && err !== null && "code" in err && typeof err.code === "string") {
    return err.code;
  }
  return undefined;
}
