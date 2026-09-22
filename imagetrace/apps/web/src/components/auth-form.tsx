"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { type FormEvent, useState } from "react";
import { authClient } from "@/lib/auth-client";
import { useHydrated } from "@/lib/use-hydrated";

export function AuthForm({ mode }: { mode: "sign-in" | "sign-up" }) {
  const router = useRouter();
  const hydrated = useHydrated();
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setPending(true);
    const form = new FormData(event.currentTarget);
    const email = String(form.get("email") ?? "");
    const password = String(form.get("password") ?? "");
    const result =
      mode === "sign-up"
        ? await authClient.signUp.email({ email, password, name: String(form.get("name") ?? "") })
        : await authClient.signIn.email({ email, password });
    setPending(false);
    if (result.error) {
      setError(result.error.message ?? "Authentication failed.");
      return;
    }
    router.push("/");
    router.refresh();
  }

  const isSignUp = mode === "sign-up";
  return (
    // method="post" + a submit button disabled until hydration: if client JS fails to load,
    // the browser can never fall back to a GET that puts credentials in the URL and logs.
    <form method="post" onSubmit={onSubmit} className="flex w-full max-w-sm flex-col gap-4">
      <h1 className="text-2xl font-semibold">{isSignUp ? "Create an account" : "Sign in"}</h1>
      {isSignUp && (
        <label className="flex flex-col gap-1 text-sm">
          Name
          <input name="name" required maxLength={100} autoComplete="name" className="input" />
        </label>
      )}
      <label className="flex flex-col gap-1 text-sm">
        Email
        <input name="email" type="email" required autoComplete="email" className="input" />
      </label>
      <label className="flex flex-col gap-1 text-sm">
        Password
        <input
          name="password"
          type="password"
          required
          minLength={10}
          maxLength={128}
          autoComplete={isSignUp ? "new-password" : "current-password"}
          className="input"
        />
        {isSignUp && <span className="text-xs text-zinc-500">At least 10 characters.</span>}
      </label>
      {error && (
        <p role="alert" className="text-sm text-red-600 dark:text-red-400">
          {error}
        </p>
      )}
      <button type="submit" disabled={!hydrated || pending} className="btn-primary">
        {!hydrated ? "Loading…" : pending ? "Please wait…" : isSignUp ? "Create account" : "Sign in"}
      </button>
      <p className="text-sm text-zinc-500">
        {isSignUp ? "Already have an account? " : "No account yet? "}
        <Link className="underline" href={isSignUp ? "/sign-in" : "/sign-up"}>
          {isSignUp ? "Sign in" : "Create one"}
        </Link>
      </p>
    </form>
  );
}
