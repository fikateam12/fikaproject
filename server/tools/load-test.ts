import { performance } from "node:perf_hooks";
import { parseArgs } from "node:util";
import { ROLE_SCOPES } from "../../shared/permissions";
import type { BookingDTO, TripDTO } from "../../shared/types";
import { closeDatabase, connectDatabase, db } from "../db";
import { signAccessToken } from "../services/tokens";

// SRS 8.1 load test: many passengers check out at the same moment against a running API, the way a
// Friday afternoon at Nyabugogo would. Each session searches, opens a trip, books 1–2 seats with
// Mobile Money (simulated) and follows the booking until it is paid or released. Afterwards the
// database is checked: no seat sold twice, every paid booking has its tickets, no hold left behind.
//
//   npm run perf:load -- --sessions 500 --api http://localhost:4000
//
// It adds passengers and bookings, and the audit log keeps their payments for good: run it against
// a copy of the database (DATABASE_URL), with the API started on that same database. It refuses a
// database holding real bus companies. The trips are those of the test company (npm run db:seed:test).

const { values: args } = parseArgs({
  options: {
    sessions: { type: "string", default: "500" },
    api: { type: "string", default: "http://localhost:4000" },
    /** Seconds over which the sessions start; 0 starts them all at once. */
    ramp: { type: "string", default: "5" },
    /** How many trips the sessions share: fewer trips, more contention for the same seats. */
    trips: { type: "string", default: "12" },
    /** Percent of sessions whose payment fails, and percent whose payer never answers. */
    failures: { type: "string", default: "2" },
    "no-answer": { type: "string", default: "2" },
  },
});

const SESSIONS = Number(args.sessions);
const API = `${args.api.replace(/\/$/, "")}/api/v1`;
const RAMP_MS = Number(args.ramp) * 1000;
const TRIPS = Number(args.trips);
const LIMIT_MS = 300;

type Kind = "search" | "trip" | "checkout" | "status";
interface Sample {
  kind: Kind;
  ms: number;
  status: number;
}
type Outcome = "confirmed" | "sold_out" | "payment_failed" | "expired" | "busy" | "error";

const samples: Sample[] = [];
const outcomes: Record<Outcome, number> = {
  confirmed: 0,
  sold_out: 0,
  payment_failed: 0,
  expired: 0,
  busy: 0,
  error: 0,
};
const errors: string[] = [];

async function call<T>(kind: Kind, path: string, init: RequestInit & { ip: string; token?: string }) {
  const headers: Record<string, string> = {
    // Every session comes from its own address, as through the reverse proxy (TRUST_PROXY).
    "x-forwarded-for": init.ip,
    ...(init.body ? { "content-type": "application/json" } : {}),
    ...(init.token ? { authorization: `Bearer ${init.token}` } : {}),
    ...(init.headers as Record<string, string>),
  };
  // Like the web app: a busy answer (503) is tried twice more after its Retry-After.
  for (let attempt = 0; ; attempt++) {
    const started = performance.now();
    try {
      const res = await fetch(`${API}${path}`, { ...init, headers });
      const body = (await res.json().catch(() => null)) as T;
      samples.push({ kind, ms: performance.now() - started, status: res.status });
      if (res.status !== 503 || attempt === 2) return { status: res.status, body };
      await sleep(Math.min(Number(res.headers.get("retry-after")) || 2, 5) * 1000);
    } catch (err) {
      samples.push({ kind, ms: performance.now() - started, status: 0 });
      throw err;
    }
  }
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

interface Passenger {
  token: string;
  phone: string;
}

async function session(i: number, passenger: Passenger, trip: TripDTO, payer: string): Promise<void> {
  const ip = `10.${(i >> 16) & 255}.${(i >> 8) & 255}.${i & 255}`;
  const date = trip.departureAt.slice(0, 10);
  try {
    await call("search", `/trips/search?from=${trip.origin.id}&to=${trip.destination.id}&date=${date}`, {
      ip,
    });
    await call("trip", `/trips/${trip.id}`, { ip });
    const booked = await call<BookingDTO & { code?: string }>("checkout", "/bookings", {
      ip,
      token: passenger.token,
      method: "POST",
      headers: { "x-idempotency-key": `load-${Date.now()}-${i}` },
      body: JSON.stringify({ tripId: trip.id, seats: 1 + (i % 2), payerPhone: payer }),
    });
    if (booked.status === 409) {
      outcomes.sold_out += 1;
      return;
    }
    if (booked.status === 503) {
      outcomes.busy += 1;
      return;
    }
    if (booked.status !== 201)
      throw new Error(`checkout answered ${booked.status} ${booked.body?.code ?? ""}`);
    // Follow the booking as the payment screen does (every 2 s), until paid or released (60 s hold +
    // expiry job).
    for (let n = 0; n < 45; n++) {
      await sleep(2000);
      const res = await call<BookingDTO>("status", `/bookings/${booked.body.id}`, {
        ip,
        token: passenger.token,
      });
      if (res.status === 503) continue;
      if (res.status !== 200) throw new Error(`status answered ${res.status}`);
      if (res.body.status === "confirmed") {
        outcomes.confirmed += 1;
        return;
      }
      if (res.body.status === "expired" || res.body.status === "cancelled") {
        outcomes[res.body.payment?.status === "failed" ? "payment_failed" : "expired"] += 1;
        return;
      }
    }
    throw new Error("still waiting for payment after 90 s");
  } catch (err) {
    outcomes.error += 1;
    if (errors.length < 10) errors.push(`session ${i}: ${(err as Error).message}`);
  }
}

function percentile(sorted: number[], p: number): number {
  if (!sorted.length) return 0;
  return sorted[Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1)];
}

