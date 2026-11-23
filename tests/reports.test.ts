import "./helpers/env";
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { inflateRawSync } from "node:zlib";
import { db } from "../server/db";
import { advanceTripStatuses } from "../server/models/trips";
import { addDays, kigaliDate, kigaliDateTime } from "../shared/time";
import type {
  AuthResponse,
  BookingDTO,
  CompanyRouteDTO,
  CompanyTripDTO,
  DeskSaleResultDTO,
  DriverTripLogDTO,
  RevenueReportDTO,
} from "../shared/types";
import { startTestDatabase } from "./helpers/database";
import { createMasterAdmin, createPlaces, PASSWORD, signIn } from "./helpers/fixtures";
import { lastSmsCode, startTestServer, type TestClient } from "./helpers/http";

// Operator reports (SRS 2.1): revenue breakdowns with the daily desk reconciliation, the CSV/Excel
// export, and driver trip logs.

let stopDatabase: () => Promise<void>;
let api: Awaited<ReturnType<typeof startTestServer>>;
let operator: TestClient;
let cashier: TestClient;
let trip: CompanyTripDTO;
let driverId: string;
const today = kigaliDate();
const tomorrow = addDays(today, 1);

/** The files inside a zip archive, by name (enough to read our own .xlsx files). */
function unzip(data: Buffer): Map<string, string> {
  const files = new Map<string, string>();
  const end = data.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  let at = data.readUInt32LE(end + 16);
  for (let i = 0; i < data.readUInt16LE(end + 10); i++) {
    const size = data.readUInt32LE(at + 20);
    const nameLength = data.readUInt16LE(at + 28);
    const name = data.toString("utf8", at + 46, at + 46 + nameLength);
    const local = data.readUInt32LE(at + 42);
    const start = local + 30 + data.readUInt16LE(local + 26) + data.readUInt16LE(local + 28);
    files.set(name, inflateRawSync(data.subarray(start, start + size)).toString("utf8"));
    at += 46 + nameLength + data.readUInt16LE(at + 30) + data.readUInt16LE(at + 32);
  }
  return files;
}

