-- Swahili joins Kinyarwanda, English and French (shared/constants.ts LOCALES).

ALTER TABLE "ussd_sessions" DROP CONSTRAINT IF EXISTS "ussd_sessions_language_check";
ALTER TABLE "ussd_sessions" ADD CONSTRAINT "ussd_sessions_language_check"
  CHECK ("language" IN ('rw', 'en', 'fr', 'sw'));

COMMENT ON COLUMN "user_preferences"."language" IS 'rw | en | fr | sw';
