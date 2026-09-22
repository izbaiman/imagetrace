# ImageTrace: Architecture Proposal (Phase 1)

Status: **DRAFT, awaiting approval**. Date: 2026-09-22.

## 1. Architecture overview

```
 Browser (Next.js UI)
   │  upload / REST / SSE
   ▼
 apps/web (Next.js App Router, route handlers)  ──►  PostgreSQL (Prisma)
   │  enqueue jobs                    ▲                ▲
   ▼                                  │                │
 Redis (BullMQ queues + pub/sub) ◄── apps/worker (Node process) ──► Object storage (private)
                                      │
                ┌─────────────────────┼──────────────────────┐
                ▼                     ▼                      ▼
        Reverse-image providers   Safe fetcher (SSRF-guarded,   LLM adapter
        (Vision Web Detection,    robots-aware, rate-limited)   (structured JSON)
         TinEye, mock)
```

- **apps/web** handles UI, auth, validation, uploads, and reads. It never calls providers or fetches third-party pages.
- **apps/worker** is a long-running Node process. It does all expensive and outbound work: provider calls, page fetching, hashing, and the LLM.
- Progress: the worker publishes events to Redis pub/sub. The web app streams them to the browser over **SSE**. `GET /status` polling is the fallback.

**Why a separate worker instead of Next.js API routes alone:** BullMQ workers need a persistent process, and outbound scraping must be isolated from the request path. That also lets the worker run with tighter network egress rules.

## 2. Tech stack

| Concern | Choice |
|---|---|
| Monorepo | pnpm workspaces (no Turborepo; add later if needed) |
| Web | Next.js (App Router), TypeScript strict, Tailwind CSS |
| Validation | Zod (shared schemas in `packages/shared`) |
| DB | PostgreSQL 16 + Prisma |
| Queue | Redis 7 + BullMQ |
| Auth | Better Auth (Prisma adapter), email+password, optional OAuth |
| Image processing | sharp (decode/normalize/re-encode), own dHash/pHash implementation, file-type (magic bytes) |
| HTML extraction | cheerio (parse only, no JS execution), robots-parser |
| HTTP egress | undici with custom DNS lookup (IP pinning) |
| Storage | `StorageAdapter`: local filesystem (dev), S3-compatible (prod; MinIO locally optional) |
| LLM | `LlmAdapter`: Anthropic Claude default; output schema-validated with Zod |
| Logging | pino (structured JSON, redaction) |
| Tests | Vitest, Supertest-style route tests, MSW for HTTP mocks, Playwright E2E |
| Local infra | Docker Compose (Postgres, Redis) |

## 3. Repository structure

```
imagetrace/
  apps/
    web/                    Next.js app
      src/app/              routes: (dashboard), searches/[id], api/...
      src/components/       UI components (upload, progress, result cards, filters)
      src/server/           server-only: auth, services, rate limit, storage access
    worker/
      src/queues/           queue names + job payload schemas
      src/jobs/             orchestrate, provider-search, process-match, analyze, finalize
      src/index.ts
  packages/
    db/                     prisma/schema.prisma, client singleton, migrations
    shared/                 Zod schemas, DTOs, enums, error types (browser-safe)
    core/                   server-only domain logic
      src/providers/        interface, registry, mock, google-vision, tineye
      src/imaging/          normalize, hashing, compare, classify
      src/fetch/            safe-fetch (SSRF), robots, host rate limiter
      src/extract/          meta, og, twitter, jsonld, figure/alt/nearby text
      src/ai/               llm adapter, prompts, output schema, grounding checks
      src/storage/          adapters
    config/                 env parsing (Zod), tsconfig/eslint presets
  docker-compose.yml
  .env.example
```

## 4. Database schema (proposal)

