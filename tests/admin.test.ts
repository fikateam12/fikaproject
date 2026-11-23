import "./helpers/env";
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { db } from "../server/db";
import type {
  CommissionDTO,
  CompanyDetailDTO,
  FieldAgentDTO,
  IssuedApiKeyDTO,
  Paginated,
  RuraCapDTO,
  StaffMemberDTO,
} from "../shared/types";
import { startTestDatabase } from "./helpers/database";
import { createMasterAdmin, createPlaces, PASSWORD, signIn } from "./helpers/fixtures";
import { startTestServer, type TestClient } from "./helpers/http";

let stopDatabase: () => Promise<void>;
let api: Awaited<ReturnType<typeof startTestServer>>;
let admin: TestClient;
let places: Awaited<ReturnType<typeof createPlaces>>;

before(async () => {
  stopDatabase = await startTestDatabase();
  api = await startTestServer();
  places = await createPlaces();
  await createMasterAdmin("boss@fika.test");
  admin = api.client();
  await signIn(admin, "admin", "boss@fika.test");
});
after(async () => {
  await api.close();
  await stopDatabase();
});

type ErrorBody = { error: { code: string; details?: unknown } };
let companies = 0;

/** Onboards a company with an operator admin who signs in with operatorEmail. */
async function onboard(operatorEmail: string) {
  companies += 1;
  const res = await admin.request<CompanyDetailDTO>("POST", "/admin/companies", {
    name: `Volcano Express ${companies}`,
    registrationNumber: `RDB-${companies}`,
    tin: String(100_000_000 + Math.floor(Math.random() * 900_000_000)),
    contactPhone: "0788 000 100",
    headquartersId: places.kigali,
    admin: { name: "Jean Manager", email: operatorEmail, password: PASSWORD },
  });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  return res.body;
}

async function audits(action: string, entityId: string): Promise<number> {
  const { rows } = await db().query<{ n: number }>(
    "select count(*)::int as n from audit_logs where action = $1 and entity_id = $2",
    [action, entityId],
  );
  return rows[0].n;
}

describe("bus companies", () => {
  it("onboards a company with its first operator admin, who can then sign in", async () => {
    const company = await onboard("manager1@volcano.test");
    assert.equal(company.status, "active");
    assert.equal(company.contactPhone, "+250788000100");
    assert.equal(company.headquarters?.id, places.kigali);
    assert.equal(company.staff.length, 1);
    assert.equal(company.staff[0].role, "operator_admin");

    const operator = await signIn(api.client(), "staff", "manager1@volcano.test");
    assert.equal(operator.company?.id, company.id);
    assert.equal(await audits("company.onboard", company.id), 1);
    assert.equal(await audits("staff.create", company.staff[0].id), 1);
  });

  it("refuses a registration number that is already used", async () => {
    const first = await onboard("manager2@volcano.test");
    const res = await admin.request<ErrorBody>("POST", "/admin/companies", {
      name: "Copycat",
      registrationNumber: first.registrationNumber,
      tin: "111222333",
      contactPhone: "0788000101",
      admin: { name: "Someone", email: "copycat@volcano.test", password: PASSWORD },
    });
    assert.equal(res.status, 409);
    assert.deepEqual(res.body.error.details, { field: "registration_number" });
  });

  it("asks for the agency's TIN, keeps it, and refuses one already used", async () => {
    const agency = {
      name: "Tax Express",
      registrationNumber: "RDB-TIN-1",
      contactPhone: "0788000102",
      admin: { name: "Tax Owner", email: "owner@tax.test", password: PASSWORD },
    };
    const missing = await admin.request<ErrorBody>("POST", "/admin/companies", agency);
    assert.equal(missing.status, 400, "the TIN is required");
    const short = await admin.request<ErrorBody>("POST", "/admin/companies", { ...agency, tin: "12345" });
    assert.equal(short.status, 400, "a TIN has 9 digits");

    const created = await admin.request<CompanyDetailDTO>("POST", "/admin/companies", {
      ...agency,
      tin: "102938475",
    });
    assert.equal(created.status, 201, JSON.stringify(created.body));
    assert.equal(created.body.tin, "102938475");
    const read = await admin.request<CompanyDetailDTO>("GET", `/admin/companies/${created.body.id}`);
    assert.equal(read.body.tin, "102938475");

    const again = await admin.request<ErrorBody>("POST", "/admin/companies", {
      ...agency,
      registrationNumber: "RDB-TIN-2",
      tin: "102938475",
      admin: { ...agency.admin, email: "other@tax.test" },
    });
    assert.equal(again.status, 409);
    assert.deepEqual(again.body.error.details, { field: "tin" });

    const changed = await admin.request<CompanyDetailDTO>("PATCH", `/admin/companies/${created.body.id}`, {
      tin: "564738291",
    });
    assert.equal(changed.status, 200, JSON.stringify(changed.body));
    assert.equal(changed.body.tin, "564738291");
  });

  it("is only open to FIKA admins", async () => {
    await onboard("manager3@volcano.test");
    const operator = api.client();
    await signIn(operator, "staff", "manager3@volcano.test");
    assert.equal((await operator.request("GET", "/admin/companies")).status, 403);
    assert.equal((await api.client().request("GET", "/admin/companies")).status, 401);
  });

  it("lists and searches companies", async () => {
    const res = await admin.request<Paginated<CompanyDetailDTO>>(
      "GET",
      "/admin/companies?q=volcano&pageSize=2",
    );
    assert.equal(res.status, 200);
    assert.equal(res.body.items.length, 2);
    assert.ok(res.body.total >= 3);
  });

  it("signs a suspended company's staff out and lets them back in once reinstated", async () => {
    const company = await onboard("manager4@volcano.test");
    const operator = api.client();
    await signIn(operator, "staff", "manager4@volcano.test");

    const suspended = await admin.request<CompanyDetailDTO>(
      "POST",
      `/admin/companies/${company.id}/suspend`,
      {
        reason: "Licence expired",
      },
    );
    assert.equal(suspended.body.status, "suspended");
    assert.equal(suspended.body.suspensionReason, "Licence expired");
    assert.equal((await operator.request("POST", "/auth/refresh")).status, 401, "sessions ended");
    const login = await api.client().request<ErrorBody>("POST", "/auth/login", {
      account: "staff",
      login: "manager4@volcano.test",
      password: PASSWORD,
    });
    assert.equal(login.body.error.code, "ACCOUNT_SUSPENDED");

    const reinstated = await admin.request<CompanyDetailDTO>(
      "POST",
      `/admin/companies/${company.id}/reinstate`,
    );
    assert.equal(reinstated.body.status, "active");
    await signIn(api.client(), "staff", "manager4@volcano.test");
  });
});

