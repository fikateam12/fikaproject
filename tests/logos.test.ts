import "./helpers/env";
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { db } from "../server/db";
import { addDays, kigaliDate, kigaliDateTime } from "../shared/time";
import type { CompanyDetailDTO, CompanyRouteDTO, CompanyTripDTO, TripDTO } from "../shared/types";
import { startTestDatabase } from "./helpers/database";
import { createMasterAdmin, createPlaces, PASSWORD, signIn } from "./helpers/fixtures";
import { startTestServer, type TestClient } from "./helpers/http";

// Bus company logos (SRS 4.1 search shows the operator; SRS 4.4 tickets match the agency's paper
// ticket): uploaded by the master admin, served publicly, carried by trips and bookings.

let stopDatabase: () => Promise<void>;
let api: Awaited<ReturnType<typeof startTestServer>>;
let places: Awaited<ReturnType<typeof createPlaces>>;
let admin: TestClient;
let operator: TestClient;
let companyId: string;
const tomorrow = addDays(kigaliDate(), 1);
/** A 1×1 PNG. */
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  "base64",
);

async function upload(client: TestClient, body: Buffer, type = "image/png") {
  const res = await fetch(`${api.base}/admin/companies/${companyId}/logo`, {
    method: "PUT",
    headers: { authorization: `Bearer ${client.token}`, "content-type": type, "x-forwarded-for": client.ip },
    body: new Uint8Array(body),
  });
  return { status: res.status, body: (await res.json()) as CompanyDetailDTO & { error?: { code: string } } };
}

/** The logo URL is the API path (/api/v1/...); the test server serves it at its base. */
const fetchLogo = (url: string) => fetch(`${api.base}${url.replace(/^\/api\/v1/, "")}`);

before(async () => {
  stopDatabase = await startTestDatabase();
  api = await startTestServer();
  places = await createPlaces();
  await createMasterAdmin("logos-admin@fika.test");
  admin = api.client();
  await signIn(admin, "admin", "logos-admin@fika.test");
  await admin.request("PUT", "/admin/fare-caps", {
    originId: places.kigali,
    destinationId: places.musanze,
    capRwf: 2500,
  });
  companyId = (
    await admin.request<{ id: string }>("POST", "/admin/companies", {
      name: "Stella Express",
      registrationNumber: "RDB-LOGO-1",
      tin: String(100_000_000 + Math.floor(Math.random() * 900_000_000)),
      contactPhone: "0788000900",
      admin: { name: "Ops", email: "ops@stella.test", password: PASSWORD },
    })
  ).body.id;
  operator = api.client();
  await signIn(operator, "staff", "ops@stella.test");
  const route = (
    await operator.request<CompanyRouteDTO>("POST", "/operator/routes", {
      originId: places.kigali,
      destinationId: places.musanze,
      priceRwf: 2000,
      durationMinutes: 120,
    })
  ).body;
  const bus = await operator.request<{ id: string }>("POST", "/operator/buses", {
    plateNumber: "RAG 901 F",
    totalSeats: 29,
  });
  const driver = await operator.request<{ id: string }>("POST", "/operator/drivers", {
    name: "Alain Driver",
    phone: "0788000901",
    licenseNumber: "DL-LOGO-1",
  });
  await operator.request<CompanyTripDTO>("POST", "/operator/trips", {
    routeId: route.id,
    busId: bus.body.id,
    driverId: driver.body.id,
    departureAt: kigaliDateTime(tomorrow, "11:00").toISOString(),
  });
});
after(async () => {
  await api.close();
  await stopDatabase();
});

describe("company logos (SRS 4.1, 4.4)", () => {
  it("are uploaded by the master admin, served publicly and shown with the company's trips", async () => {
    const res = await upload(admin, PNG);
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.match(res.body.logoUrl ?? "", /^\/api\/v1\/companies\/[0-9a-f-]+\/logo\?v=[0-9a-f]{10}$/);

    const image = await fetchLogo(res.body.logoUrl ?? "");
    assert.equal(image.status, 200);
    assert.equal(image.headers.get("content-type"), "image/png");
    assert.match(image.headers.get("cache-control") ?? "", /immutable/);
    assert.deepEqual(Buffer.from(await image.arrayBuffer()), PNG);
    // Kept in the database by default: Vercel functions have no lasting disk.
    const stored = await db().query("select content_type from stored_files where key like 'logos/%'");
    assert.equal(stored.rows[0]?.content_type, "image/png");

    const trips = await api
      .client()
      .request<TripDTO[]>("GET", `/trips/search?from=${places.kigali}&to=${places.musanze}&date=${tomorrow}`);
    assert.equal(trips.body[0].company.logoUrl, res.body.logoUrl);
  });

  it("refuse files that aren't PNG, JPEG or WebP images, or are too large, and other roles", async () => {
    const fake = await upload(admin, Buffer.from("<svg onload=alert(1)>"), "image/png");
    assert.equal(fake.body.error?.code, "LOGO_INVALID");
    const big = await upload(admin, Buffer.concat([PNG, Buffer.alloc(600 * 1024)]));
    assert.equal(big.status, 413);
    assert.equal((await upload(operator, PNG)).status, 403);
  });

  it("can be removed", async () => {
    const before = await admin.request<CompanyDetailDTO>("GET", `/admin/companies/${companyId}`);
    const res = await admin.request<CompanyDetailDTO>("DELETE", `/admin/companies/${companyId}/logo`);
    assert.equal(res.status, 200);
    assert.equal(res.body.logoUrl, null);
    assert.equal((await fetchLogo(before.body.logoUrl ?? "")).status, 404);
  });
});
