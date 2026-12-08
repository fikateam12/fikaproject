import "./helpers/env";
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { db } from "../server/db";
import { sha256 } from "../server/lib/crypto";
import { offlineSaleDigestInput } from "../shared/desk";
import { kigaliDate } from "../shared/time";
import type {
  BoardingDTO,
  CompanyCashDTO,
  CompanyRouteDTO,
  CompanyTripDTO,
  DeskConflictDTO,
  DeskLedgerDTO,
  DeskSaleResultDTO,
  GlobalCashDTO,
} from "../shared/types";
import { startTestDatabase } from "./helpers/database";
import { createMasterAdmin, createPlaces, PASSWORD, signIn } from "./helpers/fixtures";
import { startTestServer, type TestClient } from "./helpers/http";

let stopDatabase: () => Promise<void>;
let api: Awaited<ReturnType<typeof startTestServer>>;
let places: Awaited<ReturnType<typeof createPlaces>>;
let admin: TestClient;
let operator: TestClient;
let cashier: TestClient;
let route: CompanyRouteDTO;
const today = kigaliDate();

type ErrorBody = { error: { code: string } };
let counter = 0;
const key = () => `desk-${++counter}-${Date.now()}`;

/** A trip leaving soon from Kigali on a bus of `seats` seats. */
async function trip(seats = 29): Promise<CompanyTripDTO> {
  counter += 1;
  const bus = await operator.request<{ id: string }>("POST", "/operator/buses", {
    plateNumber: `RAC ${String(100 + counter).slice(-3)} B`,
    totalSeats: seats,
  });
  const driver = await operator.request<{ id: string }>("POST", "/operator/drivers", {
    name: "Paul Driver",
    phone: `+25078${7_000_000 + counter}`,
    licenseNumber: `DESK-${counter}`,
  });
  const res = await operator.request<CompanyTripDTO>("POST", "/operator/trips", {
    routeId: route.id,
    busId: bus.body.id,
    driverId: driver.body.id,
    departureAt: new Date(Date.now() + (10 + counter) * 60_000).toISOString(),
  });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  return res.body;
}

async function addCashier(phone: string, stationId: string): Promise<TestClient> {
  await operator.request("POST", "/operator/staff", {
    name: "Grace Cashier",
    phone,
    stationId,
    password: PASSWORD,
  });
  const client = api.client();
  await signIn(client, "staff", phone);
  return client;
}

function sell(client: TestClient, body: Record<string, unknown>, idempotencyKey = key()) {
  return client.request<DeskSaleResultDTO & ErrorBody>("POST", "/desk/sales", body, {
    "x-idempotency-key": idempotencyKey,
  });
}

/** An offline sale as the desk's local queue stores it, with its client-side hash (SRS 3.5). */
function offlineSale(tripId: string, seats: number, amountRwf: number, minutesAgo = 5) {
  const clientId = key();
  const sale = {
    clientId,
    tripId,
    seats,
    passengerPhone: `+25078${6_000_000 + ++counter}`,
    amountRwf,
    recordedAt: new Date(Date.now() - minutesAgo * 60_000).toISOString(),
  };
  return {
    clientId,
    body: {
      tripId,
      seats,
      passengerPhone: sale.passengerPhone,
      offline: { recordedAt: sale.recordedAt, amountRwf, clientHash: sha256(offlineSaleDigestInput(sale)) },
    },
  };
}

before(async () => {
  stopDatabase = await startTestDatabase();
  api = await startTestServer();
  places = await createPlaces();
  await createMasterAdmin("boss@fika.test");
  admin = api.client();
  await signIn(admin, "admin", "boss@fika.test");
  await admin.request("PUT", "/admin/fare-caps", {
    originId: places.kigali,
    destinationId: places.musanze,
    capRwf: 2500,
  });
  await admin.request("POST", "/admin/companies", {
    name: "Volcano Desk",
    registrationNumber: "RDB-DESK-1",
    tin: String(100_000_000 + Math.floor(Math.random() * 900_000_000)),
    contactPhone: "0788000400",
    admin: { name: "Ops", email: "ops@desk.test", password: PASSWORD },
  });
  operator = api.client();
  await signIn(operator, "staff", "ops@desk.test");
  route = (
    await operator.request<CompanyRouteDTO>("POST", "/operator/routes", {
      originId: places.kigali,
      destinationId: places.musanze,
      priceRwf: 2000,
      durationMinutes: 120,
    })
  ).body;
  cashier = await addCashier("0788600100", places.kigali);
});
after(async () => {
  await api.close();
  await stopDatabase();
});