describe("company accounts", () => {
  it("adds a station cashier only at a bus park", async () => {
    const company = await onboard("manager5@volcano.test");
    const cashier = {
      role: "station_agent",
      name: "Grace Cashier",
      phone: "0788200300",
      password: PASSWORD,
    };
    const roadside = await admin.request<ErrorBody>("POST", `/admin/companies/${company.id}/staff`, {
      ...cashier,
      stationId: places.base,
    });
    assert.equal(roadside.status, 400);
    const res = await admin.request<StaffMemberDTO>("POST", `/admin/companies/${company.id}/staff`, {
      ...cashier,
      stationId: places.musanze,
    });
    assert.equal(res.status, 201);
    assert.equal(res.body.station?.id, places.musanze);
    assert.equal(res.body.phone, "+250788200300");
  });

  it("deactivates an account and signs it out", async () => {
    const company = await onboard("manager6@volcano.test");
    const operator = api.client();
    await signIn(operator, "staff", "manager6@volcano.test");
    const res = await admin.request<StaffMemberDTO>("PATCH", `/admin/staff/${company.staff[0].id}`, {
      active: false,
    });
    assert.equal(res.body.active, false);
    assert.equal((await operator.request("POST", "/auth/refresh")).status, 401);
  });

  it("sets a new password chosen by the admin", async () => {
    const company = await onboard("manager7@volcano.test");
    const reset = await admin.request("POST", `/admin/staff/${company.staff[0].id}/password`, {
      password: "temporary pass 1",
    });
    assert.equal(reset.status, 204);
    await signIn(api.client(), "staff", "manager7@volcano.test", "temporary pass 1");
  });

  it("lets anyone signed in change their own password", async () => {
    await onboard("manager8@volcano.test");
    const operator = api.client();
    await signIn(operator, "staff", "manager8@volcano.test");
    const wrong = await operator.request<ErrorBody>("POST", "/auth/password/change", {
      currentPassword: "not it at all",
      newPassword: "a fresh secret 9",
    });
    assert.equal(wrong.body.error.code, "WRONG_PASSWORD");
    const changed = await operator.request("POST", "/auth/password/change", {
      currentPassword: PASSWORD,
      newPassword: "a fresh secret 9",
    });
    assert.equal(changed.status, 200);
    await signIn(api.client(), "staff", "manager8@volcano.test", "a fresh secret 9");
  });
});

