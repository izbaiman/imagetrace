"use client";

import { useRouter } from "next/navigation";
import { type DragEvent, type FormEvent, useEffect, useMemo, useRef, useState } from "react";
import type { ProviderDto } from "@imagetrace/shared";
import { formatBytes, readApiError } from "@/lib/api";
import { MockBadge } from "./mock-badge";
import { useHydrated } from "@/lib/use-hydrated";

// Client-side checks are for UX only; the server re-validates from magic bytes.
const MAX_BYTES = 10 * 1024 * 1024;
const ACCEPT = ["image/jpeg", "image/png", "image/webp", "image/gif"];

export function UploadForm({ providers }: { providers: ProviderDto[] }) {
  const router = useRouter();
  const hydrated = useHydrated();
  const inputRef = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  // Providers that send the image to a third party are never pre-selected: consent is explicit.
  const [selected, setSelected] = useState<Set<string>>(
    () => new Set(providers.filter((p) => !p.sendsImageExternally && p.input === "none").map((p) => p.key)),
  );
  const [sitesText, setSitesText] = useState("");
  const sites = sitesText
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter(Boolean);
  const needsSites = providers.some((p) => p.input === "websites" && selected.has(p.key));
  const missingSites = needsSites && sites.length === 0;
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [dragging, setDragging] = useState(false);

  const previewUrl = useMemo(() => (file ? URL.createObjectURL(file) : null), [file]);
  useEffect(() => {
    return () => {
      if (previewUrl) URL.revokeObjectURL(previewUrl);
    };
  }, [previewUrl]);

  function choose(candidate: File | undefined) {
    setError(null);
    if (!candidate) return;
    if (!ACCEPT.includes(candidate.type)) {
      setError("Only JPEG, PNG, WebP and GIF images are supported.");
      return;
    }
    if (candidate.size > MAX_BYTES) {
      setError("The file exceeds the 10 MB limit.");
      return;
    }
    setFile(candidate);
  }

  function onDrop(event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
    setDragging(false);
    choose(event.dataTransfer.files[0]);
  }

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!file) return;
    setPending(true);
    setError(null);
    const body = new FormData();
    body.append("image", file);
    for (const key of selected) body.append("providers", key);
    if (needsSites) for (const site of sites) body.append("sites", site);
    try {
      const res = await fetch("/api/searches", { method: "POST", body });
      if (!res.ok) {
        setError(await readApiError(res));
        return;
      }
      const search = (await res.json()) as { id: string };
      router.push(`/searches/${search.id}`);
    } catch {
      setError("Network error. Check your connection and try again.");
    } finally {
      setPending(false);
    }
  }

  return (
    <form method="post" onSubmit={onSubmit} className="flex flex-col gap-4">
      <div
        role="button"
        tabIndex={0}
        onClick={() => inputRef.current?.click()}
        onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && inputRef.current?.click()}
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={onDrop}
        className={`flex min-h-56 cursor-pointer flex-col items-center justify-center gap-3 rounded-xl border-2 border-dashed p-6 text-center transition-colors ${
          dragging
            ? "border-indigo-500 bg-indigo-50 dark:bg-indigo-950/40"
            : "border-zinc-300 hover:border-zinc-400 dark:border-zinc-700 dark:hover:border-zinc-500"
        }`}
      >
        {previewUrl && file ? (
          <>
            {/* eslint-disable-next-line @next/next/no-img-element -- local blob preview */}
            <img src={previewUrl} alt="Selected image preview" className="max-h-64 rounded-lg object-contain" />
            <span className="text-sm text-zinc-500">
              {file.name} · {formatBytes(file.size)} · click to change
            </span>
          </>
        ) : (
          <>
            <span className="text-base font-medium">Drop an image here, or click to choose</span>
            <span className="text-sm text-zinc-500">JPEG, PNG, WebP or GIF · up to 10 MB</span>
          </>
        )}
        <input
          ref={inputRef}
          type="file"
          accept={ACCEPT.join(",")}
          className="hidden"
          onChange={(e) => choose(e.target.files?.[0])}
        />
      </div>

      <fieldset className="rounded-lg border border-zinc-200 p-4 text-sm dark:border-zinc-800">
        <legend className="px-1 font-medium">Search providers</legend>
        {providers.length === 0 ? (
          <p className="text-zinc-500">No search providers are configured, so searches cannot run yet.</p>
        ) : (
          <ul className="flex flex-col gap-3">
            {providers.map((p) => (
              <li key={p.key}>
                <label className="flex cursor-pointer gap-3">
                  <input
                    type="checkbox"
                    className="mt-1"
                    checked={selected.has(p.key)}
                    onChange={(e) => {
                      const next = new Set(selected);
                      if (e.target.checked) next.add(p.key);
                      else next.delete(p.key);
                      setSelected(next);
                    }}
                  />
                  <span className="flex flex-col gap-1">
                    <span className="flex flex-wrap items-center gap-2 font-medium">
                      {p.displayName}
                      {p.isMock && <MockBadge />}
                      <span
                        className={`rounded px-1.5 py-0.5 text-xs font-normal ${
                          p.sendsImageExternally
                            ? "bg-amber-100 text-amber-900 dark:bg-amber-950 dark:text-amber-200"
                            : "bg-zinc-100 text-zinc-600 dark:bg-zinc-800 dark:text-zinc-300"
                        }`}
                      >
                        {p.sendsImageExternally ? "Sends your image to a third party" : "Image stays on this server"}
                      </span>
                    </span>
                    <span className="text-zinc-500">{p.privacyNote}</span>
                  </span>
                </label>
                {p.input === "websites" && selected.has(p.key) && (
                  <label className="ml-7 mt-2 flex flex-col gap-1">
                    <span className="font-medium">Websites to check (one per line, up to 5)</span>
                    <textarea
                      value={sitesText}
                      onChange={(e) => setSitesText(e.target.value)}
                      rows={3}
                      placeholder={"example.com\nhttps://blog.example.org/photos"}
                      className="input font-mono text-sm"
                    />
                    <span className="text-xs text-zinc-500">
                      The crawler starts at each address and follows links on the same site (up to 20 pages per site).
                      Sites that forbid automated access in robots.txt, including Facebook, Instagram and LinkedIn,
                      are skipped. For those, use assisted search after uploading.
                    </span>
                  </label>
                )}
              </li>
            ))}
          </ul>
        )}
        <p className="mt-3 text-zinc-500">
          You can also search Google Lens, Bing, Yandex or TinEye yourself after uploading and add the links you find.
          ImageTrace will check whether your image is really on those pages.
        </p>
      </fieldset>

      {error && (
        <p role="alert" className="text-sm text-red-600 dark:text-red-400">
          {error}
        </p>
      )}

      {missingSites && <p className="text-sm text-zinc-500">Enter at least one website for the crawler.</p>}
      <button
        type="submit"
        disabled={!hydrated || !file || pending || missingSites}
        className="btn-primary self-start"
      >
        {pending ? "Uploading…" : selected.size === 0 ? "Upload for assisted search" : "Start Search"}
      </button>
    </form>
  );
}
