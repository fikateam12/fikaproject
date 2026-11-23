import "./helpers/env";
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { db } from "../server/db";
import { consoleOutbox } from "../server/integrations/messaging";
import { addDays, kigaliDate, kigaliDateTime } from "../shared/time";
import type {
  AgentDashboardDTO,
  AgentLeaderboardDTO,
  AgentPassengerDTO,
  BookingDTO,
  CompanyRouteDTO,
  CompanyTripDTO,
  FieldAgentDTO,
  IncentiveTierDTO,
  Paginated,
} from "../shared/types";
import { startTestDatabase } from "./helpers/database";
import { createMasterAdmin, createPlaces, PASSWORD, signIn } from "./helpers/fixtures";
import { startTestServer, type TestClient } from "./helpers/http";

// Field agents (SRS 2.1): assisted registration and booking carry the agent's id; the agent's
// dashboard, the incentive tiers, and the master admin's leaderboard and bus-park figures.

let stopDatabase: () => Promise<void>;
let api: Awaited<ReturnType<typeof startTestServer>>;
let places: Awaited<ReturnType<typeof createPlaces>>;
let admin: TestClient;
let agent: TestClient;
let agentAccount: FieldAgentDTO;
let trip: CompanyTripDTO;

type ErrorBody = { error: { code: string } };
let keys = 0;
const key = () => `agent-test-${++keys}-${Date.now()}`;

/** Waits up to 5 seconds for something done in the background (SMS are sent after the response). */
async function eventually<T>(check: () => T | null): Promise<T> {
  for (let i = 0; i < 100; i++) {
    const value = check();
    if (value !== null) return value;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error("Timed out waiting");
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
  places = await createPlaces();
  await createMasterAdmin("agents-admin@fika.test");
  admin = api.client();
  await signIn(admin, "admin", "agents-admin@fika.test");
  await admin.request("PUT", "/admin/fare-caps", {
    originId: places.kigali,
    destinationId: places.musanze,
    capRwf: 2500,
  });
  await admin.request("POST", "/admin/companies", {
    name: "Volcano Express",
    registrationNumber: "RDB-AGENT-1",
    tin: String(100_000_000 + Math.floor(Math.random() * 900_000_000)),
    contactPhone: "0788000500",
    admin: { name: "Ops", email: "ops@volcano.test", password: PASSWORD },
  });
  const operator = api.client();
  await signIn(operator, "staff", "ops@volcano.test");
  const route = (
    await operator.request<CompanyRouteDTO>("POST", "/operator/routes", {
      originId: places.kigali,
      destinationId: places.musanze,
      priceRwf: 2000,
      durationMinutes: 120,
    })
  ).body;
  const bus = await operator.request<{ id: string }>("POST", "/operator/buses", {
    plateNumber: "RAD 501 C",
    totalSeats: 29,
  });
  const driver = await operator.request<{ id: string }>("POST", "/operator/drivers", {
    name: "Jean Driver",
    phone: "0788000501",
    licenseNumber: "DL-AG-1",
  });
  trip = (
    await operator.request<CompanyTripDTO>("POST", "/operator/trips", {
      routeId: route.id,
      busId: bus.body.id,
      driverId: driver.body.id,
      departureAt: kigaliDateTime(addDays(kigaliDate(), 1), "10:00").toISOString(),
    })
  ).body;
  agentAccount = (
    await admin.request<FieldAgentDTO>("POST", "/admin/agents", {
      name: "Grace Agent",
      phone: "0788600700",
      homeStationId: places.kigali,
      password: PASSWORD,
    })
  ).body;
  agent = api.client();
  await signIn(agent, "agent", agentAccount.agentCode);
});
after(async () => {
  await api.close();
  await stopDatabase();
});