describe("field agents", () => {
  it("creates agents with their own code, finds them and deactivates them", async () => {
    const res = await admin.request<FieldAgentDTO>("POST", "/admin/agents", {
      name: "Eric Agent",
      phone: "0788300400",
      homeStationId: places.kigali,
      password: PASSWORD,
    });
    assert.equal(res.status, 201);
    assert.match(res.body.agentCode, /^FA-\d{5}$/);
    assert.equal(res.body.homeStation?.id, places.kigali);

    const found = await admin.request<Paginated<FieldAgentDTO>>(
      "GET",
      `/admin/agents?q=${res.body.agentCode}`,
    );
    assert.equal(found.body.items[0]?.id, res.body.id);

    await signIn(api.client(), "agent", res.body.agentCode);
    await admin.request("PATCH", `/admin/agents/${res.body.id}`, { active: false });
    const login = await api.client().request<ErrorBody>("POST", "/auth/login", {
      account: "agent",
      login: res.body.agentCode,
      password: PASSWORD,
    });
    assert.equal(login.body.error.code, "ACCOUNT_SUSPENDED");
  });
});

describe("RURA fare caps", () => {
  it("keeps one cap per pair of stops, whichever direction it is entered in", async () => {
    const set = await admin.request<RuraCapDTO>("PUT", "/admin/fare-caps", {
      originId: places.kigali,
      destinationId: places.musanze,
      capRwf: 2500,
    });
    assert.equal(set.status, 200, JSON.stringify(set.body));
    assert.equal(set.body.source, "admin");

    const reverse = await admin.request<RuraCapDTO>("PUT", "/admin/fare-caps", {
      originId: places.musanze,
      destinationId: places.kigali,
      capRwf: 2400,
    });
    assert.equal(reverse.body.id, set.body.id);
    assert.equal(reverse.body.capRwf, 2400);

    const list = await admin.request<Paginated<RuraCapDTO>>("GET", "/fare-caps?q=Fixture Musanze");
    assert.equal(list.body.total, 1);
    assert.equal(await audits("fare_cap.update", set.body.id), 1);
  });

  it("lets operator admins read caps but not change them", async () => {
    await onboard("manager9@volcano.test");
    const operator = api.client();
    await signIn(operator, "staff", "manager9@volcano.test");
    assert.equal((await operator.request("GET", "/fare-caps")).status, 200);
    const change = await operator.request("PUT", "/admin/fare-caps", {
      originId: places.kigali,
      destinationId: places.base,
      capRwf: 100,
    });
    assert.equal(change.status, 403);
  });
});

describe("platform settings", () => {
  it("switches the commission between a percentage and a flat fee per ticket", async () => {
    const percent = await admin.request<CommissionDTO>("PUT", "/admin/settings/commission", {
      model: "percent",
      value: 7.5,
    });
    assert.deepEqual(percent.body, { model: "percent", value: 7.5 });
    const flat = await admin.request<CommissionDTO>("PUT", "/admin/settings/commission", {
      model: "flat",
      value: 150,
    });
    assert.deepEqual(flat.body, { model: "flat", value: 150 });
    assert.deepEqual((await admin.request("GET", "/admin/settings/commission")).body, {
      model: "flat",
      value: 150,
    });
  });

  it("issues a company API key once and keeps only its hash", async () => {
    const company = await onboard("manager10@volcano.test");
    const issued = await admin.request<IssuedApiKeyDTO>("POST", `/admin/companies/${company.id}/api-keys`, {
      name: "Ticket office system",
    });
    assert.equal(issued.status, 201);
    assert.ok(issued.body.key.startsWith(issued.body.prefix));
    const stored = await db().query("select 1 from company_api_keys where key_hash like $1", [
      `%${issued.body.key}%`,
    ]);
    assert.equal(stored.rowCount, 0, "the key itself is not stored");

    const revoked = await admin.request<IssuedApiKeyDTO>("DELETE", `/admin/api-keys/${issued.body.id}`);
    assert.ok(revoked.body.revokedAt);
    const list = await admin.request<IssuedApiKeyDTO[]>("GET", `/admin/companies/${company.id}/api-keys`);
    assert.equal(list.body.length, 1);
    assert.equal(list.body[0].key, undefined);
  });
});
