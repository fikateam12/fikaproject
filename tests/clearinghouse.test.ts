import "./helpers/env";
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { db } from "../server/db";
import { expireStaleHolds, handlePaymentCallback, settlePayment } from "../server/services/payments";
import { addDays, kigaliDate, kigaliDateTime } from "../shared/time";
import type {
  AuthResponse,
  BookingDTO,
  CompanyRouteDTO,
  CompanyTripDTO,
  DiscrepancyDTO,
  FinanceOverviewDTO,
  Paginated,
  PayoutDTO,
  PayoutsDTO,
  RefundDTO,
} from "../shared/types";
import { startTestDatabase } from "./helpers/database";
import { createMasterAdmin, createPlaces, PASSWORD, signIn } from "./helpers/fixtures";
import { lastSmsCode, startTestServer, type TestClient } from "./helpers/http";

// The clearinghouse (SRS 2.1, 7.1, 8.2): volume and revenue across companies, automatic
// reconciliation of Mobile Money with bookings, refunds of late payments, payouts to companies.

let stopDatabase: () => Promise<void>;
let api: Awaited<ReturnType<typeof startTestServer>>;
let admin: TestClient;
let operator: TestClient;
let companyId: string;
let latePaymentId: string;
const today = kigaliDate();

type ErrorBody = { error: { code: string } };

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
  await createMasterAdmin("finance-admin@fika.test");
  admin = api.client();
  await signIn(admin, "admin", "finance-admin@fika.test");
  await admin.request("PUT", "/admin/settings/commission", { model: "percent", value: 10 });
  await admin.request("PUT", "/admin/fare-caps", {
    originId: places.kigali,
    destinationId: places.musanze,
    capRwf: 2500,
  });
  const company = await admin.request<{ id: string }>("POST", "/admin/companies", {
    name: "Kigali Coach",
    registrationNumber: "RDB-FIN-1",
    tin: String(100_000_000 + Math.floor(Math.random() * 900_000_000)),
    contactPhone: "0788000700",
    admin: { name: "Ops", email: "ops@kcoach.test", password: PASSWORD },
  });
  companyId = company.body.id;
  operator = api.client();
  await signIn(operator, "staff", "ops@kcoach.test");
  const route = (
    await operator.request<CompanyRouteDTO>("POST", "/operator/routes", {
      originId: places.kigali,
      destinationId: places.musanze,
      priceRwf: 2000,
      durationMinutes: 120,
    })
  ).body;
  const bus = await operator.request<{ id: string }>("POST", "/operator/buses", {
    plateNumber: "RAF 701 E",
    totalSeats: 29,
  });
  const driver = await operator.request<{ id: string }>("POST", "/operator/drivers", {
    name: "Olivier Driver",
    phone: "0788000701",
    licenseNumber: "DL-FIN-1",
  });
  const trip = (
    await operator.request<CompanyTripDTO>("POST", "/operator/trips", {
      routeId: route.id,
      busId: bus.body.id,
      driverId: driver.body.id,
      departureAt: kigaliDateTime(addDays(today, 1), "09:00").toISOString(),
    })
  ).body;
  await operator.request("POST", "/operator/staff", {
    name: "Desk Two",
    phone: "0788000702",
    stationId: places.kigali,
    password: PASSWORD,
  });
  const cashier = api.client();
  await signIn(cashier, "staff", "0788000702");
  const passenger = api.client();
  await passenger.request("POST", "/auth/register", {
    name: "Eric Nkusi",
    phone: "0788000703",
    password: PASSWORD,
  });
  passenger.token = (
    await passenger.request<AuthResponse>("POST", "/auth/verify", {
      phone: "+250788000703",
      code: lastSmsCode("+250788000703"),
    })
  ).body.accessToken;

  // A Mobile Money ticket and a cash ticket, 2,000 RWF each.
  const online = await passenger.request<BookingDTO>(
    "POST",
    "/bookings",
    { tripId: trip.id, seats: 1, payerPhone: "0788000703" },
    { "x-idempotency-key": "finance-web-1" },
  );
  assert.equal((await settled(passenger, online.body.id)).status, "confirmed");
  await cashier.request(
    "POST",
    "/desk/sales",
    { tripId: trip.id, seats: 1, passengerPhone: "0788000704" },
    { "x-idempotency-key": "finance-cash-1" },
  );

  // A payment that arrives after its 60-second hold: the money goes back (SRS 7.1).
  const late = await passenger.request<BookingDTO>(
    "POST",
    "/bookings",
    { tripId: trip.id, seats: 1, payerPhone: "0788009999" },
    { "x-idempotency-key": "finance-late-1" },
  );
  await db().query("update bookings set hold_expires_at = now() - interval '1 second' where id = $1", [
    late.body.id,
  ]);
  await db().query("update trip_seats set held_until = now() - interval '1 second' where booking_id = $1", [
    late.body.id,
  ]);
  await expireStaleHolds();
  latePaymentId = (
    await db().query<{ id: string }>("select id from payments where booking_id = $1", [late.body.id])
  ).rows[0].id;
  await settlePayment(latePaymentId, { status: "success" }, "callback");

  // A provider callback for no known payment.
  await handlePaymentCallback("mtn", { externalId: crypto.randomUUID(), status: "SUCCESSFUL" });
});
after(async () => {
  await api.close();
  await stopDatabase();
});

