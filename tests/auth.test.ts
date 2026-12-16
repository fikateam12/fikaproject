import "./helpers/env";
import assert from "node:assert/strict";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, describe, it } from "node:test";
import express from "express";
import { db } from "../server/db";
import { consoleOutbox } from "../server/integrations/messaging";
import { hashPassword } from "../server/lib/password";
import { authenticate, errorHandler, requireScope } from "../server/middleware";
import { ROLE_SCOPES } from "../shared/permissions";
import type { AuthResponse, CodeSentResponse } from "../shared/types";
import { startTestDatabase } from "./helpers/database";
import { lastSmsCode, startTestServer, type TestClient } from "./helpers/http";

let stopDatabase: () => Promise<void>;
let api: Awaited<ReturnType<typeof startTestServer>>;

before(async () => {
  stopDatabase = await startTestDatabase();
  api = await startTestServer();
});
after(async () => {
  await api.close();
  await stopDatabase();
});

const PASSWORD = "correct horse 42";
type ErrorBody = { error: { code: string; details?: Record<string, unknown> } };

let numbers = 0;
/** A new MTN number for each use, e.g. +250789000001. */
function newPhone(): string {
  numbers += 1;
  return `+25078${9_000_000 + numbers}`;
}

/** "0789000001": how people usually type their number. */
const local = (phone: string) => `0${phone.slice(4)}`;

async function register(client: TestClient, phone: string, extra: Record<string, unknown> = {}) {
  const res = await client.request<CodeSentResponse>("POST", "/auth/register", {
    name: "Aline Uwase",
    phone: local(phone),
    password: PASSWORD,
    ...extra,
  });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  return res;
}

/** Registers and confirms a passenger; the client is then signed in. */
async function signUp(client: TestClient, phone = newPhone()) {
  await register(client, phone);
  const res = await client.request<AuthResponse>("POST", "/auth/verify", { phone, code: lastSmsCode(phone) });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  client.token = res.body.accessToken;
  return { phone, account: res.body.account };
}

async function login(client: TestClient, account: string, loginId: string, password = PASSWORD) {
  const res = await client.request<AuthResponse & ErrorBody>("POST", "/auth/login", {
    account,
    login: loginId,
    password,
  });
  if (res.status === 200) client.token = res.body.accessToken;
  return res;
}

async function one<T>(sql: string, params: unknown[] = []): Promise<T> {
  return (await db().query(sql, params)).rows[0] as T;
}

// ── Staff fixtures: a bus company with a bus park, its two kinds of staff, a field agent, an admin ──

const staff = {
  companyId: "",
  stationId: "",
  operatorEmail: "manager@volcano.test",
  cashierPhone: "+250788100200",
  agentCode: "",
  agentPhone: "+250788100300",
  adminEmail: "admin@fika.test",
};

async function createStaffAccounts(): Promise<void> {
  const passwordHash = await hashPassword(PASSWORD);
  const { id: provinceId } = await one<{ id: string }>(
    "insert into provinces (name) values ('Test Province') returning id",
  );
  const { id: districtId } = await one<{ id: string }>(
    "insert into districts (province_id, name) values ($1, 'Test District') returning id",
    [provinceId],
  );
  staff.stationId = (
    await one<{ id: string }>(
      "insert into locations (district_id, name, lat, lng, is_terminal) values ($1, 'Test Bus Park', -1.94, 30.06, true) returning id",
      [districtId],
    )
  ).id;
  staff.companyId = (
    await one<{ id: string }>(
      "insert into companies (name, registration_number, contact_phone, is_approved) values ('Volcano Test', 'RDB-TEST-1', '+250788100100', true) returning id",
    )
  ).id;
  await db().query(
    `insert into company_staff (company_id, role, full_name, email, password_hash)
     values ($1, 'operator_admin', 'Jean Manager', $2, $3)`,
    [staff.companyId, staff.operatorEmail, passwordHash],
  );
  await db().query(
    `insert into company_staff (company_id, role, full_name, phone_number, password_hash, station_id)
     values ($1, 'station_agent', 'Grace Cashier', $2, $3, $4)`,
    [staff.companyId, staff.cashierPhone, passwordHash, staff.stationId],
  );
  staff.agentCode = (
    await one<{ agent_code: string }>(
      `insert into field_agents (full_name, phone_number, password_hash, home_station_id)
       values ('Eric Agent', $1, $2, $3) returning agent_code`,
      [staff.agentPhone, passwordHash, staff.stationId],
    )
  ).agent_code;
  await db().query(
    `insert into admins (full_name, email, password_hash, role_id)
     select 'Fika Admin', $1, $2, id from admin_roles where name = 'master_admin'`,
    [staff.adminEmail, passwordHash],
  );
}

