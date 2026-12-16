-- Per-person permissions for desk operators (SRS 2.1: the Transport Operator Admin manages "internal
-- station cashier permissions"). An agency can switch off parts of the desk role for one person:
-- selling tickets, checking boarding, handling parcels. NULL means the whole role, as before; the
-- list never adds rights the role doesn't have.
ALTER TABLE "company_staff" ADD COLUMN "desk_permissions" text[];
ALTER TABLE "company_staff" ADD CONSTRAINT "company_staff_desk_permissions_check"
  CHECK ("desk_permissions" IS NULL OR "desk_permissions" <@ ARRAY['tickets', 'boarding', 'parcels']::text[]);
COMMENT ON COLUMN "company_staff"."desk_permissions" IS 'Desk operators only: tickets, boarding, parcels; NULL = all of them';
