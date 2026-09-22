-- CreateEnum
CREATE TYPE "SearchStatus" AS ENUM ('PENDING', 'QUEUED', 'SEARCHING', 'PROCESSING', 'ANALYZING', 'COMPLETED', 'PARTIAL', 'FAILED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "RunStatus" AS ENUM ('QUEUED', 'RUNNING', 'SUCCEEDED', 'FAILED', 'SKIPPED');

-- CreateEnum
CREATE TYPE "MatchType" AS ENUM ('EXACT', 'RESIZED', 'CROPPED', 'MODIFIED', 'CONTAINED', 'SIMILAR', 'UNKNOWN');

-- CreateEnum
CREATE TYPE "FetchStatus" AS ENUM ('PENDING', 'FETCHED', 'BLOCKED_ROBOTS', 'DISALLOWED_URL', 'TIMEOUT', 'HTTP_ERROR', 'TOO_LARGE', 'UNSUPPORTED', 'FAILED');

-- CreateTable
CREATE TABLE "User" (
    "id" UUID NOT NULL,
    "email" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "emailVerified" BOOLEAN NOT NULL DEFAULT false,
    "image" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "User_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ImageSearch" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "status" "SearchStatus" NOT NULL DEFAULT 'PENDING',
    "providerKeys" TEXT[],
    "matchCount" INTEGER NOT NULL DEFAULT 0,
    "analyzedCount" INTEGER NOT NULL DEFAULT 0,
    "errorMessage" TEXT,
    "expiresAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "completedAt" TIMESTAMP(3),

    CONSTRAINT "ImageSearch_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "UploadedImage" (
    "id" UUID NOT NULL,
    "searchId" UUID NOT NULL,
    "storageKey" TEXT NOT NULL,
    "normalizedKey" TEXT NOT NULL,
    "thumbKey" TEXT NOT NULL,
    "originalName" TEXT,
    "mimeType" TEXT NOT NULL,
    "byteSize" INTEGER NOT NULL,
    "width" INTEGER NOT NULL,
    "height" INTEGER NOT NULL,
    "sha256" TEXT NOT NULL,
    "dHash" TEXT NOT NULL,
    "pHash" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "UploadedImage_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SearchProvider" (
    "key" TEXT NOT NULL,
    "displayName" TEXT NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "sendsImageExternally" BOOLEAN NOT NULL DEFAULT true,
    "privacyNote" TEXT NOT NULL,
    "docsUrl" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SearchProvider_pkey" PRIMARY KEY ("key")
);

-- CreateTable
CREATE TABLE "SearchRun" (
    "id" UUID NOT NULL,
    "searchId" UUID NOT NULL,
    "providerKey" TEXT NOT NULL,
    "status" "RunStatus" NOT NULL DEFAULT 'QUEUED',
    "attempt" INTEGER NOT NULL DEFAULT 0,
    "resultCount" INTEGER NOT NULL DEFAULT 0,
    "errorCode" TEXT,
    "errorMessage" TEXT,
    "startedAt" TIMESTAMP(3),
    "finishedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SearchRun_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SearchResult" (
    "id" UUID NOT NULL,
    "runId" UUID NOT NULL,
    "matchId" UUID,
    "dedupeKey" TEXT NOT NULL,
    "pageUrl" TEXT,
    "imageUrl" TEXT,
    "providerMatchKind" TEXT,
    "providerScore" DOUBLE PRECISION,
    "providerScoreKind" TEXT,
    "rawProviderData" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SearchResult_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DiscoveredPage" (
    "id" UUID NOT NULL,
    "urlHash" TEXT NOT NULL,
    "url" TEXT NOT NULL,
    "canonicalUrl" TEXT,
    "domain" TEXT NOT NULL,
    "fetchStatus" "FetchStatus" NOT NULL DEFAULT 'PENDING',
    "httpStatus" INTEGER,
    "fetchedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "DiscoveredPage_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ExtractedContent" (
    "id" UUID NOT NULL,
    "pageId" UUID NOT NULL,
    "imageKey" TEXT NOT NULL DEFAULT '',
    "extractorVersion" TEXT NOT NULL,
    "title" TEXT,
    "ogData" JSONB,
    "twitterData" JSONB,
    "jsonLd" JSONB,
    "altText" TEXT,
    "caption" TEXT,
    "surroundingText" TEXT,
    "author" TEXT,
    "publishedAt" TIMESTAMP(3),
    "hashtags" TEXT[],
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ExtractedContent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ImageMatch" (
    "id" UUID NOT NULL,
    "searchId" UUID NOT NULL,
    "pageId" UUID,
    "contentId" UUID,
    "dedupeKey" TEXT NOT NULL,
    "pageUrl" TEXT,
    "imageUrl" TEXT,
    "domain" TEXT,
    "matchType" "MatchType" NOT NULL DEFAULT 'UNKNOWN',
    "matchBasis" TEXT[],
    "hashDistance" INTEGER,
    "thumbKey" TEXT,
    "discoveredAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ImageMatch_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AiAnalysis" (
    "id" UUID NOT NULL,
    "matchId" UUID NOT NULL,
    "model" TEXT NOT NULL,
    "promptVersion" TEXT NOT NULL,
    "output" JSONB NOT NULL,
    "groundingOk" BOOLEAN NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AiAnalysis_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "User_email_key" ON "User"("email");

-- CreateIndex
CREATE INDEX "ImageSearch_userId_createdAt_idx" ON "ImageSearch"("userId", "createdAt");

-- CreateIndex
CREATE INDEX "ImageSearch_status_idx" ON "ImageSearch"("status");

-- CreateIndex
CREATE INDEX "ImageSearch_expiresAt_idx" ON "ImageSearch"("expiresAt");

-- CreateIndex
CREATE UNIQUE INDEX "UploadedImage_searchId_key" ON "UploadedImage"("searchId");

-- CreateIndex
CREATE UNIQUE INDEX "UploadedImage_storageKey_key" ON "UploadedImage"("storageKey");

-- CreateIndex
CREATE UNIQUE INDEX "UploadedImage_normalizedKey_key" ON "UploadedImage"("normalizedKey");

-- CreateIndex
CREATE UNIQUE INDEX "UploadedImage_thumbKey_key" ON "UploadedImage"("thumbKey");

-- CreateIndex
CREATE INDEX "UploadedImage_sha256_idx" ON "UploadedImage"("sha256");

-- CreateIndex
CREATE INDEX "SearchRun_providerKey_status_idx" ON "SearchRun"("providerKey", "status");

-- CreateIndex
CREATE UNIQUE INDEX "SearchRun_searchId_providerKey_key" ON "SearchRun"("searchId", "providerKey");

-- CreateIndex
CREATE INDEX "SearchResult_matchId_idx" ON "SearchResult"("matchId");

-- CreateIndex
CREATE UNIQUE INDEX "SearchResult_runId_dedupeKey_key" ON "SearchResult"("runId", "dedupeKey");

-- CreateIndex
CREATE UNIQUE INDEX "DiscoveredPage_urlHash_key" ON "DiscoveredPage"("urlHash");

-- CreateIndex
CREATE INDEX "DiscoveredPage_domain_idx" ON "DiscoveredPage"("domain");

-- CreateIndex
CREATE INDEX "DiscoveredPage_fetchedAt_idx" ON "DiscoveredPage"("fetchedAt");

-- CreateIndex
CREATE UNIQUE INDEX "ExtractedContent_pageId_imageKey_extractorVersion_key" ON "ExtractedContent"("pageId", "imageKey", "extractorVersion");

-- CreateIndex
CREATE INDEX "ImageMatch_searchId_matchType_idx" ON "ImageMatch"("searchId", "matchType");

-- CreateIndex
CREATE INDEX "ImageMatch_searchId_domain_idx" ON "ImageMatch"("searchId", "domain");

-- CreateIndex
CREATE INDEX "ImageMatch_searchId_discoveredAt_idx" ON "ImageMatch"("searchId", "discoveredAt");

-- CreateIndex
CREATE INDEX "ImageMatch_pageId_idx" ON "ImageMatch"("pageId");

-- CreateIndex
CREATE UNIQUE INDEX "ImageMatch_searchId_dedupeKey_key" ON "ImageMatch"("searchId", "dedupeKey");

-- CreateIndex
CREATE UNIQUE INDEX "AiAnalysis_matchId_key" ON "AiAnalysis"("matchId");

-- AddForeignKey
ALTER TABLE "ImageSearch" ADD CONSTRAINT "ImageSearch_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "UploadedImage" ADD CONSTRAINT "UploadedImage_searchId_fkey" FOREIGN KEY ("searchId") REFERENCES "ImageSearch"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SearchRun" ADD CONSTRAINT "SearchRun_searchId_fkey" FOREIGN KEY ("searchId") REFERENCES "ImageSearch"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SearchRun" ADD CONSTRAINT "SearchRun_providerKey_fkey" FOREIGN KEY ("providerKey") REFERENCES "SearchProvider"("key") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SearchResult" ADD CONSTRAINT "SearchResult_runId_fkey" FOREIGN KEY ("runId") REFERENCES "SearchRun"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SearchResult" ADD CONSTRAINT "SearchResult_matchId_fkey" FOREIGN KEY ("matchId") REFERENCES "ImageMatch"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ExtractedContent" ADD CONSTRAINT "ExtractedContent_pageId_fkey" FOREIGN KEY ("pageId") REFERENCES "DiscoveredPage"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ImageMatch" ADD CONSTRAINT "ImageMatch_searchId_fkey" FOREIGN KEY ("searchId") REFERENCES "ImageSearch"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ImageMatch" ADD CONSTRAINT "ImageMatch_pageId_fkey" FOREIGN KEY ("pageId") REFERENCES "DiscoveredPage"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ImageMatch" ADD CONSTRAINT "ImageMatch_contentId_fkey" FOREIGN KEY ("contentId") REFERENCES "ExtractedContent"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AiAnalysis" ADD CONSTRAINT "AiAnalysis_matchId_fkey" FOREIGN KEY ("matchId") REFERENCES "ImageMatch"("id") ON DELETE CASCADE ON UPDATE CASCADE;
