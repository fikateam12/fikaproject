import "./helpers/env";
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { db } from "../server/db";
import { parcelCode, sha256 } from "../server/lib/crypto";
import { offlineSaleDigestInput } from "../shared/desk";
import { normalizeParcelCode } from "../shared/parcels";
import { deskOperatorScopes } from "../shared/permissions";
import { addDays, kigaliDate } from "../shared/time";
import type {
  AccountDTO,
  BusDTO,
  CompanyRouteDTO,
  CompanyTripDTO,
  DeskLedgerDTO,
  DeskSaleResultDTO,
  IssuedApiKeyDTO,
  ParcelReceiptDTO,
  ParcelTrackingDTO,
  StaffMemberDTO,
} from "../shared/types";
import { startTestDatabase } from "./helpers/database";
import { createMasterAdmin, createPlaces, PASSWORD, signIn } from "./helpers/fixtures";
import { startTestServer, type TestClient } from "./helpers/http";

// The corrections that followed the project review of December 2026: desk cash, prices, parcel IDs,
// rate limits, audit, per-person desk permissions, company API keys and scheduling.

let stopDatabase: () => Promise<void>;
let api: Awaited<ReturnType<typeof startTestServer>>;
let places: Awaited<ReturnType<typeof createPlaces>>;
let admin: TestClient;
let operator: TestClient;
let companyId: string;
let route: CompanyRouteDTO;
const today = kigaliDate();

type ErrorBody = { error: { code: string; message: string } };
let counter = 0;
const key = () => `review-${++counter}-${Date.now()}`;
const phone = () => `+25078${5_000_000 + ++counter}`;

async function bus(seats = 29): Promise<string> {
  counter += 1;
  const res = await operator.request<{ id: string }>("POST", "/operator/buses", {
    plateNumber: `RAE ${String(100 + counter).slice(-3)} C`,
    totalSeats: seats,
  });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  return res.body.id;
}

async function driver(): Promise<string> {
  counter += 1;
  const res = await operator.request<{ id: string }>("POST", "/operator/drivers", {
    name: "Jean Driver",
    phone: phone(),
    licenseNumber: `REV-${counter}`,
  });
  return res.body.id;
}

async function trip(routeId = route.id, minutesAhead = 30): Promise<CompanyTripDTO> {
  const res = await operator.request<CompanyTripDTO & ErrorBody>("POST", "/operator/trips", {
    routeId,
    busId: await bus(),
    driverId: await driver(),
    departureAt: new Date(Date.now() + (minutesAhead + counter) * 60_000).toISOString(),
  });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  return res.body;
}

async function addDeskOperator(
  permissions?: string[],
): Promise<{ client: TestClient; member: StaffMemberDTO }> {
  const login = `0${phone().slice(4)}`;
  const created = await operator.request<StaffMemberDTO>("POST", "/operator/staff", {
    name: "Grace Desk",
    phone: login,
    stationId: places.kigali,
    password: PASSWORD,
    ...(permissions ? { permissions } : {}),
  });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  const client = api.client();
  await signIn(client, "staff", login);
  return { client, member: created.body };
}

/** An offline sale with the hash the desk computes, names included (SRS 3.5). */
function offlineSale(
  tripId: string,
  amountRwf: number,
  options: { seats?: number; minutesAgo?: number; passengerNames?: string[] } = {},
) {
  const clientId = key();
  const sale = {
    clientId,
    tripId,
    seats: options.seats ?? 1,
    passengerPhone: phone(),
    amountRwf,
    recordedAt: new Date(Date.now() - (options.minutesAgo ?? 5) * 60_000).toISOString(),
    passengerName: "Alice Buyer",
    passengerNames: options.passengerNames ?? [],
  };
  return {
    clientId,
    sale,
    body: {
      tripId,
      seats: sale.seats,
      passengerPhone: sale.passengerPhone,
      passengerName: sale.passengerName,
      passengerNames: sale.passengerNames,
      offline: { recordedAt: sale.recordedAt, amountRwf, clientHash: sha256(offlineSaleDigestInput(sale)) },
    },
  };
}

