import { z } from "zod";

// Response shape per https://docs.cloud.google.com/vision/docs/reference/rest/v1/AnnotateImageResponse
// (verified 2026-09-22). Unknown fields are ignored; everything is optional because the API omits empty fields.

const webImage = z.object({ url: z.string().optional() });

const webPage = z.object({
  url: z.string().optional(),
  pageTitle: z.string().optional(),
  fullMatchingImages: z.array(webImage).optional(),
  partialMatchingImages: z.array(webImage).optional(),
});

export const webDetectionSchema = z.object({
  webEntities: z
    .array(z.object({ entityId: z.string().optional(), description: z.string().optional() }))
    .optional(),
  fullMatchingImages: z.array(webImage).optional(),
  partialMatchingImages: z.array(webImage).optional(),
  pagesWithMatchingImages: z.array(webPage).optional(),
  visuallySimilarImages: z.array(webImage).optional(),
  bestGuessLabels: z.array(z.object({ label: z.string().optional(), languageCode: z.string().optional() })).optional(),
});
export type WebDetection = z.infer<typeof webDetectionSchema>;

const statusSchema = z.object({
  code: z.number().optional(),
  message: z.string().optional(),
  status: z.string().optional(),
  /** google.rpc.ErrorInfo entries carry a machine-readable `reason`, e.g. BILLING_DISABLED. */
  details: z.array(z.object({ reason: z.string().optional() }).loose()).optional(),
});

export const annotateResponseSchema = z.object({
  responses: z
    .array(
      z.object({
        webDetection: webDetectionSchema.optional(),
        error: statusSchema.optional(),
      }),
    )
    .min(1),
});

/** Body of a non-2xx response from Google APIs. */
export const googleErrorBodySchema = z.object({ error: statusSchema });
