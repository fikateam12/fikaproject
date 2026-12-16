-- What a company API key can read (SRS 2.1 "issue company API keys"). Keys are read-only: a bus
-- company's own systems read its fleet, its routes, timetables and trips, or its revenue reports,
-- through /api/v1/partner with the X-Api-Key header. Keys issued before this read everything.
ALTER TABLE "company_api_keys" ADD COLUMN "scopes" text[] NOT NULL DEFAULT ARRAY['fleet', 'trips', 'reports']::text[];
ALTER TABLE "company_api_keys" ADD CONSTRAINT "company_api_keys_scopes_check"
  CHECK (cardinality("scopes") > 0 AND "scopes" <@ ARRAY['fleet', 'trips', 'reports']::text[]);
COMMENT ON COLUMN "company_api_keys"."scopes" IS 'What the key reads: fleet, trips, reports (read-only)';
