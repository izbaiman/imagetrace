import { searchIdSchema } from "@imagetrace/shared";
import { NextResponse, type NextRequest } from "next/server";
import { assertSameOrigin } from "@/server/csrf";
import { handler } from "@/server/http";
import { deleteSearch, getSearch } from "@/server/searches/service";
import { requireUser } from "@/server/session";

export const dynamic = "force-dynamic";

export const GET = handler(async (_request: NextRequest, ctx: RouteContext<"/api/searches/[id]">) => {
  const user = await requireUser();
  const id = searchIdSchema.parse((await ctx.params).id);
  return NextResponse.json(await getSearch(user.id, id));
});

export const DELETE = handler(async (request: NextRequest, ctx: RouteContext<"/api/searches/[id]">) => {
  assertSameOrigin(request);
  const user = await requireUser();
  const id = searchIdSchema.parse((await ctx.params).id);
  await deleteSearch(user.id, id);
  return new NextResponse(null, { status: 204 });
});
