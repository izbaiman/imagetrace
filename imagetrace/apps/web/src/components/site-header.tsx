import Link from "next/link";
import type { CurrentUser } from "@/server/session";
import { SignOutButton } from "./sign-out-button";

export function SiteHeader({ user }: { user: CurrentUser | null }) {
  return (
    <header className="border-b border-zinc-200 dark:border-zinc-800">
      <div className="mx-auto flex w-full max-w-4xl items-center justify-between px-6 py-4">
        <Link href="/" className="text-lg font-semibold tracking-tight">
          ImageTrace
        </Link>
        {user ? (
          <div className="flex items-center gap-4">
            <span className="text-sm text-zinc-500">{user.email}</span>
            <SignOutButton />
          </div>
        ) : (
          <Link href="/sign-in" className="text-sm underline">
            Sign in
          </Link>
        )}
      </div>
    </header>
  );
}
