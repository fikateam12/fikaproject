# Deploying FIKA on Vercel

FIKA is one Next.js application. The API (`server/`) runs inside it: `pages/api/[...path].ts` hands
every `/api/v1/...` request to the same routes, services and models the tests cover
(`server/next-adapter.ts`). One Vercel project therefore serves the passenger app, the portals and
the API, with no other server to host.

## What changes without a server that stays up

| Long-running API | On Vercel |
| --- | --- |
| Timers run the background jobs every few seconds | After each answer, the jobs whose turn has come run (at most every 10 s per instance); a scheduler calls `/api/v1/internal/jobs` when there is no traffic. Each job runs at most once per interval across all instances (`job_runs`) |
| A seat hold is released by the 5-second job | Searches and checkouts already treat an expired hold as free; a booking read by its payment screen is released or settled on the spot |
| SMS receipts and Mobile Money pushes run after the answer | The same, kept alive with `waitUntil` until they finish |
| Logos saved on disk | Saved in the database (`stored_files`) |
| Live updates (socket.io) | Off; no screen depends on them, the payment screen polls |

## 1. Prepare the database (from your computer)

Vercel doesn't run migrations. Before each deployment that adds a file to `server/migrations/`:

```bash
npm run db:migrate
```

## 2. Environment variables (Vercel → Project → Settings → Environment Variables)

| Variable | Value |
| --- | --- |
| `DATABASE_URL` | Your connection string **without** `&sslrootcert=…` (Vercel has no `certs/` folder) |
| `DATABASE_CA_CERT` | The whole text of your database's CA certificate (`certs/<file>.pem`), from `-----BEGIN CERTIFICATE-----` to `-----END CERTIFICATE-----` |
| `DATABASE_POOL_MAX` | `5` (many instances can run at once; Aiven allows 100 connections in all) |
| `JWT_SECRET` | A random string of 32+ characters |
| `TICKET_SECRET` | Another random string of 32+ characters (signs the ticket QR codes: keep it once tickets exist) |
| `CRON_SECRET` | A random string; the scheduler sends it |
| `TRUST_PROXY` | `1` |
| `WEB_URL` | `https://fikaproject.vercel.app`: the address in QR codes, WhatsApp, SMS and email links. Optional on Vercel: without it (or if it says `localhost`), the project's production domain is used, a custom domain first |
| `CORS_ORIGINS` | `https://fikaproject.vercel.app` |
| `STAFF_SIGNIN_PATH`, `ADMIN_SIGNIN_PATH` | Optional: new secret addresses for the staff and admin sign-in pages, such as `/team-k3x9…` (one segment, 8+ letters, digits or dashes). Without them, the ones in `server/lib/signin-paths.ts` apply |
| `USSD_WEBHOOK_SECRET`, `PAYMENT_WEBHOOK_SECRET` | When the agency connects USSD and Mobile Money |

A random string: `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`.

Don't set `API_URL` or `EXTERNAL_API_URL`: the API is in the same app. `NODE_ENV` is set by Vercel.

After changing variables, **redeploy** (Deployments → ⋯ → Redeploy).

## 3. Function region

Settings → Functions → Region: choose the region closest to your Aiven database (shown in the
Aiven console). Every API request talks to the database several times, so the distance between
them is most of the response time (SRS 8.1: 300 ms; USSD 1.5 s).

## 4. The scheduler

`vercel.json` asks Vercel Cron to run the jobs once a day (the most the Hobby plan allows). So that
they also run every minute when nobody is using the site, add a free scheduler such as
[cron-job.org](https://cron-job.org):

- URL: `https://fikaproject.vercel.app/api/v1/internal/jobs`
- Every minute, method GET
- Header: `Authorization: Bearer <your CRON_SECRET>`

## 5. Check the deployment

```bash
npm run smoke -- https://fikaproject.vercel.app          # API, database, data, every test account
npm run smoke -- https://fikaproject.vercel.app --book   # also books one test seat (simulated MoMo)
```

## Good to know

- With no SMS gateway yet (`SMS_PROVIDER=console`), production doesn't print texts, so a new
  passenger can't receive the code to finish signing up. The test accounts sign in normally. The
  agency's SMS account fixes this.
- Uploads are limited to 4.5 MB per request by Vercel; logos are at most 512 KB.
- `npm run dev` runs the same setup locally: the API answers at `http://localhost:4544/api/v1`.