describe("passenger registration", () => {
  it("texts a code to the number and signs the passenger in once it is confirmed", async () => {
    const client = api.client();
    const phone = newPhone();
    const sent = await register(client, phone);
    assert.deepEqual(sent.body, {
      destination: `+250 ${phone.slice(4, 7)} ••• ${phone.slice(10)}`,
      expiresIn: 600,
      resendIn: 60,
    });

    const res = await client.request<AuthResponse>("POST", "/auth/verify", {
      phone,
      code: lastSmsCode(phone),
    });
    assert.equal(res.status, 200);
    assert.equal(res.body.account.role, "passenger");
    assert.equal(res.body.account.phone, phone);
    assert.equal(res.body.account.verified, true);
    assert.deepEqual(res.body.account.scopes, ROLE_SCOPES.passenger);
    assert.ok(client.cookies.get("fika_rt"), "refresh cookie set");
    assert.match(res.headers.get("set-cookie") ?? "", /HttpOnly/i);

    client.token = res.body.accessToken;
    const me = await client.request<AuthResponse["account"]>("GET", "/me");
    assert.equal(me.status, 200);
    assert.equal(me.body.id, res.body.account.id);
    assert.equal(me.body.name, "Aline Uwase");
  });

  it("refuses a number that already has a confirmed account", async () => {
    const { phone } = await signUp(api.client());
    const res = await api.client().request<ErrorBody>("POST", "/auth/register", {
      name: "Someone Else",
      phone,
      password: PASSWORD,
    });
    assert.equal(res.status, 409);
    assert.equal(res.body.error.code, "PHONE_REGISTERED");
  });

  it("completes an account opened at a station desk and keeps where it came from", async () => {
    const phone = newPhone();
    await db().query("insert into users (phone_number, registration_channel) values ($1, 'desk')", [phone]);
    await signUp(api.client(), phone);
    const user = await one<{ full_name: string; registration_channel: string; is_verified: boolean }>(
      "select full_name, registration_channel, is_verified from users where phone_number = $1",
      [phone],
    );
    assert.deepEqual(user, { full_name: "Aline Uwase", registration_channel: "desk", is_verified: true });
  });

  it("allows five tries per code", async () => {
    const client = api.client();
    const phone = newPhone();
    await register(client, phone);
    const code = lastSmsCode(phone);
    const wrong = code === "000000" ? "111111" : "000000";
    for (let left = 4; left >= 1; left--) {
      const res = await client.request<ErrorBody>("POST", "/auth/verify", { phone, code: wrong });
      assert.equal(res.status, 400);
      assert.equal(res.body.error.code, "OTP_INVALID");
      assert.equal(res.body.error.details?.attemptsLeft, left);
    }
    const fifth = await client.request<ErrorBody>("POST", "/auth/verify", { phone, code: wrong });
    assert.equal(fifth.status, 429);
    assert.equal(fifth.body.error.code, "OTP_TOO_MANY_ATTEMPTS");
    const right = await client.request<ErrorBody>("POST", "/auth/verify", { phone, code });
    assert.equal(right.status, 429, "even the right code is refused once the tries are used up");
  });

  it("waits a minute before texting another code", async () => {
    const client = api.client();
    const phone = newPhone();
    await register(client, phone);
    const res = await client.request<ErrorBody>("POST", "/auth/register/resend", { phone });
    assert.equal(res.status, 429);
    assert.equal(res.body.error.code, "RATE_LIMITED");
    assert.ok(Number(res.body.error.details?.retryAfter) > 0);
  });

  it("sends a double-submitted registration on to the code it already texted", async () => {
    const client = api.client();
    const phone = newPhone();
    await register(client, phone);
    const code = lastSmsCode(phone);
    const again = await register(client, phone);
    assert.ok(again.body.resendIn > 0 && again.body.resendIn <= 60);
    const res = await client.request<AuthResponse>("POST", "/auth/verify", { phone, code });
    assert.equal(res.status, 200, "the first code still works");
  });

  it("only accepts Rwandan mobile numbers and passwords of 8 characters or more", async () => {
    const client = api.client();
    const badPhone = await client.request<ErrorBody>("POST", "/auth/register", {
      name: "Aline",
      phone: "12345",
      password: PASSWORD,
    });
    assert.equal(badPhone.status, 400);
    const shortPassword = await client.request<ErrorBody>("POST", "/auth/register", {
      name: "Aline",
      phone: newPhone(),
      password: "short",
    });
    assert.equal(shortPassword.status, 400);
  });

  it("says which field is wrong and why, in the person's language", async () => {
    const client = api.client();
    const res = await client.request<ErrorBody & { error: { message: string } }>(
      "POST",
      "/auth/register",
      { name: "Aline", phone: newPhone(), password: "short" },
      { "x-fika-locale": "en" },
    );
    assert.equal(res.status, 400);
    assert.equal(res.body.error.message, "Password: Use at least 8 characters.");
    const [issue] = res.body.error.details as unknown as Record<string, unknown>[];
    assert.equal(issue.path, "password");
    assert.equal(issue.code, "too_small");
    assert.equal(issue.minimum, 8);
    const missing = await client.request<ErrorBody & { error: { message: string } }>(
      "POST",
      "/auth/register",
      { phone: newPhone(), password: PASSWORD },
      { "x-fika-locale": "fr" },
    );
    assert.equal(missing.body.error.message, "Nom complet : Remplissez ce champ.");
  });

  it("never says whether an email address already has an account, and leaves a taken one off", async () => {
    const email = `taken-${Date.now()}@example.test`;
    await register(api.client(), newPhone(), { email });
    const phone = newPhone();
    // The same answer as any sign-up: nobody can learn from the form who has a FIKA account.
    await register(api.client(), phone, { email: email.toUpperCase() });
    const { rows } = await db().query<{ email: string | null }>(
      "select email from users where phone_number = $1",
      [phone],
    );
    assert.equal(rows[0].email, null, "the address stays with the account that has it");
  });
});

