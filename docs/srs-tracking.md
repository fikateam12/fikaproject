# SRS v1.0 tracking

Where each requirement of the FIKA Software Requirements Specification (SRS v1.0) stands in the code.
It is updated with every feature increment. Section numbers are the SRS's.

Status: **Done** · **Partial** (what is missing is said) · **Not started** · **Waiting** (on a
decision or on a section the SRS has not written yet).

> **Payments are simulated.** No real Mobile Money API (MTN MoMo or Airtel Money) is connected yet.
> Every payment in the app, the tests and the test data goes through the mock provider: a payment
> succeeds after a short delay, a number ending in `0000` fails, one ending in `9999` never answers.
> "Done" on a payment row below means the FIKA side works against that simulation; the real
> connection is its own task (§7.1 "Live MTN and Airtel").

Last updated: 14 December 2026, corrections from the project review (D-01 to D-18, N-01 to N-03; migrations 019 to 022): money in whole francs, offline desk sales checked against the fare and the closed day, lower caps applied to prices, longer parcel IDs, rate limits that fail closed, webhook secrets required in production, per-person desk permissions, read-only company API keys, report PDFs, and Next.js 16.4.6.

## The roles today

| Role (SRS 2.1) | Sign-in | Web portal | What works | Still to build |
| --- | --- | --- | --- | --- |
| Passenger | Done (`/auth/login`, register with SMS code) | Done | Search, booking with Mobile Money (simulated), tickets, SMS receipts, travel history; booking by USSD `*786*X#` from any phone; parcel tracking by parcel ID (`/track`) and the digital parcel receipt (`/p/…`) | — |
| FIKA Field Agent | Done (`/auth/staff`) | Done (`/agent`, made for phones) | Assisted registration with a welcome SMS, assisted booking (Mobile Money simulated), own dashboard: daily bookings, conversion of the passengers they registered, active hours, incentives earned | — (§6 gives field agents no parcel role) |
| Station Desk Agent (cashier) | Done (`/auth/staff`) | Done (`/station`) | Keyboard-first cash sales with printed tickets, Mobile Money sales, collecting a ticket by its validation code (ALREADY REDEEMED), boarding check, append-only cash ledger, end-of-day count, offline sales queue (§3.5); parcels: intake with receipt, dispatch, arrival, handover, lost-receipt reprint and resend, disputes, offline intake and handover (§6) | A print test on a real 80 mm printer |
| Branch Manager (meeting of 18 November 2026) | Done (staff address) | Done (`/operator`, their pages only) | Runs one branch (bus park) of an agency: its desk operators, trips leaving it (express trips at the route's fare, cancellations), parcels logged there, its desks' cash, revenue and parcel reports narrowed to it. No fleet, routes, fares, timetables, parcel prices or company settings | — |
| Transport Operator Admin | Done | Done (`/operator`) | Fleet, drivers with trip logs, routes and fares within the RURA cap, timetables, trips with seat occupancy, station cashiers with per-person permissions, desk cash per cashier, revenue reports with daily reconciliation, CSV, Excel and PDF | — |
| Master System Admin | Done | Done (`/admin`) | Bus companies, their accounts, field agents with leaderboard, acquisition per bus park and incentive tiers, RURA caps, commission, API keys, desk cash per company, clearinghouse (volume, revenue, Mobile Money reconciliation, refunds, payouts), telemetry (API, USSD, SMS) and the audit log with chain verification | — |

Test accounts for every role are listed in the README (`npm run db:seed:test`).

## Delivery phases

1. Foundation: database, sign-in and permissions for the five roles. **Done.**
2. Operator and master admin portals. **Done.**
3. Ticketing engine: search, seat holds, Mobile Money, tickets, SMS. **Done.**
4. Station desk: cash sales, printing, boarding, cash ledger, offline queue. **Done.**
5. USSD engine. **Done.**
6. Field agent portal, operator reports, clearinghouse, telemetry, audit viewer. **Done.**
7. Parcels (§6) and hardening. **Done**: parcel logistics, ERD image, request log by month, personal-data review, PWA size check, load test, API examples.

## Section by section

### 1. System overview

| Requirement | Status | Where / notes |
| --- | --- | --- |
| 1.2 Passenger web app (PWA) | Done | `app/(passenger)`, with parcel tracking (`/track`) |
| 1.2 Station operations and gate terminal | Done | `/station`: sell, collect, boarding, cash and close day |
| 1.2 USSD gateway handler | Done | `POST /api/v1/ussd`, `server/services/ussd.ts` |
| 1.2 ACID relational database | Done | PostgreSQL, `server/migrations/` |

### 2. Roles and access control

| Requirement | Status | Where / notes |
| --- | --- | --- |
| 2.1 Passenger capabilities | Partial | See the role table above |
| 2.1 Field Agent: unique agent ID on every assisted booking or registration | Done | `bookings.agent_id`, `users.registered_by_agent_id`; the agent's code (FA-00001) is in the welcome SMS |
| 2.1 Field Agent: assisted onboarding and bookings, mobile web portal | Done | `/agent`: register a passenger (`POST /agent/passengers`), book for them (`POST /bookings`, Mobile Money simulated) |
| 2.1 Field Agent: no ticket checks or bus operations | Done | The role has no `boarding.verify` or operator scope |
| 2.1 Field Agent: dashboard (daily bookings, conversion, active hours, commissions) | Done | `GET /agent/dashboard`: today, this month, last 14 days; active hours are clock hours with portal activity |
| 2.1 Station Desk Agent: departures of their bus park, cash tickets, Mobile Money tickets, printing, boarding check | Done | `/station`, `server/services/desk.ts`; the cashier sells only trips leaving from their own bus park |
| 2.1 Station Desk Agent: daily cash reconciliation | Done | `/station/cash`: ledger, refunds of offline conflicts, end-of-day count; a closed desk can't sell again that day |
| 2.1 Operator Admin: fleet, plates, capacity maps, status | Done | `/operator/fleet`, `server/services/fleet.ts` |
| 2.1 Operator Admin: drivers, assign to schedules | Done | Timetables and trips carry the driver |
| 2.1 Operator Admin: driver trip logs | Done | `/operator/fleet/drivers/{id}`: trips driven and to come, bus, seats booked, passengers boarded, hours on the road. Trips now move to departed and arrived on their own as their times pass |
| 2.1 Operator Admin: station cashier permissions | Done | `/operator/staff`: add, deactivate, reset password, and switch parts of the desk role off for one person (selling tickets, boarding checks, parcels; migration 021). The desk's menu shows only what is left |
| 2.1 Operator Admin: timetables, recurring and express trips, seat pricing, live occupancy | Done | `/operator/timetables`, `/operator/trips`, `/operator/routes` |
| 2.1 Operator Admin: desk cash visibility, revenue, CSV/Excel export, reconciliation summaries | Done | `/operator/cash` (each cashier's cash, count and difference); `/operator/reports`: revenue by day, route, channel and payment with FIKA's commission and each day's desk count; Excel workbook and CSV export |
| 2.1 Master Admin: onboard, suspend, configure companies; operator accounts | Done | `/admin/companies` |
| 2.1 Master Admin: company API keys | Done | Issued with scopes (fleet, trips, reports) and revoked; hash only. A company's own systems read its data, read-only, at `/api/v1/partner/…` with the `X-Api-Key` header (migration 022, `server/routes/partner.ts`) |
| 2.1 Master Admin: commission (percentage or flat fee) | Done | `/admin/settings`; fee recorded per payment in `platform_fees` |
| 2.1 Master Admin: parcel weight tiers | Done | §6 replaced automated pricing by the fee agreed at the desk; the matching right is the platform override of each company's guide prices (`/admin/parcels`) |
| 2.1 Master Admin: override RURA ceilings | Done | `/admin/fare-caps` |
| 2.1 Master Admin: field agent activation | Done | `/admin/agents` |
| 2.1 Master Admin: leaderboards, metrics per bus park, incentive tiers | Done | `/admin/agents/performance` (by month), `/admin/agents/incentives` |
| 2.1 Master Admin: clearinghouse (volume, MoMo reconciliation, revenue, payouts) | Done | `/admin/finance`: volume and FIKA's revenue by day, company, channel and payment; reconciliation and refunds; payouts to companies. Works against simulated Mobile Money only |
| 2.1 Master Admin: telemetry (API, USSD, SMS logs) and audit logs | Done | `/admin/telemetry`: every API request by endpoint with errors and response times, refreshed every 15 s; USSD sessions, outcomes and answers over 1.5 s; SMS delivery (texts never shown). `/admin/audit`: filterable log and a check that recomputes every hash of the chain |
| 2.2 Permissions matrix | Done | `shared/permissions.ts`; every route checks its scope with `requireScope` |

### 3. Architecture and technical constraints

| Requirement | Status | Where / notes |
| --- | --- | --- |
| 3.1 Layers: controllers, services, models, integrations | Done | `server/routes`, `services`, `models`, `integrations` |
| 3.1 Configuration from `.env` only | Done | `.env.example` documents every variable |
| 3.1 Stateless API with JWT | Done | 15-minute access tokens with role scopes |
| 3.2 Keys, foreign keys, unique indexes, explicit types | Done | Migrations 001 to 022. Money is stored in whole francs (integers, migration 019); totals are summed as bigint |
| 3.2 Booking steps in one transaction, full rollback on failure | Done | `server/services/bookings.ts` (checkout) |
| 3.3 Seat row locked with SELECT … FOR UPDATE | Done | `trip_seats`, `holdLowestSeats` (FOR UPDATE SKIP LOCKED, so parallel checkouts get different seats) |
| 3.3 HELD state with expiry | Done | 60 seconds, per §4.2 (the 5 minutes of §3.3 conflict with §4.2; you chose 60 s) |
| 3.3 409 on collision | Done | TRIP_FULL when not enough seats; nothing stays held |
| 3.3 BOOKED on payment, AVAILABLE on failure | Done | `server/services/payments.ts` |
| 3.3 Standard HTTP status codes | Done | |
| 3.3 X-Idempotency-Key on payment initiation | Done | `POST /bookings` |
| 3.5 Offline desk: keep selling, store locally with a SHA-256 hash, sync in order | Done | `lib/desk-offline.ts`: today's departures cached, sales queued in local storage and sent oldest first every 15 s or on reconnection; the API checks the hash (passenger names included) and the original time |
| 3.5 Seat given at sync; overbooking handled | Done | A sale that finds the bus full, the trip gone, or an amount other than the trip's fare × seats becomes a conflict (`desk_sale_conflicts`); its cash stays in the ledger until the cashier gives it back. A sale or parcel fee synced after its day was closed counts in the next open day, so a closed count never changes |

### 4. Ticketing engine

| Requirement | Status | Where / notes |
| --- | --- | --- |
| 4.1 Routes with waypoints | Done | |
| 4.1 Recurring and express trips, each with its own seat inventory | Done | Trips generated 14 days ahead (hourly job) |
| 4.1 Live search with free seats, plates, operator, times, prices | Done | `GET /trips/search`, with each company's logo (uploaded by the master admin on the company's page) |
| 4.2 Lowest-numbered free seat, no manual picking | Done | |
| 4.2 60-second hold, released automatically | Done | Expiry job every 5 seconds |
| 4.3 Cap matrix kept by FIKA | Done | `location_fares` (RURA registry plus admin changes) |
| 4.3 Fare checked when a schedule is created or a price changes | Done | Routes, timetables and express trips. When a cap is lowered (or a new one applies), routes priced above it and their trips still on sale come down to it; tickets already paid keep their price; each route lowered is in the audit log |
| 4.3 Hard 400 "Price exceeds legal RURA cap" | Done | FARE_ABOVE_CAP; a route with no cap can't be priced (FARE_CAP_MISSING) |
| 4.4 Ticket fields identical to the agency's paper ticket | Done | Company logo and name, route, date, time, seat, plate, fare, passenger, ticket ID, validation code and QR, on screen and on the printed ticket |
| 4.4 SMS receipt to present at the desk | Done | |
| 4.4 Ticket ID and validation code locked to one booking; ALREADY REDEEMED | Done | `/station/collect` prints the paper ticket once; `/station/board` checks each ticket once at the bus door |
| 4.4 Paper ticket printed at the desk | Done | `components/station/print.tsx`, laid out for 80 mm receipt paper |

### 5. USSD (`*786*X#`)

| Requirement | Status | Where / notes |
| --- | --- | --- |
| 5.1 Session state tied to SessionId and PhoneNumber | Done | `ussd_sessions` in PostgreSQL; a request the network repeats gets the same answer and is handled once |
| 5.1 Payload (SessionId, PhoneNumber, ServiceCode, Text) and CON/END answers | Done | Africa's Talking format (cumulative Text), form-encoded or JSON; screens kept within 182 GSM characters |
| 5.2 Kinyarwanda default, language choice, menus as drawn | Done | Language, main menu, origin, destination, bus, confirmation; long lists page with `98`, `0` goes back. Kinyarwanda and French texts need a native speaker's check |
| 5.3 60-second hold, END prompt, background MoMo push, SMS on success, release on timeout | Done | Same checkout and payment engine as the web (channel `ussd`); the push is sent after the session ends. Payments are simulated |

### 6. Parcels

Section 6 (supplement to SRS v1.0) received 29 October 2026. Built on PostgreSQL like the rest of the
platform where §6 says MongoDB, and on the station desk's existing offline queue, printing and cash
ledger.

| Requirement | Status | Where / notes |
| --- | --- | --- |
| 6.2.1 Stage 1: the agent assesses the parcel and agrees the fee; no pricing formula | Done | The fee is typed in; the company's guide prices (6.3.2) can fill it in |
| 6.2.1 Stage 2: sender and receiver name and phone, origin (auto) and destination branch, free-text contents; agent, operator, date and time stamped | Done | `POST /desk/parcels`, `/station/parcels/new`; an agency owner chooses the origin |
| 6.2.1 Stage 3: cash or Mobile Money recorded; parcel ID (FK-761932) and 6-digit pickup code | Done | IDs unique, now 8 letters and digits (FK-7H3K9QXM, migration 020) so they never run out; 6-digit IDs already printed stay valid; the code is stored encrypted (for reissues) and as a salted SHA-256 hash (for offline checks), never in clear. Cash fees go into the desk's ledger and day count |
| 6.2.1 Stage 4: thermal receipt; agent circles the pickup code; WhatsApp share, web receipt link, QR on screen | Done | 80 mm receipt from the desk's print path (silent with Chrome `--kiosk-printing`) with the pickup code boxed; `wa.me` links to sender and receiver; signed link to `/p/…`; QR. Web Serial/Bluetooth ESC/POS printing isn't used: the desk prints through the browser, as for tickets |
| 6.2.1 Stage 5: receiver's phone and pickup code at the destination desk; DELIVERED with releasing agent and time | Done | `POST /desk/parcels/handover`, `/station/parcels/pickup`; 10 tries a minute per receiver (§8.3). Custody steps in between: put on bus (IN_TRANSIT) at the origin, arrived (READY_FOR_PICKUP) at the destination |
| 6.2.2 A Lost receipt: search by sender phone, receiver phone or parcel ID; [DUPLICATE REPRINT]; digital resend; audit entry with agent, time, action, terminal | Done | `/station/parcels/search`; every reprint and resend in `parcel_events` and the hash-chained audit log |
| 6.2.2 B Offline handover: cached manifest in IndexedDB, hash check, DELIVERED with offline time and agent, SYNC_PENDING | Done | `lib/parcel-offline.ts`; the API checks the code again at sync |
| 6.2.2 C Ready for pickup over 72 hours flagged on the destination desk and the admin console | Done | Desk dashboard, operator exception centre, `/admin/parcels` |
| 6.2.3 A FCP < 1.2 s, TTI < 1.8 s on low-end Android | Partial | The pages are light (see 8.1 PWA size); to be measured on a 2 GB Android phone |
| 6.2.3 A Silent printing | Done | Through the browser with kiosk printing, as chosen for the desk (80 mm USB) |
| 6.2.3 A Multi-column desktop, single-column touch layout | Done | Responsive grid |
| 6.2.3 B Service worker caching of the app | Done | `public/station-sw.js`, scope `/station`, production only; API answers are never cached |
| 6.2.3 B IndexedDB manifest and verification hashes, rolling 1-hour cache | Done | Refreshed every 5 minutes online; not used once older than an hour |
| 6.2.3 B Background sync in one batched atomic payload; server wins | Done | `POST /desk/parcels/sync`: one transaction, a savepoint per item; applied, conflict or rejected per item. Sync runs while a desk page is open (on reconnection and every 20 s) rather than through the Background Sync API, which needs the sign-in inside the service worker |
| 6.2.3 B Offline intake | Done | Under parcel IDs set aside for the desk while online (20 kept), so the printed receipt stays valid |
| 6.3.1 Roles: station agent, agency owner, super admin | Done | The station cashier, the operator admin and the master admin |
| 6.3.2 Permission matrix | Done | Agency owners log, print and hand over parcels; FIKA reads, looks up and resends digital receipts but prints nothing; guide prices: owner per company, FIKA overrides; exports for owners and FIKA |
| 6.3.3 A Station agent dashboard | Done | `/station/parcels`: today's counters, shift cash vs Mobile Money, big action buttons, ONLINE/OFFLINE badge with pending syncs, incoming and outgoing lists |
| 6.3.3 B Agency owner dashboard | Done | `/operator/parcels`: earnings by day/week/month, cash vs MoMo, by branch; agent accountability with reissues; dispute and unclaimed centre; CSV export; PDF button (A4, without the portal's menus), also on the revenue reports and FIKA's parcel console |
| 6.3.3 C Super admin dashboard | Done | `/admin/parcels`: throughput, value, active agencies, FIKA commission per agency (the platform commission setting), offline sync health, unclaimed parcels, lookup, export |

### 7. External gateways

| Requirement | Status | Where / notes |
| --- | --- | --- |
| 7.1 MoMo push with amount, phone, RWF, external ID | Partial | The external ID sent is the booking's id, as the SRS names it; callbacks are matched by it. Works against the simulated provider only until the agency connects MTN and Airtel |
| 7.1 Callback listener (SUCCESSFUL, FAILED, CANCELLED, EXPIRED) | Partial | `/payments/callbacks/mtn` and `/airtel`; tested with simulated callbacks only, never with a real provider. Live payments are confirmed with the provider's API, never from the posted status; in production the webhooks need their secret (`PAYMENT_WEBHOOK_SECRET`, `USSD_WEBHOOK_SECRET`) and a posted status never settles a simulated payment |
| 7.1 60-second rollback to EXPIRED | Done | |
| 7.1 Late success flagged for refund | Done | `refund_due` and a pending refund; the master admin sends the money back and records the transfer in `/admin/finance/reconciliation` (the payment becomes `refunded`). Automatic refunds need the providers' refund APIs |
| 7.1 Live MTN and Airtel | Not started | Not real yet: client code was written from the providers' public documentation but has never run against MTN or Airtel. The agency brings the sandbox and live credentials |
| 7.2 SMS within 3 seconds, asynchronously | Done | Sent right after confirmation, in the background |
| 7.2 Templates in Kinyarwanda, English, French | Done | Kinyarwanda and French need a native speaker's check |
| 7.2 Delivery status logging | Done | `sms_messages`; gateway delivery reports at `/sms/delivery` |
| 7.2 Two retries within 5 minutes | Done | Retry job every 30 seconds |
| 7.3 eKash / RSwitch | Waiting | Under review in the SRS |

### 8. Non-functional requirements

| Requirement | Status | Where / notes |
| --- | --- | --- |
| 8.1 500 concurrent checkouts | Done | `npm run perf:load` (see the README). 28 October 2026, 500 sessions within 5 seconds on a copy of the database (`tega_load`): no errors, no seat sold twice, one ticket per paid seat, no hold left behind; overload answered 503 and retried, payments that came after their 60-second hold flagged for refund |
| 8.1 95% of requests ≤ 300 ms | Partial | Measured by every request (`/admin/telemetry`) and by the load test. From the development laptop every query crosses the internet to Aiven (≈250 ms each), so searches take 1.5–5 s there; the figure counts only once the API runs next to the database: run `npm run perf:load` on the server |
| 8.1 PWA ≤ 2 MB | Done | `npm run perf:pwa` opens each passenger entry page of the production build in headless Chrome, as a phone with an empty cache, and adds up every byte transferred. 28 October 2026: 263–288 KB per page (home 288 KB, of which 222 KB scripts), with the API's data, fonts and icons; the command fails if a page passes 2 MB |
| 8.1 USSD answer ≤ 1.5 s | Partial | Each session records its slowest answer and slow answers are logged. From the development laptop a step takes 0.5–0.8 s and confirming about 2.5 s, because every query crosses the internet to Aiven (≈250 ms each); it must be measured with the API next to the database (phase 7) |
| 8.2 Append-only audit entry with hash, time, actor and channel for each financial transaction | Done | Ticket purchases (online and cash), desk refunds, day closes, refund flags, refunds paid back, payouts to companies, parcel fees (`parcel.log`, channel desk-cash or desk-momo). Also every booking made (`booking.create`, with amount, channel and payment) and expired unpaid (`booking.expired`), prices lowered to a cap, passenger profile changes (fields only), and the changes to companies, staff, agents, fleet, routes, timetables, trips, caps, settings and keys |
| 8.2 Station cash ledger | Done | `cash_ledger_entries`, append-only (a database trigger refuses changes and deletes); `desk_reconciliations`, one per cashier per day |
| 8.2 Discrepancy reports for the master admin | Done | Every 10 minutes payments, provider callbacks and bookings are compared; each mismatch (paid but not booked, booked but not paid, amount differs, provider disagrees, unknown callback, stuck payment) is flagged once until resolved with a note. Desk count differences in `/admin/cash` |
| 8.2 Encryption at rest (AES-256) | Partial | SMS texts encrypted by the app; disk encryption is the database host's (to confirm with Aiven) |
| 8.2 Five-year retention | Done | Nothing deletes transactions or logs. The API request log, the largest, is partitioned by month (migration 013) |
| 8.3 TLS everywhere | Partial | Database connection verified TLS; HTTPS is set up at deployment |
| 8.3 JWT with role scopes; refresh token in an httpOnly cookie | Done | |
| 8.3 10 attempts a minute per IP and phone on booking, sign-in and USSD | Done | Shared through PostgreSQL. USSD counts per phone number only: every request comes from the aggregator's address. Fails closed: a request that can't be counted is refused (503 `SERVICE_BUSY`, USSD "too many requests") |
| 8.3 PII masking | Done | Reviewed in phase 7, see [personal-data.md](personal-data.md): a passenger's full number goes only to the passenger and to the master admin's refunds; bookings, tickets, desk conflicts, agents' lists and telemetry show it masked; payment details only to the master admin; answers are never cached (`Cache-Control: no-store`); logs hold no full numbers, query strings or (in production) SMS texts |
| 8.4 Queued SMS and logged callbacks when gateways fail | Done | |
| 8.4 Graceful degradation under a surge | Done | When no database connection frees up in time the API answers 503 `SERVICE_BUSY` with `Retry-After`; the web app retries reads and checkouts (idempotency key) twice. A Mobile Money answer that couldn't be recorded is picked up by the payment polling, for the simulated provider as for live ones |
| 8.4 Session restoration after connection drops | Partial | Sign-in restores itself; search keeps its filters in the URL |

### 9. Deliverables

| Requirement | Status | Where / notes |
| --- | --- | --- |
| 9.1 SQL migrations | Done | `npm run db:migrate` |
| 9.1 Seed with test accounts, routes with RURA caps, fleet, timetables | Done | `npm run db:seed`, `npm run db:seed:test` |
| 9.1 ERD image in `/docs` | Done | `docs/erd.pdf` (a page per area, then the whole schema) and `docs/erd*.png`, with primary keys, foreign keys and cardinalities. Drawn from the migrations by `npm run docs:erd`; `docs/erd.md` lists the original schema's unused tables |
| 9.2 OpenAPI 3.0 specification | Done | `docs/openapi.yaml`, updated with each phase |
| 9.2 Concrete examples for requests, successes and failures | Done | `npm run docs:examples` runs the tests and writes their real answers into the spec: 114 of the 140 operations have a JSON success example (the others answer with no body, a file or a USSD screen, or are the six read-only `/partner` routes, which return the operator routes' answers documented there), 44 request bodies have one, and every operation lists the shared 400, 401 (signed-in routes) and 500 answers with their examples, plus its own 409s |
| 9.3 `.env.example`, README | Done | |
| 9.3 No hardcoded secrets; conventional commits; clean lint | Done | `npm run lint`, `npm test` |

## Decisions taken

| Decision | Why |
| --- | --- |
| Seat hold of 60 seconds | §4.2, §5.3 and §7.1 say 60 s; §3.3's 5 minutes conflicts. Chosen by you |
| SRS 9.1 test data in the real database | Chosen by you; remove it with `npm run db:unseed:test` before launch |
| Parcel fees paid by Mobile Money are recorded as paid, not pushed | §6.2.1 stage 3: "the agent records the payment method"; cash fees go into the desk's cash ledger (§8.2) |
| USSD sessions and rate limits in PostgreSQL (no Redis) | §5.1 allows either; keeps the API stateless |
| Web sign-in with phone and password, number confirmed by SMS code | §8.3 needs authenticated, scoped requests |
| Ticket ID `FK-89A2B`, validation code `89A2B` | The §7.2 template shows both |
| A route RURA has no cap for can't be priced | §4.3 hard enforcement |
| Kinyarwanda, English, French, and Swahili | §5.2 and §7.2 name the first three; Swahili added at your request, on screens, SMS and USSD (`4. Kiswahili`), with Tanzania's flag |
| Logs and transactions kept 5 years | §8.2 |
| eKash not built | §7.3 is under review |
| Collecting a paper ticket redeems it; boarding is a separate one-time check | §4.4 "ALREADY REDEEMED" at the desk, §2.2 boarding verification at the bus |
| An offline sale gets its seat when it syncs; if the bus filled meanwhile it is refunded at the desk | §3.5 |
| A cashier closes the day once; the closed desk can't sell again that day | §2.2 daily reconciliation; keeps the count final |
| USSD shows the language menu at the start of every session | As drawn in §5.2 |
| A USSD booking is one seat; buses are offered for the rest of today and tomorrow | §5.2 draws no seat count or date step |
| Desk tickets print on 80 mm thermal receipt printers connected by USB to the desk computer, from the browser | Chosen by you |
| An agent's conversion: a passenger they registered who has paid for a trip | §2.1 "user conversion rates" |
| Incentives by monthly tier: the highest tier reached applies to all the month's bookings, plus a bonus per converted passenger | §2.1 "set incentive tiers"; amounts set by the master admin |
| Registering a number that already has an account is refused | It isn't a new passenger; the agent can still book for it |
| Revenue counts on the day a booking is paid; FIKA's commission applies to cash tickets too | §2.1 revenue breakdowns; the commission setting is per ticket, whatever the payment |
| Trips become departed at their departure time and arrived at their arrival time automatically | Nothing in the SRS records actual departures; driver logs need trip states |
| A payout settles every paid ticket of a company up to that moment: Mobile Money collected less FIKA's commission on all tickets, cash ones included | §2.1 payout settlements; companies keep their desk cash |
| Refunds and payouts are recorded after the admin moves the money | No provider payout or refund API is connected yet |
| Every API request is logged with its route pattern, status, time and account; health checks are left out | §2.1 real-time API monitoring |
| The request log is split into one partition per Kigali month, made three months ahead by a daily job; a request of a month without one goes to a default partition and moves when it is made | At the §8.2 five-year retention it is the largest table; queries read only the months they ask about, and a month past retention can be detached and archived whole |
| USSD expects Africa's Talking's cumulative Text | The §5.1 field names are theirs; another aggregator may need an adapter |
| The API runs inside the Next.js app (`pages/api/[...path].ts`), so one Vercel project serves everything | Chosen by you, to host on Vercel only. The routes, services and models are unchanged; the background jobs run after answers and from a scheduler, each at most once per interval (`job_runs`); a booking's payment screen settles or releases it on the spot; logos are kept in the database. See `docs/deploy-vercel.md` |
| The staff sign-in page has no "I am" list: one login and password for company staff and field agents | Chosen by you. The API (`account: "team"`) checks staff and field agent accounts and signs in the one whose password matches, with the same response time whatever it finds |
| The staff and the FIKA admin sign-in pages have secret addresses, and no link on the site leads to them | Chosen by you. Each kind of account signs in only at its own address (admins as `account: "admin"`); `/auth/staff` and `/auth/admin` answer "page not found". The addresses are in `server/lib/signin-paths.ts` and can be replaced with `STAFF_SIGNIN_PATH` and `ADMIN_SIGNIN_PATH`. A device that signed in at one goes back there when its session ends; any other device goes to the home page. The password is still what protects the accounts: the hidden address only keeps the pages out of sight |
| Kinyarwanda is what everyone sees first, whatever the browser's language; a choice stays on the device | Chosen by you. It applies to the staff portals too, which share the setting. On a passenger's account a language picked on the device wins over the saved one, so signing in doesn't undo a choice just made |
| Language is chosen from a menu in the navigation of every page: the current language's round flag and name, opening on all three, each with its flag and named in itself | Chosen by you, so that someone who can't read the current language can still change it. Sub-pages and the agent app show the flag only, for room. Dates in Kinyarwanda use FIKA's own month and day names, because not all browsers have them |
| Tickets can be booked in the web app without an account: name and the Mobile Money number that pays | Chosen by you. The passenger is known by that number, as on USSD, and gets the tickets by SMS; the device keeps a signed link to each booking (`POST /bookings/guest`, `GET /bookings/guest/{token}`) and lists them under My trips. Registering later with the same number shows them in the account |
| Role names on screen follow the meeting of 18 November 2026: Client, Fika Agent, Desk Operator, Branch Manager, Agency Super Admin, System Admin | The roles in the code keep their SRS names (`passenger`, `field_agent`, `station_agent`, `operator_admin`, `master_admin`), so no data or permission changed |
| A Branch Manager has the agency owner's rights over one branch | Chosen by you on 23 November 2026. A new staff role (`branch_manager`, migration 017) tied to a bus park, with a new right `trips.manage` (trips without routes or fares; the agency owner has it too). Every list, report and export it reaches is narrowed to its branch on the server; the agency owner (or FIKA) creates branch managers, who create desk operators at their branch only |
| New agencies give their TIN (9 digits, unique) | Chosen by you on 23 November 2026, the only new registration field. Agencies registered before have none until it is filled in from their page |
| Several travellers on one booking can each have their name on their own ticket | Chosen by you on 23 November 2026. Optional: a traveller left without one carries the booker's name, as before (`passengerNames`, one per seat, lowest seat first) |
| The search's date strip shows the travel dates with trips on sale, from the earliest to the latest (`GET /trips/dates`); today stays the default date | Meeting of 18 November 2026. A link with a past date or a traveller count outside 1–6 is brought back within range |
| Ticket scanning has no time window | Confirmed by you on 23 November 2026 after the meeting: a paid, unused ticket of the company scans at any time; unpaid, already used and other companies' tickets are refused, and every scan is recorded |
| Booking takes three screens: the travellers (a counter with one name field per traveller), an e-ticket summary to confirm, then Mobile Money | Chosen by you on 27 November 2026, after the tega-one journey. The home page asks only From and To; the results show today's buses (tickets are for the same day), earliest or latest first. Every traveller is named, and each ticket carries its own name. The 60-second seat hold starts only when the passenger pays |
| "Continue with Google" is for passengers only; the first time, the person confirms a phone number by SMS code | Chosen by you on 27 November 2026. The phone number stays the passenger's identity (tickets, USSD, desks), so the Google account joins the account of the number it proves, or a new one named from Google; afterwards Google signs in at once. Staff, field agents and FIKA admins get their accounts from their leaders and never use Google. OpenID Connect with PKCE (`server/services/google-auth.ts`, `users.google_sub`); the button shows once `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` are set |
| Accounts the FIKA team opens get their sign-in details by email | Chosen by you on 27 November 2026. An agency's super admin (at onboarding or added later), its branch managers and desk operators added by FIKA, and field agents receive the sign-in address, their login and the first password, and the new one when FIKA resets it, in the FIKA admin's language (`server/services/account-emails.ts`). Accounts an agency opens for its own people get no email: the agency hands them over. Needs `EMAIL_PROVIDER=smtp` and the `SMTP_*` settings; a failed email never undoes the account. The email is how staff learn the secret sign-in address |
| Figures of four digits or more show with commas ("12,500"), on screen and while typed | Asked for on 8 December 2026. Amount fields (fares, fees, caps, cash counted, incentives, distances) group the digits as they are typed and still send plain numbers; table cells, dashboard tiles, charts and messages group theirs. Codes, IDs, phone numbers and sequence numbers are never grouped |
| Links in QR codes, WhatsApp, SMS and emails use the site's public address | Asked for on 8 December 2026 (the parcel receipt QR and WhatsApp text said `localhost`). `WEB_URL` wins; when it is missing on Vercel, or says `localhost`, the project's production domain is used (`VERCEL_PROJECT_PRODUCTION_URL`, a custom domain first) |
| A parcel's receiver can't have the sender's phone number | Asked for on 8 December 2026. The form shows it under the receiver's phone and won't send; the API refuses it too (`PARCEL_SAME_PHONE`), in any spelling of the number. Parcels already logged offline still sync |
| The station desk and field agents name every traveller when they sell several seats | Asked for on 8 December 2026; the field agent's assisted booking does the same (`passengerNames` on `POST /bookings`). One name field per seat appears as seats are added, all required when there are two or more; each paper ticket carries its own name, online, by Mobile Money and offline (`passengerNames` on `POST /desk/sales`, outside the offline hash so older queued sales still sync). A single seat keeps the name optional |
| An express trip sells at its route's fare | Asked for on 8 December 2026: the fare field left the trip form; fares change on the route. The API still accepts `priceRwf` on `POST /operator/trips` |
| A route's duration is optional, but nothing is scheduled without one | Asked for on 8 December 2026; changed after the review of 14 December 2026 (N-01). A route can still be saved without a duration ("—" on screen), but timetables and express trips on it are refused (`ROUTE_DURATION_REQUIRED`) and the trip generator skips it: counting such a trip as one hour let a bus or driver be given a second trip before the first ended. The duration of a route with timetables can't be cleared |
| Input errors name the field and the problem | Asked for on 8 December 2026. "Password: Use at least 8 characters.", "Full name: Fill this in.", "Email address: Already in use." in the person's language, from the API (`message`, with `code`, `minimum`, `maximum` in `details`) and on screen. Sign-up checks the fields before sending; since the review of 14 December 2026 (N-02) it no longer says whether an email has an account: a taken address is left off the new account, which can add an email from its profile. Sign-in still gives one answer for an unknown account and a wrong password, so nobody can find out who has an account |
| From and To offer only real journeys | Asked for on 8 December 2026, from the RURA tariff of 6 April 2026. Two stops make a journey when RURA has a fare between them (`location_fares`, either direction). The From list shows the stops with at least one journey; the To list shows only the stops reachable from From, and a destination no bus reaches from a new departure is cleared. Same in the field agent's booking. `GET /locations/connections`; a fare FIKA adds opens its journey at once. The registry gained the 67 Northern Province fares of that tariff (Nyabugogo–Gicumbi–Gatuna, Nyabugogo–Musanze–Rubavu, Gicumbi–Nyagatare); only fares between stops already in FIKA are loaded, so 14 journeys were added (e.g. Kigali–Musanze, Musanze–Rubavu, Kigali–Gakenke, Ngarama–Nyagatare) and no new stop. The amounts of the other corridors still come from the older registry |
| The Northern Province journeys are all offered | Reported on 8 December 2026: Musanze–Rubavu and other main routes were missing from From and To. The seed had not been run on `tega` after the Northern fares were added, and 26 of their stops had no position, so their fares could not load. 21 stops were placed from OpenStreetMap (Gicumbi, searchable as Byumba, Gatuna, Rukomo, Miyove, Gaseke, Rutare, Rushaki, Kinigi, Cyanika, Butaro, Kivuye, Burera, Kirambo, Nkumba, Janja, Rushashi, Ruli, Shyorongi, Vunga, Karama, Nyagahanga) and `npm run db:seed` added them with 61 fares, among them Musanze–Rubavu, Kigali–Musanze, Kigali–Gicumbi, Kigali–Gatuna, Musanze–Kinigi and Gicumbi–Nyagatare. Every RURA fare between stops FIKA knows is now loaded. 22 small stops in the registry still have no reliable position (listed under `missing` in `server/seed/data/locations.json`, e.g. Kabali, Ryabega, Rwagitima, Gishyita), so their 104 fares wait until they are placed |
| A refusal says which account is signed in and what it can't do | Asked for on 8 December 2026, after a payment was refused with "You don't have permission": the browser was still signed in as an Agency Super Admin from earlier testing, and that role has no `bookings.self`. Every 403 from a missing permission now names the role and the action ("You're signed in as Agency Super Admin, and that account can't buy passenger tickets. Sign out, then book as a passenger or without an account."); `details` carry `role` and `needed`. The other refusals got their own codes: `NO_COMPANY`, `NO_STATION`, `STAFF_ONLY`, `AGENTS_ONLY`, `PASSENGERS_ONLY`, `NO_BOOKING_LIST`, `REPRINT_AT_DESK_ONLY`, `OTHER_COMPANY`, `BRANCH_OWN_DESKS_ONLY`, `CANNOT_MANAGE_ROLE`, `CANNOT_DEACTIVATE_SELF`, `BRANCH_FARE_LOCKED`, `OUTSIDE_BRANCH`; a deactivated field agent gets `ACCOUNT_SUSPENDED`. Only the webhook and job secret checks keep the plain `FORBIDDEN`, as no person sees them |
| Test buses to book at any time of day | Asked for on 9 December 2026: search shows today's buses only, and the test data had one departure a day per route (07:00, 08:00, 10:00, all from Kigali), so after 10:00 there was nothing to book. `npm run db:seed:test` now runs Kigali–Musanze, Kigali–Rubavu and Kigali–Huye both ways every day: on each, two buses (TEST 001–006, Test Drivers One–Six) shuttle back and forth from 05:00 to 23:30 with 30 minutes at each end, i.e. a departure each way every 2½ h (Musanze), 3 h (Huye) or 4 h (Rubavu). They are ordinary timetables (40, on the operator's Timetables page), so the trip-generation job keeps two weeks of trips ahead with nothing to rerun. Running the seed again switches off test timetables from an earlier plan and removes their unbooked future trips. Trip generation now skips departures that already have a trip, so the hourly run costs one query when nothing is new instead of about three per departure |
| The booking page warns a staff, agent or admin session before anything is filled in | Same day. A notice names the account and offers "Sign out and continue" (the travellers and names stay) or the account's own workspace; Pay stays off while that account is signed in, and its name is no longer copied into the first traveller |
| From and To pickers stay above the phone keyboard | Asked for on 8 December 2026 (matches slid under the keyboard). The picker sheet keeps its full height while filtering, sits on top of the keyboard and fits what is left of the screen (`visualViewport`), keeps the search box pinned while the list scrolls, and Enter takes the first match. Text boxes use 16 px text on phones, so iPhones no longer zoom the page when one is tapped |
| Every text exists in all three languages, with no English fallback on screen | `tests/i18n.test.ts` fails on a missing text, a lost placeholder or one left in English. About 590 texts of an earlier design, used by no page, were removed |
| Corrections from the project review (14 December 2026) | Each finding was checked against the code first. Fixed: offline sale amounts checked against the fare (D-01); late offline entries go to the next open day (D-02); webhook secrets required in production and posted statuses never settle simulated payments (D-03); Next.js 16.4.6 and engine.io 6.6.13, `npm audit` clean (D-04); money in whole francs (D-05); lowering a cap lowers prices (D-06); rate limits fail closed (D-07); production warns while the default sign-in addresses are used (D-08; production already refused to start without real JWT and ticket secrets); 8-character parcel IDs (D-09); more audit entries (D-10); read-only API keys (D-11); per-person desk permissions (D-12); PDF buttons, after finding that printing a report page gave a blank page (D-14); counts in this file (D-16); `.env.example` (D-17); live parcel rooms (D-18); route durations (N-01); sign-up and taken emails (N-02); names in the offline hash (N-03). Not changed: FIKA's parcel rights and export already match §6.3.2 (D-13); live Mobile Money needs the agency's MTN and Airtel accounts (D-15) |

## Handled by the agency

The FIKA side of these is built and tested against simulations; the agency brings the official
values and accounts.

- Official RURA caps, including Kigali–Musanze (the 2,500 RWF in the test data is a sample).
- MTN and Airtel Mobile Money: sandbox, then live credentials (payments are simulated until then).
- The SMS gateway account (texts are printed in the API's output until then).
- The USSD short code (`*786*X#`) and the aggregator account to point at `/api/v1/ussd`.

## Waiting on you

- The Google OAuth client (`GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`) and the email account (`EMAIL_PROVIDER=smtp`, `SMTP_*`, `EMAIL_FROM`) in Vercel's environment variables.

- A native speaker's check of all the Kinyarwanda, French and Swahili text: screens, SMS and USSD. They were written without one.
- Whether company API keys should do more than read: they read fleet, trips and revenue reports for now (SRS 2.1 only says FIKA issues them).
- New staff and admin sign-in addresses in Vercel (`STAFF_SIGNIN_PATH`, `ADMIN_SIGNIN_PATH`) before launch: the defaults are in the public code, and production logs a warning while they are used.
- Positions of the 22 stops without coordinates (listed under `missing` in `server/seed/data/locations.json`).
- Before real passengers use the system: `npm run db:unseed:test` removes the test data.
