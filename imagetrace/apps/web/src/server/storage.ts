import "server-only";
import { getServerEnv } from "@imagetrace/config/env";
import { createStorage, type StorageAdapter } from "@imagetrace/core";

let storage: StorageAdapter | undefined;

export function getStorage(): StorageAdapter {
  storage ??= createStorage(getServerEnv());
  return storage;
}