describe("sign-in", () => {
  before(createStaffAccounts);

  it("signs passengers in with their phone number in any spelling, or their email", async () => {
    const client = api.client();
    const phone = newPhone();
    await register(client, phone, { email: "Aline.Uwase@Example.test" });
    await client.request("POST", "/auth/verify", { phone, code: lastSmsCode(phone) });

    const spaced = `+250 ${phone.slice(4, 7)} ${phone.slice(7, 10)} ${phone.slice(10)}`;
    for (const id of [phone, local(phone), spaced, "ALINE.UWASE@example.test"]) {
      const res = await login(api.client(), "user", id);
      assert.equal(res.status, 200, `login with ${id}`);
      assert.equal(res.body.account.phone, phone);
    }
  });

  it("gives the same answer for a wrong password and an unknown account", async () => {
    const { phone } = await signUp(api.client());
    for (const [id, password] of [
      [phone, "wrong password"],
      [newPhone(), PASSWORD],
      ["not a phone number", PASSWORD],
    ]) {
      const res = await login(api.client(), "user", id, password);
      assert.equal(res.status, 401);
      assert.equal(res.body.error.code, "INVALID_CREDENTIALS");
    }
  });

  it("sends unconfirmed passengers back to confirm their number", async () => {
    const client = api.client();
    const phone = newPhone();
    await register(client, phone);
    const res = await login(client, "user", phone);
    assert.equal(res.status, 403);
    assert.equal(res.body.error.code, "PHONE_NOT_VERIFIED");
    assert.equal(res.body.error.details?.phone, phone);
  });

  it("signs in each kind of staff account with its role, scopes, company and bus park", async () => {
    const operator = await login(api.client(), "staff", staff.operatorEmail.toUpperCase());
    assert.equal(operator.status, 200);
    assert.equal(operator.body.account.role, "operator_admin");
    assert.deepEqual(operator.body.account.scopes, ROLE_SCOPES.operator_admin);
    assert.deepEqual(operator.body.account.company, {
      id: staff.companyId,
      name: "Volcano Test",
      approved: true,
    });

    const cashier = await login(api.client(), "staff", local(staff.cashierPhone));
    assert.equal(cashier.status, 200);
    assert.equal(cashier.body.account.role, "station_agent");
    assert.deepEqual(cashier.body.account.scopes, ROLE_SCOPES.station_agent);
    assert.equal(cashier.body.account.station?.id, staff.stationId);

    const shortCode = `fa-${Number(staff.agentCode.slice(3))}`;
    const agent = await login(api.client(), "agent", shortCode);
    assert.equal(agent.status, 200, `agent code ${shortCode}`);
    assert.equal(agent.body.account.role, "field_agent");
    assert.equal(agent.body.account.agentCode, staff.agentCode);
    assert.deepEqual(agent.body.account.scopes, ROLE_SCOPES.field_agent);

    const admin = await login(api.client(), "admin", staff.adminEmail);
    assert.equal(admin.status, 200);
    assert.equal(admin.body.account.role, "master_admin");
    assert.ok(admin.body.account.scopes.includes("companies.onboard"));
    assert.ok(!admin.body.account.scopes.includes("tickets.cash"), "admins don't sell tickets (SRS 2.2)");

    const { n } = await one<{ n: number }>(
      "select count(*)::int as n from audit_logs where action = 'auth.login'",
    );
    assert.equal(n, 4, "staff sign-ins are audited");
  });

  it("keeps staff and passenger accounts apart", async () => {
    const res = await login(api.client(), "user", staff.cashierPhone);
    assert.equal(res.status, 401);
    const { phone } = await signUp(api.client());
    const passenger = await login(api.client(), "team", phone);
    assert.equal(passenger.status, 401, "passengers don't sign in on the staff page");
  });

  it("signs staff in on one form without asking which kind of account they have", async () => {
    for (const [id, role] of [
      [staff.operatorEmail, "operator_admin"],
      [local(staff.cashierPhone), "station_agent"],
      [staff.agentCode.toLowerCase(), "field_agent"],
    ]) {
      const res = await login(api.client(), "team", id);
      assert.equal(res.status, 200, `team sign-in with ${id}`);
      assert.equal(res.body.account.role, role);
    }
    const wrong = await login(api.client(), "team", staff.operatorEmail, "wrong password");
    assert.equal(wrong.status, 401);
    assert.equal(wrong.body.error.code, "INVALID_CREDENTIALS");
  });

  it("signs FIKA admins in on their own page only", async () => {
    const onStaffPage = await login(api.client(), "team", staff.adminEmail);
    assert.equal(onStaffPage.status, 401, "the staff page doesn't take admin accounts");
    assert.equal(onStaffPage.body.error.code, "INVALID_CREDENTIALS");
    const onAdminPage = await login(api.client(), "admin", staff.adminEmail);
    assert.equal(onAdminPage.status, 200);
    assert.equal(onAdminPage.body.account.role, "master_admin");
    const staffOnAdminPage = await login(api.client(), "admin", staff.operatorEmail);
    assert.equal(staffOnAdminPage.status, 401, "the admin page doesn't take staff accounts");
  });

  it("refuses staff of a suspended bus company", async () => {
    await db().query("update companies set is_suspended = true where id = $1", [staff.companyId]);
    try {
      const res = await login(api.client(), "staff", staff.operatorEmail);
      assert.equal(res.status, 403);
      assert.equal(res.body.error.code, "ACCOUNT_SUSPENDED");
    } finally {
      await db().query("update companies set is_suspended = false where id = $1", [staff.companyId]);
    }
  });
});