function sync(client: TestClient, sale: ReturnType<typeof offlineSale>, body = sale.body) {
  return client.request<DeskSaleResultDTO & ErrorBody>("POST", "/desk/sales", body, {
    "x-idempotency-key": sale.clientId,
  });
}

before(async () => {
  stopDatabase = await startTestDatabase();
  api = await startTestServer();
  places = await createPlaces();
  await createMasterAdmin("review@fika.test");
  admin = api.client();
  await signIn(admin, "admin", "review@fika.test");
  await admin.request("PUT", "/admin/fare-caps", {
    originId: places.kigali,
    destinationId: places.musanze,
    capRwf: 3000,
  });
  const company = await admin.request<{ id: string }>("POST", "/admin/companies", {
    name: "Review Express",
    registrationNumber: "RDB-REVIEW-1",
    tin: String(100_000_000 + Math.floor(Math.random() * 900_000_000)),
    contactPhone: "0788000900",
    admin: { name: "Owner", email: "owner@review.test", password: PASSWORD },
  });
  companyId = company.body.id;
  operator = api.client();
  await signIn(operator, "staff", "owner@review.test");
  route = (
    await operator.request<CompanyRouteDTO>("POST", "/operator/routes", {
      originId: places.kigali,
      destinationId: places.musanze,
      priceRwf: 2000,
      durationMinutes: 120,
    })
  ).body;
});
after(async () => {
  await api.close();
  await stopDatabase();
});

describe("money in whole francs (D-05)", () => {
  it("stores every price, total and fee as an integer", async () => {
    const { rows } = await db().query<{ column: string }>(
      `select table_name || '.' || column_name as column from information_schema.columns
       where table_schema = 'public' and data_type in ('double precision', 'real')
         and (column_name like '%rwf%' or column_name like '%amount%')`,
    );
    assert.deepEqual(rows, []);
  });
});

describe("offline desk sales (D-01, D-02, N-03)", () => {
  it("gives no seat to an offline sale whose cash isn't the trip's fare, and keeps its cash in the ledger", async () => {
    const { client } = await addDeskOperator();
    const t = await trip();
    const sale = offlineSale(t.id, 500);
    const res = await sync(client, sale);
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.body.status, "conflict");
    assert.equal(res.body.conflict?.reason, "amount_mismatch");
    const ledger = await client.request<DeskLedgerDTO>("GET", "/desk/ledger");
    assert.equal(ledger.body.totals.salesRwf, 500, "the cash taken is in the drawer until refunded");
  });

  it("issues an offline sale at the right fare with each traveller's name", async () => {
    const { client } = await addDeskOperator();
    const t = await trip();
    const sale = offlineSale(t.id, 4000, { seats: 2, passengerNames: ["Ann One", "Ben Two"] });
    const res = await sync(client, sale);
    assert.equal(res.body.status, "issued", JSON.stringify(res.body));
    const names = res.body.booking?.tickets.map((ticket) => ticket.passengerName);
    assert.deepEqual(names, ["Ann One", "Ben Two"]);
  });

  it("refuses an offline sale whose names were changed after it was recorded", async () => {
    const { client } = await addDeskOperator();
    const t = await trip();
    const sale = offlineSale(t.id, 2000, { passengerNames: ["Real Name"] });
    const res = await sync(client, sale, { ...sale.body, passengerNames: ["Someone Else"] });
    assert.equal(res.status, 400);
    assert.equal(res.body.error.code, "OFFLINE_SALE_INVALID");
  });

  it("counts an offline sale synced after the day was closed in the next open day", async () => {
    const { client } = await addDeskOperator();
    const t = await trip();
    const closed = await client.request<DeskLedgerDTO>("POST", "/desk/close", {
      date: today,
      countedRwf: 0,
      note: null,
    });
    assert.equal(closed.status, 200, JSON.stringify(closed.body));
    const res = await sync(client, offlineSale(t.id, 2000));
    assert.equal(res.body.status, "issued", JSON.stringify(res.body));
    const todayLedger = await client.request<DeskLedgerDTO>("GET", `/desk/ledger?date=${today}`);
    assert.equal(todayLedger.body.totals.expectedRwf, 0, "the closed count doesn't change");
    const next = await client.request<DeskLedgerDTO>("GET", `/desk/ledger?date=${addDays(today, 1)}`);
    assert.equal(next.body.totals.salesRwf, 2000);
    assert.equal(next.body.entries[0].offline, true);
  });
});

