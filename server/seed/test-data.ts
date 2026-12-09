import type { PoolClient } from "pg";
import { closeDatabase, connectDatabase, transaction } from "../db";
import { errorFields, logger } from "../lib/logger";
import { hashPassword } from "../lib/password";
import { insertBus } from "../models/buses";
import { insertDriver } from "../models/drivers";
import { findCapForPair, insertCap } from "../models/fare-caps";
import { insertRoute } from "../models/routes";
import { insertTimetable } from "../models/timetables";
import { deleteOpenFutureTrips } from "../models/trips";
import { generateUpcomingTrips } from "../services/timetables";

// SRS 9.1 test data, in the real database by the user's choice, to be removed before real
// passengers use the system:
//   - accounts: a Master System Admin, a test bus company with its Transport Operator Admin, a
//     Station Desk Cashier and a Branch Manager at Nyabugogo, and a FIKA Field Agent, sharing
//     SEED_TEST_PASSWORD
//   - the company's fleet (29- and 54-seat buses), drivers, routes between Kigali and Musanze,
//     Rubavu and Huye both ways within the RURA caps, and a daily timetable on each: two buses
//     shuttle back and forth from 05:00 to 23:30, so there are always buses left to book today
//   npm run db:seed:test     adds what is missing and resets the accounts' password
//   npm run db:unseed:test   deletes all of it

const TEST_COMPANY = {
  name: "FIKA Test Express",
  registrationNumber: "TEST-FIKA-0001",
  phone: "+250780000100",
};
const TEST_ACCOUNTS = {
  masterAdmin: { name: "Test Master Admin", email: "admin@fika.test" },
  operatorAdmin: { name: "Test Operator Admin", email: "operator@fika.test" },
  stationCashier: { name: "Test Station Cashier", email: "cashier@fika.test", phone: "+250780000102" },
  branchManager: { name: "Test Branch Manager", email: "branch@fika.test", phone: "+250780000105" },
  fieldAgent: { name: "Test Field Agent", email: "agent@fika.test", phone: "+250780000103" },
  passenger: { name: "Test Passenger", email: "passenger@fika.test", phone: "+250780000104" },
};
const TEST_EMAILS = Object.values(TEST_ACCOUNTS).map((account) => account.email);
const KIGALI = "Kigali (Nyabugogo)";

/** Plates that can't be mistaken for a real bus. */
const TEST_BUSES = [
  { plateNumber: "TEST 001", model: "Coaster (test)", totalSeats: 29 },
  { plateNumber: "TEST 002", model: "Yutong (test)", totalSeats: 54 },
  { plateNumber: "TEST 003", model: "Coaster (test)", totalSeats: 29 },
  { plateNumber: "TEST 004", model: "Coaster (test)", totalSeats: 29 },
  { plateNumber: "TEST 005", model: "Yutong (test)", totalSeats: 54 },
  { plateNumber: "TEST 006", model: "Coaster (test)", totalSeats: 29 },
];
const TEST_DRIVERS = [
  { name: "Test Driver One", phone: "+250780000201", licenseNumber: "TEST-DL-001" },
  { name: "Test Driver Two", phone: "+250780000202", licenseNumber: "TEST-DL-002" },
  { name: "Test Driver Three", phone: "+250780000203", licenseNumber: "TEST-DL-003" },
  { name: "Test Driver Four", phone: "+250780000204", licenseNumber: "TEST-DL-004" },
  { name: "Test Driver Five", phone: "+250780000205", licenseNumber: "TEST-DL-005" },
  { name: "Test Driver Six", phone: "+250780000206", licenseNumber: "TEST-DL-006" },
];
/**
 * The SRS 9.1 routes, run both ways. The fare is the RURA cap, or the SRS example fare for Musanze;
 * when RURA has no cap for a pair, `sampleCap` is added as a test cap (removed with the test data).
 * `shuttles` are [bus, driver] pairs (indexes above): the first starts the day in Kigali, the second
 * at the other end, and each goes back and forth all day (see `shuttleDepartures`).
 */
const TEST_ROUTES = [
  {
    to: "Musanze",
    fare: 2000,
    sampleCap: 2500,
    minutes: 120,
    shuttles: [
      [0, 0],
      [3, 3],
    ],
  },
  {
    to: "Rubavu",
    fare: null,
    sampleCap: 6500,
    minutes: 210,
    shuttles: [
      [1, 1],
      [4, 4],
    ],
  },
  {
    to: "Huye",
    fare: null,
    sampleCap: 5000,
    minutes: 150,
    shuttles: [
      [2, 2],
      [5, 5],
    ],
  },
];

