import { NextResponse } from "next/server";
import { handler } from "@/server/http";
import { listAvailableProviders } from "@/server/providers";
import { requireUser } from "@/server/session";

export const dynamic = "force-dynamic";

/** Providers available for a new search, including what each one receives. */
export const GET = handler(async () => {
  await requireUser();
  return NextResponse.json({ items: listAvailableProviders() });
});