describe("lowering a RURA cap (D-06)", () => {
  it("brings routes and trips still on sale down to the new cap, and logs it", async () => {
    const t = await trip();
    await admin.request("PUT", "/admin/fare-caps", {
      originId: places.kigali,
      destinationId: places.musanze,
      capRwf: 1800,
    });
    const routes = await operator.request<CompanyRouteDTO[]>("GET", "/operator/routes");
    assert.equal(routes.body.find((r) => r.id === route.id)?.priceRwf, 1800);
    const { rows } = await db().query<{ price_rwf: number }>("select price_rwf from trips where id = $1", [
      t.id,
    ]);
    assert.equal(rows[0].price_rwf, 1800);
    const audit = await db().query(
      "select 1 from audit_logs where action = 'route.lowered_to_cap' and entity_id = $1",
      [route.id],
    );
    assert.equal(audit.rowCount, 1);
    // Back to the fare the other tests use.
    await admin.request("PUT", "/admin/fare-caps", {
      originId: places.kigali,
      destinationId: places.musanze,
      capRwf: 3000,
    });
    await operator.request("PATCH", `/operator/routes/${route.id}`, { priceRwf: 2000 });
  });
});

describe("rate limits fail closed (D-07)", () => {
  it("refuses a sign-in it couldn't count instead of letting it through", async () => {
    await db().query("alter table rate_limits rename to rate_limits_away");
    try {
      const res = await api
        .client()
        .request<ErrorBody>("POST", "/auth/login", {
          account: "user",
          login: "0788123456",
          password: "x".repeat(10),
        });
      assert.equal(res.status, 503);
      assert.equal(res.body.error.code, "SERVICE_BUSY");
    } finally {
      await db().query("alter table rate_limits_away rename to rate_limits");
    }
  });
});

describe("parcel IDs (D-09, D-18)", () => {
  it("draws 8-character IDs and still reads the 6-digit ones, however they are typed", async () => {
    assert.match(parcelCode(), /^FK-[0-9A-HJKMNP-TV-Z]{8}$/);
    assert.equal(normalizeParcelCode("fk 7h3k 9qxm"), "FK-7H3K9QXM");
    assert.equal(normalizeParcelCode("761932"), "FK-761932");
    assert.equal(normalizeParcelCode("FK-7H3K9QX"), null);
  });

  it("logs a parcel under a new ID and tracks it from what the receiver types", async () => {
    const { client } = await addDeskOperator();
    const logged = await client.request<ParcelReceiptDTO>(
      "POST",
      "/desk/parcels",
      {
        destinationStationId: places.musanze,
        senderName: "Aline Sender",
        senderPhone: phone(),
        receiverName: "Eric Receiver",
        receiverPhone: phone(),
        description: "One box",
        feeRwf: 1000,
        paymentMethod: "cash",
      },
      { "x-idempotency-key": key() },
    );
    assert.equal(logged.status, 201, JSON.stringify(logged.body));
    const code = logged.body.parcel.code;
    assert.match(code, /^FK-[0-9A-HJKMNP-TV-Z]{8}$/);
    const typed = code.slice(3).toLowerCase();
    const tracked = await api.client().request<ParcelTrackingDTO>("GET", `/parcels/track/${typed}`);
    assert.equal(tracked.status, 200, JSON.stringify(tracked.body));
    assert.equal(tracked.body.code, code);
  });
});