// The test timetable runs every day, so whenever someone tests there are buses left to book today.
/** First departure of the day, in minutes after midnight (Kigali time). */
const FIRST_DEPARTURE = 5 * 60;
/** No departure after this. */
const LAST_DEPARTURE = 23 * 60 + 30;
/** Time a bus waits at the end of a trip before it goes back. */
const TURNAROUND_MINUTES = 30;

const hhmm = (minutes: number) =>
  `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;

/**
 * A bus going back and forth on a route from FIRST_DEPARTURE to LAST_DEPARTURE: its departure times
 * ("HH:MM"), alternately from where it starts and from the other end. A trip is never on the road
 * while the same bus's previous one is, so trip generation keeps every one of them.
 */
function shuttleDepartures(minutes: number): { time: string; outbound: boolean }[] {
  const out: { time: string; outbound: boolean }[] = [];
  for (let at = FIRST_DEPARTURE, leg = 0; at <= LAST_DEPARTURE; at += minutes + TURNAROUND_MINUTES, leg++) {
    out.push({ time: hhmm(at), outbound: leg % 2 === 0 });
  }
  return out;
}

const count = (result: { rowCount: number | null }) => result.rowCount ?? 0;

async function ids(client: PoolClient, sql: string, values: unknown[]): Promise<string[]> {
  return (await client.query<{ id: string }>(sql, values)).rows.map((row) => row.id);
}

async function placeId(client: PoolClient, name: string): Promise<string> {
  const [id] = await ids(client, "select id from locations where name = $1", [name]);
  if (!id) throw new Error(`Run npm run db:seed first: ${name} is missing`);
  return id;
}

async function addAccounts(client: PoolClient, password: string, busParkId: string) {
  const a = TEST_ACCOUNTS;
  const passwordHash = await hashPassword(password);
  const admins = await client.query(
    `insert into admins (full_name, email, password_hash, role_id)
     select $1, $2, $3, id from admin_roles where name = 'master_admin'
     on conflict (email) do update set password_hash = excluded.password_hash`,
    [a.masterAdmin.name, a.masterAdmin.email, passwordHash],
  );
  await client.query(
    `insert into companies (name, registration_number, contact_phone, contact_email, headquarters_id, is_approved, approved_at)
     values ($1, $2, $3, $4, $5, true, now())
     on conflict (registration_number) do nothing`,
    [
      TEST_COMPANY.name,
      TEST_COMPANY.registrationNumber,
      TEST_COMPANY.phone,
      a.operatorAdmin.email,
      busParkId,
    ],
  );
  const [companyId] = await ids(client, "select id from companies where registration_number = $1", [
    TEST_COMPANY.registrationNumber,
  ]);
  const operatorAdmin = await client.query(
    `insert into company_staff (company_id, role, full_name, email, password_hash)
     values ($1, 'operator_admin', $2, $3, $4)
     on conflict (email) do update set password_hash = excluded.password_hash, updated_at = now()`,
    [companyId, a.operatorAdmin.name, a.operatorAdmin.email, passwordHash],
  );
  const cashier = await client.query(
    `insert into company_staff (company_id, role, full_name, email, phone_number, password_hash, station_id)
     values ($1, 'station_agent', $2, $3, $4, $5, $6)
     on conflict (email) do update set password_hash = excluded.password_hash, updated_at = now()`,
    [
      companyId,
      a.stationCashier.name,
      a.stationCashier.email,
      a.stationCashier.phone,
      passwordHash,
      busParkId,
    ],
  );
  const manager = await client.query(
    `insert into company_staff (company_id, role, full_name, email, phone_number, password_hash, station_id)
     values ($1, 'branch_manager', $2, $3, $4, $5, $6)
     on conflict (email) do update set password_hash = excluded.password_hash, updated_at = now()`,
    [companyId, a.branchManager.name, a.branchManager.email, a.branchManager.phone, passwordHash, busParkId],
  );
  const agents = await client.query(
    `insert into field_agents (full_name, email, phone_number, password_hash, home_station_id)
     values ($1, $2, $3, $4, $5)
     on conflict (email) do update set password_hash = excluded.password_hash, updated_at = now()`,
    [a.fieldAgent.name, a.fieldAgent.email, a.fieldAgent.phone, passwordHash, busParkId],
  );
  // A confirmed passenger, to try booking without registering a real phone number.
  const passengers = await client.query(
    `insert into users (full_name, phone_number, email, password_hash, is_verified, registration_channel)
     values ($1, $2, $3, $4, true, 'web')
     on conflict (phone_number) do update set password_hash = excluded.password_hash, is_verified = true`,
    [a.passenger.name, a.passenger.phone, a.passenger.email, passwordHash],
  );
  return {
    companyId,
    counts: {
      admins: count(admins),
      staff: count(operatorAdmin) + count(cashier) + count(manager),
      agents: count(agents),
      passengers: count(passengers),
    },
  };
}

async function addFleet(client: PoolClient, companyId: string, kigaliId: string) {
  const busIds: string[] = [];
  for (const bus of TEST_BUSES) {
    const [existing] = await ids(client, "select id from buses where plate_number = $1", [bus.plateNumber]);
    busIds.push(existing ?? (await insertBus({ ...bus, companyId }, client)));
  }
  const driverIds: string[] = [];
  for (const driver of TEST_DRIVERS) {
    const [existing] = await ids(client, "select id from drivers where license_number = $1", [
      driver.licenseNumber,
    ]);
    driverIds.push(existing ?? (await insertDriver({ ...driver, companyId }, client)));
  }

  let routes = 0;
  let timetables = 0;
  let sampleCaps = 0;
  /** "route|HH:MM|bus" of every timetable the plan wants. */
  const planned = new Set<string>();

  async function routeId(originId: string, destinationId: string, fare: number, minutes: number) {
    const [existing] = await ids(
      client,
      "select id from routes where company_id = $1 and origin_id = $2 and dest_id = $3",
      [companyId, originId, destinationId],
    );
    if (existing) return existing;
    routes += 1;
    return insertRoute(
      { companyId, originId, destinationId, priceRwf: fare, estMinutes: minutes, distanceKm: null },
      client,
    );
  }

  for (const r of TEST_ROUTES) {
    const destinationId = await placeId(client, r.to);
    let cap = await findCapForPair(kigaliId, destinationId, null, client);
    if (!cap) {
      await insertCap(
        {
          originId: kigaliId,
          destinationId,
          viaId: null,
          capRwf: r.sampleCap,
          distanceKm: null,
          source: "test",
          adminId: null,
        },
        client,
      );
      cap = await findCapForPair(kigaliId, destinationId, null, client);
      sampleCaps += 1;
    }
    const fare = Math.min(r.fare ?? Number.POSITIVE_INFINITY, cap?.base_price_rwf ?? r.sampleCap);
    // RURA caps hold both ways, so the way back has the same fare.
    const outboundId = await routeId(kigaliId, destinationId, fare, r.minutes);
    const inboundId = await routeId(destinationId, kigaliId, fare, r.minutes);

    for (const [index, [bus, driver]] of r.shuttles.entries()) {
      const startsInKigali = index % 2 === 0;
      for (const leg of shuttleDepartures(r.minutes)) {
        const fromKigali = leg.outbound === startsInKigali;
        const timetable = {
          routeId: fromKigali ? outboundId : inboundId,
          departureTime: leg.time,
          daysOfWeek: "1234567",
          busId: busIds[bus],
          driverId: driverIds[driver],
        };
        planned.add(`${timetable.routeId}|${timetable.departureTime}|${timetable.busId}`);
        const [existing] = await ids(
          client,
          `select id from route_schedules
           where route_id = $1 and departure_time = $2::time and bus_id = $3`,
          [timetable.routeId, timetable.departureTime, timetable.busId],
        );
        if (existing) {
          await client.query("update route_schedules set is_active = true, driver_id = $2 where id = $1", [
            existing,
            timetable.driverId,
          ]);
          continue;
        }
        await insertTimetable(timetable, client);
        timetables += 1;
      }
    }
  }

  // Test timetables from an earlier plan stop, and their future trips nobody booked go, so they
  // don't keep the shuttles' buses busy.
  let retired = 0;
  const { rows: current } = await client.query<{ id: string; key: string; is_active: boolean }>(
    `select rs.id, rs.is_active, rs.route_id || '|' || to_char(rs.departure_time, 'HH24:MI') || '|' || rs.bus_id as key
     from route_schedules rs join routes r on r.id = rs.route_id where r.company_id = $1`,
    [companyId],
  );
  for (const timetable of current) {
    if (planned.has(timetable.key) || !timetable.is_active) continue;
    await deleteOpenFutureTrips(timetable.id, client);
    await client.query("update route_schedules set is_active = false where id = $1", [timetable.id]);
    retired += 1;
  }

  const trips = await generateUpcomingTrips(client);
  return { routes, timetables, retiredTimetables: retired, sampleCaps, trips };
}

async function addTestData(client: PoolClient, password: string): Promise<Record<string, number>> {
  const kigaliId = await placeId(client, KIGALI);
  const { companyId, counts } = await addAccounts(client, password, kigaliId);
  return { ...counts, ...(await addFleet(client, companyId, kigaliId)) };
}

/** Deletes everything above. The audit log keeps its history (it is append-only). */
async function removeTestData(client: PoolClient): Promise<Record<string, number>> {
  const companyIds = await ids(client, "select id from companies where registration_number = $1", [
    TEST_COMPANY.registrationNumber,
  ]);
  const staffIds = await ids(client, "select id from company_staff where company_id = any($1)", [companyIds]);
  const agentIds = await ids(client, "select id from field_agents where email = any($1)", [TEST_EMAILS]);
  const adminIds = await ids(client, "select id from admins where email = any($1)", [TEST_EMAILS]);
  const routeIds = await ids(client, "select id from routes where company_id = any($1)", [companyIds]);
  const tripIds = await ids(client, "select id from trips where route_id = any($1)", [routeIds]);

  const passengerIds = await ids(client, "select id from users where email = any($1)", [TEST_EMAILS]);

  // Bookings on test trips, and bookings made by or for the test accounts anywhere, are test data
  // too, with everything that hangs off them. Seats they took on real trips go back on sale.
  const bookingIds = await ids(
    client,
    `select id from bookings
     where trip_id = any($1) or user_id = any($2) or agent_id = any($3) or staff_id = any($4)`,
    [tripIds, passengerIds, agentIds, staffIds],
  );
  const realTripIds = await ids(
    client,
    "select distinct trip_id as id from bookings where id = any($1) and not (trip_id = any($2))",
    [bookingIds, tripIds],
  );
  await client.query(
    "update trip_seats set status = 'available', held_until = null, booking_id = null where booking_id = any($1)",
    [bookingIds],
  );
  const paymentIds = await ids(client, "select id from payments where booking_id = any($1)", [bookingIds]);
  await client.query("delete from payment_discrepancies where payment_id = any($1) or booking_id = any($2)", [
    paymentIds,
    bookingIds,
  ]);
  for (const table of ["platform_fees", "payment_refunds", "mobile_money_callbacks", "payment_audit_logs"]) {
    await client.query(`delete from ${table} where payment_id = any($1)`, [paymentIds]);
  }
  // Payouts are append-only too; only removing test data lifts the guard, for the test company.
  await client.query("alter table partner_payouts disable trigger partner_payouts_no_change");
  await client.query("delete from partner_payouts where company_id = any($1)", [companyIds]);
  await client.query("alter table partner_payouts enable trigger partner_payouts_no_change");
  await client.query("delete from payments where id = any($1)", [paymentIds]);
  await client.query(
    "delete from ticket_scans where ticket_id in (select id from tickets where booking_id = any($1))",
    [bookingIds],
  );
  await client.query("delete from tickets where booking_id = any($1)", [bookingIds]);
  await client.query("delete from sms_messages where booking_id = any($1)", [bookingIds]);
  await client.query(
    `delete from ussd_sessions where booking_id = any($1)
       or phone_number in (select phone_number from users where id = any($2))`,
    [bookingIds, passengerIds],
  );
  // The cash ledger and reconciliations are append-only for everyone; only removing test data lifts
  // the guard, inside this transaction, for the test company's rows.
  for (const [table, trigger] of [
    ["cash_ledger_entries", "cash_ledger_no_change"],
    ["desk_reconciliations", "desk_reconciliations_no_change"],
  ]) {
    await client.query(`alter table ${table} disable trigger ${trigger}`);
    await client.query(`delete from ${table} where company_id = any($1)`, [companyIds]);
    await client.query(`alter table ${table} enable trigger ${trigger}`);
  }
  await client.query("delete from desk_sale_conflicts where company_id = any($1)", [companyIds]);
  await client.query("delete from trip_seats where trip_id = any($1)", [tripIds]);
  await client.query("delete from booking_seats where booking_id = any($1)", [bookingIds]);
  const bookings = count(await client.query("delete from bookings where id = any($1)", [bookingIds]));
  await client.query(
    `update trips set available_seats = (select count(*) from trip_seats s where s.trip_id = trips.id and s.status <> 'booked')
     where id = any($1)`,
    [realTripIds],
  );
  for (const table of ["user_sessions", "verification_codes", "user_preferences"]) {
    await client.query(`delete from ${table} where user_id = any($1)`, [passengerIds]);
  }
  const passengers = count(await client.query("delete from users where id = any($1)", [passengerIds]));
  const trips = count(await client.query("delete from trips where id = any($1)", [tripIds]));
  await client.query("delete from route_schedules where route_id = any($1)", [routeIds]);
  await client.query("delete from route_stops where route_id = any($1)", [routeIds]);
  const routes = count(await client.query("delete from routes where id = any($1)", [routeIds]));
  await client.query(
    "delete from bus_seats where bus_id in (select id from buses where company_id = any($1))",
    [companyIds],
  );
  const buses = count(await client.query("delete from buses where company_id = any($1)", [companyIds]));
  const drivers = count(await client.query("delete from drivers where company_id = any($1)", [companyIds]));
  const sampleCaps = count(await client.query("delete from location_fares where source = 'test'"));

  await client.query("delete from staff_sessions where staff_id = any($1) or agent_id = any($2)", [
    staffIds,
    agentIds,
  ]);
  await client.query("delete from admin_sessions where admin_id = any($1)", [adminIds]);
  await client.query("update payment_discrepancies set resolved_by = null where resolved_by = any($1)", [
    adminIds,
  ]);
  await client.query("update payment_refunds set completed_by = null where completed_by = any($1)", [
    adminIds,
  ]);
  await client.query("delete from agent_activity_hours where agent_id = any($1)", [agentIds]);
  // Passengers the test agent registered stay; they only lose the link to the agent.
  await client.query(
    "update users set registered_by_agent_id = null where registered_by_agent_id = any($1)",
    [agentIds],
  );
  await client.query("delete from company_api_keys where company_id = any($1)", [companyIds]);
  return {
    bookings,
    passengers,
    trips,
    routes,
    buses,
    drivers,
    sampleCaps,
    staff: count(await client.query("delete from company_staff where id = any($1)", [staffIds])),
    agents: count(await client.query("delete from field_agents where id = any($1)", [agentIds])),
    admins: count(await client.query("delete from admins where id = any($1)", [adminIds])),
    companies: count(await client.query("delete from companies where id = any($1)", [companyIds])),
  };
}

/** Ends a --dry-run transaction, so it rolls back. */
class DryRun extends Error {
  constructor(readonly changed: Record<string, number>) {
    super("Dry run");
  }
}

async function main() {
  const command = process.argv[2];
  const dryRun = process.argv.includes("--dry-run");
  if (command !== "add" && command !== "remove")
    throw new Error("Usage: test-data.ts add|remove [--dry-run]");
  const password = process.env.SEED_TEST_PASSWORD ?? "";
  if (command === "add" && password.length < 10) {
    throw new Error("Set SEED_TEST_PASSWORD in .env (at least 10 characters) for the test accounts");
  }
  if (!(await connectDatabase())) throw new Error("Set DATABASE_URL in .env first");
  try {
    const changed = await transaction(async (client) => {
      const rows = command === "add" ? await addTestData(client, password) : await removeTestData(client);
      if (dryRun) throw new DryRun(rows);
      return rows;
    }).catch((err) => {
      if (err instanceof DryRun) return err.changed;
      throw err;
    });
    const verb = command === "add" ? "added" : "removed";
    logger.info(
      dryRun
        ? `Dry run, nothing changed. Test data that would be ${verb} (rows)`
        : `Test data ${verb} (rows)`,
      changed,
    );
  } finally {
    await closeDatabase();
  }
}

main().catch((err) => {
  logger.error("Test data failed", errorFields(err));
  process.exit(1);
});
