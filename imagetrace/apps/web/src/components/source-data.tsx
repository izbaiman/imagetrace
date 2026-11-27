import type { SourceDataDto } from "@imagetrace/shared";

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <>
      <dt className="text-zinc-500">{label}</dt>
      <dd className="min-w-0 break-words">{children}</dd>
    </>
  );
}

const unknown = <span className="text-zinc-400">not found on page</span>;

/**
 * SOURCE DATA block: values read from the page, shown verbatim as plain text
 * (React escapes it; scraped content is never rendered as HTML).
 */
export function SourceData({ source }: { source: SourceDataDto }) {
  return (
    <details className="rounded-md bg-zinc-50 p-3 text-xs dark:bg-zinc-900/60">
      <summary className="cursor-pointer select-none font-semibold uppercase tracking-wide text-zinc-600 dark:text-zinc-400">
        Source data <span className="font-normal normal-case">(extracted from the page)</span>
      </summary>
      <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1">
        <Row label="Site">{source.siteName ?? unknown}</Row>
        <Row label="Author">{source.author ?? unknown}</Row>
        <Row label="Published">{source.publishedAt ? new Date(source.publishedAt).toLocaleString() : unknown}</Row>
        <Row label="Image use">
          {source.imagePlacement === "in-page"
            ? "shown on the page"
            : source.imagePlacement === "social-preview"
              ? "used as the page's social-media preview image (og:image / twitter:image)"
              : <span className="text-zinc-400">not located in the page markup</span>}
        </Row>
        {source.imageFound && (
          <>
            <Row label="Caption">{source.caption ?? unknown}</Row>
            <Row label="Alt text">{source.altText ?? unknown}</Row>
            <Row label="Nearby text">{source.surroundingText ?? unknown}</Row>
          </>
        )}
        <Row label="Hashtags">{source.hashtags.length ? source.hashtags.join(" ") : unknown}</Row>
        <Row label="Description">{source.description ?? unknown}</Row>
        {source.canonicalUrl && <Row label="Canonical URL">{source.canonicalUrl}</Row>}
      </dl>
    </details>
  );
}
