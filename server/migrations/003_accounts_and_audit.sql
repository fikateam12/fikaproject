-- Accounts for the five roles of SRS v1.0 section 2, shared rate limiting (sections 3.1 and 8.3)
-- and the append-only, hash-chained audit log (section 8.2).

-- ── Passengers ───────────────────────────────────────────────────────────────
-- Passengers who book by USSD, at a station desk or through a field agent may not have a web
-- password (or, on USSD, a name) yet; they can add them later. Assisted registrations are
-- attributed to the field agent who made them.
ALTER TABLE "users" ALTER COLUMN "full_name" DROP NOT NULL;

ALTER TABLE "users" ALTER COLUMN "password_hash" DROP NOT NULL;

ALTER TABLE "users" ADD COLUMN "registration_channel" varchar(10) NOT NULL DEFAULT 'web';

ALTER TABLE "users" ADD COLUMN "registered_by_agent_id" uuid;

-- Codes are kept as keyed hashes, never in clear, and wrong attempts are counted.
ALTER TABLE "verification_codes" ALTER COLUMN "code" TYPE text;

ALTER TABLE "verification_codes" ADD COLUMN "attempts" int NOT NULL DEFAULT 0;

-- ── Bus company staff: Transport Operator Admins and Station Desk Agents ─────
CREATE TABLE "company_staff" (
  "id" uuid PRIMARY KEY DEFAULT (gen_random_uuid()),
  "company_id" uuid NOT NULL,
  "role" varchar(20) NOT NULL,
  "full_name" varchar(120) NOT NULL,
  "phone_number" varchar(20) UNIQUE,
  "email" varchar(150) UNIQUE,
  "password_hash" text NOT NULL,
  "station_id" uuid,
  "is_active" boolean NOT NULL DEFAULT true,
  "last_login_at" timestamptz,
  "created_at" timestamptz NOT NULL DEFAULT (now()),
  "updated_at" timestamptz NOT NULL DEFAULT (now()),
  CHECK ("role" IN ('operator_admin', 'station_agent')),
  CHECK ("phone_number" IS NOT NULL OR "email" IS NOT NULL),
  CHECK ("role" <> 'station_agent' OR "station_id" IS NOT NULL)
);

-- ── FIKA Field Agents ────────────────────────────────────────────────────────
CREATE SEQUENCE "field_agent_code_seq";

CREATE TABLE "field_agents" (
  "id" uuid PRIMARY KEY DEFAULT (gen_random_uuid()),
  "agent_code" varchar(12) UNIQUE NOT NULL DEFAULT ('FA-' || lpad(nextval('field_agent_code_seq')::text, 5, '0')),
  "full_name" varchar(120) NOT NULL,
  "phone_number" varchar(20) UNIQUE NOT NULL,
  "email" varchar(150) UNIQUE,
  "password_hash" text NOT NULL,
  "home_station_id" uuid,
  "is_active" boolean NOT NULL DEFAULT true,
  "last_login_at" timestamptz,
  "created_by" uuid,
  "created_at" timestamptz NOT NULL DEFAULT (now()),
  "updated_at" timestamptz NOT NULL DEFAULT (now())
);

-- ── Sessions of staff and agents (passengers and admins use user_sessions / admin_sessions) ──
CREATE TABLE "staff_sessions" (
  "id" uuid PRIMARY KEY DEFAULT (gen_random_uuid()),
  "staff_id" uuid,
  "agent_id" uuid,
  "refresh_token" text UNIQUE NOT NULL,
  "ip_address" varchar(45),
  "expires_at" timestamptz NOT NULL,
  "revoked" boolean NOT NULL DEFAULT false,
  "created_at" timestamptz NOT NULL DEFAULT (now()),
  CHECK (num_nonnulls("staff_id", "agent_id") = 1)
);

-- ── Request rate limits shared by every API instance ─────────────────────────
CREATE UNLOGGED TABLE "rate_limits" (
  "key" varchar(200) PRIMARY KEY,
  "window_start" timestamptz NOT NULL,
  "hits" int NOT NULL
);

-- ── Append-only, hash-chained audit log ──────────────────────────────────────
ALTER TABLE "audit_logs" ADD COLUMN "seq" bigint GENERATED ALWAYS AS IDENTITY;

ALTER TABLE "audit_logs" ADD COLUMN "prev_hash" char(64);

ALTER TABLE "audit_logs" ADD COLUMN "hash" char(64);

CREATE UNIQUE INDEX ON "audit_logs" ("seq");

