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

/**
 * One client per generated PrismaClient class, cached on globalThis so dev hot reloads reuse it.
 *
 * Keyed by class because (a) after `prisma generate` hot reload brings a new class whose client
 * knows the new columns, and (b) Next.js can load this module in several bundles at once, each
 * with its own class. Clients are never disconnected here: another bundle may be mid-query.
 */
const globalForPrisma = globalThis as unknown as { __imagetracePrismaByClass?: Map<unknown, PrismaClient> };

export function getDb(): PrismaClient {
  const clients = (globalForPrisma.__imagetracePrismaByClass ??= new Map());
  let client = clients.get(PrismaClient);
  if (!client) {
    client = createClient();
    clients.set(PrismaClient, client);
  }
  return client;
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
