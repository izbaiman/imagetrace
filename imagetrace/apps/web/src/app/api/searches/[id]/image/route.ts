import { imageVariantSchema, searchIdSchema } from "@imagetrace/shared";
import type { NextRequest } from "next/server";
import { handler } from "@/server/http";
import { getSearchImage } from "@/server/searches/service";
import { requireUser } from "@/server/session";

export const dynamic = "force-dynamic";

/** Serves the owner's private image. There is no public URL for uploaded images. */
export const GET = handler(async (request: NextRequest, ctx: RouteContext<"/api/searches/[id]/image">) => {
  const user = await requireUser();
  const id = searchIdSchema.parse((await ctx.params).id);
  const variant = imageVariantSchema.parse(request.nextUrl.searchParams.get("variant") ?? "thumb");
  const download = request.nextUrl.searchParams.get("download") === "1";
  const image = await getSearchImage(user.id, id, variant);
  // Download = the metadata-stripped copy, for uploading to other search engines yourself.
  const ext = image.contentType === "image/png" ? "png" : image.contentType === "image/webp" ? "webp" : "jpg";
  return new Response(new Uint8Array(image.bytes), {
    headers: {
      "Content-Type": image.contentType,
      "Content-Length": String(image.bytes.byteLength),
      "Cache-Control": "private, no-store",
      "Content-Disposition": download ? `attachment; filename="imagetrace-${id.slice(0, 8)}.${ext}"` : "inline",
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "default-src 'none'; sandbox",
    },
  });
});
