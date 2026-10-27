import type { PoolClient } from "pg";
import { closeDatabase, connectDatabase, transaction } from "../db";
import { errorFields, logger } from "../lib/logger";
import { hashPassword } from "../lib/password";

// SRS 9.1 test accounts: a Master System Admin, a test bus company with its Transport Operator
// Admin and a Station Desk Cashier at Nyabugogo, and a FIKA Field Agent. They share the password in
// SEED_TEST_PASSWORD. Remove them (and everything they own) before real passengers use the system:
//   npm run db:seed:test     adds the accounts, or resets their password to SEED_TEST_PASSWORD
//   npm run db:unseed:test   deletes them again

const TEST_COMPANY = {
  name: "FIKA Test Express",
  registrationNumber: "TEST-FIKA-0001",
  phone: "+250780000100",
};
const TEST_ACCOUNTS = {
  masterAdmin: { name: "Test Master Admin", email: "admin@fika.test" },
  operatorAdmin: { name: "Test Operator Admin", email: "operator@fika.test" },
  stationCashier: { name: "Test Station Cashier", email: "cashier@fika.test", phone: "+250780000102" },
  fieldAgent: { name: "Test Field Agent", email: "agent@fika.test", phone: "+250780000103" },
};
const TEST_EMAILS = Object.values(TEST_ACCOUNTS).map((account) => account.email);
const TEST_BUS_PARK = "Kigali (Nyabugogo)";

const count = (result: { rowCount: number | null }) => result.rowCount ?? 0;

async function ids(client: PoolClient, sql: string, values: unknown[]): Promise<string[]> {
  return (await client.query<{ id: string }>(sql, values)).rows.map((row) => row.id);
}

async function addTestAccounts(client: PoolClient, password: string): Promise<Record<string, number>> {
  const a = TEST_ACCOUNTS;
  const passwordHash = await hashPassword(password);
  const [busParkId] = await ids(client, "select id from locations where name = $1", [TEST_BUS_PARK]);
  if (!busParkId) throw new Error(`Run npm run db:seed first: the ${TEST_BUS_PARK} bus park is missing`);

  const admins = await client.query(
    `insert into admins (full_name, email, password_hash, role_id)
     select $1, $2, $3, id from admin_roles where name = 'master_admin'
     on conflict (email) do update set password_hash = excluded.password_hash`,
    [a.masterAdmin.name, a.masterAdmin.email, passwordHash],
  );
  const companies = await client.query(
    `insert into companies (name, registration_number, contact_phone, contact_email, headquarters_id, is_approved, approved_at)
     values ($1, $2, $3, $4, $5, true, now())
     on conflict (registration_number) do nothing`,
    [
      TEST_COMPANY.name,
      TEST_COMPANY.registrationNumber,
      TEST_COMPANY.phone,
      a.operatorAdmin.email,
      busParkId,
    ],
  );
  const [companyId] = await ids(client, "select id from companies where registration_number = $1", [
    TEST_COMPANY.registrationNumber,
  ]);
  const operatorAdmin = await client.query(
    `insert into company_staff (company_id, role, full_name, email, password_hash)
     values ($1, 'operator_admin', $2, $3, $4)
     on conflict (email) do update set password_hash = excluded.password_hash, updated_at = now()`,
    [companyId, a.operatorAdmin.name, a.operatorAdmin.email, passwordHash],
  );
  const cashier = await client.query(
    `insert into company_staff (company_id, role, full_name, email, phone_number, password_hash, station_id)
     values ($1, 'station_agent', $2, $3, $4, $5, $6)
     on conflict (email) do update set password_hash = excluded.password_hash, updated_at = now()`,
    [
      companyId,
      a.stationCashier.name,
      a.stationCashier.email,
      a.stationCashier.phone,
      passwordHash,
      busParkId,
    ],
  );
  const agents = await client.query(
    `insert into field_agents (full_name, email, phone_number, password_hash, home_station_id)
     values ($1, $2, $3, $4, $5)
     on conflict (email) do update set password_hash = excluded.password_hash, updated_at = now()`,
    [a.fieldAgent.name, a.fieldAgent.email, a.fieldAgent.phone, passwordHash, busParkId],
  );
  return {
    admins: count(admins),
    companies: count(companies),
    staff: count(operatorAdmin) + count(cashier),
    agents: count(agents),
  };
}

/** Deletes the test accounts, their sessions and the test company. The audit log keeps their history. */
async function removeTestAccounts(client: PoolClient): Promise<Record<string, number>> {
  const companyIds = await ids(client, "select id from companies where registration_number = $1", [
    TEST_COMPANY.registrationNumber,
  ]);
  const staffIds = await ids(client, "select id from company_staff where company_id = any($1)", [companyIds]);
  const agentIds = await ids(client, "select id from field_agents where email = any($1)", [TEST_EMAILS]);
  const adminIds = await ids(client, "select id from admins where email = any($1)", [TEST_EMAILS]);

  await client.query("delete from staff_sessions where staff_id = any($1) or agent_id = any($2)", [
    staffIds,
    agentIds,
  ]);
  await client.query("delete from admin_sessions where admin_id = any($1)", [adminIds]);
  // Passengers the test agent registered stay; they only lose the link to the agent.
  await client.query(
    "update users set registered_by_agent_id = null where registered_by_agent_id = any($1)",
    [agentIds],
  );
  return {
    staff: count(await client.query("delete from company_staff where id = any($1)", [staffIds])),
    agents: count(await client.query("delete from field_agents where id = any($1)", [agentIds])),
    admins: count(await client.query("delete from admins where id = any($1)", [adminIds])),
    companies: count(await client.query("delete from companies where id = any($1)", [companyIds])),
  };
}

async function main() {
  const command = process.argv[2];
  if (command !== "add" && command !== "remove") throw new Error("Usage: test-accounts.ts add|remove");
  const password = process.env.SEED_TEST_PASSWORD ?? "";
  if (command === "add" && password.length < 12) {
    throw new Error("Set SEED_TEST_PASSWORD in .env (at least 12 characters) for the test accounts");
  }
  if (!(await connectDatabase())) throw new Error("Set DATABASE_URL in .env first");
  try {
    const changed = await transaction((client) =>
      command === "add" ? addTestAccounts(client, password) : removeTestAccounts(client),
    );
    const done = command === "add" ? "Test accounts added or updated (rows)" : "Test accounts removed (rows)";
    logger.info(done, changed);
  } finally {
    await closeDatabase();
  }
}

main().catch((err) => {
  logger.error("Test accounts failed", errorFields(err));
  process.exit(1);
});