/** The test company's trips that are on sale, most free seats first. */
async function pickTrips(): Promise<TripDTO[]> {
  const { rows } = await db().query<{ id: string }>(
    `select t.id from trips t join buses b on b.id = t.bus_id join companies c on c.id = b.company_id
     where c.registration_number like 'TEST-%' and t.status = 'scheduled'
       and t.departure_time > now() + interval '2 hours'
     order by t.departure_time limit $1`,
    [TRIPS],
  );
  const trips: TripDTO[] = [];
  for (const { id } of rows) {
    const res = await fetch(`${API}/trips/${id}`);
    if (res.ok) trips.push((await res.json()) as TripDTO);
  }
  return trips;
}

/** Load-test passengers (+250 789 1xx xxx), made directly in the database with their tokens. */
async function makePassengers(n: number): Promise<Passenger[]> {
  const phones = Array.from({ length: n }, (_, i) => `+250789${String(100_001 + i)}`);
  const { rows } = await db().query<{ id: string; phone_number: string }>(
    `insert into users (full_name, phone_number, registration_channel, is_verified)
     select 'Load Test ' || right(p, 6), p, 'web', true from unnest($1::text[]) as p
     on conflict (phone_number) do update set is_verified = true
     returning id, phone_number`,
    [phones],
  );
  return Promise.all(
    rows.map(async (r) => ({
      phone: r.phone_number,
      token: await signAccessToken({
        sub: r.id,
        typ: "user",
        role: "passenger",
        scp: [...ROLE_SCOPES.passenger],
      }),
    })),
  );
}

/** What must hold whatever the load: SRS 3.3 seat locking and SRS 4.2 holds. */
async function integrity(tripIds: string[]): Promise<{ check: string; problems: number }[]> {
  const count = async (sql: string) => (await db().query<{ n: number }>(sql, [tripIds])).rows[0].n;
  return [
    {
      check: "No seat in two live bookings",
      problems: await count(
        `select count(*)::int as n from (
           select bs.bus_seat_id from booking_seats bs join bookings b on b.id = bs.booking_id
           where b.trip_id = any($1) and b.status in ('confirmed', 'pending_payment')
           group by b.trip_id, bs.bus_seat_id having count(*) > 1) x`,
      ),
    },
    {
      check: "Every booked seat belongs to a paid booking",
      problems: await count(
        `select count(*)::int as n from trip_seats s left join bookings b on b.id = s.booking_id
         where s.trip_id = any($1) and s.status = 'booked' and (b.status is distinct from 'confirmed')`,
      ),
    },
    {
      check: "Every paid booking has one ticket per seat and a successful payment",
      problems: await count(
        `select count(*)::int as n from bookings b
         where b.trip_id = any($1) and b.status = 'confirmed' and (
           (select count(*) from tickets t where t.booking_id = b.id) <> b.seats_count
           or not exists (select 1 from payments p where p.booking_id = b.id and p.status = 'successful'))`,
      ),
    },
    {
      check: "No hold left past its 60 seconds",
      problems: await count(
        `select count(*)::int as n from trip_seats
         where trip_id = any($1) and status = 'held' and held_until < now() - interval '15 seconds'`,
      ),
    },
  ];
}

