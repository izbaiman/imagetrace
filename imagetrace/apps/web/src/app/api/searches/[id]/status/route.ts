import { searchIdSchema } from "@imagetrace/shared";
import { NextResponse, type NextRequest } from "next/server";
import { handler } from "@/server/http";
import { getSearchStatus } from "@/server/searches/service";
import { requireUser } from "@/server/session";

export const dynamic = "force-dynamic";

export const GET = handler(async (_request: NextRequest, ctx: RouteContext<"/api/searches/[id]/status">) => {
  const user = await requireUser();
  const id = searchIdSchema.parse((await ctx.params).id);
  return NextResponse.json(await getSearchStatus(user.id, id), {
    headers: { "Cache-Control": "no-store" },
  });
});
