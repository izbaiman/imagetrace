import { AppError, searchIdSchema } from "@imagetrace/shared";
import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { assertSameOrigin } from "@/server/csrf";
import { handler } from "@/server/http";
import { enforceRateLimit } from "@/server/rate-limit";
import { importLinks } from "@/server/searches/service";
import { requireUser } from "@/server/session";

export const dynamic = "force-dynamic";

const MAX_BODY_BYTES = 256 * 1024;
const bodySchema = z.object({ urls: z.array(z.unknown()).max(500) });

/** Assisted search: user-submitted result links, verified server-side by the worker. */
export const POST = handler(async (request: NextRequest, ctx: RouteContext<"/api/searches/[id]/links">) => {
  assertSameOrigin(request);
  const user = await requireUser();
  const id = searchIdSchema.parse((await ctx.params).id);
  if (Number(request.headers.get("content-length") ?? 0) > MAX_BODY_BYTES) {
    throw new AppError("PAYLOAD_TOO_LARGE", "Too many links at once.");
  }
  // Each link triggers outbound requests, so imports are rate limited per user.
  await enforceRateLimit(`link-import:${user.id}`, 20, 3600);
  const body = bodySchema.parse(await request.json().catch(() => ({})));
  return NextResponse.json(await importLinks(user.id, id, body.urls), { status: 202 });
});
