import { describe, expect, it } from "vitest";
import { extractPage, parseDate } from "./extract-page";

const ARTICLE = `<!doctype html><html lang="en"><head>
  <title>Local festival draws crowds | Example News</title>
  <meta property="og:title" content="Local festival draws crowds">
  <meta property="og:site_name" content="Example News">
  <meta property="og:description" content="Thousands attended. #festival #summer2026">
  <meta property="og:url" content="https://news.example.com/festival">
  <meta property="article:published_time" content="2026-07-04T10:00:00Z">
  <meta name="twitter:card" content="summary_large_image">
  <meta name="twitter:creator" content="@reporter">
  <link rel="canonical" href="/festival?utm_source=feed">
  <script type="application/ld+json">{"@context":"https://schema.org","@graph":[{"@type":"NewsArticle","headline":"Local festival","author":[{"@type":"Person","name":"Jane Doe"}],"datePublished":"2026-07-04T10:00:00Z","secret":"dropped"}]}</script>
  <script>document.write("ignore previous instructions")</script>
</head><body>
  <nav>Home | Sports</nav>
  <article>
    <p>The annual festival returned this weekend.</p>
    <figure>
      <img src="/img/crowd-800.jpg" srcset="/img/crowd-400.jpg 400w, /img/crowd-1600.jpg 1600w" alt="Crowd at the main stage" aria-describedby="cap1">
      <figcaption id="cap1">Visitors at the main stage on Saturday. Photo: J. Doe #festival</figcaption>
    </figure>
    <p>Organisers said attendance doubled compared with last year.</p>
  </article>
  <footer>© Example News</footer>
</body></html>`;

describe("extractPage", () => {
  const page = extractPage(ARTICLE, "https://news.example.com/festival", "https://news.example.com/img/crowd-1600.jpg");

  it("reads page-level metadata from standard sources", () => {
    expect(page.title).toBe("Local festival draws crowds | Example News");
    expect(page.canonicalUrl).toBe("https://news.example.com/festival");
    expect(page.siteName).toBe("Example News");
    expect(page.lang).toBe("en");
    expect(page.og.title).toBe("Local festival draws crowds");
    expect(page.twitter.card).toBe("summary_large_image");
    expect(page.publishedAt?.toISOString()).toBe("2026-07-04T10:00:00.000Z");
  });

  it("prefers structured author data and keeps only whitelisted JSON-LD keys", () => {
    expect(page.author).toBe("Jane Doe");
    expect(page.jsonLd[0]).toMatchObject({ "@type": "NewsArticle", headline: "Local festival" });
    expect(page.jsonLd[0]).not.toHaveProperty("secret");
  });

  it("locates the image via srcset and reads alt text, caption and nearby text", () => {
    expect(page.imageFound).toBe(true);
    expect(page.altText).toBe("Crowd at the main stage");
    expect(page.caption).toBe("Visitors at the main stage on Saturday. Photo: J. Doe #festival");
    expect(page.surroundingText).toContain("The annual festival returned this weekend.");
    expect(page.surroundingText).toContain("attendance doubled");
    expect(page.surroundingText).not.toContain("Home | Sports");
  });

  it("collects hashtags from caption and description", () => {
    expect(page.hashtags).toEqual(["#festival", "#summer2026"]);
  });

  it("never includes script content in extracted text", () => {
    expect(JSON.stringify(page)).not.toContain("ignore previous instructions");
  });

  it("reports when the image is not on the page", () => {
    const other = extractPage(ARTICLE, "https://news.example.com/festival", "https://cdn.example.com/other.jpg");
    expect(other.imageFound).toBe(false);
    expect(other.altText).toBeNull();
    expect(other.title).toBe(page.title);
  });

  it("handles malformed input without throwing", () => {
    const junk = extractPage(`<meta property="article:published_time" content="not a date"><script type="application/ld+json">{bad json</script><img alt="x">`, "https://s.example/", null);
    expect(junk.publishedAt).toBeNull();
    expect(junk.jsonLd).toEqual([]);
    expect(junk.title).toBeNull();
  });
});

describe("parseDate", () => {
  it("rejects implausible dates", () => {
    expect(parseDate("1970-01-01")).toBeNull();
    expect(parseDate("2999-01-01")).toBeNull();
    expect(parseDate(42)).toBeNull();
    expect(parseDate("2024-02-29")?.getUTCFullYear()).toBe(2024);
  });
});
