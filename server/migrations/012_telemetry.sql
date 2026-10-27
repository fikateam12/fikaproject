-- System telemetry and auditing (SRS 2.1): every API request is logged for monitoring, and the audit
-- log gets the indexes its viewer filters by.

-- Who made the request (any account type) and its X-Request-Id, to find it in the server logs. The
-- path is the route pattern (/api/v1/bookings/:id), so requests group by endpoint.
ALTER TABLE "api_request_logs" ADD COLUMN "actor_type" varchar(10);
ALTER TABLE "api_request_logs" ADD COLUMN "actor_id" uuid;
ALTER TABLE "api_request_logs" ADD COLUMN "request_id" varchar(20);
CREATE INDEX ON "api_request_logs" ("created_at");
CREATE INDEX ON "api_request_logs" ("created_at") WHERE "status_code" >= 500;

CREATE INDEX ON "audit_logs" ("created_at");
CREATE INDEX ON "audit_logs" ("entity_type", "entity_id");
CREATE INDEX ON "audit_logs" ("actor_id", "created_at");
CREATE INDEX ON "audit_logs" ("action", "created_at");

CREATE INDEX ON "sms_messages" ("status", "created_at");
