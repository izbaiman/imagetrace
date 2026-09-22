import "server-only";
import { getServerEnv } from "@imagetrace/config/env";
import { createProviderRegistry, type ProviderRegistry } from "@imagetrace/core";
import type { ProviderDto } from "@imagetrace/shared";

let registry: ProviderRegistry | undefined;

export function getProviderRegistry(): ProviderRegistry {
  registry ??= createProviderRegistry(getServerEnv());
  return registry;
}

/** Providers a user can choose right now, with the privacy information shown before consent. */
export function listAvailableProviders(): ProviderDto[] {
  return getProviderRegistry()
    .availableInfo()
    .map((p) => ({
      key: p.key,
      displayName: p.displayName,
      sendsImageExternally: p.sendsImageExternally,
      privacyNote: p.privacyNote,
      docsUrl: p.docsUrl,
      isMock: p.isMock,
    }));
}
