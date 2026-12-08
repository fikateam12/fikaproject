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
    tin: String(100_000_000 + Math.floor(Math.random() * 900_000_000)),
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

  it("takes a route without a duration, and lets it be added or cleared later", async () => {
    const res = await operator.request<CompanyRouteDTO>("POST", "/operator/routes", {
      originId: places.kigali,
      destinationId: places.musanze,
      priceRwf: 2000,
    });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    assert.equal(res.body.durationMinutes, null);
    const set = await operator.request<CompanyRouteDTO>("PATCH", `/operator/routes/${res.body.id}`, {
      durationMinutes: 150,
    });
    assert.equal(set.body.durationMinutes, 150);
    const kept = await operator.request<CompanyRouteDTO>("PATCH", `/operator/routes/${res.body.id}`, {
      priceRwf: 2100,
    });
    assert.equal(kept.body.durationMinutes, 150, "left out: unchanged");
    const cleared = await operator.request<CompanyRouteDTO>("PATCH", `/operator/routes/${res.body.id}`, {
      durationMinutes: null,
    });
    assert.equal(cleared.body.durationMinutes, null);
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
    const admin = await operator.request<ErrorBody>("POST", "/operator/staff", {
      name: "Grace Cashier",
      phone: "0788500600",
      stationId: places.musanze,
      password: PASSWORD,
      role: "operator_admin",
    });
    assert.equal(admin.status, 400, "operators don't create operator admins");
    const res = await operator.request<StaffMemberDTO>("POST", "/operator/staff", {
      name: "Grace Cashier",
      phone: "0788500600",
      stationId: places.musanze,
      password: PASSWORD,
    });
    assert.equal(res.status, 201);
    assert.equal(res.body.role, "station_agent", "a cashier unless asked otherwise");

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

describe("branch managers", () => {
  let manager: TestClient;

  before(async () => {
    const res = await operator.request<StaffMemberDTO>("POST", "/operator/staff", {
      name: "Ben Manager",
      email: "ben@horizon.test",
      stationId: places.kigali,
      password: PASSWORD,
      role: "branch_manager",
    });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    assert.equal(res.body.role, "branch_manager");
    assert.equal(res.body.station?.id, places.kigali);
    manager = api.client();
    const account = await signIn(manager, "team", "ben@horizon.test");
    assert.equal(account.role, "branch_manager");
    assert.equal(account.station?.id, places.kigali);
  });

  it("run their branch's staff only", async () => {
    // A cashier of their own branch, without saying which.
    const own = await manager.request<StaffMemberDTO>("POST", "/operator/staff", {
      name: "Alice Desk",
      phone: "0788500700",
      password: PASSWORD,
    });
    assert.equal(own.status, 201, JSON.stringify(own.body));
    assert.equal(own.body.role, "station_agent");
    assert.equal(own.body.station?.id, places.kigali);

    const elsewhere = await manager.request("POST", "/operator/staff", {
      name: "Bob Desk",
      phone: "0788500701",
      stationId: places.musanze,
      password: PASSWORD,
    });
    assert.equal(elsewhere.status, 403, "not at another branch");
    const peer = await manager.request("POST", "/operator/staff", {
      name: "Carl Manager",
      phone: "0788500702",
      password: PASSWORD,
      role: "branch_manager",
    });
    assert.equal(peer.status, 403, "no other branch managers");

    const list = await manager.request<StaffMemberDTO[]>("GET", "/operator/staff");
    assert.deepEqual(
      list.body.map((s) => [s.name, s.role]),
      [["Alice Desk", "station_agent"]],
      "the cashiers of their branch, not Musanze's nor themselves",
    );
    const musanze = (await operator.request<StaffMemberDTO[]>("GET", "/operator/staff")).body.find(
      (s) => s.station?.id === places.musanze,
    );
    assert.ok(musanze);
    assert.equal(
      (await manager.request("PATCH", `/operator/staff/${musanze.id}`, { name: "Renamed" })).status,
      403,
    );
    assert.equal(
      (await manager.request("PATCH", `/operator/staff/${own.body.id}`, { stationId: places.musanze }))
        .status,
      403,
      "can't move their cashier to another branch",
    );
    assert.equal(
      (await manager.request("PATCH", `/operator/staff/${own.body.id}`, { name: "Alice D." })).status,
      200,
    );

    // The agency owner sees the branch manager among the staff.
    const all = await operator.request<StaffMemberDTO[]>("GET", "/operator/staff");
    assert.ok(all.body.some((s) => s.role === "branch_manager" && s.name === "Ben Manager"));
  });

  it("can't change the fleet, routes, fares, timetables or the parcel price list", async () => {
    assert.equal(
      (await manager.request("POST", "/operator/buses", { plateNumber: "RAH 1 A", totalSeats: 30 })).status,
      403,
    );
    assert.equal(
      (
        await manager.request("POST", "/operator/routes", {
          originId: places.kigali,
          destinationId: places.musanze,
          priceRwf: 2000,
          durationMinutes: 120,
        })
      ).status,
      403,
    );
    assert.equal((await manager.request("GET", "/operator/timetables")).status, 403);
    assert.equal((await manager.request("PUT", "/operator/parcels/rates", { rates: [] })).status, 403);
    // What a trip is made from can be read.
    for (const path of ["/operator/routes", "/operator/buses", "/operator/drivers"]) {
      assert.equal((await manager.request("GET", path)).status, 200, path);
    }
  });

  it("see and add only trips leaving their branch, at the route's fare", async () => {
    const fromKigali = await addRoute(2000);
    const fromMusanze = (
      await operator.request<CompanyRouteDTO>("POST", "/operator/routes", {
        originId: places.musanze,
        destinationId: places.kigali,
        priceRwf: 2000,
        durationMinutes: 120,
      })
    ).body;
    const departureAt = kigaliDateTime(addDays(kigaliDate(), 3), "10:00");
    const trip = async (
      client: TestClient,
      routeId: string,
      plate: string,
      licence: string,
      phone: string,
      priceRwf?: number,
    ) =>
      client.request<CompanyTripDTO & ErrorBody>("POST", "/operator/trips", {
        routeId,
        departureAt,
        busId: (await addBus(plate)).id,
        driverId: (await addDriver(licence, phone)).id,
        ...(priceRwf ? { priceRwf } : {}),
      });

    const other = await trip(operator, fromMusanze.id, "RAJ 1 A", "RW-DL-300", "0788400800");
    assert.equal(other.status, 201, JSON.stringify(other.body));
    assert.equal((await trip(manager, fromMusanze.id, "RAJ 2 A", "RW-DL-301", "0788400801")).status, 403);
    assert.equal(
      (await trip(manager, fromKigali.id, "RAJ 3 A", "RW-DL-302", "0788400802", 1500)).status,
      403,
      "fares are the agency owner's",
    );
    const own = await trip(manager, fromKigali.id, "RAJ 4 A", "RW-DL-303", "0788400803");
    assert.equal(own.status, 201, JSON.stringify(own.body));
    assert.equal(own.body.priceRwf, 2000);

    const listed = await manager.request<CompanyTripDTO[]>("GET", "/operator/trips?days=7");
    assert.ok(listed.body.some((t) => t.id === own.body.id));
    assert.ok(
      listed.body.every((t) => t.route.origin.id === places.kigali),
      "only trips leaving Kigali",
    );
    assert.equal(
      (await manager.request("POST", `/operator/trips/${other.body.id}/cancel`, { reason: "Not mine" }))
        .status,
      404,
    );
    assert.equal(
      (await manager.request("POST", `/operator/trips/${own.body.id}/cancel`, { reason: "Bus broke" }))
        .status,
      200,
    );
  });

  it("get their branch's cash, revenue and parcel reports", async () => {
    const today = kigaliDate();
    for (const path of [
      "/operator/cash",
      `/operator/cash/export?from=${today}&to=${today}`,
      `/operator/reports/revenue?from=${today}&to=${today}`,
      `/operator/reports/revenue/export?from=${today}&to=${today}`,
      `/operator/parcels/report?from=${today}&to=${today}&period=day`,
      `/operator/parcels/export?from=${today}&to=${today}`,
    ]) {
      assert.equal((await manager.request("GET", path)).status, 200, path);
    }
  });
});
