import type { Metadata } from "next";

export const metadata: Metadata = { title: "ImageTraceBot" };

/** Public page linked from the crawler's User-Agent so site owners can see what it does. */
export default function BotPage() {
  return (
    <main className="mx-auto flex w-full max-w-3xl flex-1 flex-col gap-4 px-6 py-12 text-sm leading-6">
      <h1 className="text-2xl font-semibold">ImageTraceBot</h1>
      <p>
        ImageTraceBot visits web pages only when an ImageTrace user asks it to check a specific website or link for
        copies of an image they uploaded. It does not index the web, collect personal data, or follow links outside the
        website it was asked to check.
      </p>
      <h2 className="text-lg font-semibold">What it does</h2>
      <ul className="list-disc pl-6">
        <li>Reads robots.txt first and obeys rules for &quot;ImageTraceBot&quot; (or &quot;*&quot;), including Crawl-delay.</li>
        <li>Honors &lt;meta name=&quot;robots&quot; content=&quot;nofollow&quot;&gt; and rel=&quot;nofollow&quot; links.</li>
        <li>Makes at most about one request per second per host and checks at most 20 pages per site per request.</li>
        <li>Downloads public images only to compare them with the user&apos;s image; they are not stored or republished.</li>
        <li>Never logs in, submits forms, runs scripts, or bypasses paywalls, CAPTCHAs, or access controls.</li>
      </ul>
      <h2 className="text-lg font-semibold">Blocking it</h2>
      <pre className="rounded bg-zinc-100 p-3 font-mono text-xs dark:bg-zinc-900">
        {"User-agent: ImageTraceBot\nDisallow: /"}
      </pre>
    </main>
  );
}
