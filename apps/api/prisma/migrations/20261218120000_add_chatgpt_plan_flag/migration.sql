-- Allow the CHATGPT_PLAN feature flag (see src/prisma/check-constraints.ts)
ALTER TABLE "UserFeatureFlag" DROP CONSTRAINT "UserFeatureFlag_flag_check";
ALTER TABLE "UserFeatureFlag" ADD CONSTRAINT "UserFeatureFlag_flag_check"
  CHECK ("flag" IN ('SERVER_AI', 'CHATGPT_PLAN'));
