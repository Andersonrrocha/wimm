-- CreateTable
CREATE TABLE "Transfer" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "userId" TEXT NOT NULL,
    "fromSourceId" TEXT,
    "toSourceId" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "Transfer_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "Transfer_fromSourceId_fkey" FOREIGN KEY ("fromSourceId") REFERENCES "Source" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "Transfer_toSourceId_fkey" FOREIGN KEY ("toSourceId") REFERENCES "Source" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

-- RedefineTables
PRAGMA defer_foreign_keys=ON;
CREATE TABLE "new_Transaction" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "userId" TEXT NOT NULL,
    "sourceId" TEXT,
    "categoryId" TEXT,
    "importBatchId" TEXT,
    "installmentPlanId" TEXT,
    "isProjected" BOOLEAN NOT NULL DEFAULT false,
    "isConfirmedFromImport" BOOLEAN NOT NULL DEFAULT false,
    "recurrenceId" TEXT,
    "transferId" TEXT,
    "transferDismissed" BOOLEAN NOT NULL DEFAULT false,
    "kind" TEXT NOT NULL CHECK ("kind" IN ('INCOME', 'EXPENSE')),
    "amountCents" INTEGER NOT NULL,
    "description" TEXT NOT NULL,
    "occurredAt" DATETIME NOT NULL,
    "fingerprint" TEXT,
    "billingCycleMonth" INTEGER,
    "billingCycleYear" INTEGER,
    "expectedDueDate" DATETIME,
    "installmentCurrent" INTEGER,
    "installmentTotal" INTEGER,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "Transaction_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "Transaction_sourceId_fkey" FOREIGN KEY ("sourceId") REFERENCES "Source" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "Transaction_categoryId_fkey" FOREIGN KEY ("categoryId") REFERENCES "Category" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "Transaction_importBatchId_fkey" FOREIGN KEY ("importBatchId") REFERENCES "ImportBatch" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "Transaction_installmentPlanId_fkey" FOREIGN KEY ("installmentPlanId") REFERENCES "InstallmentPlan" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "Transaction_recurrenceId_fkey" FOREIGN KEY ("recurrenceId") REFERENCES "Recurrence" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "Transaction_transferId_fkey" FOREIGN KEY ("transferId") REFERENCES "Transfer" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);
INSERT INTO "new_Transaction" ("amountCents", "billingCycleMonth", "billingCycleYear", "categoryId", "createdAt", "description", "expectedDueDate", "fingerprint", "id", "importBatchId", "installmentCurrent", "installmentPlanId", "installmentTotal", "isConfirmedFromImport", "isProjected", "kind", "occurredAt", "recurrenceId", "sourceId", "updatedAt", "userId") SELECT "amountCents", "billingCycleMonth", "billingCycleYear", "categoryId", "createdAt", "description", "expectedDueDate", "fingerprint", "id", "importBatchId", "installmentCurrent", "installmentPlanId", "installmentTotal", "isConfirmedFromImport", "isProjected", "kind", "occurredAt", "recurrenceId", "sourceId", "updatedAt", "userId" FROM "Transaction";
DROP TABLE "Transaction";
ALTER TABLE "new_Transaction" RENAME TO "Transaction";
CREATE INDEX "Transaction_userId_occurredAt_idx" ON "Transaction"("userId", "occurredAt");
CREATE INDEX "Transaction_userId_idx" ON "Transaction"("userId");
CREATE INDEX "Transaction_userId_fingerprint_idx" ON "Transaction"("userId", "fingerprint");
CREATE INDEX "Transaction_installmentPlanId_idx" ON "Transaction"("installmentPlanId");
CREATE INDEX "Transaction_recurrenceId_occurredAt_idx" ON "Transaction"("recurrenceId", "occurredAt");
CREATE INDEX "Transaction_transferId_idx" ON "Transaction"("transferId");
PRAGMA defer_foreign_keys=OFF;

-- CreateIndex
CREATE INDEX "Transfer_userId_idx" ON "Transfer"("userId");
