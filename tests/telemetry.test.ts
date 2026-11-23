import "./helpers/env";
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { db } from "../server/db";
import { flushApiRequests, recordApiRequest } from "../server/services/telemetry";
import type {
  ApiTelemetryDTO,
  AuditEntryDTO,
  AuditVerificationDTO,
  Paginated,
  SmsLogEntryDTO,
  SmsTelemetryDTO,
  UssdTelemetryDTO,
} from "../shared/types";
import { startTestDatabase } from "./helpers/database";
import { createMasterAdmin, PASSWORD, signIn } from "./helpers/fixtures";
import { startTestServer, type TestClient } from "./helpers/http";

// System telemetry and auditing (SRS 2.1): API monitoring, USSD sessions, SMS delivery, and the
// hash-chained audit log with its verification (SRS 8.2).

let stopDatabase: () => Promise<void>;
let api: Awaited<ReturnType<typeof startTestServer>>;
let admin: TestClient;
let operator: TestClient;

before(async () => {
  stopDatabase = await startTestDatabase();
  api = await startTestServer();
  await createMasterAdmin("telemetry-admin@fika.test");
  admin = api.client();
  await signIn(admin, "admin", "telemetry-admin@fika.test");
  await admin.request("POST", "/admin/companies", {
    name: "Alpha Coaches",
    registrationNumber: "RDB-TEL-1",
    tin: String(100_000_000 + Math.floor(Math.random() * 900_000_000)),
    contactPhone: "0788000800",
    admin: { name: "Ops", email: "ops@alpha.test", password: PASSWORD },
  });
  operator = api.client();
  await signIn(operator, "staff", "ops@alpha.test");
});
after(async () => {
  await api.close();
  await stopDatabase();
});

describe("API monitoring", () => {
  it("counts requests per route pattern, with errors and response times", async () => {
    await operator.request("GET", `/bookings/${crypto.randomUUID()}`);
    await operator.request("GET", `/bookings/${crypto.randomUUID()}`);
    await api.client().request("GET", "/no-such-endpoint");
    await api.client().request("GET", "/health");
    recordApiRequest({
      method: "POST",
      path: "/api/v1/bookings",
      status: 503,
      ms: 1200,
      actorType: null,
      actorId: null,
      ip: null,
      requestId: "test-503",
      at: new Date(),
    });
    assert.ok((await flushApiRequests()) >= 4);

    const res = await admin.request<ApiTelemetryDTO>("GET", "/admin/telemetry/api?hours=1");
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.body.bucket, "minute");
    const bookings = res.body.routes.find((r) => r.method === "GET" && r.path === "/api/v1/bookings/:id");
    assert.equal(bookings?.requests, 2);
    assert.equal(bookings?.clientErrors, 2);
    assert.ok(res.body.routes.some((r) => r.path === "(no route)"));
    // Health checks (load balancers) would drown everything else.
    assert.equal(
      res.body.routes.some((r) => r.path.endsWith("/health")),
      false,
    );
    assert.equal(res.body.recentErrors[0].requestId, "test-503");
    assert.ok(res.body.totals.serverErrors >= 1);
    assert.ok(res.body.series.length >= 1);
  });

  it("splits the request log by Kigali month, with the coming months made ahead", async () => {
    const partitionOf = async (requestId: string) =>
      (
        await db().query<{ part: string }>(
          "select tableoid::regclass::text as part from api_request_logs where request_id = $1",
          [requestId],
        )
      ).rows[0]?.part;
    const { rows: parts } = await db().query<{ name: string }>(
      `select c.relname as name from pg_inherits i join pg_class c on c.oid = i.inhrelid
       where i.inhparent = 'api_request_logs'::regclass order by 1`,
    );
    // This month, the next two, and the default that catches anything else.
    assert.equal(parts.length, 4, JSON.stringify(parts));
    assert.ok(parts.some((p) => p.name === "api_request_logs_default"));
    assert.equal((await db().query("select api_request_logs_add_partitions(2) as n")).rows[0].n, 0);

    // 23:30 on 31 March 2031 in Kigali is still March there, though already 21:30 UTC on the 31st:
    // the month is Kigali's. No partition exists that far ahead, so the default partition takes it.
    const at = new Date("2031-03-31T21:30:00Z");
    recordApiRequest({
      method: "GET",
      path: "/api/v1/trips/search",
      status: 200,
      ms: 12,
      actorType: null,
      actorId: null,
      ip: null,
      requestId: "test-2031",
      at,
    });
    await flushApiRequests();
    assert.equal(await partitionOf("test-2031"), "api_request_logs_default");
    // Making that month's partition moves it there.
    assert.equal(
      (await db().query("select api_request_logs_add_partition($1) as made", [at])).rows[0].made,
      true,
    );
    assert.equal(await partitionOf("test-2031"), "api_request_logs_y2031m03");
    const april = await db().query("select api_request_logs_add_partition($1) as made", [
      new Date("2031-03-31T22:30:00Z"),
    ]);
    assert.equal(april.rows[0].made, true);
    assert.equal(await partitionOf("test-2031"), "api_request_logs_y2031m03");
  });
});

