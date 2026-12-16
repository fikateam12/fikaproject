-- Amounts of money in whole Rwandan francs. The original schema stored some prices, totals and fees
-- as floating-point numbers (float), which can't hold every amount exactly; the Rwandan franc has no
-- smaller unit, so they become integers like the newer money columns (cash ledger, parcel fees,
-- payouts). Existing values are rounded to the nearest franc. Coordinates, distances, percentages
-- and multipliers stay floating-point: they are not money.
ALTER TABLE "trips" ALTER COLUMN "price_rwf" TYPE int USING round("price_rwf")::int;
ALTER TABLE "routes" ALTER COLUMN "price_rwf" TYPE int USING round("price_rwf")::int;
ALTER TABLE "location_fares" ALTER COLUMN "base_price_rwf" TYPE int USING round("base_price_rwf")::int;
ALTER TABLE "bookings" ALTER COLUMN "total_amount_rwf" TYPE int USING round("total_amount_rwf")::int;
ALTER TABLE "booking_cancellations" ALTER COLUMN "refund_amount" TYPE int USING round("refund_amount")::int;
ALTER TABLE "payments" ALTER COLUMN "amount_rwf" TYPE int USING round("amount_rwf")::int;
ALTER TABLE "payments" ALTER COLUMN "platform_fee_rwf" TYPE int USING round("platform_fee_rwf")::int;
ALTER TABLE "payment_refunds" ALTER COLUMN "amount_rwf" TYPE int USING round("amount_rwf")::int;
ALTER TABLE "platform_fees" ALTER COLUMN "fee_rwf" TYPE int USING round("fee_rwf")::int;
ALTER TABLE "bus_maintenance_logs" ALTER COLUMN "cost_rwf" TYPE int USING round("cost_rwf")::int;
-- A running total across many bookings: bigint, so it never reaches the integer limit.
ALTER TABLE "company_stats_cache" ALTER COLUMN "total_revenue_rwf" TYPE bigint USING round("total_revenue_rwf")::bigint;
