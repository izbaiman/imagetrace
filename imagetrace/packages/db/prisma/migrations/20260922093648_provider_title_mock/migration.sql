-- AlterTable
ALTER TABLE "SearchProvider" ADD COLUMN     "isMock" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "SearchResult" ADD COLUMN     "title" TEXT;
