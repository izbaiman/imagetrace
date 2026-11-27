import { dedupeKey, domainOf, normalizeUrl, type ReverseImageResult } from "@imagetrace/core";
import { PRISMA_ERRORS, prismaErrorCode, type Prisma } from "@imagetrace/db";
import type { WorkerContext } from "./context";

const MAX_TITLE_LENGTH = 500;
const MAX_RAW_JSON_BYTES = 64 * 1024;

interface CleanResult {
  key: string;
  pageUrl: string | null;
  imageUrl: string | null;
  domain: string | null;
  title: string | null;
  /** Provider label first, then any local evidence (e.g. hash distances). */
  basis: string[];
  hashDistance: number | null;
  source: ReverseImageResult;
}

/** Provider output is external data: keep only well-formed http(s) URLs and bounded fields. */
function clean(providerKey: string, r: ReverseImageResult): CleanResult | null {
  const pageUrl = normalizeUrl(r.pageUrl);
  const imageUrl = normalizeUrl(r.imageUrl);
  if (!pageUrl && !imageUrl) return null;
  return {
    key: dedupeKey(pageUrl, imageUrl),
    pageUrl,
    imageUrl,
    domain: domainOf(pageUrl ?? imageUrl),
    title: r.title ? r.title.slice(0, MAX_TITLE_LENGTH) : null,
    basis: [`provider:${providerKey}:${r.providerMatchKind ?? "unknown"}`, ...(r.extraBasis ?? []).map((b) => b.slice(0, 200))],
    // Only locally computed pHash distances are stored here; other providers' scores stay provider-specific.
    hashDistance: r.providerScoreKind?.startsWith("local-phash") && r.providerScore !== null ? Math.round(r.providerScore) : null,
    source: r,
  };
}

function boundedJson(value: Record<string, unknown>): Prisma.InputJsonValue {
  const json = JSON.stringify(value);
  if (Buffer.byteLength(json) > MAX_RAW_JSON_BYTES) return { truncated: true, bytes: Buffer.byteLength(json) };
  return JSON.parse(json) as Prisma.InputJsonValue;
}

async function upsertMatch(ctx: WorkerContext, searchId: string, r: CleanResult) {
  const where = { searchId_dedupeKey: { searchId, dedupeKey: r.key } };
  const create: Prisma.ImageMatchUncheckedCreateInput = {
    searchId,
    dedupeKey: r.key,
    pageUrl: r.pageUrl,
    imageUrl: r.imageUrl,
    domain: r.domain,
    matchType: r.source.matchTypeHint ?? "UNKNOWN",
    matchBasis: r.basis,
    hashDistance: r.hashDistance,
  };
  try {
    return await ctx.db.imageMatch.upsert({ where, create, update: {} });
  } catch (err) {
    // Two providers inserting the same match concurrently: the loser retries as an update.
    if (prismaErrorCode(err) !== PRISMA_ERRORS.uniqueViolation) throw err;
    return ctx.db.imageMatch.findUniqueOrThrow({ where });
  }
}

/**
 * Stores raw results and merges them into deduplicated matches.
 * Returns the number of unique results and the ids of matches still awaiting page processing.
 */
export async function persistResults(
  ctx: WorkerContext,
  args: { searchId: string; runId: string; providerKey: string; results: ReverseImageResult[] },
): Promise<{ stored: number; pendingMatchIds: string[] }> {
  const pendingMatchIds = new Set<string>();
  const cleaned = new Map<string, CleanResult>();
  for (const r of args.results) {
    const c = clean(args.providerKey, r);
    if (c && !cleaned.has(c.key)) cleaned.set(c.key, c);
  }

  for (const r of cleaned.values()) {
    const match = await upsertMatch(ctx, args.searchId, r);
    if (match.processStatus === "PENDING") pendingMatchIds.add(match.id);
    const newBasis = r.basis.filter((b) => !match.matchBasis.includes(b));
    const needsType = match.matchType === "UNKNOWN" && r.source.matchTypeHint;
    const needsDistance = match.hashDistance === null && r.hashDistance !== null;
    if (newBasis.length > 0 || needsType || needsDistance) {
      await ctx.db.imageMatch.update({
        where: { id: match.id },
        data: {
          ...(newBasis.length > 0 ? { matchBasis: { push: newBasis } } : {}),
          ...(needsType ? { matchType: r.source.matchTypeHint! } : {}),
          ...(needsDistance ? { hashDistance: r.hashDistance } : {}),
        },
      });
    }

    await ctx.db.searchResult.upsert({
      where: { runId_dedupeKey: { runId: args.runId, dedupeKey: r.key } },
      update: {},
      create: {
        runId: args.runId,
        matchId: match.id,
        dedupeKey: r.key,
        pageUrl: r.pageUrl,
        imageUrl: r.imageUrl,
        title: r.title,
        providerMatchKind: r.source.providerMatchKind,
        providerScore: r.source.providerScore,
        providerScoreKind: r.source.providerScoreKind,
        rawProviderData: boundedJson(r.source.rawProviderData),
      },
    });
  }

  const matchCount = await ctx.db.imageMatch.count({ where: { searchId: args.searchId } });
  await ctx.db.imageSearch.update({ where: { id: args.searchId }, data: { matchCount } });
  return { stored: cleaned.size, pendingMatchIds: [...pendingMatchIds] };
}