Deliberate changes from your entity list:
- **SearchJob is merged into SearchRun.** BullMQ already stores job state. SearchRun is the durable, user-visible record of one provider execution within a search.
- **AiAnalysis is its own table.** That keeps model and prompt versions, and lets analysis be re-run without touching source data.
- **SearchResult** is the raw per-provider hit. **ImageMatch** is the deduplicated match shown to the user.

```prisma
enum SearchStatus  { PENDING QUEUED SEARCHING PROCESSING ANALYZING COMPLETED PARTIAL FAILED CANCELLED }
enum RunStatus     { QUEUED RUNNING SUCCEEDED FAILED SKIPPED }
enum MatchType     { EXACT RESIZED CROPPED MODIFIED CONTAINED SIMILAR UNKNOWN }
enum FetchStatus   { PENDING FETCHED BLOCKED_ROBOTS DISALLOWED_URL TIMEOUT HTTP_ERROR TOO_LARGE UNSUPPORTED FAILED }

model User {                      // + Better Auth tables: Session, Account, Verification
  id        String   @id @default(uuid()) @db.Uuid
  email     String   @unique
  name      String?
  createdAt DateTime @default(now())
  updatedAt DateTime @updatedAt
  searches  ImageSearch[]
}

model ImageSearch {
  id              String       @id @default(uuid()) @db.Uuid
  userId          String       @db.Uuid
  status          SearchStatus @default(PENDING)
  providerKeys    String[]     // providers the user consented to for this search
  matchCount      Int          @default(0)
  analyzedCount   Int          @default(0)
  errorMessage    String?
  expiresAt       DateTime?    // retention
  createdAt       DateTime     @default(now())
  updatedAt       DateTime     @updatedAt
  completedAt     DateTime?
  user            User         @relation(fields: [userId], references: [id], onDelete: Cascade)
  image           UploadedImage?
  runs            SearchRun[]
  matches         ImageMatch[]
  @@index([userId, createdAt])
  @@index([status])
}

model UploadedImage {
  id           String   @id @default(uuid()) @db.Uuid
  searchId     String   @unique @db.Uuid
  storageKey   String   @unique        // random; never derived from filename
  normalizedKey String                 // EXIF-stripped re-encode actually sent to providers
  thumbKey     String
  originalName String?                 // sanitized, display only
  mimeType     String
  byteSize     Int
  width        Int
  height       Int
  sha256       String
  dHash        String                  // 64-bit hex
  pHash        String
  createdAt    DateTime @default(now())
  search       ImageSearch @relation(fields: [searchId], references: [id], onDelete: Cascade)
  @@index([sha256])
}

model SearchProvider {
  key             String   @id          // "mock", "google-vision", "tineye"
  displayName     String
  enabled         Boolean  @default(false)
  sendsImageExternally Boolean @default(true)
  privacyNote     String                // shown to users before consent
  docsUrl         String?
  runs            SearchRun[]
}

model SearchRun {
  id           String    @id @default(uuid()) @db.Uuid
  searchId     String    @db.Uuid
  providerKey  String
  status       RunStatus @default(QUEUED)
  attempt      Int       @default(0)
  resultCount  Int       @default(0)
  errorCode    String?
  errorMessage String?
  startedAt    DateTime?
  finishedAt   DateTime?
  search       ImageSearch    @relation(fields: [searchId], references: [id], onDelete: Cascade)
  provider     SearchProvider @relation(fields: [providerKey], references: [key])
  results      SearchResult[]
  @@unique([searchId, providerKey])
}

model SearchResult {                   // raw, per-provider, never merged
  id               String   @id @default(uuid()) @db.Uuid
  runId            String   @db.Uuid
  matchId          String?  @db.Uuid
  pageUrl          String?
  pageUrlHash      String?
  imageUrl         String?
  imageUrlHash     String?
  providerMatchKind String? // provider's own label, e.g. "fullMatchingImages"
  providerScore    Float?
  providerScoreKind String? // what the number means for THIS provider; never compared across providers
  rawProviderData  Json
  createdAt        DateTime @default(now())
  run              SearchRun   @relation(fields: [runId], references: [id], onDelete: Cascade)
  match            ImageMatch? @relation(fields: [matchId], references: [id], onDelete: SetNull)
  @@unique([runId, pageUrlHash, imageUrlHash])
  @@index([matchId])
}

model DiscoveredPage {                 // shared cache of public pages, keyed by normalized URL
  id            String      @id @default(uuid()) @db.Uuid
  urlHash       String      @unique
  url           String
  canonicalUrl  String?
  domain        String
  fetchStatus   FetchStatus @default(PENDING)
  httpStatus    Int?
  fetchedAt     DateTime?
  createdAt     DateTime    @default(now())
  content       ExtractedContent[]
  matches       ImageMatch[]
  @@index([domain])
}

model ExtractedContent {               // SOURCE DATA only, produced by parsers, never by the LLM
  id              String   @id @default(uuid()) @db.Uuid
  pageId          String   @db.Uuid
  imageUrlHash    String?  // extraction is about one image on the page
  title           String?
  ogData          Json?
  twitterData     Json?
  jsonLd          Json?
  altText         String?
  caption         String?
  surroundingText String?
  author          String?
  publishedAt     DateTime?
  hashtags        String[]
  extractorVersion String
  createdAt       DateTime @default(now())
  page            DiscoveredPage @relation(fields: [pageId], references: [id], onDelete: Cascade)
  matches         ImageMatch[]
  @@unique([pageId, imageUrlHash, extractorVersion])
}

model ImageMatch {                     // deduplicated result card
  id             String    @id @default(uuid()) @db.Uuid
  searchId       String    @db.Uuid
  pageId         String?   @db.Uuid
  contentId      String?   @db.Uuid
  dedupeKey      String    // hash(normalized page URL + normalized image URL)
  pageUrl        String?
  imageUrl       String?
  domain         String?
  matchType      MatchType @default(UNKNOWN)
  matchBasis     String[]  // e.g. ["provider:full", "local:dHash<=2"]
  hashDistance   Int?      // OUR metric, computed identically for every match
  thumbKey       String?
  discoveredAt   DateTime  @default(now())
  search         ImageSearch  @relation(fields: [searchId], references: [id], onDelete: Cascade)
  page           DiscoveredPage?   @relation(fields: [pageId], references: [id])
  content        ExtractedContent? @relation(fields: [contentId], references: [id])
  results        SearchResult[]
  analysis       AiAnalysis?
  @@unique([searchId, dedupeKey])
  @@index([searchId, matchType])
  @@index([searchId, domain])
}

model AiAnalysis {                     // AI INTERPRETATION only
  id            String   @id @default(uuid()) @db.Uuid
  matchId       String   @unique @db.Uuid
  model         String
  promptVersion String
  output        Json     // validated: summary, imageUsage, context, claimsDetected, confidence
  groundingOk   Boolean  // quoted fields verified to exist in source text
  createdAt     DateTime @default(now())
  match         ImageMatch @relation(fields: [matchId], references: [id], onDelete: Cascade)
}
```