describe("sessions", () => {
  it("switches one device from account to account without mixing them", async () => {
    // One browser: a passenger, then the operator admin, the cashier, the field agent, the admin.
    const device = api.client();
    await signUp(device);
    const accounts: [string, string, string][] = [
      ["team", staff.operatorEmail, "operator_admin"],
      ["team", local(staff.cashierPhone), "station_agent"],
      ["team", staff.agentCode, "field_agent"],
      ["admin", staff.adminEmail, "master_admin"],
    ];
    for (const [account, id, role] of accounts) {
      const before = device.cookies.get("fika_rt") as string;
      const res = await login(device, account, id);
      assert.equal(res.status, 200, `${id}: ${JSON.stringify(res.body)}`);
      assert.equal(res.body.account.role, role);
      // The device's session is now this account's, and the one before it is closed.
      const me = await device.request<AuthResponse>("POST", "/auth/refresh");
      assert.equal(me.status, 200);
      assert.equal(me.body.account.role, role, `after signing in as ${id}, the device is ${role}`);
      const old = api.client();
      old.cookies.set("fika_rt", before);
      assert.equal(
        (await old.request("POST", "/auth/refresh")).status,
        401,
        "the previous session is closed",
      );
    }
  });

  it("keeps the previous session when the new credentials are wrong", async () => {
    const device = api.client();
    await signUp(device);
    const wrong = await login(device, "team", staff.operatorEmail, "not the password");
    assert.equal(wrong.status, 401);
    const me = await device.request<AuthResponse>("POST", "/auth/refresh");
    assert.equal(me.status, 200);
    assert.equal(me.body.account.role, "passenger");
  });

  it("replaces the refresh token on every use", async () => {
    const client = api.client();
    await signUp(client);
    const first = client.cookies.get("fika_rt");
    const res = await client.request<AuthResponse>("POST", "/auth/refresh");
    assert.equal(res.status, 200);
    assert.ok(res.body.accessToken);
    assert.notEqual(client.cookies.get("fika_rt"), first);
    assert.equal((await client.request("POST", "/auth/refresh")).status, 200);
  });

  it("lets a second tab refresh with the same token at the same moment without signing out", async () => {
    const client = api.client();
    await signUp(client);
    const shared = client.cookies.get("fika_rt") as string;
    assert.equal((await client.request("POST", "/auth/refresh")).status, 200);
    const fresh = client.cookies.get("fika_rt");

    client.cookies.set("fika_rt", shared);
    const late = await client.request<ErrorBody>("POST", "/auth/refresh");
    assert.equal(late.status, 409, "the slower tab is told to retry with the new cookie");
    assert.equal(late.body.error.code, "SESSION_REPLACED");
    client.cookies.set("fika_rt", fresh as string);
    assert.equal((await client.request("POST", "/auth/refresh")).status, 200, "the new session survives");
  });

  it("ends every session of the account when a replaced refresh token comes back later", async () => {
    const client = api.client();
    const { account } = await signUp(client);
    const stolen = client.cookies.get("fika_rt") as string;
    assert.equal((await client.request("POST", "/auth/refresh")).status, 200);
    await db().query(
      "update user_sessions set replaced_at = replaced_at - interval '5 minutes' where user_id = $1 and replaced_at is not null",
      [account.id],
    );

    const thief = api.client();
    thief.cookies.set("fika_rt", stolen);
    assert.equal((await thief.request("POST", "/auth/refresh")).status, 401);
    const reuses = () =>
      one<{ n: number }>(
        "select count(*)::int as n from audit_logs where action = 'auth.refresh_token_reused' and entity_id = $1",
        [account.id],
      );
    assert.equal((await reuses()).n, 1);
    assert.equal((await client.request("POST", "/auth/refresh")).status, 401, "the owner must sign in again");
    assert.equal((await reuses()).n, 1, "a token ended by the sign-out of all sessions is only refused");
  });

  it("signs out", async () => {
    const client = api.client();
    await signUp(client);
    const cookie = client.cookies.get("fika_rt") as string;
    const res = await client.request("POST", "/auth/logout");
    assert.equal(res.status, 204);
    assert.equal(client.cookies.get("fika_rt"), undefined);
    client.cookies.set("fika_rt", cookie);
    assert.equal((await client.request("POST", "/auth/refresh")).status, 401);
  });

  it("lets passengers change their name and language", async () => {
    const client = api.client();
    await signUp(client);
    const res = await client.request<AuthResponse["account"]>("PATCH", "/me", {
      name: "Aline U.",
      language: "fr",
    });
    assert.equal(res.status, 200);
    assert.equal(res.body.name, "Aline U.");
    assert.equal(res.body.language, "fr");
  });
});

