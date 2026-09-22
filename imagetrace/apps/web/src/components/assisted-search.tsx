"use client";

import { useRouter } from "next/navigation";
import { type FormEvent, useState } from "react";
import { readApiError } from "@/lib/api";
import { useHydrated } from "@/lib/use-hydrated";

// Public start pages only. ImageTrace does not call these services; the user visits them directly.
const ENGINES = [
  { name: "Google Lens", url: "https://lens.google.com/", hint: "Click the camera / upload button" },
  { name: "Bing Visual Search", url: "https://www.bing.com/visualsearch", hint: "Drag in the image" },
  { name: "Yandex Images", url: "https://yandex.com/images/", hint: "Click the camera icon" },
  { name: "TinEye", url: "https://tineye.com/", hint: "Upload the image" },
];

export function AssistedSearch({ searchId, busy }: { searchId: string; busy: boolean }) {
  const router = useRouter();
  const hydrated = useHydrated();
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  const urls = text
    .split(/[\s,]+/)
    .map((s) => s.trim())
    .filter((s) => /^https?:\/\//i.test(s));

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (urls.length === 0) return;
    setPending(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch(`/api/searches/${searchId}/links`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ urls }),
      });
      if (!res.ok) {
        setError(await readApiError(res));
        return;
      }
      setText("");
      setNotice(`Checking ${urls.length} link${urls.length === 1 ? "" : "s"}…`);
      router.refresh();
    } catch {
      setError("Network error. Try again.");
    } finally {
      setPending(false);
    }
  }

  return (
    <section className="flex flex-col gap-4 rounded-lg border border-zinc-200 p-4 dark:border-zinc-800">
      <div>
        <h2 className="text-lg font-semibold">Assisted search</h2>
        <p className="mt-1 text-sm text-zinc-500">
          Search the large engines yourself, then paste the result links here. ImageTrace visits each page and checks
          whether your image is really on it.
        </p>
      </div>

      <ol className="flex flex-col gap-3 text-sm">
        <li>
          <span className="font-medium">1. Download your image</span>
          <span className="text-zinc-500"> (location and other metadata already removed): </span>
          <a className="btn-secondary ml-1 !px-3 !py-1" href={`/api/searches/${searchId}/image?variant=normalized&download=1`}>
            Download
          </a>
        </li>
        <li className="flex flex-col gap-2">
          <span>
            <span className="font-medium">2. Upload it to one or more engines</span>
            <span className="text-zinc-500"> (opens in a new tab; you upload the image, not ImageTrace):</span>
          </span>
          <div className="flex flex-wrap gap-2">
            {ENGINES.map((e) => (
              <a
                key={e.name}
                href={e.url}
                target="_blank"
                rel="noopener noreferrer"
                referrerPolicy="no-referrer"
                title={e.hint}
                className="btn-secondary !px-3 !py-1"
              >
                {e.name} ↗
              </a>
            ))}
          </div>
          <span className="text-xs text-zinc-500">
            Those services have their own terms and privacy policies. Uploading there shares your image with them.
          </span>
        </li>
        <li className="flex flex-col gap-2">
          <span className="font-medium">3. Paste the page links you found (one per line, up to 50 at a time)</span>
          <form method="post" onSubmit={onSubmit} className="flex flex-col gap-2">
            <textarea
              value={text}
              onChange={(e) => setText(e.target.value)}
              rows={4}
              placeholder={"https://news.example.com/article-with-my-photo\nhttps://blog.example.org/post"}
              className="input font-mono text-sm"
            />
            <div className="flex items-center gap-3">
              <button type="submit" disabled={!hydrated || pending || busy || urls.length === 0} className="btn-primary">
                {pending ? "Adding…" : `Check ${urls.length || ""} link${urls.length === 1 ? "" : "s"}`}
              </button>
              {busy && <span className="text-xs text-zinc-500">Wait for the current check to finish.</span>}
            </div>
          </form>
          {notice && <p className="text-sm text-zinc-500">{notice}</p>}
          {error && (
            <p role="alert" className="text-sm text-red-600 dark:text-red-400">
              {error}
            </p>
          )}
        </li>
      </ol>
    </section>
  );
}
