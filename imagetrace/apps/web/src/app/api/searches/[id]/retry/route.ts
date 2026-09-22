import { searchIdSchema } from "@imagetrace/shared";
import { NextResponse, type NextRequest } from "next/server";
import { assertSameOrigin } from "@/server/csrf";
import { handler } from "@/server/http";
import { enforceRateLimit } from "@/server/rate-limit";
import { retrySearch } from "@/server/searches/service";
import { requireUser } from "@/server/session";

export const dynamic = "force-dynamic";

export const POST = handler(async (request: NextRequest, ctx: RouteContext<"/api/searches/[id]/retry">) => {
  assertSameOrigin(request);
  const user = await requireUser();
  const id = searchIdSchema.parse((await ctx.params).id);
  await enforceRateLimit(`search-retry:${user.id}`, 20, 3600);
  return NextResponse.json(await retrySearch(user.id, id), { status: 202 });
});
