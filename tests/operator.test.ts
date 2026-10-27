import "./helpers/env";
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { db } from "../server/db";
import { runTripGeneration, upcomingDepartures } from "../server/services/timetables";
import { addDays, kigaliDate, kigaliDateTime } from "../shared/time";
import type {
  BusDTO,
  CompanyDetailDTO,
  CompanyRouteDTO,
  CompanyTripDTO,
  DriverDTO,
  StaffMemberDTO,
  TimetableDTO,
} from "../shared/types";
import { startTestDatabase } from "./helpers/database";
import { createMasterAdmin, createPlaces, PASSWORD, signIn } from "./helpers/fixtures";
import { startTestServer, type TestClient } from "./helpers/http";

let stopDatabase: () => Promise<void>;
let api: Awaited<ReturnType<typeof startTestServer>>;
let admin: TestClient;
let operator: TestClient;
let places: Awaited<ReturnType<typeof createPlaces>>;

type ErrorBody = { error: { code: string; details?: Record<string, unknown> } };

async function onboard(n: number): Promise<TestClient> {
  const res = await admin.request<CompanyDetailDTO>("POST", "/admin/companies", {
    name: `Horizon Express ${n}`,
    registrationNumber: `RDB-OP-${n}`,
    contactPhone: "0788000200",
    admin: { name: "Operator Admin", email: `ops${n}@horizon.test`, password: PASSWORD },
  });
  assert.equal(res.status, 201);
  const client = api.client();
  await signIn(client, "staff", `ops${n}@horizon.test`);
  return client;
}

before(async () => {
  stopDatabase = await startTestDatabase();
  api = await startTestServer();
  places = await createPlaces();
  await createMasterAdmin("boss@fika.test");
  admin = api.client();
  await signIn(admin, "admin", "boss@fika.test");
  // The RURA ceiling for Kigali – Musanze; Kigali – Base has none.
  await admin.request("PUT", "/admin/fare-caps", {
    originId: places.kigali,
    destinationId: places.musanze,
    capRwf: 2500,
  });
  operator = await onboard(1);
});
after(async () => {
  await api.close();
  await stopDatabase();
});

const addBus = async (plateNumber: string, totalSeats = 29) =>
  (await operator.request<BusDTO>("POST", "/operator/buses", { plateNumber, totalSeats })).body;
const addDriver = async (licenseNumber: string, phone: string) =>
  (
    await operator.request<DriverDTO>("POST", "/operator/drivers", {
      name: "Paul Driver",
      phone,
      licenseNumber,
    })
  ).body;
const addRoute = async (priceRwf = 2000) =>
  (
    await operator.request<CompanyRouteDTO>("POST", "/operator/routes", {
      originId: places.kigali,
      destinationId: places.musanze,
      stops: [{ locationId: places.base, minutesFromOrigin: 45 }],
      priceRwf,
      durationMinutes: 120,
    })
  ).body;

describe("fleet", () => {
  it("registers buses with a normalised plate and a numbered seat map", async () => {
    const bus = await addBus("rad123a", 29);
    assert.equal(bus.plateNumber, "RAD 123 A");
    assert.equal(bus.totalSeats, 29);
    const { rows } = await db().query<{ seat_number: string }>(
      "select seat_number from bus_seats where bus_id = $1 order by seat_number",
      [bus.id],
    );
    assert.equal(rows.length, 29);
    assert.equal(rows[0].seat_number, "01");
    assert.equal(rows[28].seat_number, "29");

    const duplicate = await operator.request<ErrorBody>("POST", "/operator/buses", {
      plateNumber: "RAD 123A",
      totalSeats: 54,
    });
    assert.equal(duplicate.status, 409);
  });

  it("keeps each company's fleet to itself", async () => {
    const bus = await addBus("RAE 200 B");
    const other = await onboard(2);
    assert.equal((await other.request("PATCH", `/operator/buses/${bus.id}`, { model: "Mine" })).status, 404);
    assert.equal((await other.request<BusDTO[]>("GET", "/operator/buses")).body.length, 0);
  });

  it("keeps driver rosters", async () => {
    const driver = await addDriver("rw-dl-001", "0788400500");
    assert.equal(driver.licenseNumber, "RW-DL-001");
    assert.equal(driver.status, "available");
  });
});

describe("routes and fares", () => {
  it("refuses a fare above the RURA cap with 400 (SRS 4.3)", async () => {
    const res = await operator.request<ErrorBody>("POST", "/operator/routes", {
      originId: places.kigali,
      destinationId: places.musanze,
      priceRwf: 2600,
      durationMinutes: 120,
    });
    assert.equal(res.status, 400);
    assert.equal(res.body.error.code, "FARE_ABOVE_CAP");
    assert.equal(res.body.error.details?.capRwf, 2500);
  });

  it("refuses to price a route RURA has no cap for", async () => {
    const res = await operator.request<ErrorBody>("POST", "/operator/routes", {
      originId: places.kigali,
      destinationId: places.base,
      priceRwf: 500,
      durationMinutes: 45,
    });
    assert.equal(res.body.error.code, "FARE_CAP_MISSING");
  });

  it("saves a route with waypoints and shows the cap that applies", async () => {
    const route = await addRoute(2000);
    assert.equal(route.priceRwf, 2000);
    assert.equal(route.capRwf, 2500);
    assert.deepEqual(
      route.stops.map((s) => s.location.id),
      [places.base],
    );
    const raise = await operator.request<ErrorBody>("PATCH", `/operator/routes/${route.id}`, {
      priceRwf: 3000,
    });
    assert.equal(raise.body.error.code, "FARE_ABOVE_CAP");
  });
});

