-- RURA sets different fares for some routes depending on the road taken (e.g. Nyabugogo → Kamembe
-- via Huye or via Karongi). via_id is the town that identifies the road; NULL is the direct fare.
ALTER TABLE "location_fares" ADD COLUMN "via_id" uuid;

ALTER TABLE "location_fares" ADD FOREIGN KEY ("via_id") REFERENCES "locations" ("id") DEFERRABLE INITIALLY IMMEDIATE;

COMMENT ON COLUMN "location_fares"."via_id" IS 'Road variant: town the route passes through (NULL = direct fare)';
