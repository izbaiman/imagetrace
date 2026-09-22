import { existsSync } from "node:fs";
import { GoogleAuth } from "google-auth-library";
import sharp from "sharp";
import { ProviderError, type ProviderErrorCode } from "../errors";
import { type FetchLike, readTextCapped } from "../http";
import type { ImageInput, ProviderContext, ProviderInfo, ReverseImageProvider, ReverseImageResult } from "../types";
import { GOOGLE_VISION_KEY, mapWebDetection } from "./map";
import { annotateResponseSchema, googleErrorBodySchema } from "./schema";

const ENDPOINT = "https://vision.googleapis.com/v1/images:annotate";
const SCOPE = "https://www.googleapis.com/auth/cloud-platform";
/** Google documents a 10 MB JSON request limit; base64 adds ~33%, so keep raw bytes well under. */
const MAX_IMAGE_BYTES = 6 * 1024 * 1024;
const MAX_RESPONSE_BYTES = 5 * 1024 * 1024;

export interface GoogleVisionOptions {
  enabled: boolean;
  /** Path to a service-account JSON key (Application Default Credentials). */
  credentialsFile: string | undefined;
  maxResults: number;
  fetch?: FetchLike;
  /** Injectable for tests; defaults to google-auth-library. */
  getAuthHeaders?: () => Promise<Headers>;
}

/** Google RPC status -> our error codes. */
const STATUS_MAP: Record<string, ProviderErrorCode> = {
  UNAUTHENTICATED: "AUTH_FAILED",
  PERMISSION_DENIED: "AUTH_FAILED",
  RESOURCE_EXHAUSTED: "RATE_LIMITED",
  INVALID_ARGUMENT: "REQUEST_REJECTED",
  FAILED_PRECONDITION: "REQUEST_REJECTED",
  UNAVAILABLE: "UPSTREAM_ERROR",
  INTERNAL: "UPSTREAM_ERROR",
  DEADLINE_EXCEEDED: "TIMEOUT",
};

function codeForHttp(status: number, rpcStatus: string | undefined): ProviderErrorCode {
  if (rpcStatus && STATUS_MAP[rpcStatus]) return STATUS_MAP[rpcStatus];
  if (status === 401 || status === 403) return "AUTH_FAILED";
  if (status === 429) return "RATE_LIMITED";
  if (status >= 500) return "UPSTREAM_ERROR";
  return "REQUEST_REJECTED";
}

/**
 * Specific, safe-to-show messages for well-known configuration problems (no project ids or URLs).
 * Reasons come from google.rpc.ErrorInfo in the error details.
 */
const REASON_MESSAGES: Record<string, string> = {
  BILLING_DISABLED: "Billing is not enabled for the Google Cloud project that owns these credentials.",
  SERVICE_DISABLED: "The Cloud Vision API is not enabled for the Google Cloud project that owns these credentials.",
  API_KEY_INVALID: "The Google Cloud credentials are invalid.",
  ACCESS_TOKEN_SCOPE_INSUFFICIENT: "The Google Cloud credentials do not have access to the Cloud Vision API.",
  IAM_PERMISSION_DENIED: "The service account is not permitted to call the Cloud Vision API.",
};

/** User-facing messages: generic on purpose; Google's raw messages are logged, not shown. */
const USER_MESSAGES: Partial<Record<ProviderErrorCode, string>> = {
  AUTH_FAILED: "Google Cloud Vision rejected the credentials or the API is not enabled for the project.",
  RATE_LIMITED: "Google Cloud Vision rate limit or quota reached.",
  REQUEST_REJECTED: "Google Cloud Vision rejected the request.",
  UPSTREAM_ERROR: "Google Cloud Vision is temporarily unavailable.",
  TIMEOUT: "Google Cloud Vision did not respond in time.",
};

