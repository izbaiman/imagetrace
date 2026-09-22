import { describe, expect, it } from "vitest";
import { dedupeKey, domainOf, normalizeUrl } from "./normalize";

describe("normalizeUrl", () => {
  it("canonicalizes equivalent URLs", () => {
    const variants = [
      "https://Example.COM/a/b?y=2&x=1#frag",
      "https://example.com:443/a/b?x=1&y=2&utm_source=news",
      "https://example.com/a/b/?x=1&y=2&fbclid=abc".replace("/?", "?"),
    ];
    const normalized = new Set(variants.map(normalizeUrl));
    expect(normalized.size).toBe(1);
    expect([...normalized][0]).toBe("https://example.com/a/b?x=1&y=2");
  });

  it("drops trailing slash on non-root paths only", () => {
    expect(normalizeUrl("https://example.com/")).toBe("https://example.com/");
    expect(normalizeUrl("https://example.com/post/")).toBe("https://example.com/post");
  });

  it.each(["javascript:alert(1)", "file:///etc/passwd", "ftp://example.com/x", "not a url", "https://user:pw@example.com/"])(
    "rejects %s",
    (raw) => {
      expect(normalizeUrl(raw)).toBeNull();
    },
  );
});

describe("domainOf", () => {
  it("strips www and lowercases", () => {
    expect(domainOf("https://WWW.Example.org/x")).toBe("example.org");
  });
});

describe("dedupeKey", () => {
  it("is equal for equivalent URLs and differs across images", () => {
    expect(dedupeKey("https://example.com/p?utm_medium=x", "https://cdn.example.com/i.jpg")).toBe(
      dedupeKey("https://EXAMPLE.com/p#top", "https://cdn.example.com/i.jpg"),
    );
    expect(dedupeKey("https://example.com/p", "https://cdn.example.com/a.jpg")).not.toBe(
      dedupeKey("https://example.com/p", "https://cdn.example.com/b.jpg"),
    );
  });
});
