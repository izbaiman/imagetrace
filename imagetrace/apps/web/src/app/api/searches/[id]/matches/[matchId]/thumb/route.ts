import { searchIdSchema } from "@imagetrace/shared";
import type { NextRequest } from "next/server";
import { handler } from "@/server/http";
import { getMatchThumbnail } from "@/server/searches/service";
import { requireUser } from "@/server/session";

export const dynamic = "force-dynamic";

export const GET = handler(async (_request: NextRequest, ctx: RouteContext<"/api/searches/[id]/matches/[matchId]/thumb">) => {
  const user = await requireUser();
  const { id, matchId } = await ctx.params;
  const thumb = await getMatchThumbnail(user.id, searchIdSchema.parse(id), searchIdSchema.parse(matchId));
  return new Response(new Uint8Array(thumb.bytes), {
    headers: {
      "Content-Type": "image/webp",
      "Content-Length": String(thumb.bytes.byteLength),
      "Cache-Control": "private, max-age=300",
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "default-src 'none'; sandbox",
    },
  });
});
