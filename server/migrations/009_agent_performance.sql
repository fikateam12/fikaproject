-- Field agent performance (SRS 2.1): the hours each agent was at work in the agent portal, and the
-- incentive tiers FIKA pays them by. Bookings and registrations already carry the agent's id.

-- One row per agent and clock hour in which the agent used the portal ("active hours").
CREATE TABLE "agent_activity_hours" (
  "agent_id" uuid NOT NULL,
  "hour" timestamptz NOT NULL,
  PRIMARY KEY ("agent_id", "hour")
);
ALTER TABLE "agent_activity_hours" ADD FOREIGN KEY ("agent_id") REFERENCES "field_agents" ("id");
CREATE INDEX ON "agent_activity_hours" ("hour");

-- What an agent earns in a month, by the number of confirmed assisted bookings that month: the
-- highest tier reached applies to all of them, plus a bonus for each passenger the agent
-- registered that month who has paid for a trip. Set by the master admin.
CREATE TABLE "agent_incentive_tiers" (
  "id" uuid PRIMARY KEY DEFAULT (gen_random_uuid()),
  "min_bookings" int UNIQUE NOT NULL,
  "per_booking_rwf" int NOT NULL,
  "per_conversion_rwf" int NOT NULL,
  "created_at" timestamptz NOT NULL DEFAULT (now()),
  CHECK ("min_bookings" >= 0 AND "per_booking_rwf" >= 0 AND "per_conversion_rwf" >= 0)
);

-- Metrics read bookings and registrations by agent and time.
CREATE INDEX ON "bookings" ("agent_id", "booked_at") WHERE "agent_id" IS NOT NULL;
CREATE INDEX ON "users" ("registered_by_agent_id", "created_at") WHERE "registered_by_agent_id" IS NOT NULL;
