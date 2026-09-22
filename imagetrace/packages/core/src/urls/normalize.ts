import { createHash } from "node:crypto";

/** Query parameters that only track the visitor and never change page content. */
const TRACKING_PARAMS = new Set(["fbclid", "gclid", "dclid", "msclkid", "mc_cid", "mc_eid", "igshid", "_ga", "ref_src"]);
const TRACKING_PREFIXES = ["utm_"];

/**
 * Canonical form used for deduplication only (never for fetching):
 * lowercase scheme/host, no default port, no fragment, no tracking params, sorted query.
 * Returns null for anything that is not an absolute http(s) URL.
 */
export function normalizeUrl(raw: string | null | undefined): string | null {
  if (!raw) return null;
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    return null;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return null;
  if (url.username || url.password) return null;

  url.hash = "";
  const kept = [...url.searchParams.entries()]
    .filter(([k]) => {
      const key = k.toLowerCase();
      return !TRACKING_PARAMS.has(key) && !TRACKING_PREFIXES.some((p) => key.startsWith(p));
    })
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  url.search = new URLSearchParams(kept).toString();
  // URL already lowercases the host and drops default ports.
  let out = url.toString();
  if (url.pathname !== "/" && out.endsWith("/") && !url.search) out = out.slice(0, -1);
  return out;
}

/** Registrable-ish host for display and filtering (lowercased, "www." removed). */
export function domainOf(raw: string | null | undefined): string | null {
  const normalized = normalizeUrl(raw);
  if (!normalized) return null;
  return new URL(normalized).hostname.replace(/^www\./, "");
}

/** Stable key identifying "this image on this page" across providers. */
export function dedupeKey(pageUrl: string | null | undefined, imageUrl: string | null | undefined): string {
  const page = normalizeUrl(pageUrl) ?? "";
  const image = normalizeUrl(imageUrl) ?? "";
  return createHash("sha256").update(`${page}\n${image}`).digest("hex");
}
