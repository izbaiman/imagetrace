import { resultsQuerySchema, searchIdSchema } from "@imagetrace/shared";
import { NextResponse, type NextRequest } from "next/server";
import { handler } from "@/server/http";
import { listResults } from "@/server/searches/service";
import { requireUser } from "@/server/session";

export const dynamic = "force-dynamic";

export const GET = handler(async (request: NextRequest, ctx: RouteContext<"/api/searches/[id]/results">) => {
  const user = await requireUser();
  const id = searchIdSchema.parse((await ctx.params).id);
  const query = resultsQuerySchema.parse(Object.fromEntries(request.nextUrl.searchParams));
  return NextResponse.json(await listResults(user.id, id, query));
});
