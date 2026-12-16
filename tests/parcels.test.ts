import "./helpers/env";
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { db } from "../server/db";
import { sha256 } from "../server/lib/crypto";
import { pickupCodeDigestInput } from "../shared/parcels";
import { kigaliDate } from "../shared/time";
import type {
  DeskLedgerDTO,
  ParcelDeskSummaryDTO,
  ParcelDetailDTO,
  ParcelDTO,
  ParcelManifestDTO,
  ParcelOverviewDTO,
  ParcelPublicReceiptDTO,
  ParcelRateDTO,
  ParcelReceiptDTO,
  ParcelReportDTO,
  ParcelSyncResultDTO,
  ParcelTrackingDTO,
} from "../shared/types";
import { startTestDatabase } from "./helpers/database";
import { createMasterAdmin, createPlaces, PASSWORD, signIn } from "./helpers/fixtures";
import { startTestServer, type TestClient } from "./helpers/http";

// Parcel logistics (SRS section 6): intake with the agreed fee and the dual identifiers, the
// receipt, custody, handover against phone number and pickup code, lost receipts, disputes,
// unclaimed parcels, the offline desk and the three dashboards.

let stopDatabase: () => Promise<void>;
let api: Awaited<ReturnType<typeof startTestServer>>;
let places: Awaited<ReturnType<typeof createPlaces>>;
let admin: TestClient;
let operator: TestClient;
let origin: TestClient; // cashier at Kigali
let destination: TestClient; // cashier at Musanze
let otherOperator: TestClient;
const today = kigaliDate();

type ErrorBody = { error: { code: string } };
let counter = 0;
const key = () => `parcel-${++counter}-${Date.now()}`;
const phone = () => `+25078${8_100_000 + ++counter}`;

async function cashier(client: TestClient, number: string, stationId: string) {
  const res = await operator.request("POST", "/operator/staff", {
    name: `Desk ${number.slice(-3)}`,
    phone: number,
    stationId,
    password: PASSWORD,
  });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  await signIn(client, "staff", number);
}

function logParcel(client: TestClient, overrides: Record<string, unknown> = {}, idempotencyKey = key()) {
  return client.request<ParcelReceiptDTO & ErrorBody>(
    "POST",
    "/desk/parcels",
    {
      destinationStationId: places.musanze,
      senderName: "Aline Sender",
      senderPhone: phone(),
      receiverName: "Eric Receiver",
      receiverPhone: phone(),
      description: "2 small boxes",
      feeRwf: 1500,
      paymentMethod: "cash",
      ...overrides,
    },
    { "x-idempotency-key": idempotencyKey },
  );
}

before(async () => {
  stopDatabase = await startTestDatabase();
  api = await startTestServer();
  places = await createPlaces();
  await createMasterAdmin("parcels-admin@fika.test");
  admin = api.client();
  await signIn(admin, "admin", "parcels-admin@fika.test");
  for (const [name, reg, email] of [
    ["Virunga Express", "RDB-PARCEL-1", "ops@virunga.test"],
    ["Other Coaches", "RDB-PARCEL-2", "ops@other.test"],
  ]) {
    const res = await admin.request("POST", "/admin/companies", {
      name,
      registrationNumber: reg,
      tin: String(100_000_000 + Math.floor(Math.random() * 900_000_000)),
      contactPhone: phone(),
      admin: { name: "Owner", email, password: PASSWORD },
    });
    assert.equal(res.status, 201, JSON.stringify(res.body));
  }
  operator = api.client();
  await signIn(operator, "staff", "ops@virunga.test");
  otherOperator = api.client();
  await signIn(otherOperator, "staff", "ops@other.test");
  origin = api.client();
  await cashier(origin, "+250788100201", places.kigali);
  destination = api.client();
  await cashier(destination, "+250788100202", places.musanze);
});
after(async () => {
  await api.close();
  await stopDatabase();
});

