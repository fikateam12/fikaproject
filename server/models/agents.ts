import { db, type Queryable } from "../db";

/** A FIKA Field Agent with the bus park where they work. */
export interface AgentRow {
  id: string;
  agent_code: string;
  full_name: string;
  phone_number: string;
  email: string | null;
  password_hash: string;
  is_active: boolean;
  home_station_id: string | null;
  home_station_name: string | null;
  last_login_at: Date | null;
  created_at: Date;
}

const SELECT_AGENT = `select a.id, a.agent_code, a.full_name, a.phone_number, a.email, a.password_hash, a.is_active,
  a.home_station_id, l.name as home_station_name, a.last_login_at, a.created_at
  from field_agents a left join locations l on l.id = a.home_station_id`;

export async function findAgentById(id: string, q: Queryable = db()): Promise<AgentRow | null> {
  return (await q.query<AgentRow>(`${SELECT_AGENT} where a.id = $1`, [id])).rows[0] ?? null;
}

/** By phone number, agent code (FA-00042) or email. */
export async function findAgentByLogin(
  login: { phone?: string; email?: string; code?: string },
  q: Queryable = db(),
) {
  const { rows } = await q.query<AgentRow>(
    `${SELECT_AGENT} where a.phone_number = $1 or lower(a.email) = lower($2) or a.agent_code = upper($3)`,
    [login.phone ?? null, login.email ?? null, login.code ?? null],
  );
  return rows[0] ?? null;
}

export async function findAgents(
  options: { search?: string; stationId?: string; limit: number; offset: number },
  q: Queryable = db(),
): Promise<{ rows: AgentRow[]; total: number }> {
  const where = `($1::text is null or a.full_name ilike '%' || $1 || '%' or a.agent_code ilike '%' || $1 || '%'
    or a.phone_number like '%' || $1 || '%') and ($2::uuid is null or a.home_station_id = $2)`;
  const params = [options.search?.trim() || null, options.stationId ?? null];
  const { rows } = await q.query<AgentRow>(
    `${SELECT_AGENT} where ${where} order by a.agent_code limit $3 offset $4`,
    [...params, options.limit, options.offset],
  );
  const count = await q.query<{ n: number }>(
    `select count(*)::int as n from field_agents a where ${where}`,
    params,
  );
  return { rows, total: count.rows[0].n };
}

export async function insertAgent(
  input: {
    name: string;
    phone: string;
    email: string | null;
    passwordHash: string;
    homeStationId: string | null;
    createdBy: string;
  },
  q: Queryable = db(),
): Promise<string> {
  const { rows } = await q.query<{ id: string }>(
    `insert into field_agents (full_name, phone_number, email, password_hash, home_station_id, created_by)
     values ($1, $2, $3, $4, $5, $6) returning id`,
    [input.name, input.phone, input.email, input.passwordHash, input.homeStationId, input.createdBy],
  );
  return rows[0].id;
}

/** Changes the fields that are given; email or bus park null removes it. */
export async function updateAgent(
  id: string,
  input: {
    name?: string;
    phone?: string;
    email?: string | null;
    homeStationId?: string | null;
    active?: boolean;
  },
  q: Queryable = db(),
): Promise<void> {
  await q.query(
    `update field_agents set
       full_name = coalesce($2, full_name),
       phone_number = coalesce($3, phone_number),
       email = case when $4 then $5 else email end,
       home_station_id = case when $6 then $7::uuid else home_station_id end,
       is_active = coalesce($8, is_active),
       updated_at = now()
     where id = $1`,
    [
      id,
      input.name ?? null,
      input.phone ?? null,
      input.email !== undefined,
      input.email ?? null,
      input.homeStationId !== undefined,
      input.homeStationId ?? null,
      input.active ?? null,
    ],
  );
}

export async function setAgentPassword(id: string, passwordHash: string, q: Queryable = db()): Promise<void> {
  await q.query("update field_agents set password_hash = $2, updated_at = now() where id = $1", [
    id,
    passwordHash,
  ]);
}

export async function touchAgentLogin(id: string, q: Queryable = db()): Promise<void> {
  await q.query("update field_agents set last_login_at = now() where id = $1", [id]);
}
