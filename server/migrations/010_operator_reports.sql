-- Operator reports (SRS 2.1): ticket revenue by day, route, channel and payment method, and driver
-- trip logs. Trips now move to departed and arrived on their own, so the indexes follow.

-- Revenue is counted when a booking is paid.
CREATE INDEX ON "bookings" ("confirmed_at") WHERE "status" = 'confirmed';

-- A driver's trips, newest first.
CREATE INDEX ON "trips" ("driver_id", "departure_time");

-- Trips still to depart or to arrive, for the job that moves their status along.
CREATE INDEX ON "trips" ("departure_time") WHERE "status" IN ('scheduled', 'boarding', 'departed');
