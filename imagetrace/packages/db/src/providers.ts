import type { PrismaClient } from "./generated/prisma/client";

export interface ProviderRowInput {
  key: string;
  displayName: string;
  sendsImageExternally: boolean;
  isMock: boolean;
  privacyNote: string;
  docsUrl: string | null;
  enabled: boolean;
}

/**
 * Mirrors the code-defined provider registry into SearchProvider rows
 * (needed for SearchRun foreign keys and for auditing what each provider was).
 */
export async function upsertProviderRows(db: PrismaClient, providers: ProviderRowInput[]): Promise<void> {
  await db.$transaction(
    providers.map((p) =>
      db.searchProvider.upsert({
        where: { key: p.key },
        create: p,
        update: {
          displayName: p.displayName,
          sendsImageExternally: p.sendsImageExternally,
          isMock: p.isMock,
          privacyNote: p.privacyNote,
          docsUrl: p.docsUrl,
          enabled: p.enabled,
        },
      }),
    ),
  );
}
