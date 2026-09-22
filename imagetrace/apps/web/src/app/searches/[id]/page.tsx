import { AppError, searchIdSchema } from "@imagetrace/shared";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { AssistedSearch } from "@/components/assisted-search";
import { DeleteSearchButton } from "@/components/delete-search-button";
import { StatusBadge } from "@/components/status-badge";
import { formatBytes } from "@/lib/api";
import { MatchList } from "@/components/match-list";
import { SearchProgress } from "@/components/search-progress";
import { getSearch, getSearchStatus, listResults } from "@/server/searches/service";
import { getCurrentUser } from "@/server/session";

export default async function SearchPage({ params }: PageProps<"/searches/[id]">) {
  const user = await getCurrentUser();
  if (!user) redirect("/sign-in");

  const parsed = searchIdSchema.safeParse((await params).id);
  if (!parsed.success) notFound();

  const search = await getSearch(user.id, parsed.data).catch((err: unknown) => {
    if (err instanceof AppError && err.code === "NOT_FOUND") notFound();
    throw err;
  });
  const [status, results] = await Promise.all([
    getSearchStatus(user.id, search.id),
    listResults(user.id, search.id, { limit: 50 }),
  ]);

  return (
    <main className="mx-auto flex w-full max-w-4xl flex-1 flex-col gap-6 px-6 py-10">
      <Link href="/" className="text-sm text-zinc-500 underline">
        ← All searches
      </Link>

      <div className="flex flex-col gap-6 sm:flex-row">
        {search.image && (
          // eslint-disable-next-line @next/next/no-img-element -- private, auth-gated image route
          <img
            src={search.image.thumbUrl}
            alt="Uploaded image"
            className="max-h-80 w-full rounded-xl border border-zinc-200 object-contain sm:w-80 dark:border-zinc-800"
          />
        )}
        <dl className="grid flex-1 grid-cols-[auto_1fr] content-start gap-x-6 gap-y-2 text-sm">
          <dt className="text-zinc-500">Status</dt>
          <dd>
            <StatusBadge status={search.status} />
          </dd>
          <dt className="text-zinc-500">File</dt>
          <dd className="truncate">{search.image?.originalName ?? "—"}</dd>
          {search.image && (
            <>
              <dt className="text-zinc-500">Dimensions</dt>
              <dd>
                {search.image.width} × {search.image.height}
              </dd>
              <dt className="text-zinc-500">Original size</dt>
              <dd>{formatBytes(search.image.byteSize)}</dd>
            </>
          )}
          <dt className="text-zinc-500">Created</dt>
          <dd>{new Date(search.createdAt).toLocaleString()}</dd>
          <dt className="text-zinc-500">Auto-delete</dt>
          <dd>{search.expiresAt ? new Date(search.expiresAt).toLocaleDateString() : "—"}</dd>
          <dt className="text-zinc-500">Providers</dt>
          <dd>{search.providerKeys.length ? search.providerKeys.join(", ") : "None selected"}</dd>
        </dl>
      </div>

      {status.runs.length > 0 ? (
        // Remount when runs change (e.g. after adding links) so polling restarts.
        <SearchProgress key={status.runs.map((r) => `${r.providerKey}:${r.status}`).join("|")} initial={status} />
      ) : (
        <p className="rounded-lg border border-zinc-200 p-4 text-sm text-zinc-600 dark:border-zinc-800 dark:text-zinc-400">
          No automatic search was selected for this image. Use assisted search below to add links you find.
        </p>
      )}

      {search.image && (
        <AssistedSearch
          searchId={search.id}
          busy={status.runs.some((r) => r.providerKey === "link-import" && (r.status === "QUEUED" || r.status === "RUNNING"))}
        />
      )}

      <section className="flex flex-col gap-3">
        <h2 className="text-lg font-semibold">Matches</h2>
        <MatchList matches={results.items} hasMore={results.nextCursor !== null} />
      </section>

      <DeleteSearchButton searchId={search.id} />
    </main>
  );
}