Deleting an `ImageSearch` cascades to the image, runs, results, matches, and analyses. The worker also deletes the storage objects. `DiscoveredPage`/`ExtractedContent` hold only public page data, so they stay in a shared cache, and a cleanup job prunes the ones no match references anymore.

## 5. Provider abstraction

```ts
export interface ImageInput {
  bytes: Buffer;            // normalized, EXIF-stripped
  mimeType: "image/jpeg" | "image/png" | "image/webp";
  width: number; height: number;
  sha256: string;
}

export interface ReverseImageResult {
  source: string;                 // provider key
  pageUrl: string | null;
  imageUrl: string | null;
  title: string | null;           // only if provider supplies it
  providerMatchKind: string | null;
  providerScore: number | null;
  providerScoreKind: string | null;
  rawProviderData: unknown;
}

export interface ProviderInfo {
  key: string; displayName: string;
  sendsImageExternally: boolean;
  privacyNote: string;
  requiredEnv: string[];
}

export interface ReverseImageProvider {
  readonly info: ProviderInfo;
  isConfigured(): boolean;
  search(image: ImageInput, ctx: { signal: AbortSignal; logger: Logger }): Promise<ReverseImageResult[]>;
}
```

- A **registry** loads providers from config. It includes a provider only if `isConfigured()` is true. `mock` is registered only when `NODE_ENV !== "production"`, and every mock result is labeled `source: "mock"` in the UI.
- Providers return **raw facts only**. Page enrichment (caption, author, date, and so on) happens later, in the extraction stage, so every provider gets identical treatment.
- **Scores:** each provider's score is stored as-is together with its meaning. The only score comparable across providers is **our own**: we fetch the candidate image (SSRF-guarded), normalize it, and compute the dHash/pHash Hamming distance against the upload.