describe("cash sales at the desk (SRS 2.1, 8.2)", () => {
  it("sells the lowest free seats for cash, hands the tickets over and records the cash", async () => {
    const t = await trip();
    const listed = await cashier.request<CompanyTripDTO[]>("GET", "/desk/trips");
    assert.ok(
      listed.body.some((x) => x.id === t.id),
      "today's departures from the cashier's bus park",
    );

    const k = key();
    const res = await sell(
      cashier,
      { tripId: t.id, seats: 2, passengerPhone: "0788123001", passengerName: "Jean" },
      k,
    );
    assert.equal(res.status, 201, JSON.stringify(res.body));
    assert.equal(res.body.status, "issued");
    if (res.body.status !== "issued") return;
    const booking = res.body.booking;
    assert.equal(booking.status, "confirmed");
    assert.equal(booking.channel, "desk");
    assert.equal(booking.payment?.method, "cash");
    assert.deepEqual(booking.seats, ["01", "02"]);
    assert.ok(
      booking.tickets.every((ticket) => ticket.redeemedAt),
      "paper tickets handed over",
    );

    const again = await sell(cashier, { tripId: t.id, seats: 2, passengerPhone: "0788123001" }, k);
    assert.equal(again.status === 201 && again.body.status === "issued" && again.body.booking.id, booking.id);

    const ledger = await cashier.request<DeskLedgerDTO>("GET", "/desk/ledger");
    const entries = ledger.body.entries.filter((e) => e.bookingReference === booking.reference);
    assert.equal(entries.length, 1, "a retried sale is recorded once");
    assert.equal(entries[0].amountRwf, 4000);
  });

  it("prints each traveller's own name on their ticket when several seats are sold", async () => {
    const t = await trip();
    const res = await sell(cashier, {
      tripId: t.id,
      seats: 3,
      passengerPhone: "0788123003",
      passengerName: "Jean Habimana",
      passengerNames: ["Jean Habimana", "Alice Uwera", ""],
    });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    if (res.body.status !== "issued") return assert.fail("not issued");
    const names = res.body.booking.tickets
      .sort((a, b) => a.seatNumber.localeCompare(b.seatNumber))
      .map((ticket) => ticket.passengerName);
    assert.deepEqual(
      names,
      ["Jean Habimana", "Alice Uwera", "Jean Habimana"],
      "a blank name takes the buyer's",
    );

    const tooMany = await sell(cashier, {
      tripId: t.id,
      seats: 1,
      passengerPhone: "0788123003",
      passengerNames: ["Jean Habimana", "Alice Uwera"],
    });
    assert.equal(tooMany.status, 400);
  });

  it("only sells its company's trips leaving from the cashier's bus park", async () => {
    const t = await trip();
    const elsewhere = await addCashier("0788600200", places.musanze);
    const res = await sell(elsewhere, { tripId: t.id, passengerPhone: "0788123002" });
    assert.equal(res.body.error.code, "NOT_YOUR_STATION");
    assert.equal((await sell(operator, { tripId: t.id, passengerPhone: "0788123002" })).status, 403);
  });

  it("keeps the ledger append-only, for everyone", async () => {
    await assert.rejects(db().query("update cash_ledger_entries set amount_rwf = 0"), /append-only/);
    await assert.rejects(db().query("delete from cash_ledger_entries"), /append-only/);
  });
});

describe("boarding (SRS 2.2)", () => {
  it("boards a ticket once", async () => {
    const t = await trip();
    const res = await sell(cashier, { tripId: t.id, passengerPhone: "0788123003" });
    if (res.body.status !== "issued") throw new Error("not issued");
    const code = res.body.booking.tickets[0].validationCode;
    const sameDay = kigaliDate(new Date(t.departureAt)) === today;

    const first = await cashier.request<BoardingDTO>("POST", "/tickets/board", { code });
    assert.equal(first.body.result, sameDay ? "boarded" : "wrong_day");
    if (!sameDay) return;
    assert.ok(first.body.boardedAt);
    const second = await cashier.request<BoardingDTO>("POST", "/tickets/board", { code });
    assert.equal(second.body.result, "already_boarded");
    const passenger = api.client();
    assert.equal((await passenger.request("POST", "/tickets/board", { code })).status, 401);
  });
});

