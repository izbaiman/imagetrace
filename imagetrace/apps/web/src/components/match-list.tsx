import type { ImageMatchDto } from "@imagetrace/shared";
import { MockBadge } from "./mock-badge";

const MATCH_LABEL: Record<ImageMatchDto["matchType"], string> = {
  EXACT: "Exact",
  RESIZED: "Resized",
  CROPPED: "Cropped",
  MODIFIED: "Modified",
  CONTAINED: "Contained",
  SIMILAR: "Similar",
  UNKNOWN: "Unclassified",
};

const BASIS_LABEL: Record<string, string> = {
  "page.fullMatchingImages": "full match on page",
  "page.partialMatchingImages": "partial match on page",
  fullMatchingImages: "full match, page unknown",
  partialMatchingImages: "partial match, page unknown",
  visuallySimilarImages: "visually similar",
  pagesWithMatchingImages: "page with matching image",
};

/** "provider:google-vision:page.fullMatchingImages" -> "google-vision: full match on page" */
function describeBasis(basis: string): string {
  const [kind, provider, label] = basis.split(":");
  if (kind !== "provider" || !provider || !label) return basis;
  return `${provider}: ${BASIS_LABEL[label] ?? label}`;
}

/** Minimal result list for Phase 4; the full result cards arrive with the dashboard phase. */
export function MatchList({ matches, hasMore }: { matches: ImageMatchDto[]; hasMore: boolean }) {
  if (matches.length === 0) {
    return <p className="text-sm text-zinc-500">No matches yet.</p>;
  }
  return (
    <div className="flex flex-col gap-2">
      <ul className="divide-y divide-zinc-200 rounded-lg border border-zinc-200 dark:divide-zinc-800 dark:border-zinc-800">
        {matches.map((m) => (
          <li key={m.id} className="flex flex-col gap-1 p-3 text-sm">
            <div className="flex flex-wrap items-center gap-2">
              {m.isMock && <MockBadge />}
              <span className="rounded bg-zinc-100 px-1.5 py-0.5 text-xs dark:bg-zinc-800">
                {MATCH_LABEL[m.matchType]}
                {m.isMock ? " (synthetic)" : " (provider label, unverified)"}
              </span>
              <span className="font-medium">{m.domain ?? "Unknown site"}</span>
              <span className="text-xs text-zinc-500">via {m.providers.join(", ")}</span>
            </div>
            {!m.isMock && (
              <p className="text-xs text-zinc-500">Provider evidence: {m.matchBasis.map(describeBasis).join("; ")}</p>
            )}
            {m.title && <p className="text-zinc-700 dark:text-zinc-300">{m.title}</p>}
            {m.pageUrl &&
              (m.isMock ? (
                // Mock URLs point at reserved example domains; do not present them as real links.
                <span className="break-all text-xs text-zinc-500">{m.pageUrl}</span>
              ) : (
                <a
                  href={m.pageUrl}
                  target="_blank"
                  rel="noopener noreferrer nofollow"
                  referrerPolicy="no-referrer"
                  className="break-all text-xs text-indigo-600 underline dark:text-indigo-400"
                >
                  {m.pageUrl}
                </a>
              ))}
          </li>
        ))}
      </ul>
      {hasMore && <p className="text-xs text-zinc-500">Showing the first {matches.length} matches.</p>}
    </div>
  );
}