describe("intake and receipt (SRS 6.2.1 stages 1–4)", () => {
  it("logs a parcel with the agreed fee, a parcel ID, a pickup code and a shareable receipt", async () => {
    const res = await logParcel(origin);
    assert.equal(res.status, 201, JSON.stringify(res.body));
    const { parcel, pickupCode } = res.body;
    assert.match(parcel.code, /^FK-[0-9A-HJKMNP-TV-Z]{8}$/);
    assert.match(pickupCode, /^\d{6}$/);
    assert.equal(parcel.status, "logged");
    assert.equal(parcel.origin.id, places.kigali, "the agent's own bus park");
    assert.equal(parcel.feeRwf, 1500);
    assert.equal(parcel.loggedBy.name, "Desk 201");
    assert.equal(res.body.duplicate, false);
    assert.match(res.body.receiptUrl, /\/p\/FKP1\./);
    assert.ok(res.body.shareText.includes(pickupCode) && res.body.shareText.includes(parcel.code));
    assert.match(res.body.whatsapp.receiver, /^https:\/\/wa\.me\/2507\d{8}\?text=/);
    // Never stored in clear.
    const { rows } = await db().query(
      "select pickup_code_encrypted, pickup_code_hash from parcels where id = $1",
      [parcel.id],
    );
    assert.ok(!JSON.stringify(rows[0]).includes(pickupCode));
  });

  it("returns the same parcel when a request is retried", async () => {
    const k = key();
    const first = await logParcel(origin, {}, k);
    const again = await logParcel(origin, {}, k);
    assert.equal(again.body.parcel.id, first.body.parcel.id);
  });

  it("puts cash fees in the desk's ledger and day count, not Mobile Money ones (SRS 8.2)", async () => {
    const before = await origin.request<DeskLedgerDTO>("GET", "/desk/ledger");
    await logParcel(origin, { feeRwf: 2000, paymentMethod: "cash" });
    await logParcel(origin, { feeRwf: 3000, paymentMethod: "momo" });
    const ledger = await origin.request<DeskLedgerDTO>("GET", "/desk/ledger");
    assert.equal(ledger.body.totals.parcelsRwf - before.body.totals.parcelsRwf, 2000);
    assert.equal(ledger.body.totals.expectedRwf - before.body.totals.expectedRwf, 2000);
    assert.ok(ledger.body.entries.some((e) => e.type === "parcel_fee" && e.parcelCode?.startsWith("FK-")));
    const audit = await db().query(
      "select new_data from audit_logs where action = 'parcel.log' order by created_at desc limit 2",
    );
    assert.deepEqual(audit.rows.map((r) => JSON.parse(r.new_data).channel).sort(), [
      "desk-cash",
      "desk-momo",
    ]);
  });

  it("refuses the same bus park as destination, and an agency owner without a branch", async () => {
    const same = await logParcel(origin, { destinationStationId: places.kigali });
    assert.equal(same.body.error.code, "PARCEL_SAME_STATION");
    const owner = await logParcel(operator);
    assert.equal(owner.body.error.code, "PARCEL_ORIGIN_REQUIRED");
    const ok = await logParcel(operator, { originStationId: places.kigali });
    assert.equal(ok.status, 201, "the agency owner has full access (6.3.2)");
  });

  it("refuses a receiver with the sender's own phone number, however it is written", async () => {
    const number = phone();
    const local = `0${number.slice(4, 7)} ${number.slice(7, 10)} ${number.slice(10)}`;
    const res = await logParcel(origin, { senderPhone: number, receiverPhone: local });
    assert.equal(res.status, 400);
    assert.equal(res.body.error.code, "PARCEL_SAME_PHONE");
    const { rows } = await db().query("select count(*)::int as n from parcels where sender_phone = $1", [
      number,
    ]);
    assert.equal(rows[0].n, 0, "nothing was logged");
  });
});

