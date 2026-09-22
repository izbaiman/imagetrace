import { load } from "cheerio";
import { normalizeUrl } from "../urls";

export interface PageImage {
  url: string;
  alt: string | null;
  /** Where the reference came from: img, srcset, og:image, ... */
  source: string;
}

export interface ParsedPage {
  title: string | null;
  canonicalUrl: string | null;
  /** <meta name="robots" content="nofollow"> or equivalent for our bot. */
  noFollow: boolean;
  images: PageImage[];
  links: string[];
}

const MAX_IMAGES = 200;
const MAX_LINKS = 300;
const NON_HTML_EXT = /\.(jpe?g|png|gif|webp|avif|svg|ico|bmp|tiff?|pdf|zip|gz|rar|7z|mp4|webm|mov|mp3|wav|css|js|json|xml|rss|woff2?|ttf|exe|dmg|apk)$/i;

function clean(text: string | undefined): string | null {
  const t = text?.replace(/\s+/g, " ").trim();
  return t ? t.slice(0, 500) : null;
}

/** Picks the widest candidate from a srcset attribute. */
function largestFromSrcset(srcset: string): string | null {
  let best: { url: string; weight: number } | null = null;
  for (const part of srcset.split(",")) {
    const [url, descriptor] = part.trim().split(/\s+/);
    if (!url) continue;
    const weight = descriptor ? parseFloat(descriptor) || 1 : 1;
    if (!best || weight > best.weight) best = { url, weight };
  }
  return best?.url ?? null;
}

/**
 * Extracts images and same-site links from untrusted HTML. Parsing only: no scripts run,
 * nothing is rendered, and all URLs are resolved and normalized (http/https only).
 */
export function parsePage(html: string, pageUrl: string, botToken: string): ParsedPage {
  const $ = load(html);
  const baseHref = $("base[href]").attr("href");
  let base = pageUrl;
  try {
    if (baseHref) base = new URL(baseHref, pageUrl).toString();
  } catch {
    // ignore malformed <base>
  }
  const resolve = (ref: string | undefined): string | null => {
    if (!ref || ref.startsWith("data:") || ref.startsWith("blob:") || ref.startsWith("javascript:")) return null;
    try {
      return normalizeUrl(new URL(ref.trim(), base).toString());
    } catch {
      return null;
    }
  };

  const robotsMeta = [$('meta[name="robots"]').attr("content"), $(`meta[name="${botToken.toLowerCase()}"]`).attr("content")]
    .filter(Boolean)
    .join(",")
    .toLowerCase();
  const noFollow = /\b(nofollow|none)\b/.test(robotsMeta);

  const images = new Map<string, PageImage>();
  const addImage = (ref: string | undefined, alt: string | null, source: string) => {
    const url = resolve(ref);
    if (!url || images.has(url) || images.size >= MAX_IMAGES) return;
    if (/\.svg(\?|$)/i.test(url)) return;
    images.set(url, { url, alt, source });
  };

  const meta = (selector: string) => $(selector).attr("content");
  addImage(meta('meta[property="og:image"]') ?? meta('meta[property="og:image:url"]'), null, "og:image");
  addImage(meta('meta[name="twitter:image"]') ?? meta('meta[property="twitter:image"]'), null, "twitter:image");
  addImage($('link[rel="image_src"]').attr("href"), null, "image_src");

  $("img").each((_, el) => {
    const img = $(el);
    const alt = clean(img.attr("alt"));
    const srcset = img.attr("srcset") ?? img.attr("data-srcset");
    if (srcset) addImage(largestFromSrcset(srcset) ?? undefined, alt, "img[srcset]");
    addImage(img.attr("src"), alt, "img");
    addImage(img.attr("data-src") ?? img.attr("data-original") ?? img.attr("data-lazy-src"), alt, "img[data-src]");
  });
  $("picture source[srcset]").each((_, el) => {
    const alt = clean($(el).closest("picture").find("img").attr("alt"));
    addImage(largestFromSrcset($(el).attr("srcset") ?? "") ?? undefined, alt, "picture");
  });

  const links = new Set<string>();
  if (!noFollow) {
    $("a[href]").each((_, el) => {
      if (links.size >= MAX_LINKS) return false;
      const rel = ($(el).attr("rel") ?? "").toLowerCase();
      if (rel.includes("nofollow")) return;
      const url = resolve($(el).attr("href"));
      if (url && !NON_HTML_EXT.test(new URL(url).pathname)) links.add(url);
    });
  }

  return {
    title: clean($("title").first().text()),
    canonicalUrl: resolve($('link[rel="canonical"]').attr("href")),
    noFollow,
    images: [...images.values()],
    links: [...links],
  };
}