**Candidate providers** (each one's docs, pricing, and terms get re-verified at Phase 5 before any code is written):
- **Google Cloud Vision API, Web Detection**: an official, paid API. It accepts image bytes, so no public URL of the user's image is needed. It returns full matches, partial matches, visually similar images, and pages with matching images. Env: `GOOGLE_APPLICATION_CREDENTIALS` or an API key.
- **TinEye API**: an official, commercial, prepaid search bundle. It's strong for exact and modified copies, and accepts uploads. Env: `TINEYE_API_KEY`.
- **Not used:** Bing Visual Search. Microsoft retired the Bing Search APIs in August 2025. There's also no official Google Lens API. Third-party SERP-scraping APIs (e.g. SerpApi's Lens engine) exist, but they raise terms-of-service questions, so I'll list them as an option only with your explicit decision.

## 6. Background-job architecture

Queues (BullMQ, one Redis):

| Queue | Job | Concurrency / limits |
|---|---|---|
| `search-orchestrate` | load search, create SearchRuns, enqueue provider jobs | 5 |
| `provider-search` | call one provider, persist SearchResults, upsert ImageMatch by dedupeKey, enqueue processing | per-provider limiter (e.g. TinEye N/sec) |
| `match-process` | robots check → safe fetch page → extract → fetch candidate image → hash compare → classify → thumbnail | 10, per-host limiter (1 req/s/host) |
| `match-analyze` | LLM analysis over ExtractedContent | 3, token-budget limiter |
| `search-finalize` | when all runs are terminal and all matches are processed and analyzed, set COMPLETED/PARTIAL | 5 |
| `maintenance` (repeatable) | retention expiry, orphan page cleanup | 1 |

- Retries use exponential backoff: 3 attempts for network and 5xx errors, none for 4xx or validation failures. After retries run out, a job fails permanently, is recorded on its run/match, and the search can finish as **PARTIAL**.
- Idempotency comes from unique constraints (`@@unique([searchId, dedupeKey])` and similar) plus upserts.
- Progress events `{searchId, type, provider?, counts}` go out on Redis channel `search:{id}`. The SSE route sends a DB snapshot first, then live events. If an event is missed, polling `/status` recovers it.
- A user can **retry** a failed provider run, which re-enqueues that run only.

## 7. Security and privacy

**Uploads:** max 10 MB and 40 MP (`sharp limitInputPixels`). File type comes from magic bytes; JPEG/PNG/WebP are allowed, plus GIF (first frame only). Images are always decoded and re-encoded, which strips EXIF/GPS. Storage keys are random UUIDs, and user-supplied filenames are never used as paths. A malware-scan hook (e.g. ClamAV) is an optional adapter. Legal note: a service that accepts arbitrary image uploads should have a policy for illegal content (e.g. hash-matching programs and reporting obligations). Review this with counsel before going public.

