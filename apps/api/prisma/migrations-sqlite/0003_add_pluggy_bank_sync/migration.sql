-- AlterTable
ALTER TABLE "User" ADD COLUMN "pluggyCredentialsEncrypted" TEXT;

-- CreateTable
CREATE TABLE "PluggyItem" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "userId" TEXT NOT NULL,
    "itemId" TEXT NOT NULL,
    "connectorName" TEXT,
    "status" TEXT,
    "errorCode" TEXT,
    "checkedAt" DATETIME,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "PluggyItem_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "PluggyAccount" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "userId" TEXT NOT NULL,
    "pluggyItemId" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "type" TEXT NOT NULL CHECK ("type" IN ('BANK', 'CREDIT')),
    "name" TEXT NOT NULL,
    "currencyCode" TEXT NOT NULL,
    "sourceId" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "PluggyAccount_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "PluggyAccount_pluggyItemId_fkey" FOREIGN KEY ("pluggyItemId") REFERENCES "PluggyItem" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "PluggyAccount_sourceId_fkey" FOREIGN KEY ("sourceId") REFERENCES "Source" ("id") ON DELETE SET NULL ON UPDATE CASCADE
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

-- Rebuild "ImportBatch" so its CHECK constraints match CHECK_CONSTRAINTS
-- (SQLite cannot alter a CHECK constraint in place).
CREATE TABLE "new_ImportBatch" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "userId" TEXT NOT NULL,
    "sourceId" TEXT NOT NULL,
    "fileName" TEXT NOT NULL,
    "format" TEXT NOT NULL CHECK ("format" IN ('CSV', 'OFX', 'PDF_BANRISUL_CC', 'PDF_CRESOL_STATEMENT', 'PLUGGY')),
    "status" TEXT NOT NULL DEFAULT 'COMPLETED' CHECK ("status" IN ('COMPLETED')),
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ImportBatch_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "ImportBatch_sourceId_fkey" FOREIGN KEY ("sourceId") REFERENCES "Source" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
INSERT INTO "new_ImportBatch" ("id", "userId", "sourceId", "fileName", "format", "status", "createdAt") SELECT "id", "userId", "sourceId", "fileName", "format", "status", "createdAt" FROM "ImportBatch";
DROP TABLE "ImportBatch";
ALTER TABLE "new_ImportBatch" RENAME TO "ImportBatch";
CREATE INDEX "ImportBatch_userId_idx" ON "ImportBatch"("userId");
CREATE INDEX "ImportBatch_sourceId_idx" ON "ImportBatch"("sourceId");
