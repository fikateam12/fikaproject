-- Longer parcel IDs. Six digits (FK-761932) allowed only a million parcels, and drawing a free ID gets
-- harder as they fill up. New IDs have 8 letters and digits (FK-7H3K9QXM, from the alphabet of booking
-- references, without I, L, O and U); IDs already printed on receipts stay valid.
ALTER TABLE "parcels" DROP CONSTRAINT "parcels_parcel_code_check";
ALTER TABLE "parcels" ADD CONSTRAINT "parcels_parcel_code_check"
  CHECK ("parcel_code" ~ '^FK-([0-9]{6}|[0-9A-HJKMNP-TV-Z]{8})$');
ALTER TABLE "parcel_code_reservations" DROP CONSTRAINT "parcel_code_reservations_parcel_code_check";
ALTER TABLE "parcel_code_reservations" ADD CONSTRAINT "parcel_code_reservations_parcel_code_check"
  CHECK ("parcel_code" ~ '^FK-([0-9]{6}|[0-9A-HJKMNP-TV-Z]{8})$');
