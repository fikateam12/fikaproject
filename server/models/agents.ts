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
}

const SELECT_AGENT = `select a.id, a.agent_code, a.full_name, a.phone_number, a.email, a.password_hash, a.is_active,
  a.home_station_id, l.name as home_station_name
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

export async function touchAgentLogin(id: string, q: Queryable = db()): Promise<void> {
  await q.query("update field_agents set last_login_at = now() where id = $1", [id]);
}
