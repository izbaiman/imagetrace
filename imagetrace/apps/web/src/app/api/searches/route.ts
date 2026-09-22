import { getServerEnv } from "@imagetrace/config/env";
import { MAX_UPLOAD_BYTES, SITE_CRAWLER_KEY } from "@imagetrace/core";
import { AppError, createSearchFieldsSchema, paginationQuerySchema } from "@imagetrace/shared";
import { NextResponse, type NextRequest } from "next/server";
import { assertSameOrigin } from "@/server/csrf";
import { handler } from "@/server/http";
import { enforceRateLimit } from "@/server/rate-limit";
import { createSearch, listSearches } from "@/server/searches/service";
import { requireUser } from "@/server/session";

export const dynamic = "force-dynamic";

/** Multipart overhead allowance on top of the image itself. */
const MAX_BODY_BYTES = MAX_UPLOAD_BYTES + 64 * 1024;

export const POST = handler(async (request: NextRequest) => {
  assertSameOrigin(request);
  const user = await requireUser();

  // Reject oversized bodies before buffering them.
  const contentLength = Number(request.headers.get("content-length"));
  if (!Number.isFinite(contentLength) || contentLength <= 0) {
    throw new AppError("VALIDATION_ERROR", "Content-Length header is required.");
  }
  if (contentLength > MAX_BODY_BYTES) {
    throw new AppError("PAYLOAD_TOO_LARGE", "The file exceeds the 10 MB limit.");
  }
  if (!request.headers.get("content-type")?.startsWith("multipart/form-data")) {
    throw new AppError("UNSUPPORTED_MEDIA_TYPE", "Expected multipart/form-data.");
  }

  await enforceRateLimit(`search-create:${user.id}`, getServerEnv().SEARCH_RATE_LIMIT_PER_HOUR, 3600);

  const form = await request.formData();
  const file = form.get("image");
  if (!(file instanceof File)) {
    throw new AppError("VALIDATION_ERROR", "Missing 'image' file field.");
  }
  if (file.size > MAX_UPLOAD_BYTES) {
    throw new AppError("PAYLOAD_TOO_LARGE", "The file exceeds the 10 MB limit.");
  }
  const fields = createSearchFieldsSchema.parse({
    providers: form.getAll("providers").filter((v): v is string => typeof v === "string"),
  });

  const strings = (name: string) => form.getAll(name).filter((v): v is string => typeof v === "string");
  const search = await createSearch({
    userId: user.id,
    bytes: Buffer.from(await file.arrayBuffer()),
    filename: file.name,
    providerKeys: fields.providers,
    // Validated by each provider's own schema in the service.
    providerParams: { [SITE_CRAWLER_KEY]: { sites: strings("sites").slice(0, 20) } },
  });
  return NextResponse.json(search, { status: 201, headers: { Location: `/api/searches/${search.id}` } });
});

export const GET = handler(async (request: NextRequest) => {
  const user = await requireUser();
  const query = paginationQuerySchema.parse(Object.fromEntries(request.nextUrl.searchParams));
  return NextResponse.json(await listSearches(user.id, query));
});
