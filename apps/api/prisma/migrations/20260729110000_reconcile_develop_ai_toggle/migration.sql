-- Databases deployed from `develop` ran 20260504150000_simplify_ai_mode_to_toggle,
-- a migration from another line of history that this chain does not have: it
-- dropped "aiApiKeyEncrypted" and turned "AiCategorizationMode" into OFF/ON.
-- This chain expects OFF/SERVER/BYOK and the column, so put them back before
-- 20260729120000_enums_to_text runs. Where that migration never ran (every
-- database built from this chain), both statements change nothing.

ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "aiApiKeyEncrypted" TEXT;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM pg_enum e
    JOIN pg_type t ON t.oid = e.enumtypid
    WHERE t.typname = 'AiCategorizationMode' AND e.enumlabel = 'ON'
  ) THEN
    ALTER TABLE "User" ALTER COLUMN "aiCategorizationMode" DROP DEFAULT;
    ALTER TABLE "User" ALTER COLUMN "aiCategorizationMode" TYPE TEXT
      USING "aiCategorizationMode"::TEXT;
    DROP TYPE "AiCategorizationMode";
    CREATE TYPE "AiCategorizationMode" AS ENUM ('OFF', 'SERVER', 'BYOK');
    -- ON meant "use the server's own key", which is now a per-user grant
    -- (the SERVER_AI flag). Start everyone from OFF; the operator grants it.
    UPDATE "User" SET "aiCategorizationMode" = 'OFF' WHERE "aiCategorizationMode" = 'ON';
    ALTER TABLE "User" ALTER COLUMN "aiCategorizationMode" TYPE "AiCategorizationMode"
      USING "aiCategorizationMode"::"AiCategorizationMode";
    ALTER TABLE "User" ALTER COLUMN "aiCategorizationMode" SET DEFAULT 'OFF';
  END IF;
END $$;
