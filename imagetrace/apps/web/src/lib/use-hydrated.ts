"use client";

import { useSyncExternalStore } from "react";

const subscribe = () => () => {};

/** False during SSR and before hydration; true once client JS is running. */
export function useHydrated(): boolean {
  return useSyncExternalStore(
    subscribe,
    () => true,
    () => false,
  );
}