describe("forgotten passwords", () => {
  it("answers the same whether or not the number has an account", async () => {
    const phone = newPhone();
    const res = await api
      .client()
      .request<CodeSentResponse>("POST", "/auth/password/forgot", { phone: local(phone) });
    assert.equal(res.status, 200);
    assert.equal(res.body.expiresIn, 600);
    assert.ok(!consoleOutbox.some((m) => m.to === phone), "no SMS for a number without an account");
  });

  it("sets a new password with a texted code and ends the other sessions", async () => {
    const owner = api.client();
    const { phone } = await signUp(owner);

    const helper = api.client();
    assert.equal((await helper.request("POST", "/auth/password/forgot", { phone })).status, 200);
    const reset = await helper.request<AuthResponse>("POST", "/auth/password/reset", {
      phone,
      code: lastSmsCode(phone),
      password: "a brand new secret",
    });
    assert.equal(reset.status, 200);
    assert.equal(reset.body.account.phone, phone);

    assert.equal((await owner.request("POST", "/auth/refresh")).status, 401, "old sessions end");
    assert.equal((await login(api.client(), "user", phone)).status, 401, "old password no longer works");
    assert.equal((await login(api.client(), "user", phone, "a brand new secret")).status, 200);
  });
});

describe("permissions", () => {
  it("checks the role scopes signed into the access token on each request", async () => {
    const app = express();
    app.use(authenticate);
    app.get("/fleet", requireScope("fleet.manage"), (_req, res) => {
      res.json({ ok: true });
    });
    app.use(errorHandler);
    const server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/fleet`;
    const get = (token?: string) =>
      fetch(url, { headers: token ? { authorization: `Bearer ${token}` } : {} }).then((r) => r.status);

    try {
      const passenger = api.client();
      await signUp(passenger);
      const operator = api.client();
      assert.equal((await login(operator, "staff", staff.operatorEmail)).status, 200);

      assert.equal(await get(), 401);
      assert.equal(await get(passenger.token as string), 403);
      assert.equal(await get(operator.token as string), 200);
      const [header, payload, signature] = (operator.token as string).split(".");
      const forged = `${header}.${payload}.${signature.slice(0, -2)}xx`;
      assert.equal(await get(forged), 401);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});

describe("rate limits", () => {
  it("allows 10 attempts a minute from one IP address", async () => {
    const client = api.client();
    const statuses: number[] = [];
    for (let i = 0; i < 25; i++) statuses.push((await client.request("POST", "/auth/login", {})).status);
    assert.equal(statuses[0], 400);
    assert.ok(statuses.includes(429), statuses.join(","));
    assert.ok(statuses.filter((s) => s === 400).length <= 20);
  });

  it("allows 10 attempts a minute for one phone number, whatever the IP address", async () => {
    const phone = newPhone();
    const statuses: number[] = [];
    for (let i = 0; i < 25; i++) {
      statuses.push((await api.client().request("POST", "/auth/password/forgot", { phone })).status);
    }
    assert.ok(statuses.includes(429), statuses.join(","));
  });
});
