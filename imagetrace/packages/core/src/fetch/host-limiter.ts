import { setTimeout as sleep } from "node:timers/promises";

/**
 * Politeness: at most one request per host per interval within this process.
 * Requests to the same host are serialized; different hosts proceed in parallel.
 */
export class HostRateLimiter {
  private readonly nextSlot = new Map<string, number>();

  constructor(private readonly defaultIntervalMs = 1_000) {}

  async wait(host: string, intervalMs = this.defaultIntervalMs, signal?: AbortSignal): Promise<void> {
    const key = host.toLowerCase();
    const now = Date.now();
    const slot = Math.max(now, this.nextSlot.get(key) ?? 0);
    this.nextSlot.set(key, slot + intervalMs);
    if (this.nextSlot.size > 10_000) this.prune(now);
    if (slot > now) await sleep(slot - now, undefined, signal ? { signal } : undefined);
  }

  private prune(now: number): void {
    for (const [host, slot] of this.nextSlot) if (slot < now) this.nextSlot.delete(host);
  }
}
