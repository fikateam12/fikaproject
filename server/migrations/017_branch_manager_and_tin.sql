-- From the 18 November 2026 meeting: the Branch Manager, who runs one branch (bus park) of an agency,
-- and the agency's TIN (Rwanda Revenue Authority tax number) captured at registration.

-- ── Branch Manager ───────────────────────────────────────────────────────────
-- Like a station desk agent, a branch manager belongs to one bus park.
ALTER TABLE "company_staff" DROP CONSTRAINT IF EXISTS "company_staff_role_check";
ALTER TABLE "company_staff" ADD CONSTRAINT "company_staff_role_check"
  CHECK ("role" IN ('operator_admin', 'branch_manager', 'station_agent'));
ALTER TABLE "company_staff" ADD CONSTRAINT "company_staff_branch_station_check"
  CHECK ("role" <> 'branch_manager' OR "station_id" IS NOT NULL);
COMMENT ON COLUMN "company_staff"."role" IS 'operator_admin | branch_manager | station_agent';
COMMENT ON COLUMN "company_staff"."station_id" IS 'Bus park where a station desk agent works, or that a branch manager runs';

-- ── Agency TIN ───────────────────────────────────────────────────────────────
-- Asked of every new agency; agencies registered before have none until it is filled in.
ALTER TABLE "companies" ADD COLUMN "tin" varchar(9);
CREATE UNIQUE INDEX "companies_tin_key" ON "companies" ("tin") WHERE "tin" IS NOT NULL;
COMMENT ON COLUMN "companies"."tin" IS 'Rwanda Revenue Authority tax identification number (9 digits)';
