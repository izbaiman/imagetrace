-- CreateEnum
CREATE TYPE "MatchProcessStatus" AS ENUM ('PENDING', 'DONE', 'SKIPPED', 'FAILED');

-- AlterTable
ALTER TABLE "ExtractedContent" ADD COLUMN     "canonicalUrl" TEXT,
ADD COLUMN     "description" TEXT,
ADD COLUMN     "imageFound" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "lang" TEXT,
ADD COLUMN     "siteName" TEXT;

-- AlterTable
ALTER TABLE "ImageMatch" ADD COLUMN     "processNote" TEXT,
ADD COLUMN     "processStatus" "MatchProcessStatus" NOT NULL DEFAULT 'PENDING',
ADD COLUMN     "processedAt" TIMESTAMP(3);

-- CreateIndex
CREATE INDEX "ImageMatch_searchId_processStatus_idx" ON "ImageMatch"("searchId", "processStatus");