async function main() {
  if (!(await connectDatabase())) throw new Error("Set DATABASE_URL to the database the API uses");
  const real = await db().query<{ name: string }>(
    "select name from companies where registration_number not like 'TEST-%' limit 3",
  );
  if (real.rows.length) {
    throw new Error(
      `This database has real bus companies (${real.rows.map((r) => r.name).join(", ")}): run the load test on a copy`,
    );
  }
  const health = await fetch(`${API}/health`).catch(() => null);
  if (!health?.ok) throw new Error(`No API answering at ${API}`);

  const trips = await pickTrips();
  if (!trips.length) throw new Error("No test trips on sale: run npm run db:seed:test on this database");
  const seats = trips.reduce((sum, t) => sum + t.seatsAvailable, 0);
  const passengers = await makePassengers(SESSIONS);
  const failEvery = Number(args.failures) > 0 ? Math.round(100 / Number(args.failures)) : 0;
  const silentEvery = Number(args["no-answer"]) > 0 ? Math.round(100 / Number(args["no-answer"])) : 0;
  console.log(
    `${SESSIONS} checkout sessions over ${trips.length} trips (${seats} free seats), started within ${RAMP_MS / 1000} s`,
  );

  const started = new Date();
  const wall = performance.now();
  await Promise.all(
    passengers.map(async (p, i) => {
      await sleep(SESSIONS > 1 ? (RAMP_MS * i) / (SESSIONS - 1) : 0);
      // Simulated Mobile Money: a payer number ending 0000 fails, one ending 9999 never answers.
      const tail = String(i).padStart(3, "0");
      const payer =
        failEvery && i % failEvery === 1
          ? `+25078${tail}0000`
          : silentEvery && i % silentEvery === 2
            ? `+25078${tail}9999`
            : p.phone;
      await session(i, p, trips[i % trips.length], payer);
    }),
  );
  const seconds = (performance.now() - wall) / 1000;
  // The API writes its request log every 5 seconds.
  await sleep(6_000);

  console.log(`\nDone in ${seconds.toFixed(0)} s\n`);
  console.log("Request            count   p50 ms   p95 ms   p99 ms   max ms  busy   5xx  network");
  for (const kind of ["search", "trip", "checkout", "status"] as Kind[]) {
    const of = samples.filter((s) => s.kind === kind);
    const ms = of.map((s) => s.ms).sort((a, b) => a - b);
    const cols = [50, 95, 99, 100].map((p) => percentile(ms, p).toFixed(0).padStart(8));
    const busy = of.filter((s) => s.status === 503).length;
    const failed = of.filter((s) => s.status >= 500 && s.status !== 503).length;
    const network = of.filter((s) => s.status === 0).length;
    console.log(
      `${kind.padEnd(16)} ${String(of.length).padStart(7)} ${cols.join(" ")} ${String(busy).padStart(5)} ${String(failed).padStart(5)} ${String(network).padStart(8)}`,
    );
  }
  console.log(
    `\nSessions: ${outcomes.confirmed} paid, ${outcomes.sold_out} found the trip full, ${outcomes.payment_failed} payment failed, ${outcomes.expired} released after 60 s, ${outcomes.busy} told to come back (busy), ${outcomes.error} errors`,
  );
  for (const e of errors) console.log(`  ${e}`);

  // The API's own measure, without the network between this machine and the API.
  const server = await db().query<{ path: string; method: string; n: number; p95: number }>(
    `select method, path, count(*)::int as n,
       round(percentile_cont(0.95) within group (order by duration_ms))::int as p95
     from api_request_logs where created_at >= $1 and path like '/api/v1/%'
     group by method, path order by n desc limit 6`,
    [started],
  );
  console.log("\nAs the API measured itself (p95):");
  for (const r of server.rows)
    console.log(`  ${r.method.padEnd(5)} ${r.path.padEnd(28)} ${String(r.p95).padStart(6)} ms  (${r.n})`);

  const checks = await integrity(trips.map((t) => t.id));
  console.log("\nIntegrity after the run:");
  for (const c of checks)
    console.log(`  ${c.problems === 0 ? "✔" : "✖"} ${c.check}${c.problems ? `: ${c.problems}` : ""}`);

  const standard = samples
    .filter((s) => s.kind !== "checkout")
    .map((s) => s.ms)
    .sort((a, b) => a - b);
  const p95 = percentile(standard, 95);
  console.log(
    `\nSRS 8.1 searches, schedules and status checks: p95 ${p95.toFixed(0)} ms ${p95 <= LIMIT_MS ? "within" : "over"} ${LIMIT_MS} ms (measured from this machine)`,
  );
  const failed =
    checks.some((c) => c.problems > 0) ||
    samples.some((s) => s.status >= 500 && s.status !== 503) ||
    outcomes.error > 0;
  console.log(
    failed ? "Load test FAILED" : "Load test passed: no errors, no seat sold twice, no hold left behind",
  );
  return failed;
}

main()
  .then(async (failed) => {
    await closeDatabase();
    process.exit(failed ? 1 : 0);
  })
  .catch(async (err) => {
    console.error((err as Error).message);
    await closeDatabase();
    process.exit(1);
  });