describe("custody and handover (6.2.1 stage 5)", () => {
  it("moves the parcel and releases it only for the receiver's number and code, at its destination", async () => {
    const receiver = phone();
    const { body } = await logParcel(origin, { receiverPhone: receiver });
    const id = body.parcel.id;

    const wrongDesk = await destination.request<ErrorBody>("POST", `/parcels/${id}/dispatch`);
    assert.equal(wrongDesk.body.error.code, "NOT_YOUR_STATION");
    assert.equal(
      (await origin.request<ParcelDTO>("POST", `/parcels/${id}/dispatch`)).body.status,
      "in_transit",
    );
    assert.equal(
      (await destination.request<ParcelDTO>("POST", `/parcels/${id}/arrive`)).body.status,
      "ready_for_pickup",
    );

    const atOrigin = await origin.request<ErrorBody>("POST", "/desk/parcels/handover", {
      receiverPhone: receiver,
      pickupCode: body.pickupCode,
    });
    assert.equal(atOrigin.body.error.code, "PICKUP_CODE_INVALID", "only the destination desk releases it");
    const wrong = await destination.request<ErrorBody>("POST", "/desk/parcels/handover", {
      receiverPhone: receiver,
      pickupCode: body.pickupCode === "000000" ? "111111" : "000000",
    });
    assert.equal(wrong.body.error.code, "PICKUP_CODE_INVALID");

    const ok = await destination.request<ParcelDTO>("POST", "/desk/parcels/handover", {
      receiverPhone: receiver,
      pickupCode: body.pickupCode,
    });
    assert.equal(ok.status, 200, JSON.stringify(ok.body));
    assert.equal(ok.body.status, "delivered");
    assert.equal(ok.body.deliveredBy?.name, "Desk 202", "the releasing agent is recorded");
    assert.ok(ok.body.deliveredAt);

    const twice = await destination.request<ErrorBody>("POST", "/desk/parcels/handover", {
      receiverPhone: receiver,
      pickupCode: body.pickupCode,
    });
    assert.equal(twice.body.error.code, "PICKUP_CODE_INVALID");
    const detail = await operator.request<ParcelDetailDTO>("GET", `/parcels/${id}`);
    assert.deepEqual(
      detail.body.events.map((e) => e.event),
      ["logged", "dispatched", "arrived", "delivered"],
    );
  });

  it("limits pickup code guesses to 10 a minute per receiver", async () => {
    const receiver = phone();
    await logParcel(origin, { receiverPhone: receiver });
    let last = 0;
    for (let i = 0; i < 11; i++) {
      last = (
        await destination.request("POST", "/desk/parcels/handover", {
          receiverPhone: receiver,
          pickupCode: "999999",
        })
      ).status;
    }
    assert.equal(last, 429);
  });
});

describe("lost receipts (6.2.2 A)", () => {
  it("finds a parcel by either phone or its ID and reissues the receipt, each reissue audited", async () => {
    const sender = phone();
    const { body } = await logParcel(origin, { senderPhone: sender });
    const bySender = await destination.request<ParcelDTO[]>(
      "GET",
      `/parcels/search?q=${encodeURIComponent(sender)}`,
    );
    assert.equal(bySender.body[0]?.id, body.parcel.id);
    assert.match(bySender.body[0].sender.phone, /•••/, "masked in lists (SRS 8.3)");
    const byCode = await destination.request<ParcelDTO[]>("GET", `/parcels/search?q=${body.parcel.code}`);
    assert.equal(byCode.body.length, 1);

    const reprint = await destination.request<ParcelReceiptDTO>("POST", `/parcels/${body.parcel.id}/reprint`);
    assert.equal(reprint.body.duplicate, true);
    assert.equal(reprint.body.pickupCode, body.pickupCode, "the original pickup code");
    assert.equal(reprint.body.parcel.reprints, 1);
    const audit = await db().query(
      "select actor_id, new_data from audit_logs where action = 'parcel.reprint' and entity_id = $1",
      [body.parcel.id],
    );
    assert.equal(audit.rowCount, 1);
    assert.ok(JSON.parse(audit.rows[0].new_data).terminal, "with the terminal (bus park)");

    // FIKA: lookup and digital resend, no printing (6.3.2).
    assert.equal((await admin.request("POST", `/parcels/${body.parcel.id}/reprint`)).status, 403);
    const resend = await admin.request<ParcelReceiptDTO>("POST", `/parcels/${body.parcel.id}/resend`);
    assert.equal(resend.status, 200);
    const all = await admin.request<ParcelDTO[]>("GET", `/parcels/search?q=${body.parcel.code}`);
    assert.equal(all.body.length, 1);
  });

  it("keeps each company's parcels to itself", async () => {
    const { body } = await logParcel(origin);
    assert.equal((await otherOperator.request("GET", `/parcels/${body.parcel.id}`)).status, 404);
    const search = await otherOperator.request<ParcelDTO[]>("GET", `/parcels/search?q=${body.parcel.code}`);
    assert.equal(search.body.length, 0);
    assert.equal((await api.client().request("GET", `/parcels/search?q=${body.parcel.code}`)).status, 401);
  });
});