describe("offline sales (SRS 3.5)", () => {
  it("books a sale recorded offline when it syncs, keeping when it was sold", async () => {
    const t = await trip();
    const sale = offlineSale(t.id, 1, 2000);
    const res = await sell(cashier, sale.body, sale.clientId);
    assert.equal(res.body.status, "issued");
    const synced = await sell(cashier, sale.body, sale.clientId);
    assert.equal(synced.body.status, "issued", "syncing twice changes nothing");
    const { rows } = await db().query<{ n: number }>(
      "select count(*)::int as n from cash_ledger_entries where offline_client_id = $1",
      [sale.clientId],
    );
    assert.equal(rows[0].n, 1);
  });

  it("refuses a sale whose hash doesn't match what was recorded", async () => {
    const t = await trip();
    const sale = offlineSale(t.id, 1, 2000);
    const tampered = { ...sale.body, seats: 2 };
    const res = await sell(cashier, tampered, sale.clientId);
    assert.equal(res.body.error.code, "OFFLINE_SALE_INVALID");
  });

  it("keeps a sale that found the bus full as a conflict, with its cash, until refunded", async () => {
    const t = await trip(1);
    assert.equal((await sell(cashier, { tripId: t.id, passengerPhone: "0788123004" })).body.status, "issued");
    const sale = offlineSale(t.id, 1, 2000);
    const res = await sell(cashier, sale.body, sale.clientId);
    assert.equal(res.status, 200);
    assert.equal(res.body.status, "conflict");
    if (res.body.status !== "conflict") return;
    const conflictId = res.body.conflict.id;
    assert.equal(res.body.conflict.reason, "trip_full");
    assert.match(res.body.conflict.passengerPhone, /^\+250 78\d ••• \d{3}$/, "masked (SRS 8.3)");

    const before = await cashier.request<DeskLedgerDTO>("GET", "/desk/ledger");
    assert.ok(before.body.openConflicts.some((c) => c.id === conflictId));
    assert.ok(
      before.body.entries.some((e) => e.offline && e.amountRwf === 2000),
      "the cash is in the ledger",
    );
    const refund = await cashier.request<DeskConflictDTO>("POST", `/desk/conflicts/${conflictId}/refund`);
    assert.equal(refund.body.resolution, "refunded");
    const afterRefund = await cashier.request<DeskLedgerDTO>("GET", "/desk/ledger");
    assert.equal(afterRefund.body.totals.refundsRwf, before.body.totals.refundsRwf + 2000);
    assert.equal(afterRefund.body.openConflicts.length, before.body.openConflicts.length - 1);
    const twice = await cashier.request<ErrorBody>("POST", `/desk/conflicts/${conflictId}/refund`);
    assert.equal(twice.status, 409);
  });
});

describe("end of day (SRS 2.1, 2.2)", () => {
  it("closes the desk against the ledger, once, and shows it to the operator and FIKA", async () => {
    const desk = await addCashier("0788600300", places.kigali);
    const t = await trip();
    await sell(desk, { tripId: t.id, seats: 3, passengerPhone: "0788123005" });

    const closed = await desk.request<DeskLedgerDTO>("POST", "/desk/close", {
      date: today,
      countedRwf: 5500,
      note: "500 short",
    });
    assert.equal(closed.status, 200, JSON.stringify(closed.body));
    assert.equal(closed.body.totals.expectedRwf, 6000);
    assert.equal(closed.body.reconciliation?.differenceRwf, -500);
    const again = await desk.request<ErrorBody>("POST", "/desk/close", { date: today, countedRwf: 6000 });
    assert.equal(again.body.error.code, "DAY_ALREADY_CLOSED");
    const late = await sell(desk, { tripId: t.id, passengerPhone: "0788123006" });
    assert.equal(late.body.error.code, "DESK_CLOSED");

    const company = await operator.request<CompanyCashDTO>("GET", "/operator/cash");
    const row = company.body.desks.find((d) => d.cashier.name === "Grace Cashier" && d.reconciliation);
    assert.equal(row?.reconciliation?.differenceRwf, -500);
    assert.ok(company.body.totals.salesRwf >= 6000);

    const csv = await operator.request<string>("GET", `/operator/cash/export?from=${today}&to=${today}`);
    assert.equal(csv.status, 200);
    const text = String(csv.body);
    assert.match(text, /^date,bus_park,cashier,type,amount_rwf/);

    const global = await admin.request<GlobalCashDTO>("GET", "/admin/cash");
    assert.ok(global.body.companies.some((c) => c.company.name === "Volcano Desk" && c.desksClosed >= 1));
    assert.equal(
      (await desk.request("GET", "/operator/cash")).status,
      403,
      "cashiers see their own desk only",
    );
  });
});