describe("timetables and trips", () => {
  it("generates two weeks of trips, each with the bus's seats", async () => {
    const route = await addRoute();
    const bus = await addBus("RAF 300 C", 29);
    const driver = await addDriver("RW-DL-100", "0788400600");
    const res = await operator.request<TimetableDTO>("POST", "/operator/timetables", {
      routeId: route.id,
      departureTime: "23:50",
      daysOfWeek: [1, 2, 3, 4, 5, 6, 7],
      busId: bus.id,
      driverId: driver.id,
    });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    assert.deepEqual(res.body.daysOfWeek, [1, 2, 3, 4, 5, 6, 7]);

    const expected = upcomingDepartures("1234567", "23:50").length;
    const trips = await operator.request<CompanyTripDTO[]>(
      "GET",
      `/operator/trips?days=15&routeId=${route.id}`,
    );
    assert.equal(trips.body.length, expected);
    assert.deepEqual(trips.body[0].seats, { total: 29, booked: 0, held: 0, available: 29 });
    assert.equal(trips.body[0].priceRwf, 2000);
    assert.equal(await runTripGeneration(), 0, "generating again adds nothing");

    // A bus can't run two trips at once: 23:50 + 2 hours overlaps a 00:30 departure.
    const route2 = await addRoute();
    const clash = await operator.request<ErrorBody>("POST", "/operator/timetables", {
      routeId: route2.id,
      departureTime: "00:30",
      daysOfWeek: [1, 2, 3, 4, 5, 6, 7],
      busId: bus.id,
      driverId: (await addDriver("RW-DL-101", "0788400601")).id,
    });
    assert.equal(clash.status, 409);
    assert.equal(clash.body.error.code, "BUS_BUSY");

    // A new fare reaches the trips that haven't left.
    await operator.request("PATCH", `/operator/routes/${route.id}`, { priceRwf: 1800 });
    const repriced = await operator.request<CompanyTripDTO[]>(
      "GET",
      `/operator/trips?days=15&routeId=${route.id}`,
    );
    assert.ok(repriced.body.every((t) => t.priceRwf === 1800));

    // Moving the departure replaces the unbooked trips; stopping the timetable removes them.
    const moved = await operator.request<TimetableDTO>("PATCH", `/operator/timetables/${res.body.id}`, {
      departureTime: "23:40",
    });
    assert.equal(moved.body.departureTime, "23:40");
    const after = await operator.request<CompanyTripDTO[]>(
      "GET",
      `/operator/trips?days=15&routeId=${route.id}`,
    );
    assert.ok(
      after.body.every((t) => t.departureAt.endsWith("21:40:00.000Z")),
      "23:40 in Kigali is 21:40 UTC",
    );

    const retire = await operator.request<ErrorBody>("PATCH", `/operator/buses/${bus.id}`, {
      status: "retired",
    });
    assert.equal(retire.body.error.code, "VEHICLE_IN_USE");

    await operator.request("PATCH", `/operator/timetables/${res.body.id}`, { active: false });
    const none = await operator.request<CompanyTripDTO[]>(
      "GET",
      `/operator/trips?days=15&routeId=${route.id}`,
    );
    assert.equal(none.body.length, 0);
  });

  it("adds express trips within the cap and cancels them", async () => {
    const route = await addRoute();
    const bus = await addBus("RAG 400 D", 54);
    const driver = await addDriver("RW-DL-200", "0788400700");
    const tomorrow = kigaliDateTime(addDays(kigaliDate(), 1), "14:00");
    const base = { routeId: route.id, busId: bus.id, driverId: driver.id };

    const past = await operator.request<ErrorBody>("POST", "/operator/trips", {
      ...base,
      departureAt: new Date(Date.now() - 60_000).toISOString(),
    });
    assert.equal(past.body.error.code, "DEPARTURE_IN_PAST");
    const dear = await operator.request<ErrorBody>("POST", "/operator/trips", {
      ...base,
      departureAt: tomorrow.toISOString(),
      priceRwf: 2600,
    });
    assert.equal(dear.body.error.code, "FARE_ABOVE_CAP");

    const trip = await operator.request<CompanyTripDTO>("POST", "/operator/trips", {
      ...base,
      departureAt: tomorrow.toISOString(),
    });
    assert.equal(trip.status, 201);
    assert.equal(trip.body.timetableId, null);
    assert.equal(trip.body.seats.total, 54);

    const cancelled = await operator.request<CompanyTripDTO>(
      "POST",
      `/operator/trips/${trip.body.id}/cancel`,
      {
        reason: "Bus breakdown",
      },
    );
    assert.equal(cancelled.body.status, "cancelled");
  });
});

describe("station cashiers", () => {
  it("lets the operator admin add cashiers at a bus park, who can't manage the fleet", async () => {
    const res = await operator.request<StaffMemberDTO>("POST", "/operator/staff", {
      name: "Grace Cashier",
      phone: "0788500600",
      stationId: places.musanze,
      password: PASSWORD,
      role: "operator_admin",
    });
    assert.equal(res.status, 201);
    assert.equal(res.body.role, "station_agent", "operators only create cashiers");

    const cashier = api.client();
    await signIn(cashier, "staff", "0788500600");
    assert.equal((await cashier.request("GET", "/operator/buses")).status, 403);
    assert.equal((await cashier.request("GET", "/operator/company")).status, 200);

    const list = await operator.request<StaffMemberDTO[]>("GET", "/operator/staff");
    assert.deepEqual(
      list.body.map((s) => s.role),
      ["station_agent"],
    );
  });
});