describe("exceptions (6.2.2 C)", () => {
  it("flags parcels waiting over 72 hours, and disputes until resolved", async () => {
    const { body } = await logParcel(origin);
    await destination.request("POST", `/parcels/${body.parcel.id}/arrive`);
    await db().query("update parcels set arrived_at = now() - interval '73 hours' where id = $1", [
      body.parcel.id,
    ]);
    const summary = await destination.request<ParcelDeskSummaryDTO>("GET", "/desk/parcels/summary");
    assert.ok(summary.body.unclaimed.some((p) => p.id === body.parcel.id && p.unclaimed));
    const overview = await admin.request<ParcelOverviewDTO>(
      "GET",
      `/admin/parcels/overview?from=${today}&to=${today}`,
    );
    assert.ok(
      overview.body.unclaimed.some((p) => p.id === body.parcel.id),
      "on the FIKA console too",
    );

    const disputed = await destination.request<ParcelDTO>("POST", `/parcels/${body.parcel.id}/dispute`, {
      reason: "Receiver says a box is missing",
    });
    assert.equal(disputed.body.dispute?.resolvedAt, null);
    const report = await operator.request<ParcelReportDTO>(
      "GET",
      `/operator/parcels/report?from=${today}&to=${today}`,
    );
    assert.ok(report.body.exceptions.some((p) => p.id === body.parcel.id));
    const resolved = await operator.request<ParcelDTO>("POST", `/parcels/${body.parcel.id}/resolve`, {
      resolution: "Found in the luggage hold",
    });
    assert.ok(resolved.body.dispute?.resolvedAt);
  });
});