async function settled(client: TestClient, id: string): Promise<BookingDTO> {
  for (let i = 0; i < 100; i++) {
    const res = await client.request<BookingDTO>("GET", `/bookings/${id}`);
    if (res.body.status !== "pending_payment") return res.body;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error("Booking was not settled");
}

before(async () => {
  stopDatabase = await startTestDatabase();
  api = await startTestServer();
  const places = await createPlaces();
  await createMasterAdmin("reports-admin@fika.test");
  const admin = api.client();
  await signIn(admin, "admin", "reports-admin@fika.test");
  await admin.request("PUT", "/admin/settings/commission", { model: "percent", value: 5 });
  await admin.request("PUT", "/admin/fare-caps", {
    originId: places.kigali,
    destinationId: places.musanze,
    capRwf: 2500,
  });
  await admin.request("POST", "/admin/companies", {
    name: "Ritco Test",
    registrationNumber: "RDB-REPORT-1",
    tin: String(100_000_000 + Math.floor(Math.random() * 900_000_000)),
    contactPhone: "0788000600",
    admin: { name: "Ops", email: "ops@ritco.test", password: PASSWORD },
  });
  operator = api.client();
  await signIn(operator, "staff", "ops@ritco.test");
  const route = (
    await operator.request<CompanyRouteDTO>("POST", "/operator/routes", {
      originId: places.kigali,
      destinationId: places.musanze,
      priceRwf: 2000,
      durationMinutes: 120,
    })
  ).body;
  const bus = await operator.request<{ id: string }>("POST", "/operator/buses", {
    plateNumber: "RAE 601 D",
    totalSeats: 29,
  });
  const driver = await operator.request<{ id: string }>("POST", "/operator/drivers", {
    name: "Patrick Driver",
    phone: "0788000601",
    licenseNumber: "DL-REP-1",
  });
  driverId = driver.body.id;
  trip = (
    await operator.request<CompanyTripDTO>("POST", "/operator/trips", {
      routeId: route.id,
      busId: bus.body.id,
      driverId,
      departureAt: kigaliDateTime(tomorrow, "08:00").toISOString(),
    })
  ).body;
  await operator.request("POST", "/operator/staff", {
    name: "Desk One",
    phone: "0788000602",
    stationId: places.kigali,
    password: PASSWORD,
  });
  cashier = api.client();
  await signIn(cashier, "staff", "0788000602");

  // One passenger pays by Mobile Money on the web, one pays cash at the desk.
  const passenger = api.client();
  await passenger.request("POST", "/auth/register", {
    name: "Diane Uwera",
    phone: "0788000603",
    password: PASSWORD,
  });
  const verified = await passenger.request<AuthResponse>("POST", "/auth/verify", {
    phone: "+250788000603",
    code: lastSmsCode("+250788000603"),
  });
  passenger.token = verified.body.accessToken;
  const online = await passenger.request<BookingDTO>(
    "POST",
    "/bookings",
    { tripId: trip.id, seats: 1, payerPhone: "0788000603" },
    { "x-idempotency-key": "reports-web-1" },
  );
  assert.equal((await settled(passenger, online.body.id)).status, "confirmed");
  const cash = await cashier.request<DeskSaleResultDTO>(
    "POST",
    "/desk/sales",
    { tripId: trip.id, seats: 1, passengerPhone: "0788000604" },
    { "x-idempotency-key": "reports-cash-1" },
  );
  assert.equal(cash.body.status, "issued");
});
after(async () => {
  await api.close();
  await stopDatabase();
});

describe("revenue report (SRS 2.1)", () => {
  it("breaks paid tickets down by day, route, channel and payment, with FIKA's commission", async () => {
    const res = await operator.request<RevenueReportDTO>(
      "GET",
      `/operator/reports/revenue?from=${addDays(today, -2)}&to=${today}`,
    );
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.deepEqual(res.body.totals, {
      bookings: 2,
      seats: 2,
      grossRwf: 4000,
      feesRwf: 200,
      netRwf: 3800,
      momoRwf: 2000,
      cashRwf: 2000,
    });
    assert.equal(res.body.days.length, 3);
    const day = res.body.days.at(-1);
    assert.equal(day?.date, today);
    assert.equal(day?.grossRwf, 4000);
    assert.deepEqual(day?.desk, { cashRwf: 2000, desks: 1, desksClosed: 0, countedRwf: 0, differenceRwf: 0 });
    assert.equal(res.body.days[0].bookings, 0);
    assert.deepEqual(
      res.body.routes.map((r) => [r.route.name, r.grossRwf]),
      [["Fixture Kigali → Fixture Musanze", 4000]],
    );
    assert.deepEqual(res.body.channels.map((c) => [c.channel, c.grossRwf]).sort(), [
      ["desk", 2000],
      ["web", 2000],
    ]);
    assert.deepEqual(res.body.methods.map((m) => [m.method, m.grossRwf]).sort(), [
      ["cash", 2000],
      ["mtn", 2000],
    ]);
  });

  it("exports the bookings as CSV and every breakdown as an Excel workbook", async () => {
    const csv = await operator.request<string>(
      "GET",
      `/operator/reports/revenue/export?from=${today}&to=${today}&format=csv`,
    );
    assert.equal(csv.status, 200);
    const lines = csv.body.trim().split("\n");
    assert.equal(lines.length, 3);
    assert.match(lines[0], /^Reference,Booked at,Paid at/);

    const res = await fetch(`${api.base}/operator/reports/revenue/export?from=${today}&to=${today}`, {
      headers: { authorization: `Bearer ${operator.token}`, "x-forwarded-for": operator.ip },
    });
    assert.equal(res.status, 200);
    assert.equal(
      res.headers.get("content-type"),
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    );
    assert.match(res.headers.get("content-disposition") ?? "", /fika-revenue-.*\.xlsx/);
    const files = unzip(Buffer.from(await res.arrayBuffer()));
    assert.match(files.get("xl/workbook.xml") ?? "", /name="Summary".*name="By day".*name="Bookings"/);
    assert.match(files.get("xl/worksheets/sheet1.xml") ?? "", /<v>4000<\/v>/);
    assert.equal((files.get("xl/worksheets/sheet6.xml")?.match(/<row /g) ?? []).length, 3);
  });

  it("refuses reversed or too long ranges, and other roles", async () => {
    assert.equal(
      (await operator.request("GET", `/operator/reports/revenue?from=${today}&to=${addDays(today, -1)}`))
        .status,
      400,
    );
    assert.equal(
      (await operator.request("GET", `/operator/reports/revenue?from=${addDays(today, -92)}&to=${today}`))
        .status,
      400,
    );
    assert.equal(
      (await cashier.request("GET", `/operator/reports/revenue?from=${today}&to=${today}`)).status,
      403,
    );
  });
});

describe("driver trip logs (SRS 2.1)", () => {
  it("lists a driver's trips with seats, passengers boarded and hours driven", async () => {
    const before = await operator.request<DriverTripLogDTO>(
      "GET",
      `/operator/drivers/${driverId}/trips?from=${today}&to=${tomorrow}`,
    );
    assert.equal(before.status, 200, JSON.stringify(before.body));
    assert.equal(before.body.summary.upcoming, 1);
    assert.equal(before.body.trips[0].seatsBooked, 2);

    // The trip leaves and arrives; one passenger was checked at the door.
    await db().query(
      "update tickets set boarded_at = now() where id = (select k.id from tickets k join bookings b on b.id = k.booking_id where b.trip_id = $1 limit 1)",
      [trip.id],
    );
    const moved = await advanceTripStatuses(new Date(new Date(trip.departureAt).getTime() + 3 * 3_600_000));
    assert.ok(moved.departed >= 1 && moved.arrived >= 1);

    const log = await operator.request<DriverTripLogDTO>(
      "GET",
      `/operator/drivers/${driverId}/trips?from=${today}&to=${tomorrow}`,
    );
    assert.equal(log.body.trips[0].status, "arrived");
    assert.deepEqual(log.body.summary, {
      driven: 1,
      cancelled: 0,
      upcoming: 0,
      passengersBoarded: 1,
      hoursDriven: 2,
    });
    assert.equal(log.body.driver.licenseNumber, "DL-REP-1");
  });

  it("only shows the company's own drivers", async () => {
    const res = await operator.request(
      "GET",
      `/operator/drivers/${crypto.randomUUID()}/trips?from=${today}&to=${today}`,
    );
    assert.equal(res.status, 404);
  });
});
