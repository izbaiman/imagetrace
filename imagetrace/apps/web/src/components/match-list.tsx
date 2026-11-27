import type { ImageMatchDto } from "@imagetrace/shared";
import { MockBadge } from "./mock-badge";
import { SourceData } from "./source-data";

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
  "crawl:hash-match": "found while crawling",
  "import:verified": "link you added, image found on page",
  "import:image-not-found": "link you added, image NOT found on page",
};

const SKIP_REASON: Record<string, string> = {
  ROBOTS_DISALLOWED: "site's robots.txt does not allow it",
  BLOCKED_ADDRESS: "not a public website",
  BLOCKED_PORT: "non-standard port",
  INVALID_URL: "invalid link",
  TIMEOUT: "site did not respond in time",
  HTTP_ERROR: "page returned an error",
  UNSUPPORTED_TYPE: "not a web page",
  TOO_LARGE: "page too large",
  TOO_MANY_REDIRECTS: "too many redirects",
  NETWORK: "site unreachable",
};

/** Turns stored evidence strings into readable text. */
function describeBasis(basis: string): string {
  if (basis.startsWith("local-no-match:")) {
    return "compared locally: the provider's image is NOT a copy of yours";
  }
  if (basis.startsWith("local:")) {
    const parts = basis.slice("local:".length);
    if (parts.startsWith("sha256-identical")) return "compared locally: byte-identical file";
    return `compared locally: ${parts
      .replace(/pHash=(\d+)/, "pHash distance $1/64")
      .replace(/dHash=(\d+)/, "dHash distance $1/64")
      .replace(/colorDiff=([\d.]+)/, "color difference $1")
      .replace(/,(\d+x\d+)$/, ", size $1")
      .replaceAll(",", ", ")}`;
  }
  const [kind, provider, ...rest] = basis.split(":");
  const label = rest.join(":");
  if (kind !== "provider" || !provider || !label) return basis;
  if (label.startsWith("import:not-checked:")) {
    const reason = label.slice("import:not-checked:".length);
    return `link you added, could not be checked (${SKIP_REASON[reason] ?? reason})`;
  }
  return `${provider}: ${BASIS_LABEL[label] ?? label}`;
}

function verificationNote(m: ImageMatchDto): string {
  if (m.isMock) return " (synthetic)";
  if (m.matchBasis.some((b) => b.startsWith("local:"))) return " (verified by image comparison)";
  return " (unverified)";
}

/** Minimal result list; the full result cards arrive with the dashboard phase. */
export function MatchList({ matches, hasMore }: { matches: ImageMatchDto[]; hasMore: boolean }) {
  if (matches.length === 0) {
    return <p className="text-sm text-zinc-500">No matches yet.</p>;
  }
  return (
    <div className="flex flex-col gap-2">
      <ul className="divide-y divide-zinc-200 rounded-lg border border-zinc-200 dark:divide-zinc-800 dark:border-zinc-800">
        {matches.map((m) => (
          <li key={m.id} className="flex gap-3 p-3 text-sm">
            {m.thumbUrl ? (
              // eslint-disable-next-line @next/next/no-img-element -- private, auth-gated thumbnail
              <img src={m.thumbUrl} alt="" className="h-16 w-16 shrink-0 rounded object-cover" />
            ) : (
              <div className="h-16 w-16 shrink-0 rounded bg-zinc-100 dark:bg-zinc-800" aria-hidden />
            )}
            <div className="flex min-w-0 flex-1 flex-col gap-1">
            <div className="flex flex-wrap items-center gap-2">
              {m.isMock && <MockBadge />}
              <span className="rounded bg-zinc-100 px-1.5 py-0.5 text-xs dark:bg-zinc-800">
                {MATCH_LABEL[m.matchType]}
                {verificationNote(m)}
              </span>
              <span className="font-medium">{m.domain ?? "Unknown site"}</span>
              <span className="text-xs text-zinc-500">via {m.providers.join(", ")}</span>
            </div>
            {!m.isMock && <p className="text-xs text-zinc-500">Evidence: {m.matchBasis.map(describeBasis).join("; ")}</p>}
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
            {!m.pageUrl && m.imageUrl && !m.isMock && (
              <a
                href={m.imageUrl}
                target="_blank"
                rel="noopener noreferrer nofollow"
                referrerPolicy="no-referrer"
                className="break-all text-xs text-indigo-600 underline dark:text-indigo-400"
              >
                {m.imageUrl}
              </a>
            )}
            {m.processStatus === "PENDING" && !m.isMock && (
              <p className="text-xs text-zinc-500">Reading page and verifying image…</p>
            )}
            {m.processNote && !m.isMock && <p className="text-xs text-amber-700 dark:text-amber-400">{m.processNote}</p>}
            {m.source && <SourceData source={m.source} />}
            </div>
          </li>
        ))}
      </ul>
      {hasMore && <p className="text-xs text-zinc-500">Showing the first {matches.length} matches.</p>}
    </div>
  );
}
