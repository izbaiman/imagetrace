import Link from "next/link";
import { CoverageNotice } from "@/components/coverage-notice";
import { StatusBadge } from "@/components/status-badge";
import { UploadForm } from "@/components/upload-form";
import { listAvailableProviders } from "@/server/providers";
import { listSearches } from "@/server/searches/service";
import { getCurrentUser } from "@/server/session";

export default async function Home() {
  const user = await getCurrentUser();

  if (!user) {
    return (
      <main className="mx-auto flex w-full max-w-4xl flex-1 flex-col gap-6 px-6 py-16">
        <h1 className="text-3xl font-semibold tracking-tight">Find where an image appears online</h1>
        <p className="text-lg text-zinc-600 dark:text-zinc-400">
          Upload an image to find publicly accessible pages where it, or modified versions of it,
          appear, across the search providers ImageTrace integrates.
        </p>
        <CoverageNotice />
        <div className="flex gap-3">
          <Link href="/sign-up" className="btn-primary">
            Create an account
          </Link>
          <Link href="/sign-in" className="btn-secondary">
            Sign in
          </Link>
        </div>
      </main>
    );
  }

  const recent = await listSearches(user.id, { limit: 10 });

  return (
    <main className="mx-auto flex w-full max-w-4xl flex-1 flex-col gap-8 px-6 py-10">
      <section className="flex flex-col gap-4">
        <h1 className="text-2xl font-semibold tracking-tight">New search</h1>
        <CoverageNotice />
        <UploadForm providers={listAvailableProviders()} />
      </section>

      <section className="flex flex-col gap-3">
        <h2 className="text-lg font-semibold">Recent searches</h2>
        {recent.items.length === 0 ? (
          <p className="text-sm text-zinc-500">No searches yet.</p>
        ) : (
          <ul className="divide-y divide-zinc-200 rounded-lg border border-zinc-200 dark:divide-zinc-800 dark:border-zinc-800">
            {recent.items.map((s) => (
              <li key={s.id}>
                <Link
                  href={`/searches/${s.id}`}
                  className="flex items-center gap-4 p-3 hover:bg-zinc-50 dark:hover:bg-zinc-900"
                >
                  {s.image && (
                    // eslint-disable-next-line @next/next/no-img-element -- private, auth-gated image route
                    <img src={s.image.thumbUrl} alt="" className="h-12 w-12 rounded object-cover" />
                  )}
                  <span className="flex-1 truncate text-sm">{s.image?.originalName ?? "Untitled image"}</span>
                  <span className="text-xs text-zinc-500">{new Date(s.createdAt).toLocaleString()}</span>
                  <StatusBadge status={s.status} />
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>
    </main>
  );
}
