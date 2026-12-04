-- AlterTable
ALTER TABLE "Organization" ADD COLUMN     "individualPricesJson" JSONB;

-- CreateTable
CREATE TABLE "ClientProposalLink" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "vars" JSONB NOT NULL,
    "sentAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "sentById" TEXT,
    "sentByName" TEXT,
    "openCount" INTEGER NOT NULL DEFAULT 0,
    "firstOpenedAt" TIMESTAMP(3),
    "lastOpenedAt" TIMESTAMP(3),

    CONSTRAINT "ClientProposalLink_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ClientProposalLink_organizationId_sentAt_idx" ON "ClientProposalLink"("organizationId", "sentAt");

-- AddForeignKey
ALTER TABLE "ClientProposalLink" ADD CONSTRAINT "ClientProposalLink_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

