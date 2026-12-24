-- The balance the user states for an account, and the day it refers to.
-- NULL means unknown, which is where every existing source lands.

-- AlterTable
ALTER TABLE "Source"
  ADD COLUMN "balanceCents" INTEGER,
  ADD COLUMN "balanceAsOf" TIMESTAMP(3),
  ADD COLUMN "balanceSetAt" TIMESTAMP(3);