describe("USSD and SMS telemetry", () => {
  it("summarizes USSD sessions and their outcomes", async () => {
    const dial = (text: string) =>
      fetch(`${api.base}/ussd?secret=ussd-test-secret`, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          sessionId: "tel-1",
          phoneNumber: "+250788000801",
          serviceCode: "*786*1#",
          text,
        }),
      });
    await dial("");
    await dial("2");
    await dial("2*1");
    const res = await admin.request<UssdTelemetryDTO>("GET", "/admin/telemetry/ussd?hours=24");
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.body.totals.sessions, 1);
    assert.deepEqual(res.body.outcomes, [{ outcome: "no_trips", sessions: 1 }]);
    assert.equal(res.body.recent[0].phone, "+250 788 ••• 801");
    assert.equal(res.body.recent[0].requests, 3);
  });

  it("logs SMS delivery without ever showing the texts", async () => {
    await api.client().request("POST", "/auth/register", {
      name: "Rose Mukeshimana",
      phone: "0788000802",
      password: PASSWORD,
    });
    const stats = await admin.request<SmsTelemetryDTO>("GET", "/admin/telemetry/sms?hours=1");
    assert.equal(stats.status, 200);
    assert.ok(stats.body.byStatus.some((s) => s.status === "sent" && s.messages >= 1));
    assert.equal(stats.body.deliveryRate, 0);
    const log = await admin.request<Paginated<SmsLogEntryDTO>>(
      "GET",
      "/admin/telemetry/sms/messages?status=sent",
    );
    const sms = log.body.items.find((m) => m.phone === "+250 788 ••• 802");
    assert.ok(sms);
    assert.equal(JSON.stringify(log.body).includes("body"), false);
  });
});

describe("audit log (SRS 8.2)", () => {
  it("lists entries with who did what, and filters them", async () => {
    const res = await admin.request<Paginated<AuditEntryDTO>>("GET", "/admin/audit?entityType=company");
    assert.equal(res.status, 200, JSON.stringify(res.body));
    const [entry] = res.body.items;
    assert.equal(entry.actor.type, "admin");
    assert.equal(entry.actor.name, "Fixture Admin");
    assert.match(entry.hash, /^[0-9a-f]{64}$/);
    const none = await admin.request<Paginated<AuditEntryDTO>>(
      "GET",
      "/admin/audit?action=nothing.like.this",
    );
    assert.equal(none.body.total, 0);
  });

  it("keeps telemetry and the audit log to the master admin", async () => {
    assert.equal((await operator.request("GET", "/admin/telemetry/api")).status, 403);
    assert.equal((await operator.request("GET", "/admin/audit")).status, 403);
  });

  it("verifies the hash chain, and finds an entry changed behind the database's back", async () => {
    const intact = await admin.request<AuditVerificationDTO>("GET", "/admin/audit/verify");
    assert.equal(intact.body.ok, true);
    assert.ok(intact.body.checked >= 2);

    const { rows } = await db().query<{ seq: string }>(
      "select seq::text from audit_logs order by seq limit 1 offset 1",
    );
    await db().query("alter table audit_logs disable trigger audit_logs_no_change");
    await db().query("update audit_logs set action = 'tampered' where seq = $1", [rows[0].seq]);
    await db().query("alter table audit_logs enable trigger audit_logs_no_change");
    const broken = await admin.request<AuditVerificationDTO>("GET", "/admin/audit/verify");
    assert.equal(broken.body.ok, false);
    assert.equal(broken.body.brokenAt?.seq, Number(rows[0].seq));
    assert.equal(broken.body.brokenAt?.reason, "hash");
  });
});