CREATE FUNCTION "audit_log_entry_hash"(e "audit_logs", prev char(64)) RETURNS char(64) LANGUAGE sql STABLE AS $$
  SELECT encode(sha256(convert_to(coalesce(prev, '') || '|' || jsonb_build_object(
    'id', e."id", 'seq', e."seq", 'actor_type', e."actor_type", 'actor_id', e."actor_id",
    'action', e."action", 'entity_type', e."entity_type", 'entity_id', e."entity_id",
    'old_data', e."old_data", 'new_data', e."new_data", 'ip_address', e."ip_address",
    'created_at', to_char(e."created_at" AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')
  )::text, 'UTF8')), 'hex')
$$;

CREATE FUNCTION "audit_logs_chain"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  -- One writer at a time, so every entry links to the entry committed just before it.
  PERFORM pg_advisory_xact_lock(hashtext('audit_logs_chain'));
  SELECT "hash" INTO NEW."prev_hash" FROM "audit_logs" ORDER BY "seq" DESC LIMIT 1;
  NEW."hash" := "audit_log_entry_hash"(NEW, NEW."prev_hash");
  RETURN NEW;
END
$$;

CREATE TRIGGER "audit_logs_chain" BEFORE INSERT ON "audit_logs" FOR EACH ROW EXECUTE FUNCTION "audit_logs_chain"();

CREATE FUNCTION "audit_logs_append_only"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'audit_logs is append-only';
END
$$;

CREATE TRIGGER "audit_logs_no_change" BEFORE UPDATE OR DELETE ON "audit_logs" FOR EACH ROW EXECUTE FUNCTION "audit_logs_append_only"();

CREATE TRIGGER "audit_logs_no_truncate" BEFORE TRUNCATE ON "audit_logs" FOR EACH STATEMENT EXECUTE FUNCTION "audit_logs_append_only"();

-- ── Master System Admin role and its permissions (SRS 2.1 and 2.2) ───────────
INSERT INTO "admin_roles" ("name", "description") VALUES ('master_admin', 'Master System Admin (FIKA corporate oversight)');

INSERT INTO "admin_role_permissions" ("role_id", "permission")
SELECT r."id", p.permission
FROM "admin_roles" r,
  unnest(ARRAY[
    'trips.search', 'boarding.verify', 'parcels.track', 'fleet.manage', 'timetables.manage',
    'rura.view', 'rura.manage', 'reconciliation.global', 'companies.onboard', 'agents.manage',
    'commission.manage', 'apikeys.manage', 'finance.clearinghouse', 'telemetry.view', 'audit.view'
  ]) AS p(permission)
WHERE r."name" = 'master_admin';

-- ── Foreign keys ─────────────────────────────────────────────────────────────
ALTER TABLE "users" ADD FOREIGN KEY ("registered_by_agent_id") REFERENCES "field_agents" ("id") DEFERRABLE INITIALLY IMMEDIATE;

ALTER TABLE "company_staff" ADD FOREIGN KEY ("company_id") REFERENCES "companies" ("id") DEFERRABLE INITIALLY IMMEDIATE;

ALTER TABLE "company_staff" ADD FOREIGN KEY ("station_id") REFERENCES "locations" ("id") DEFERRABLE INITIALLY IMMEDIATE;

ALTER TABLE "field_agents" ADD FOREIGN KEY ("home_station_id") REFERENCES "locations" ("id") DEFERRABLE INITIALLY IMMEDIATE;

ALTER TABLE "field_agents" ADD FOREIGN KEY ("created_by") REFERENCES "admins" ("id") DEFERRABLE INITIALLY IMMEDIATE;

ALTER TABLE "staff_sessions" ADD FOREIGN KEY ("staff_id") REFERENCES "company_staff" ("id") DEFERRABLE INITIALLY IMMEDIATE;

ALTER TABLE "staff_sessions" ADD FOREIGN KEY ("agent_id") REFERENCES "field_agents" ("id") DEFERRABLE INITIALLY IMMEDIATE;

CREATE INDEX ON "company_staff" ("company_id");

CREATE INDEX ON "staff_sessions" ("staff_id");

CREATE INDEX ON "staff_sessions" ("agent_id");

-- ── Comments ─────────────────────────────────────────────────────────────────
COMMENT ON COLUMN "users"."registration_channel" IS 'web | ussd | desk | agent';

COMMENT ON COLUMN "users"."registered_by_agent_id" IS 'Field agent who registered this passenger (SRS 2.1)';

COMMENT ON COLUMN "verification_codes"."code" IS 'Keyed hash of the code, never the code itself';

COMMENT ON TABLE "company_staff" IS 'Bus company accounts: Transport Operator Admins and Station Desk Agents (SRS 2.1)';

COMMENT ON COLUMN "company_staff"."role" IS 'operator_admin | station_agent';

COMMENT ON COLUMN "company_staff"."station_id" IS 'Bus park where a station desk agent works';

COMMENT ON TABLE "field_agents" IS 'FIKA Field Agents (SRS 2.1); agent_code is attached to every assisted booking and registration';

COMMENT ON TABLE "staff_sessions" IS 'Refresh-token sessions of company staff and field agents';

COMMENT ON COLUMN "staff_sessions"."refresh_token" IS 'SHA-256 of the refresh token';

COMMENT ON TABLE "rate_limits" IS 'Per-minute request counters shared by all API instances (SRS 8.3)';

COMMENT ON COLUMN "audit_logs"."hash" IS 'SHA-256 over prev_hash and this entry; any later edit breaks the chain';
