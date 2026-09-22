"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { readApiError } from "@/lib/api";

export function DeleteSearchButton({ searchId }: { searchId: string }) {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function onDelete() {
    if (!window.confirm("Delete this search, its uploaded image and all results? This cannot be undone.")) {
      return;
    }
    setPending(true);
    setError(null);
    const res = await fetch(`/api/searches/${searchId}`, { method: "DELETE" });
    setPending(false);
    if (!res.ok) {
      setError(await readApiError(res));
      return;
    }
    router.push("/");
    router.refresh();
  }

  return (
    <div className="flex flex-col gap-1">
      <button type="button" onClick={onDelete} disabled={pending} className="btn-danger self-start">
        {pending ? "Deleting…" : "Delete search and image"}
      </button>
      {error && (
        <p role="alert" className="text-sm text-red-600 dark:text-red-400">
          {error}
        </p>
      )}
    </div>
  );
}