export class GoogleVisionProvider implements ReverseImageProvider {
  readonly info: ProviderInfo = {
    key: GOOGLE_VISION_KEY,
    displayName: "Google Cloud Vision (Web Detection)",
    sendsImageExternally: true,
    privacyNote:
      "Your image (downscaled, with location and other metadata removed) is sent to Google Cloud Vision API. " +
      "Google states that online requests are processed in memory and not persisted to disk, that content is not used to train its models, " +
      "and that it is not shared with third parties. Governed by the Google Cloud terms of the operator of this ImageTrace instance.",
    docsUrl: "https://docs.cloud.google.com/vision/docs/data-usage",
    requiredEnv: ["GOOGLE_VISION_ENABLED", "GOOGLE_APPLICATION_CREDENTIALS"],
    isMock: false,
    selectable: true,
    timeoutMs: 30_000,
  };

  private readonly fetchImpl: FetchLike;
  private readonly getAuthHeaders: () => Promise<Headers>;

  constructor(private readonly options: GoogleVisionOptions) {
    this.fetchImpl = options.fetch ?? ((input, init) => fetch(input, init));
    let auth: GoogleAuth | undefined;
    this.getAuthHeaders =
      options.getAuthHeaders ??
      (() => {
        auth ??= new GoogleAuth({ keyFilename: options.credentialsFile, scopes: [SCOPE] });
        return auth.getRequestHeaders(ENDPOINT);
      });
  }

  isConfigured(): boolean {
    if (!this.options.enabled) return false;
    if (this.options.getAuthHeaders) return true;
    return Boolean(this.options.credentialsFile && existsSync(this.options.credentialsFile));
  }

  parseParams(): null {
    return null;
  }

  private fail(code: ProviderErrorCode, cause?: unknown, reason?: string): ProviderError {
    const message =
      (reason && REASON_MESSAGES[reason]) ?? USER_MESSAGES[code] ?? "Google Cloud Vision request failed.";
    return new ProviderError(this.info.key, code, message, { cause });
  }

  private async prepareImage(image: ImageInput): Promise<Buffer> {
    if (image.bytes.byteLength <= MAX_IMAGE_BYTES) return image.bytes;
    return sharp(image.bytes).resize(1600, 1600, { fit: "inside" }).jpeg({ quality: 85 }).toBuffer();
  }

  async search(image: ImageInput, ctx: ProviderContext): Promise<ReverseImageResult[]> {
    let headers: Headers;
    try {
      headers = await this.getAuthHeaders();
    } catch (err) {
      ctx.logger.error({ err }, "google-vision: could not obtain credentials");
      throw this.fail("AUTH_FAILED", err);
    }
    headers.set("Content-Type", "application/json; charset=utf-8");

    const bytes = await this.prepareImage(image);
    const body = JSON.stringify({
      requests: [
        {
          image: { content: bytes.toString("base64") },
          features: [{ type: "WEB_DETECTION", maxResults: this.options.maxResults }],
        },
      ],
    });

    const response = await this.fetchImpl(ENDPOINT, { method: "POST", headers, body, signal: ctx.signal, redirect: "error" });
    const text = await readTextCapped(response, MAX_RESPONSE_BYTES).catch((err: unknown) => {
      throw this.fail("INVALID_RESPONSE", err);
    });

    if (!response.ok) {
      const parsed = googleErrorBodySchema.safeParse(safeJson(text));
      const rpc = parsed.success ? parsed.data.error : undefined;
      const reason = rpc?.details?.find((d) => d.reason)?.reason;
      ctx.logger.warn(
        { httpStatus: response.status, rpcStatus: rpc?.status, reason, message: rpc?.message },
        "google-vision: request failed",
      );
      throw this.fail(codeForHttp(response.status, rpc?.status), undefined, reason);
    }

    const parsed = annotateResponseSchema.safeParse(safeJson(text));
    if (!parsed.success) {
      ctx.logger.warn({ issues: parsed.error.issues.slice(0, 5) }, "google-vision: unexpected response shape");
      throw this.fail("INVALID_RESPONSE");
    }
    const first = parsed.data.responses[0]!;
    // Per Google's docs, annotations that are present are valid even when `error` is set.
    if (first.error && !first.webDetection) {
      ctx.logger.warn({ rpcStatus: first.error.status, message: first.error.message }, "google-vision: per-image error");
      throw this.fail(codeForHttp(400, first.error.status));
    }
    const results = mapWebDetection(first.webDetection ?? {});
    ctx.logger.info({ resultCount: results.length }, "google-vision: web detection complete");
    return results;
  }
}

function safeJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}
