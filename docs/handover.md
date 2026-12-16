# FIKA platform: project handover

Prepared 14 December 2026 for the end-of-timeline review, including the corrections that followed
the reviewers' findings ([below](#review-findings-and-corrections)).

FIKA is an intercity bus ticketing and parcel platform for Rwanda, built to the FIKA Software
Requirements Specification (SRS v1.0) and its §6 parcels supplement. Passengers book seats on the
web or by USSD and pay with Mobile Money. Bus companies run their fleet, routes, fares and
timetables. Station desks sell cash tickets, print them, check boarding and handle parcels. Field
agents sign up and book for passengers. The FIKA team oversees companies, fares, money and the
audit trail.

## Links

| What | Link |
| --- | --- |
| Live application | https://fikaproject.vercel.app |
| Source code (GitHub) | https://github.com/fikateam12/fikaproject |
| API base address | https://fikaproject.vercel.app/api/v1 |
| API health check | https://fikaproject.vercel.app/api/v1/health |
| Company API (read-only, with a company API key) | https://fikaproject.vercel.app/api/v1/partner |
| Requirement-by-requirement status | [docs/srs-tracking.md](https://github.com/fikateam12/fikaproject/blob/main/docs/srs-tracking.md) |
| API specification (OpenAPI 3.0) | [docs/openapi.yaml](https://github.com/fikateam12/fikaproject/blob/main/docs/openapi.yaml) |
| Database diagram (ERD) | [docs/erd.pdf](https://github.com/fikateam12/fikaproject/blob/main/docs/erd.pdf) |
| Installation and running | [README.md](https://github.com/fikateam12/fikaproject/blob/main/README.md) |
| Hosting guide | [docs/deploy-vercel.md](https://github.com/fikateam12/fikaproject/blob/main/docs/deploy-vercel.md) |
| Personal data review | [docs/personal-data.md](https://github.com/fikateam12/fikaproject/blob/main/docs/personal-data.md) |

Test accounts, passwords and the staff and admin sign-in addresses are in a separate confidential
document. They are deliberately left out of this one because the repository is public.

## Who uses FIKA

The on-screen names follow the meeting of 18 November 2026. The code keeps the SRS names.

| On screen | SRS role | Where they work | What they can do |
| --- | --- | --- | --- |
| Client | Passenger | Passenger web app (installable on a phone), USSD `*786*X#` | Search buses, book and pay by Mobile Money (also without an account), get tickets on screen and by SMS, see past trips, track parcels |
| Fika Agent | FIKA Field Agent | `/agent`, made for phones | Register passengers (welcome SMS with the agent's code), book for them, see daily bookings, conversions, active hours and incentives |
| Desk Operator | Station Desk Agent (cashier) | `/station` | Sell tickets for cash or Mobile Money, print them on 80 mm receipt paper, redeem tickets bought online, check boarding, keep the cash ledger, close the day, keep selling while offline; log, dispatch, receive and hand over parcels |
| Branch Manager | Added at the 18 November meeting | `/operator`, limited to one bus park | Manage their branch's desk operators, trips, parcels, cash and reports |
| Agency Super Admin | Transport Operator Admin | `/operator` | Fleet, drivers and trip logs, routes and fares within the RURA cap, timetables, trips and occupancy, staff, desk cash, revenue reports with CSV and Excel export, parcel dashboard |
| System Admin | Master System Admin | `/admin` | Onboard and suspend bus companies, field agents and incentives, RURA fare caps, commission, clearinghouse (volume, revenue, Mobile Money reconciliation, refunds, payouts), telemetry and the tamper-evident audit log |

## What was delivered

All seven delivery phases are complete. [docs/srs-tracking.md](https://github.com/fikateam12/fikaproject/blob/main/docs/srs-tracking.md)
lists every SRS requirement with its status and where it lives in the code.

| Phase | Content | Status |
| --- | --- | --- |
| 1 | Database, sign-in and permissions for every role | Done |
| 2 | Bus company and FIKA admin portals | Done |
| 3 | Ticketing: live search, 60-second seat hold, Mobile Money, tickets with QR code, SMS receipts | Done |
| 4 | Station desk: cash sales, printing, boarding check, cash ledger, offline sales | Done |
| 5 | USSD menus in Kinyarwanda, English, French and Swahili | Done |
| 6 | Field agent portal, operator reports, clearinghouse, telemetry, audit viewer | Done |
| 7 | Parcels (SRS §6) and hardening: load test, page-size check, personal-data review, API examples | Done |

Highlights against the SRS:

- **No seat is ever sold twice.** Seats are locked in the database during checkout (SRS §3.3). The
  load test ran 500 checkouts within 5 seconds with no double sale and no leftover hold.
- **Fares are held to the legal RURA cap.** A fare above the cap is refused with
  "Price exceeds legal RURA cap" (SRS §4.3). The From and To lists offer only journeys that have a
  RURA fare.
- **The station desk works offline.** Sales and parcel handovers are queued on the desk computer,
  protected by a hash, and synchronised in order when the connection returns (SRS §3.5, §6.2.2).
- **Money is traceable.** The cash ledger and audit log are append-only: the database refuses
  changes and deletions, and every audit entry is chained to the previous one by a SHA-256 hash
  (SRS §8.2).
- **The passenger app is light.** About 290 KB per page on a phone with an empty cache, against
  the SRS limit of 2 MB (SRS §8.1).
- **Four languages.** Kinyarwanda (shown first), English, French and Swahili, on screens, SMS and
  USSD.

## How it is built

| Part | Technology | Folder |
| --- | --- | --- |
| Web app: passenger app and every portal | Next.js 16.4, React 19, Tailwind CSS 4 | `app/`, `components/`, `lib/` |
| API, served by the same app at `/api/v1` | Node.js, TypeScript, Express 5 as the router | `server/`, `pages/api/` |
| Database | PostgreSQL (hosted on Aiven), 22 migrations | `server/migrations/` |
| Code shared by web and API (permissions, validation) | TypeScript | `shared/` |
| Automated tests | Node test runner, about 180 tests in 20 files | `tests/` |

The whole platform is **one Vercel project**. The API runs inside the Next.js app, so there is no
second server to host. Background work runs after requests and from a scheduler, because Vercel
keeps no process running:

- releasing expired seat holds
- generating trips two weeks ahead from timetables
- retrying SMS
- reconciling payments every 10 minutes
- moving trips to departed and arrived

Inside the API the code is in layers, as SRS §3.1 asks:

- routes (`server/routes`)
- services with the business rules (`server/services`)
- database access (`server/models`)
- outside providers (`server/integrations`: Mobile Money, SMS, email, Google)

Every route checks a permission from one table, `shared/permissions.ts` (SRS §2.2).

### Repository layout

```
app/            Pages: (passenger), agent, station, operator, admin, auth, p (parcel receipts)
components/     Shared interface components
lib/            Browser code: API client, offline queues, translations
pages/api/      Hands every /api/v1 request to the Express API
server/         API: routes, services, models, integrations, migrations, seed data, tools
shared/         Permissions, validation and formatting used by both sides
tests/          Automated tests (run against an in-memory PostgreSQL)
docs/           SRS tracking, OpenAPI spec, ERD, hosting guide, personal-data review
scripts/        Development, smoke test, USSD simulator, page-size check
```

## Running and checking it

The [README](https://github.com/fikateam12/fikaproject/blob/main/README.md) has the full steps. In short:

```bash
git clone https://github.com/fikateam12/fikaproject.git && cd fikaproject
npm install
cp .env.example .env        # then fill in DATABASE_URL, JWT_SECRET, TICKET_SECRET
npm run db:migrate          # create the tables
npm run db:seed             # provinces, districts, bus stops, RURA fare caps
npm run db:seed:test        # optional: test company, accounts, buses and timetables
npm run dev                 # http://localhost:4544
```

| Check | Command |
| --- | --- |
| Automated tests | `npm test` |
| Type check and lint | `npm run typecheck`, `npm run lint` |
| Live deployment check (database, every test account, an optional test booking) | `npm run smoke -- https://fikaproject.vercel.app --book` |
| USSD menus without a phone network | `npm run ussd` |
| 500 concurrent checkouts | `npm run perf:load` (on a copy of the database only) |
| Passenger page size | `npm run perf:pwa` |

## Hosting

| Service | Used for | Notes |
| --- | --- | --- |
| Vercel | Web app and API | Project `fikaproject`; settings in [docs/deploy-vercel.md](https://github.com/fikateam12/fikaproject/blob/main/docs/deploy-vercel.md) |
| Aiven | PostgreSQL database | Migrations are run from a developer's computer before deploying; Vercel does not run them |
| Scheduler (for example cron-job.org) | Calls the background jobs every minute | Vercel's free plan runs its own cron only once a day |
| GitHub | Source code | `main` branch |

Every setting is read from environment variables, documented one by one in `.env.example`. No
secret is stored in the code.

## Not yet connected: needs the agency's accounts

The FIKA side of each of these is built and tested against a simulation. The real connection needs
an account or official data from the agency:

- **MTN MoMo and Airtel Money.** Every payment today is simulated. A test number ending in `0000`
  fails, one ending in `9999` never answers, and any other number succeeds.
- **SMS gateway.** Without it, texts (sign-up codes, ticket receipts) are not delivered. On the live
  site, new passengers therefore cannot finish registering. Test accounts and booking without an
  account still work.
- **USSD short code** `*786*X#` and the aggregator account (Africa's Talking format).
- **Official RURA fare caps** for corridors not yet in the registry. Kigali–Musanze in the test data
  is a sample amount.

## Open items

- **Google sign-in and email.** The Google client and an email (SMTP) account must be added to the
  Vercel settings. Until then the "Continue with Google" button stays hidden and new staff do not
  receive their sign-in details by email.
- **Translation check.** A native speaker should check the Kinyarwanda, French and Swahili text.
- **Company API keys.** They are read-only for now: a company's systems read its fleet, trips and
  revenue reports. SRS §2.1 doesn't say whether keys should also change data.
- **Bus stops without map positions.** 22 small stops have none (listed in
  `server/seed/data/locations.json`), so their RURA fares are not loaded yet.
- **Speed measurements.** Response times (SRS §8.1: 300 ms, USSD 1.5 s) and phone load times (§6.2.3)
  need measuring on the production setup and a low-end Android phone. From the development laptop
  every query crosses the internet to the database.
- **Receipt printer test.** The desk's printing should be tried on a real 80 mm receipt printer.
- **eKash / RSwitch** (SRS §7.3) is still under review in the SRS, so it was not built.

## Before real passengers use it

1. Connect Mobile Money, SMS and USSD with the agency's accounts.
2. Remove the test data: `npm run db:unseed:test` (add `-- --dry-run` first to see what it removes).
3. Set new staff and admin sign-in addresses (`STAFF_SIGNIN_PATH`, `ADMIN_SIGNIN_PATH`), since the
   defaults are visible in the public repository. Production logs a warning until they are set.
4. Set `PAYMENT_WEBHOOK_SECRET` and `USSD_WEBHOOK_SECRET`: in production, the payment, SMS-report
   and USSD webhooks refuse every call without them.
5. Confirm the Vercel settings listed in [docs/deploy-vercel.md](https://github.com/fikateam12/fikaproject/blob/main/docs/deploy-vercel.md)
   and run `npm run smoke -- https://fikaproject.vercel.app`.

## Review findings and corrections

Each finding was first checked against the code. Database changes are in migrations 019 to 022; the
tests for these corrections are in `tests/review-fixes.test.ts`.

| # | Finding | Outcome |
| --- | --- | --- |
| D-01 | Offline desk sale amount not checked | **Fixed.** An offline sale whose cash isn't the trip's fare × seats gets no seat: it becomes a conflict, and its cash stays in the ledger until refunded |
| D-02 | Offline sale could land in a closed day | **Fixed.** Sales and parcel fees synced after their day was closed count in the next open day, keeping their original time, so a closed count never changes |
| D-03 | Payment webhooks work without a secret | **Fixed.** In production, the payment, SMS-report and USSD webhooks are refused without their secret. Live payments were already confirmed with the provider rather than trusting the posted status; a posted status now never settles a simulated payment in production |
| D-04 | Next.js 16.1.6 security advisories | **Fixed.** Next.js 16.4.6 and engine.io 6.6.13; `npm audit` reports no vulnerabilities |
| D-05 | Money stored as floating point | **Fixed.** Every money column is an integer (whole francs); totals are summed as bigint so they can't overflow |
| D-06 | Lowering a RURA cap doesn't reprice trips | **Fixed.** Routes priced above a lowered cap, and their trips still on sale, come down to it; tickets already paid keep their price; each change is in the audit log |
| D-07 | Rate limiter lets everything through on error | **Fixed.** It fails closed: the request is refused with "busy, try again" (sign-in, payments, codes, USSD) |
| D-08 | Fallback secrets and default sign-in paths in the code | **Partly changed.** Production already refused to start without real JWT and ticket secrets. The sign-in addresses can be set with `STAFF_SIGNIN_PATH` and `ADMIN_SIGNIN_PATH`; production logs a warning until they are. The defaults are kept for now so the review's test addresses keep working |
| D-09 | Only a million possible parcel IDs | **Fixed.** New IDs have 8 letters and digits (over a trillion); IDs already printed stay valid; tracking accepts an ID typed in any case, with or without "FK-" |
| D-10 | Audit trail doesn't record every action | **Fixed where it was missing.** Every money action was already logged (SRS 8.2). Added: bookings made and expired, prices lowered to a cap, passenger profile changes |
| D-11 | API keys accepted by no endpoint | **Fixed.** Keys carry scopes (fleet, trips, reports) and read the company's data at `/api/v1/partner` with the `X-Api-Key` header. They are read-only |
| D-12 | Permissions by role only, not per cashier | **Fixed.** The agency owner or branch manager can switch off selling tickets, boarding checks or parcels for one desk operator; the desk shows only what is left |
| D-13 | Admin parcel permissions and compliance export missing | **No change.** FIKA admins already look up parcels, resend receipts, see the platform parcel console, override guide prices and export every company's parcels (`/admin/parcels`), as the §6.3.2 matrix gives them |
| D-14 | Reports export CSV only, no PDF | **Fixed.** Revenue reports already exported Excel and CSV (what SRS 2.1 asks). A PDF button now saves the revenue report and both parcel dashboards on A4. Printing a report page before this gave a blank page |
| D-15 | Payments never tested with the real MTN MoMo test environment | **Not possible yet.** It needs the MTN and Airtel accounts the agency brings. The FIKA side is built and tested against the simulator |
| D-16 | Counts in the SRS tracking file out of date | **Fixed** |
| D-17 | `.env.example` missing newer variables | **Fixed.** Sign-in addresses, ports, log level and the tools' settings added; the test accounts list completed |
| D-18 | Live parcel updates never reach their room | **Fixed.** The room accepts real parcel IDs |
| N-01 | A route without a duration counts as one hour | **Fixed.** Nothing is scheduled on a route without a duration, and the duration of a route with timetables can't be cleared |
| N-02 | Sign-up reveals whether an email has an account | **Fixed.** Sign-up gives the same answer either way; a taken address is left off the new account |
| N-03 | Passenger names not covered by the offline tamper check | **Fixed.** The names are part of the offline sale's hash |
