-- Rebuild "UserFeatureFlag" so its CHECK constraints match CHECK_CONSTRAINTS
-- (SQLite cannot alter a CHECK constraint in place).
CREATE TABLE "new_UserFeatureFlag" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "userId" TEXT NOT NULL,
    "flag" TEXT NOT NULL CHECK ("flag" IN ('SERVER_AI', 'CHATGPT_PLAN')),
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "UserFeatureFlag_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
INSERT INTO "new_UserFeatureFlag" ("id", "userId", "flag", "createdAt") SELECT "id", "userId", "flag", "createdAt" FROM "UserFeatureFlag";
DROP TABLE "UserFeatureFlag";
ALTER TABLE "new_UserFeatureFlag" RENAME TO "UserFeatureFlag";
CREATE UNIQUE INDEX "UserFeatureFlag_userId_flag_key" ON "UserFeatureFlag"("userId", "flag");
