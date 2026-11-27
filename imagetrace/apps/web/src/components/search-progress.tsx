"use client";

import { type SearchStatusDto, TERMINAL_STATUSES } from "@imagetrace/shared";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { readApiError } from "@/lib/api";
import { MockBadge } from "./mock-badge";

const POLL_MS = 1500;

const RUN_ICON: Record<SearchStatusDto["runs"][number]["status"], string> = {
  QUEUED: "…",
  RUNNING: "⏳",
  SUCCEEDED: "✓",
  FAILED: "✗",
  SKIPPED: "–",
};

/**
 * Polls /status while the search is active and refreshes server-rendered results when
 * anything changes. (Replaced by Server-Sent Events in a later phase; polling stays as fallback.)
 */
export function SearchProgress({ initial }: { initial: SearchStatusDto }) {
  const router = useRouter();
  const [status, setStatus] = useState(initial);
  const [retryError, setRetryError] = useState<string | null>(null);
  const [retrying, setRetrying] = useState(false);
  const lastSignature = useRef(signature(initial));
  const active = !TERMINAL_STATUSES.includes(status.status);

  useEffect(() => {
    if (!active) return;
    const timer = setInterval(async () => {
      const res = await fetch(`/api/searches/${status.id}/status`, { cache: "no-store" }).catch(() => null);
      if (!res?.ok) return;
      const next = (await res.json()) as SearchStatusDto;
      setStatus(next);
      const sig = signature(next);
      if (sig !== lastSignature.current) {
        lastSignature.current = sig;
        router.refresh();
      }
    }, POLL_MS);
    return () => clearInterval(timer);
  }, [active, status.id, router]);

  async function retry() {
    setRetrying(true);
    setRetryError(null);
    const res = await fetch(`/api/searches/${status.id}/retry`, { method: "POST" });
    setRetrying(false);
    if (!res.ok) {
      setRetryError(await readApiError(res));
      return;
    }
    setStatus((await res.json()) as SearchStatusDto);
    router.refresh();
  }

  const done = status.runs.filter((r) => r.status === "SUCCEEDED" || r.status === "FAILED").length;
  const hasFailed = status.runs.some((r) => r.status === "FAILED");

  return (
    <section aria-live="polite" className="flex flex-col gap-3 rounded-lg border border-zinc-200 p-4 dark:border-zinc-800">
      <p className="text-sm font-medium">
        {status.status === "PROCESSING"
          ? "Analyzing page context…"
          : active
          ? `Searching providers… (${done}/${status.runs.length} finished)`
          : status.status === "COMPLETED"
            ? "Search complete."
            : status.status === "PARTIAL"
              ? "Search finished with some provider errors."
              : status.status === "FAILED"
                ? "Search failed."
                : "Search not running."}
      </p>
      <ul className="flex flex-col gap-1 text-sm">
        {status.runs.map((r) => (
          <li key={r.providerKey} className="flex flex-wrap items-center gap-2">
            <span
              aria-hidden
              className={`w-5 text-center ${r.status === "SUCCEEDED" ? "text-emerald-600" : r.status === "FAILED" ? "text-red-600" : ""}`}
            >
              {RUN_ICON[r.status]}
            </span>
            <span>{r.displayName}</span>
            {r.isMock && <MockBadge />}
            <span className="text-zinc-500">
              {r.status === "SUCCEEDED"
                ? `${r.resultCount} result${r.resultCount === 1 ? "" : "s"}`
                : r.status === "FAILED"
                  ? (r.errorMessage ?? "Failed")
                  : r.status.toLowerCase()}
            </span>
          </li>
        ))}
      </ul>
      <p className="text-sm text-zinc-500">
        Found {status.matchCount} potential match{status.matchCount === 1 ? "" : "es"}
      </p>
      {status.matchCount > 0 && (status.status === "PROCESSING" || status.processedCount < status.matchCount) && (
        <p className="text-sm text-zinc-500">
          Reading pages and verifying images… {status.processedCount}/{status.matchCount} complete
        </p>
      )}
      {(hasFailed || status.status === "PENDING") && !active && (
        <div className="flex flex-col gap-1">
          <button type="button" onClick={retry} disabled={retrying} className="btn-secondary self-start">
            {retrying ? "Retrying…" : hasFailed ? "Retry failed providers" : "Start search"}
          </button>
          {retryError && <p role="alert" className="text-sm text-red-600 dark:text-red-400">{retryError}</p>}
        </div>
      )}
    </section>
  );
}

function signature(s: SearchStatusDto): string {
  return `${s.status}|${s.matchCount}|${s.processedCount}|${s.runs.map((r) => r.status).join(",")}`;
}
