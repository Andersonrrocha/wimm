-- AlterTable
ALTER TABLE "User" ADD COLUMN     "pluggyCredentialsEncrypted" TEXT;

-- CreateTable
CREATE TABLE "PluggyItem" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "itemId" TEXT NOT NULL,
    "connectorName" TEXT,
    "status" TEXT,
    "errorCode" TEXT,
    "checkedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PluggyItem_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PluggyAccount" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "pluggyItemId" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "currencyCode" TEXT NOT NULL,
    "sourceId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PluggyAccount_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "PluggyItem_userId_idx" ON "PluggyItem"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "PluggyItem_userId_itemId_key" ON "PluggyItem"("userId", "itemId");

-- CreateIndex
CREATE UNIQUE INDEX "PluggyAccount_sourceId_key" ON "PluggyAccount"("sourceId");

-- CreateIndex
CREATE INDEX "PluggyAccount_userId_idx" ON "PluggyAccount"("userId");

-- CreateIndex
CREATE INDEX "PluggyAccount_pluggyItemId_idx" ON "PluggyAccount"("pluggyItemId");

-- CreateIndex
CREATE UNIQUE INDEX "PluggyAccount_userId_accountId_key" ON "PluggyAccount"("userId", "accountId");

-- AddForeignKey
ALTER TABLE "PluggyItem" ADD CONSTRAINT "PluggyItem_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PluggyAccount" ADD CONSTRAINT "PluggyAccount_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PluggyAccount" ADD CONSTRAINT "PluggyAccount_pluggyItemId_fkey" FOREIGN KEY ("pluggyItemId") REFERENCES "PluggyItem"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PluggyAccount" ADD CONSTRAINT "PluggyAccount_sourceId_fkey" FOREIGN KEY ("sourceId") REFERENCES "Source"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- CHECK constraints (see src/prisma/check-constraints.ts)
ALTER TABLE "ImportBatch" DROP CONSTRAINT "ImportBatch_format_check";
ALTER TABLE "ImportBatch" ADD CONSTRAINT "ImportBatch_format_check"
  CHECK ("format" IN ('CSV', 'OFX', 'PDF_BANRISUL_CC', 'PDF_CRESOL_STATEMENT', 'PLUGGY'));
ALTER TABLE "PluggyAccount" ADD CONSTRAINT "PluggyAccount_type_check"
  CHECK ("type" IN ('BANK', 'CREDIT'));
