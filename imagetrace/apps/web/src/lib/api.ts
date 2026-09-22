import { apiErrorSchema } from "@imagetrace/shared";

/** Extracts a user-facing message from a failed API response. */
export async function readApiError(res: Response): Promise<string> {
  try {
    const parsed = apiErrorSchema.safeParse(await res.json());
    if (parsed.success) return parsed.data.error.message;
  } catch {
    // non-JSON body
  }
  return `Request failed (${res.status}).`;
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}