describe("desk operator permissions (D-12)", () => {
  it("takes away only the parts of the desk role the agency switched off", () => {
    const scopes = deskOperatorScopes(["boarding"]);
    assert.ok(scopes.includes("boarding.verify"));
    assert.ok(!scopes.includes("tickets.cash") && !scopes.includes("parcels.register"));
    assert.ok(scopes.includes("reconciliation.desk"), "their own cash always stays");
  });

  it("lets a boarding-only desk operator check tickets but not sell them", async () => {
    const { client, member } = await addDeskOperator(["boarding"]);
    assert.deepEqual(member.permissions, ["boarding"]);
    const me = await client.request<AccountDTO>("GET", "/me");
    assert.ok(!me.body.scopes.includes("tickets.cash"));
    const t = await trip();
    const sale = await client.request<ErrorBody>(
      "POST",
      "/desk/sales",
      { tripId: t.id, seats: 1, passengerPhone: phone() },
      { "x-idempotency-key": key() },
    );
    assert.equal(sale.status, 403);
  });

  it("gives the whole role back when every part is switched on again", async () => {
    const { member } = await addDeskOperator(["parcels"]);
    const changed = await operator.request<StaffMemberDTO>("PATCH", `/operator/staff/${member.id}`, {
      permissions: ["tickets", "boarding", "parcels"],
    });
    assert.deepEqual(changed.body.permissions, ["tickets", "boarding", "parcels"]);
    const { rows } = await db().query("select desk_permissions from company_staff where id = $1", [
      member.id,
    ]);
    assert.equal(rows[0].desk_permissions, null);
  });
});

describe("company API keys (D-11)", () => {
  it("lets a company's system read what its key covers, and nothing else", async () => {
    const issued = await admin.request<IssuedApiKeyDTO>("POST", `/admin/companies/${companyId}/api-keys`, {
      name: "Fleet board",
      scopes: ["fleet"],
    });
    assert.equal(issued.status, 201, JSON.stringify(issued.body));
    assert.deepEqual(issued.body.scopes, ["fleet"]);
    const headers = { "x-api-key": issued.body.key };
    const buses = await api.client().request<BusDTO[]>("GET", "/partner/buses", undefined, headers);
    assert.equal(buses.status, 200, JSON.stringify(buses.body));
    assert.ok(buses.body.length > 0);
    const trips = await api.client().request<ErrorBody>("GET", "/partner/trips", undefined, headers);
    assert.equal(trips.status, 403);
    assert.equal(trips.body.error.code, "API_KEY_SCOPE");
    const anonymous = await api.client().request<ErrorBody>("GET", "/partner/buses");
    assert.equal(anonymous.status, 401);
    assert.equal(anonymous.body.error.code, "API_KEY_INVALID");
    // The key gives no way in to the portal's routes, which change data.
    const write = await api
      .client()
      .request("POST", "/operator/buses", { plateNumber: "RAZ 999 Z", totalSeats: 29 }, headers);
    assert.equal(write.status, 401);
    await admin.request("DELETE", `/admin/api-keys/${issued.body.id}`);
    const revoked = await api.client().request<ErrorBody>("GET", "/partner/buses", undefined, headers);
    assert.equal(revoked.status, 401);
  });
});

describe("routes without a duration (N-01)", () => {
  it("won't schedule a trip on a route whose length isn't known", async () => {
    const other = await operator.request<CompanyRouteDTO>("POST", "/operator/routes", {
      originId: places.musanze,
      destinationId: places.kigali,
      priceRwf: 2000,
    });
    assert.equal(other.status, 201, JSON.stringify(other.body));
    const res = await operator.request<ErrorBody>("POST", "/operator/trips", {
      routeId: other.body.id,
      busId: await bus(),
      driverId: await driver(),
      departureAt: new Date(Date.now() + 3 * 3_600_000).toISOString(),
    });
    assert.equal(res.status, 409);
    assert.equal(res.body.error.code, "ROUTE_DURATION_REQUIRED");
  });
});

describe("audit trail (D-10)", () => {
  it("records each booking made, with its amount and channel", async () => {
    const t = await trip();
    const res = await api
      .client()
      .request<{ booking: { id: string } }>(
        "POST",
        "/bookings/guest",
        { tripId: t.id, seats: 1, payerPhone: phone(), passengerName: "Guest Rider" },
        { "x-idempotency-key": key() },
      );
    assert.equal(res.status, 201, JSON.stringify(res.body));
    const { rows } = await db().query<{ amount: number }>(
      "select (new_data::jsonb->>'amountRwf')::int as amount from audit_logs where action = 'booking.create' and new_data::jsonb->>'tripId' = $1",
      [t.id],
    );
    assert.equal(rows.length, 1);
    assert.equal(rows[0].amount, 2000);
  });
});
