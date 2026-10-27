import { db } from "../../server/db";
import { hashPassword } from "../../server/lib/password";
import type { AuthResponse } from "../../shared/types";
import type { TestClient } from "./http";

// Rows most API tests need: places to travel between and a FIKA master admin.

export const PASSWORD = "correct horse 42";

async function id(sql: string, params: unknown[] = []): Promise<string> {
  return (await db().query<{ id: string }>(sql, params)).rows[0].id;
}

/** Two bus parks and a roadside stop between them. */
export async function createPlaces(): Promise<{ kigali: string; musanze: string; base: string }> {
  const province = await id("insert into provinces (name) values ('Fixture Province') returning id");
  const district = await id(
    "insert into districts (province_id, name) values ($1, 'Fixture District') returning id",
    [province],
  );
  const place = (name: string, terminal: boolean) =>
    id(
      "insert into locations (district_id, name, lat, lng, is_terminal) values ($1, $2, -1.9, 30.0, $3) returning id",
      [district, name, terminal],
    );
  return {
    kigali: await place("Fixture Kigali", true),
    musanze: await place("Fixture Musanze", true),
    base: await place("Fixture Base", false),
  };
}

export async function createMasterAdmin(email: string): Promise<string> {
  return id(
    `insert into admins (full_name, email, password_hash, role_id)
     select 'Fixture Admin', $1, $2, id from admin_roles where name = 'master_admin' returning id`,
    [email, await hashPassword(PASSWORD)],
  );
}

export async function signIn(client: TestClient, account: string, login: string, password = PASSWORD) {
  const res = await client.request<AuthResponse>("POST", "/auth/login", { account, login, password });
  if (res.status !== 200)
    throw new Error(`Sign-in of ${login} failed: ${res.status} ${JSON.stringify(res.body)}`);
  client.token = res.body.accessToken;
  return res.body.account;
}
