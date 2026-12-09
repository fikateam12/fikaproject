# FIKA

Intercity bus ticketing for Rwanda, built to the FIKA Software Requirements Specification (SRS v1.0):
a passenger web app, portals for bus companies, station desks, field agents and FIKA administrators,
parcel logistics, and a REST API on PostgreSQL.

| Part | Technology | Folder |
| --- | --- | --- |
| Web app (passenger PWA and staff portals) | Next.js 16, React 19, Tailwind CSS 4 | `app/`, `components/`, `lib/` |
| API, served by the web app at `/api/v1` | Node.js, TypeScript, Express 5 as its router | `server/`, `pages/api/` |
| Database | PostgreSQL 15 or later (developed on 18) | `server/migrations/` |
| Code shared by both | TypeScript | `shared/` |

Progress against the SRS, requirement by requirement, is tracked in
[docs/srs-tracking.md](docs/srs-tracking.md). The API is described in
[docs/openapi.yaml](docs/openapi.yaml). Where personal data is kept and who can see it is in
[docs/personal-data.md](docs/personal-data.md).

## Prerequisites

- Node.js 20.12 or later and npm
- A PostgreSQL database you can create tables in (a local server or a hosted one such as Aiven)
- Git

## Installation

```bash
git clone <repository-url> fika
cd fika
npm install
cp .env.example .env
```

Then edit `.env`. Every variable is explained in `.env.example`; at least set:

- `DATABASE_URL`: your PostgreSQL connection string. Hosted databases need SSL; see the notes in
  `.env.example` about `sslmode=verify-full` and the provider's CA certificate in `certs/`.
- `JWT_SECRET` and `TICKET_SECRET`: long random strings (required in production).
- `SEED_TEST_PASSWORD`: only if you load the test data below.

## Database: migrations and seed data

```bash
npm run db:migrate      # creates or updates the tables (server/migrations/NNN_*.sql, in order)
npm run db:seed         # loads Rwanda's provinces, districts, bus stops and the RURA fare caps
npm run db:seed:test    # optional: SRS 9.1 test accounts, a test bus company, fleet and timetables
```

Migrations run in a transaction each and are recorded in `schema_migrations`, so running them again
only applies new files. Both seed commands can be run again safely.

The test data (`npm run db:seed:test`) contains these accounts, all with the password in
`SEED_TEST_PASSWORD`. Sign in at `/auth/staff`:

| Role (SRS 2.1) | Sign in with | Account type on the page |
| --- | --- | --- |
| Master System Admin | `admin@fika.test` | FIKA admin |
| Transport Operator Admin | `operator@fika.test` | Bus company staff |
| Station De  sk Cashier (Nyabugogo) | `cashier@fika.test` or `0780000102` | Bus company staff |
| FIKA Field Agent | `agent@fika.test`, `0780000103` or its agent code | FIKA field agent |
| Passenger | `passenger@fika.test` or `0780000104`, at `/auth/login` | (passenger sign-in) |

It also adds "FIKA Test Express" with six buses (plates `TEST 001` to `TEST 006`, 29 and 54 seats),
six drivers, routes between Kigali and Musanze, Rubavu and Huye in both directions, and a daily
timetable on each: two buses per route shuttle back and forth from 05:00 to 23:30 (Kigali time), so
there are buses left to book whenever you test. The timetables keep two weeks of trips ahead on their
own. Where RURA has no cap for one of these routes, a sample cap marked as test data is added.

**Remove the test data before real passengers use the system:** `npm run db:unseed:test`
(`npm run db:unseed:test -- --dry-run` first shows what it would remove, without changing anything).

Passengers create their own accounts at `/auth/register`.

## Running the app

```bash
npm run dev
```

starts the web app on http://localhost:4544 with hot reload. The API runs inside it, at
http://localhost:4544/api/v1, exactly as on Vercel: one app, one address. (`npm run dev:api` still
runs the API as a separate server on port 4000, for hosts that keep a process running.)

With `SMS_PROVIDER=console` (the default), text messages such as verification codes and ticket
receipts are printed in the terminal running `npm run dev` instead of being sent.

With `PAYMENTS_MTN_MODE=mock` and `PAYMENTS_AIRTEL_MODE=mock` (the defaults), Mobile Money is
simulated: a payment succeeds after `MOCK_PAYMENT_DELAY_MS`, a number ending in `0000` fails, and a
number ending in `9999` never answers, so its 60-second seat hold expires. No real Mobile Money API
has been connected yet.

To try the USSD menus (`*786*X#`) without a telecom account, run `npm run ussd` while the API is
running: it dials from the test passenger's number, or from the number you give
(`npm run ussd -- 0788123456`). Type a menu number; an empty line hangs up. In production, point the
aggregator's callback at `/api/v1/ussd?secret=<USSD_WEBHOOK_SECRET>`.