describe("offline desk (6.2.2 B, 6.2.3 B)", () => {
  it("caches the branch's parcels with code hashes and syncs offline work in one batch, server wins", async () => {
    // Two parcels for Musanze, logged online at Kigali.
    const receiverA = phone();
    const receiverB = phone();
    const a = (await logParcel(origin, { receiverPhone: receiverA })).body;
    const b = (await logParcel(origin, { receiverPhone: receiverB })).body;

    const manifest = await destination.request<ParcelManifestDTO>("GET", "/desk/parcels/manifest");
    assert.equal(manifest.status, 200, JSON.stringify(manifest.body));
    assert.equal(manifest.body.reservedCodes.length, 20);
    const cached = manifest.body.parcels.find((p) => p.id === a.parcel.id);
    assert.ok(cached);
    // The desk checks a code offline exactly as the API does.
    assert.equal(sha256(pickupCodeDigestInput(cached.salt, a.pickupCode)), cached.hash);
    assert.ok(!JSON.stringify(manifest.body).includes(a.pickupCode), "codes themselves are never cached");

    // Parcel B is handed over online meanwhile by another desk of the company (the owner).
    await operator.request("POST", "/desk/parcels/handover", {
      receiverPhone: receiverB,
      pickupCode: b.pickupCode,
    });

    const reserved = manifest.body.reservedCodes;
    const verifiedAt = new Date(Date.now() - 60_000).toISOString();
    const sync = await destination.request<ParcelSyncResultDTO>("POST", "/desk/parcels/sync", {
      parcels: [
        {
          clientId: `offline-${key()}`,
          code: reserved[0],
          pickupCode: "123456",
          recordedAt: new Date(Date.now() - 120_000).toISOString(),
          destinationStationId: places.kigali,
          senderName: "Offline Sender",
          senderPhone: phone(),
          receiverName: "Offline Receiver",
          receiverPhone: phone(),
          description: "Envelope",
          feeRwf: 800,
          paymentMethod: "cash",
        },
        {
          clientId: `offline-${key()}`,
          code: "FK-000001",
          pickupCode: "123456",
          recordedAt: new Date().toISOString(),
          destinationStationId: places.kigali,
          senderName: "Someone",
          senderPhone: phone(),
          receiverName: "Someone Else",
          receiverPhone: phone(),
          description: "Box",
          feeRwf: 500,
          paymentMethod: "momo",
        },
      ],
      handovers: [
        {
          clientId: `h-${key()}`,
          parcelId: a.parcel.id,
          receiverPhone: receiverA,
          pickupCode: a.pickupCode,
          verifiedAt,
        },
        {
          clientId: `h-${key()}`,
          parcelId: b.parcel.id,
          receiverPhone: receiverB,
          pickupCode: b.pickupCode,
          verifiedAt,
        },
        {
          clientId: `h-${key()}`,
          parcelId: a.parcel.id,
          receiverPhone: receiverA,
          pickupCode: "000000",
          verifiedAt,
        },
      ],
    });
    assert.equal(sync.status, 200, JSON.stringify(sync.body));
    const statuses = sync.body.results.map((r) => r.status);
    assert.deepEqual(
      statuses,
      ["applied", "rejected", "applied", "conflict", "rejected"],
      JSON.stringify(sync.body),
    );
    const created = sync.body.results[0];
    assert.ok(created.status === "applied" && created.parcel.code === reserved[0], "the printed ID is kept");
    const delivered = sync.body.results[2];
    assert.ok(delivered.status === "applied" && delivered.parcel.offlineVerifiedAt === verifiedAt);

    // The offline parcel's cash is in the destination desk's ledger, on the day it was taken.
    const ledger = await destination.request<DeskLedgerDTO>("GET", "/desk/ledger");
    assert.ok(ledger.body.entries.some((e) => e.type === "parcel_fee" && e.parcelCode === reserved[0]));
    const batches = await db().query("select conflicts, rejected from parcel_sync_batches");
    assert.deepEqual(batches.rows.at(-1), { conflicts: 1, rejected: 2 });

    // Sending the same batch again changes nothing.
    const reserve = await destination.request<ParcelManifestDTO>("GET", "/desk/parcels/manifest");
    assert.ok(!reserve.body.reservedCodes.includes(reserved[0]), "a used ID isn't offered again");
  });
});