describe("assisted registration and booking", () => {
  it("registers a walk-up passenger under the agent's code and texts them how to use FIKA", async () => {
    const res = await agent.request<AgentPassengerDTO>("POST", "/agent/passengers", {
      name: "Claudine Mukamana",
      phone: "0788600701",
      language: "en",
    });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    assert.equal(res.body.phone, "+250 788 ••• 701");
    const user = (
      await db().query<{ registration_channel: string; registered_by_agent_id: string }>(
        "select registration_channel, registered_by_agent_id from users where phone_number = '+250788600701'",
      )
    ).rows[0];
    assert.equal(user.registration_channel, "agent");
    assert.equal(user.registered_by_agent_id, agentAccount.id);
    const sms = await eventually(() => consoleOutbox.findLast((m) => m.to === "+250788600701") ?? null);
    assert.match(sms.message, new RegExp(`Welcome to FIKA, Claudine! FIKA agent ${agentAccount.agentCode}`));

    const again = await agent.request<ErrorBody>("POST", "/agent/passengers", {
      name: "Claudine",
      phone: "0788600701",
    });
    assert.equal(again.status, 409);
    assert.equal(again.body.error.code, "PASSENGER_EXISTS");
  });

  it("books for that passenger and for a new walk-up passenger, both under the agent", async () => {
    for (const phone of ["0788600701", "0788600702"]) {
      const res = await agent.request<BookingDTO>(
        "POST",
        "/bookings",
        { tripId: trip.id, seats: 1, payerPhone: phone, passengerPhone: phone, passengerName: "Walk-up" },
        { "x-idempotency-key": key() },
      );
      assert.equal(res.status, 201, JSON.stringify(res.body));
      assert.equal(res.body.channel, "agent");
      assert.equal((await settled(agent, res.body.id)).status, "confirmed");
    }
    const list = await agent.request<Paginated<AgentPassengerDTO>>("GET", "/agent/passengers");
    assert.deepEqual(
      list.body.items.map((p) => [p.phone, p.bookings]),
      [
        ["+250 788 ••• 702", 1],
        ["+250 788 ••• 701", 1],
      ],
    );
  });
});

describe("agent dashboard and incentives (SRS 2.1)", () => {
  it("shows today's and the month's bookings, conversions and active hours", async () => {
    const res = await agent.request<AgentDashboardDTO>("GET", "/agent/dashboard");
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.body.agent.code, agentAccount.agentCode);
    for (const period of [res.body.today, res.body.month]) {
      assert.equal(period.bookings, 2);
      assert.equal(period.valueRwf, 4000);
      assert.equal(period.registrations, 2);
      assert.equal(period.conversions, 2);
      assert.equal(period.conversionRate, 1);
      assert.ok(period.activeHours >= 1);
    }
    assert.equal(res.body.days.length, 14);
    assert.deepEqual(res.body.days.at(-1), {
      date: kigaliDate(),
      bookings: 2,
      registrations: 2,
      activeHours: res.body.today.activeHours,
    });
    assert.equal(res.body.month.earnings.earnedRwf, 0);
    assert.equal(res.body.month.earnings.tier, null);
  });

  it("pays the highest tier reached on every booking of the month", async () => {
    const bad = await admin.request("PUT", "/admin/agents/incentives", {
      tiers: [
        { minBookings: 0, perBookingRwf: 100, perConversionRwf: 50 },
        { minBookings: 0, perBookingRwf: 200, perConversionRwf: 50 },
      ],
    });
    assert.equal(bad.status, 400);
    const tiers: IncentiveTierDTO[] = [
      { minBookings: 5, perBookingRwf: 200, perConversionRwf: 100 },
      { minBookings: 0, perBookingRwf: 100, perConversionRwf: 50 },
      { minBookings: 2, perBookingRwf: 150, perConversionRwf: 50 },
    ];
    const res = await admin.request<IncentiveTierDTO[]>("PUT", "/admin/agents/incentives", { tiers });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.deepEqual(
      res.body.map((t) => t.minBookings),
      [0, 2, 5],
    );
    const { earnings } = (await agent.request<AgentDashboardDTO>("GET", "/agent/dashboard")).body.month;
    assert.equal(earnings.tier?.minBookings, 2);
    assert.equal(earnings.earnedRwf, 2 * 150 + 2 * 50);
    assert.equal(earnings.bookingsToNextTier, 3);
  });

  it("ranks agents and sums their results per home bus park for the master admin", async () => {
    const res = await admin.request<AgentLeaderboardDTO>("GET", "/admin/agents/leaderboard");
    assert.equal(res.status, 200, JSON.stringify(res.body));
    const [first] = res.body.agents;
    assert.equal(first.agent.code, agentAccount.agentCode);
    assert.equal(first.rank, 1);
    assert.equal(first.bookings, 2);
    assert.equal(first.earnedRwf, 400);
    const park = res.body.busParks.find((p) => p.station?.id === places.kigali);
    assert.equal(park?.agents, 1);
    assert.equal(park?.registrations, 2);
  });

  it("keeps each side to its own scope", async () => {
    assert.equal((await agent.request("GET", "/admin/agents/leaderboard")).status, 403);
    assert.equal((await admin.request("GET", "/agent/dashboard")).status, 403);
    await admin.request("PATCH", `/admin/agents/${agentAccount.id}`, { active: false });
    const res = await agent.request<ErrorBody>("POST", "/agent/passengers", {
      name: "Late",
      phone: "0788600709",
    });
    assert.ok(res.status === 401 || res.status === 403, String(res.status));
  });
});