The station desk (`/station`) prints tickets through the browser's print dialog, laid out for 80 mm
receipt paper. Make the receipt printer the default; Chrome started with `--kiosk-printing` prints
without asking. When the connection drops, the desk keeps selling for cash: the sales wait in the
browser's storage and are sent when it returns, so don't clear browser data on a desk computer while
the banner shows sales waiting.

Parcels (SRS 6) are handled at the same desks (`/station/parcels`): the agent logs a parcel with the
fee agreed with the sender and prints a receipt with its parcel ID (`FK-761932`) and 6-digit pickup
code; the destination desk hands it over against the receiver's phone number and that code. A desk
keeps its bus park's parcels for an hour in the browser (IndexedDB) and can log and hand over parcels
offline; everything is sent back in one batch when the connection returns. Agency owners see their
parcel earnings and exceptions at `/operator/parcels`, FIKA at `/admin/parcels`; anyone can track a
parcel by its ID at `/track`.

For production:

```bash
npm run build
npm start
```

To deploy on Vercel (one project serves everything), see [docs/deploy-vercel.md](docs/deploy-vercel.md).
`npm run smoke -- <address>` checks a running deployment end to end.

## Tests and code quality

```bash
npm test             # API and database tests
npm run typecheck    # TypeScript, web app and server
npm run lint         # Biome lint and formatting checks
npm run docs:erd     # redraws the ERD in docs/ from the migrations (needs Chrome or Edge)
npm run docs:examples  # runs the tests and writes their real answers into docs/openapi.yaml as examples
npm run perf:pwa     # after npm run build:web: first-visit size of the passenger pages (SRS 8.1, ≤ 2 MB)
```

Tests never touch the database in `.env`: they start a private in-memory PostgreSQL (PGlite) and
apply the migrations to it.

### Load test (SRS 8.1)

`npm run perf:load` sends hundreds of passengers through checkout at the same moment (search, trip,
booking with simulated Mobile Money, then following the booking until it is paid or released), and
afterwards checks the database: no seat sold twice, one ticket per paid seat, no hold left behind.
It adds passengers and bookings that the audit log keeps for good, so **run it on a copy of the
database**, never on the live one (it refuses a database with real bus companies):

```bash
# a copy with the schema and the test company
DATABASE_URL=<copy> npm run db:migrate && DATABASE_URL=<copy> npm run db:seed && DATABASE_URL=<copy> npm run db:seed:test
# the API (built with npm run build) on that copy, then the test
DATABASE_URL=<copy> TRUST_PROXY=1 DATABASE_POOL_MAX=40 npm run start:api
DATABASE_URL=<copy> npm run perf:load -- --sessions 500 --api http://localhost:4000
```

Run it where the API will run, next to the database: the response times it reports include the
network between the API and the database. Each simulated passenger comes from its own address, so
the API must trust the proxy header (`TRUST_PROXY=1`), as it does behind the web app.

## How the code is organised

The API follows the layers of SRS 3.1:

| Layer | Folder | Does |
| --- | --- | --- |
| Routes (controllers) | `server/routes/` | HTTP, input validation (zod), permission scopes |
| Services | `server/services/` | business rules, transactions, audit log |
| Models | `server/models/` | SQL queries, one file per table group |
| Integrations | `server/integrations/` | SMS, email, mobile money, file storage |

Other parts:

- `server/middleware/`: request context, authentication, rate limits, errors.
- `server/migrations/`: the schema as numbered SQL files, applied by `npm run db:migrate`.
- `server/seed/`: reference data and test data.
- `shared/`: types, constants, permission scopes, translations (Kinyarwanda, English, French) and
  helpers used by both the API and the web app.
- `tests/`: `node:test` suites run with `tsx`.

### Accounts and permissions

The five roles of SRS 2.1 and the permission matrix of SRS 2.2 are in `shared/permissions.ts`. Each
sign-in returns a 15-minute access token (a JWT carrying the role's scopes) and keeps the refresh
token in an httpOnly cookie that is replaced on every use. Routes check scopes with
`requireScope(...)`. Accounts live in `users` (passengers), `company_staff` (operator admins and
station cashiers), `field_agents` and `admins`.

### Booking (SRS 3.3, 4.2, 7.1)

`POST /bookings` (with an `X-Idempotency-Key` header) locks the lowest-numbered free seats of the
trip with `SELECT … FOR UPDATE SKIP LOCKED`, holds them for 60 seconds and sends the Mobile Money
request, all or nothing. The provider's answer (callback, or polling for live providers) confirms the
booking, issues one ticket per seat (`FK-89A2B`, validation code `89A2B`) and sends the SMS receipts.
Holds not paid within 60 seconds expire and the seats go back on sale; a payment that arrives later
is flagged for refund. Background jobs in `server/index.ts` run the expiry, the polling and the SMS
retries.

### Audit log

Sensitive actions (sign-ins of staff, account changes, fare caps, prices, timetables) are written to
`audit_logs`. Each entry stores a SHA-256 hash linked to the previous entry, and the database refuses
to change or delete entries (SRS 8.2).