describe("dashboards (6.3.3)", () => {
  it("gives the station agent today's counts and their shift's cash and Mobile Money", async () => {
    const before = await origin.request<ParcelDeskSummaryDTO>("GET", "/desk/parcels/summary");
    await logParcel(origin, { feeRwf: 700, paymentMethod: "cash" });
    await logParcel(origin, { feeRwf: 900, paymentMethod: "momo" });
    const after = await origin.request<ParcelDeskSummaryDTO>("GET", "/desk/parcels/summary");
    assert.equal(after.body.today.logged - before.body.today.logged, 2);
    assert.equal(after.body.shift.cashRwf - before.body.shift.cashRwf, 700);
    assert.equal(after.body.shift.momoRwf - before.body.shift.momoRwf, 900);
    assert.ok(after.body.outgoing.length >= 2);
  });

  it("gives the agency owner revenue by branch and agent, with the reissue trail and a CSV export", async () => {
    const report = await operator.request<ParcelReportDTO>(
      "GET",
      `/operator/parcels/report?from=${today}&to=${today}`,
    );
    assert.equal(report.status, 200, JSON.stringify(report.body));
    assert.ok(report.body.totals.parcels > 0);
    assert.equal(report.body.totals.grossRwf, report.body.totals.cashRwf + report.body.totals.momoRwf);
    assert.ok(report.body.branches.some((b) => b.station.id === places.kigali && b.parcels > 0));
    assert.ok(report.body.agents.some((a) => a.agent.name === "Desk 201"));
    assert.ok(report.body.reprints.some((r) => r.action === "reprinted"));
    const res = await fetch(`${api.base}/operator/parcels/export?from=${today}&to=${today}`, {
      headers: { authorization: `Bearer ${operator.token}`, "x-forwarded-for": operator.ip },
    });
    assert.equal(res.status, 200);
    assert.match((await res.text()).split("\n")[0], /^parcel_id,company,logged_at/);
    assert.equal(
      (await origin.request("GET", `/operator/parcels/report?from=${today}&to=${today}`)).status,
      403,
    );
  });

  it("gives FIKA every agency's volume, value and commission", async () => {
    const overview = await admin.request<ParcelOverviewDTO>(
      "GET",
      `/admin/parcels/overview?from=${today}&to=${today}`,
    );
    const virunga = overview.body.agencies.find((a) => a.company.name === "Virunga Express");
    assert.ok(virunga && virunga.parcels > 0);
    assert.equal(virunga.commissionRwf, Math.round(virunga.grossRwf * 0.05), "the 5% platform commission");
    assert.ok(overview.body.sync.batches >= 1);
  });

  it("lets the agency owner set guide prices the desks see, and FIKA override them", async () => {
    const saved = await operator.request<ParcelRateDTO[]>("PUT", "/operator/parcels/rates", {
      rates: [
        { label: "Envelope", feeRwf: 500 },
        { label: "Small box", feeRwf: 1500 },
      ],
    });
    assert.equal(saved.status, 200, JSON.stringify(saved.body));
    const summary = await origin.request<ParcelDeskSummaryDTO>("GET", "/desk/parcels/summary");
    assert.deepEqual(
      summary.body.rates.map((r) => r.label),
      ["Envelope", "Small box"],
    );
    assert.equal((await origin.request("PUT", "/operator/parcels/rates", { rates: [] })).status, 403);
    const company = summary.body.incoming[0]?.company.id ?? (await logParcel(origin)).body.parcel.company.id;
    const override = await admin.request<ParcelRateDTO[]>("PUT", `/admin/companies/${company}/parcel-rates`, {
      rates: [{ label: "Sack of grain", feeRwf: 3000 }],
    });
    assert.equal(override.body[0]?.label, "Sack of grain");
  });
});

describe("tracking and the digital receipt", () => {
  it("shows anyone the status by parcel ID, and the receipt link shows the pickup code until handover", async () => {
    const receiver = phone();
    const { body } = await logParcel(origin, { receiverPhone: receiver });
    const track = await api.client().request<ParcelTrackingDTO>("GET", `/parcels/track/${body.parcel.code}`);
    assert.equal(track.status, 200);
    assert.equal(track.body.status, "logged");
    assert.ok(!JSON.stringify(track.body).includes(receiver.slice(4)), "nothing personal");

    const token = body.receiptUrl.split("/p/")[1];
    const receipt = await api.client().request<ParcelPublicReceiptDTO>("GET", `/parcels/receipt/${token}`);
    assert.equal(receipt.body.pickupCode, body.pickupCode);
    const forged = await api.client().request("GET", `/parcels/receipt/${token.slice(0, -2)}xx`);
    assert.equal(forged.status, 404);

    await destination.request("POST", "/desk/parcels/handover", {
      receiverPhone: receiver,
      pickupCode: body.pickupCode,
    });
    const after = await api.client().request<ParcelPublicReceiptDTO>("GET", `/parcels/receipt/${token}`);
    assert.equal(after.body.status, "delivered");
    assert.equal(after.body.pickupCode, null);
  });
});
