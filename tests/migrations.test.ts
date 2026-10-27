import "./helpers/env";
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { db, transaction } from "../server/db";
import { startTestDatabase } from "./helpers/database";

let stop: () => Promise<void>;
before(async () => {
  stop = await startTestDatabase();
});
after(async () => {
  await stop();
});

const one = async <T>(sql: string, params: unknown[] = []) => (await db().query(sql, params)).rows[0] as T;

describe("migrations", () => {
  it("creates the schema plus the account, session and rate-limit tables", async () => {
    const { n } = await one<{ n: number }>(
      "select count(*)::int as n from information_schema.tables where table_schema = 'public' and table_name = any($1)",
      [
        [
          "users",
          "companies",
          "trips",
          "bookings",
          "company_staff",
          "field_agents",
          "staff_sessions",
          "rate_limits",
        ],
      ],
    );
    assert.equal(n, 8);
  });

  it("lets passengers exist without a web password (USSD, desk and agent registrations)", async () => {
    const user = await one<{ password_hash: string | null; registration_channel: string }>(
      "insert into users (phone_number, registration_channel) values ('+250780000001', 'ussd') returning password_hash, registration_channel",
    );
    assert.equal(user.password_hash, null);
    assert.equal(user.registration_channel, "ussd");
  });

  it("numbers field agents automatically", async () => {
    const a = await one<{ agent_code: string }>(
      "insert into field_agents (full_name, phone_number, password_hash) values ('A', '+250780000002', 'x') returning agent_code",
    );
    const b = await one<{ agent_code: string }>(
      "insert into field_agents (full_name, phone_number, password_hash) values ('B', '+250780000003', 'x') returning agent_code",
    );
    assert.match(a.agent_code, /^FA-\d{5}$/);
    assert.notEqual(a.agent_code, b.agent_code);
  });

  it("gives the master_admin role its SRS permissions", async () => {
    const { permissions } = await one<{ permissions: string[] }>(
      `select array_agg(p.permission order by p.permission) as permissions
       from admin_role_permissions p join admin_roles r on r.id = p.role_id where r.name = 'master_admin'`,
    );
    for (const p of [
      "companies.onboard",
      "rura.manage",
      "commission.manage",
      "agents.manage",
      "boarding.verify",
    ]) {
      assert.ok(permissions.includes(p), `missing ${p}`);
    }
  });

  it("requires a staff session to belong to exactly one staff member or agent", async () => {
    await assert.rejects(
      db().query(
        "insert into staff_sessions (refresh_token, expires_at) values ('t', now() + interval '1 day')",
      ),
      /check constraint/,
    );
  });
});

describe("audit log", () => {
  it("chains every entry to the one before it", async () => {
    for (const action of ["company.approved", "booking.cancelled", "driver.suspended"]) {
      await db().query(
        "insert into audit_logs (actor_type, action, entity_type) values ('system', $1, 'test')",
        [action],
      );
    }
    const { rows } = await db().query<{
      prev_hash: string | null;
      hash: string;
      recomputed: string;
      expected_prev: string | null;
    }>(
      `select prev_hash, hash, audit_log_entry_hash(a, a.prev_hash) as recomputed,
              lag(hash) over (order by seq) as expected_prev
       from audit_logs a order by seq`,
    );
    assert.equal(rows.length, 3);
    assert.equal(rows[0].prev_hash, null);
    for (const r of rows) {
      assert.equal(r.hash, r.recomputed);
      assert.equal(r.prev_hash, r.expected_prev);
    }
  });

  it("refuses updates and deletes", async () => {
    await assert.rejects(db().query("update audit_logs set action = 'tampered'"), /append-only/);
    await assert.rejects(db().query("delete from audit_logs"), /append-only/);
  });
});

describe("transactions", () => {
  it("survive a dropped connection instead of crashing the API, and discard that connection", async () => {
    let first: unknown;
    const result = await transaction(async (client) => {
      first = client;
      // What pg emits when the database connection drops mid-transaction (e.g. ECONNRESET).
      client.emit("error", new Error("read ECONNRESET"));
      return "done";
    });
    assert.equal(result, "done");
    await transaction(async (client) => {
      assert.notEqual(client, first);
    });
  });
});