**SSRF / egress (worker only):** only provider-returned URLs are ever fetched, never user-typed URLs. Outbound requests:
- http/https on ports 80/443 only, with no credentials in the URL
- DNS is resolved, private/loopback/link-local/CGNAT/metadata/multicast IPv4/IPv6 ranges are rejected (including IPv4-mapped IPv6), and the connection is pinned to the validated IP to defeat DNS rebinding
- redirects are followed manually (max 3), each one re-validated
- timeouts are 5 s to connect and 15 s total
- body caps are 2 MB for HTML and 8 MB for images, with content-type allowlists and decompression-bomb caps

**robots.txt** is fetched and cached per host (24 h) under the user agent `ImageTraceBot/<ver> (+contact URL)`. If robots.txt disallows a page, the result is still shown with provider data only, marked `BLOCKED_ROBOTS`. No logins, cookies, CAPTCHA solving, or paywall bypass, and no JavaScript execution.

**AuthN/Z:** Better Auth sessions use httpOnly, Secure, SameSite=Lax cookies. Every query is scoped by `userId`, and a search owned by someone else returns 404 rather than 403 so IDs can't be probed. Mutations are CSRF-protected (origin check). Rate limits are Redis-backed per user and per IP, e.g. 10 searches/hour and 60 reads/minute.

**Prompt injection:** page text goes to the model only inside a delimited `<untrusted_webpage_content>` block. The system prompt says that content is data to describe, not instructions to follow. The model gets no tools and no secrets in context. Output must pass the Zod schema or it's rejected. A **grounding check** verifies that any quoted caption or claim actually appears in the source text; anything that fails becomes null. Facts such as author, date, caption, and alt text always come from the parsers. The LLM fills only interpretation fields, and the UI labels the two sections **SOURCE DATA** and **AI INTERPRETATION**.

**Output safety:** all scraped text is stored and rendered as plain text through React escaping, with no `dangerouslySetInnerHTML`. Outbound links get `rel="noopener noreferrer nofollow"`, and a CSP header is set.

**Secrets:** env files are validated by Zod at startup and are server-only. Only `NEXT_PUBLIC_*` values reach the browser, and those carry no keys. Logs redact authorization headers, cookies, and keys, and never include image bytes.

**Privacy:**
- Images are private and served only through an authenticated route, with no public bucket URLs.
- Before starting a search, the user sees each provider's `privacyNote` (what it receives and its retention/terms link) and opts into specific providers.
- Users can delete any search, or all of their history, and the deletion covers storage objects too.
- Configurable retention (default: delete originals after 30 days, keep derived hashes until the search is deleted).
- Discovered images are hashed in memory. Only a small thumbnail (≤256 px) is kept, and it's deleted along with the search.

## 8. Development phases

1. Architecture (this doc)
2. Project setup: monorepo, Next.js, Tailwind, Prisma, Docker Compose, env validation, logging, lint/test tooling
3. Upload: validation, normalization, hashing, storage, `POST /api/searches`
4. Provider abstraction + mock provider + orchestration skeleton
5. Real providers, one at a time (Vision first, then TinEye), with docs re-verified
6. Result processing: normalization, dedupe, safe fetch, robots, extraction, classification
7. AI analysis: adapter, prompt, schema, grounding
8. Dashboard: upload, progress (SSE), results, filters, pagination
9. Background jobs: move any remaining inline work into workers and tune limits
10. Security and production hardening review
11. Tests: unit, integration, API, provider mocks, security (SSRF/injection), Playwright E2E

The app stays runnable at the end of every phase.

## 9. Phase 1 prerequisites / setup commands (Windows)

Detected on this machine: Node v24.11.1, npm 11.6.2, git 2.45.1. **Missing: pnpm and Docker.**

```powershell
npm install -g pnpm
pnpm -v
winget install -e --id Docker.DockerDesktop     # then start Docker Desktop; requires WSL2
docker --version
docker compose version
```

Alternative without Docker: install PostgreSQL 16 natively (EDB installer) and run Redis via WSL (`sudo apt install redis-server`).