describe("clearinghouse overview (SRS 2.1)", () => {
  it("shows volume, revenue and FIKA's commission across companies", async () => {
    const res = await admin.request<FinanceOverviewDTO>(
      "GET",
      `/admin/finance/overview?from=${today}&to=${today}`,
    );
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.deepEqual(res.body.totals, {
      bookings: 2,
      seats: 2,
      grossRwf: 4000,
      feesRwf: 400,
      netRwf: 3600,
      momoRwf: 2000,
      cashRwf: 2000,
    });
    assert.deepEqual(
      res.body.companies.map((c) => [c.company.name, c.grossRwf]),
      [["Kigali Coach", 4000]],
    );
    assert.deepEqual(res.body.pendingRefunds, { count: 1, amountRwf: 2000 });
    assert.equal(
      (await operator.request("GET", `/admin/finance/overview?from=${today}&to=${today}`)).status,
      403,
    );
  });
});

describe("Mobile Money reconciliation (SRS 8.2)", () => {
  it("flags each mismatch once and keeps it until an admin resolves it", async () => {
    await db().query("update payments set amount_rwf = amount_rwf + 500 where id = $1", [latePaymentId]);
    const run = await admin.request<{ flagged: number }>("POST", "/admin/finance/reconcile");
    assert.equal(run.body.flagged, 2);
    assert.equal(
      (await admin.request<{ flagged: number }>("POST", "/admin/finance/reconcile")).body.flagged,
      0,
    );

    const open = await admin.request<Paginated<DiscrepancyDTO>>("GET", "/admin/finance/discrepancies");
    assert.deepEqual(open.body.items.map((d) => d.kind).sort(), ["amount_mismatch", "unmatched_callback"]);
    const mismatch = open.body.items.find((d) => d.kind === "amount_mismatch");
    assert.deepEqual(mismatch?.details, { paymentRwf: 2500, bookingRwf: 2000 });
    assert.equal(mismatch?.company, "Kigali Coach");

    const resolve = await admin.request("POST", `/admin/finance/discrepancies/${mismatch?.id}/resolve`, {
      note: "Test data changed by hand",
    });
    assert.equal(resolve.status, 204);
    const again = await admin.request<ErrorBody>(
      "POST",
      `/admin/finance/discrepancies/${mismatch?.id}/resolve`,
      {
        note: "Twice",
      },
    );
    assert.equal(again.body.error.code, "INVALID_STATE");
    const resolved = await admin.request<Paginated<DiscrepancyDTO>>(
      "GET",
      "/admin/finance/discrepancies?status=resolved",
    );
    assert.equal(resolved.body.items[0].note, "Test data changed by hand");
  });
});

describe("refunds of late payments (SRS 7.1)", () => {
  it("lists what is owed and records the transfer back", async () => {
    const pending = await admin.request<Paginated<RefundDTO>>("GET", "/admin/finance/refunds");
    assert.equal(pending.body.items.length, 1);
    const [refund] = pending.body.items;
    assert.equal(refund.phone, "+250788009999");
    assert.equal(refund.amountRwf, 2000);

    const done = await admin.request("POST", `/admin/finance/refunds/${refund.id}/complete`, {
      reference: "MP-REF-001",
    });
    assert.equal(done.status, 204);
    const payment = await db().query<{ status: string }>("select status from payments where id = $1", [
      latePaymentId,
    ]);
    assert.equal(payment.rows[0].status, "refunded");
    const completed = await admin.request<Paginated<RefundDTO>>(
      "GET",
      "/admin/finance/refunds?status=completed",
    );
    assert.equal(completed.body.items[0].reference, "MP-REF-001");
    const twice = await admin.request("POST", `/admin/finance/refunds/${refund.id}/complete`, {
      reference: "MP-REF-002",
    });
    assert.equal(twice.status, 409);
    const audit = await db().query("select 1 from audit_logs where action = 'finance.refund'");
    assert.equal(audit.rowCount, 1);
  });
});

describe("payouts to bus companies", () => {
  it("settles Mobile Money minus FIKA's commission on every ticket, once", async () => {
    const before = await admin.request<PayoutsDTO>("GET", "/admin/finance/payouts");
    const [balance] = before.body.balances;
    assert.deepEqual(
      { ...balance, since: undefined },
      {
        company: { id: companyId, name: "Kigali Coach" },
        payments: 2,
        momoRwf: 2000,
        momoFeesRwf: 200,
        cashFeesRwf: 200,
        netRwf: 1600,
        since: undefined,
      },
    );

    const stale = await admin.request<ErrorBody>("POST", "/admin/finance/payouts", {
      companyId,
      expectedNetRwf: 1500,
      reference: "BK-TRANSFER-1",
    });
    assert.equal(stale.body.error.code, "BALANCE_CHANGED");
    const paid = await admin.request<PayoutDTO>("POST", "/admin/finance/payouts", {
      companyId,
      expectedNetRwf: 1600,
      reference: "BK-TRANSFER-1",
    });
    assert.equal(paid.status, 201, JSON.stringify(paid.body));
    assert.equal(paid.body.netRwf, 1600);

    const after = await admin.request<PayoutsDTO>("GET", "/admin/finance/payouts");
    assert.equal(after.body.balances.length, 0);
    assert.equal(after.body.history[0].reference, "BK-TRANSFER-1");
    const none = await admin.request<ErrorBody>("POST", "/admin/finance/payouts", {
      companyId,
      expectedNetRwf: 0,
      reference: "BK-TRANSFER-2",
    });
    assert.equal(none.body.error.code, "NOTHING_TO_SETTLE");
    await assert.rejects(db().query("delete from partner_payouts"), /append-only/);
  });
});
