# FIKA entity-relationship diagram

Generated from `server/migrations` by `npm run docs:erd` (SRS 9.1). Do not edit these files by hand.

- `erd.pdf`: one page per area of the system, then the whole schema.
- `erd-accounts.png` (`erd-accounts.mmd`): accounts, sessions and audit.
- `erd-network.png` (`erd-network.mmd`): places, companies, fleet, routes and trips.
- `erd-ticketing.png` (`erd-ticketing.mmd`): bookings, tickets, payments, sms and ussd.
- `erd-parcels.png` (`erd-parcels.mmd`): parcel logistics (srs 6).
- `erd-operations.png` (`erd-operations.mmd`): station desks, field agents and the clearinghouse.
- `erd.svg` / `erd.png` (`erd.mmd`): the whole schema at once; open the SVG to zoom in.

The diagrams show the 53 tables the code uses, with primary keys (PK), foreign keys (FK),
single-column unique keys (UK) and the cardinality of each relation: `||` exactly one, `|o` zero
or one, `o{` zero or more; each line is labelled with its foreign key column. In an area's
diagram, tables from other areas show their key only.

The original schema also has 36 tables nothing uses yet (kept, unused):

`announcement_banners`, `booking_cancellations`, `bus_documents`, `bus_inspections`, `bus_locations`, `bus_maintenance_logs`, `company_bank_accounts`, `company_documents`, `company_reviews`, `company_settings`, `company_stats_cache`, `conversation_participants`, `conversations`, `driver_documents`, `driver_ratings`, `driver_suspensions`, `fare_rules`, `feature_flags`, `geofence_events`, `geofence_zones`, `message_attachments`, `message_reads`, `messages`, `notification_templates`, `notifications`, `password_resets`, `payment_audit_logs`, `public_holidays`, `push_tokens`, `review_responses`, `supported_regions`, `system_logs`, `trip_reviews`, `trip_seat_locks`, `trip_waypoints`, `user_devices`
