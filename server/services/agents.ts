import { DEFAULT_LOCALE, type Locale } from "../../shared/constants";
import type { FieldAgentDTO, Paginated } from "../../shared/types";
import { type Queryable, transaction } from "../db";
import { slugify } from "../lib/crypto";
import { invalidField, notFound } from "../lib/errors";
import { paginated } from "../lib/pagination";
import { hashPassword } from "../lib/password";
import {
  type AgentRow,
  findAgentById,
  findAgents,
  insertAgent,
  setAgentPassword,
  updateAgent,
} from "../models/agents";
import { insertAuditLog } from "../models/audit";
import { findLocationById } from "../models/locations";
import { revokeAccountSessions } from "../models/sessions";
import { emailAccountDetails } from "./account-emails";
import type { AccessClaims } from "./tokens";

// FIKA Field Agents (SRS 2.1): the Master System Admin creates their accounts, assigns their bus
// park and activates or deactivates them. Each agent gets a public code (FA-00042) that is attached
// to the bookings and registrations they make.

export function agentDTO(row: AgentRow): FieldAgentDTO {
  return {
    id: row.id,
    agentCode: row.agent_code,
    name: row.full_name,
    phone: row.phone_number,
    email: row.email,
    homeStation:
      row.home_station_id && row.home_station_name
        ? { id: row.home_station_id, slug: slugify(row.home_station_name), name: row.home_station_name }
        : null,
    active: row.is_active,
    lastLoginAt: row.last_login_at?.toISOString() ?? null,
    createdAt: row.created_at.toISOString(),
  };
}

async function assertBusPark(stationId: string | null | undefined, q: Queryable): Promise<void> {
  if (!stationId) return;
  const station = await findLocationById(stationId, q);
  if (!station?.is_terminal || !station.is_active) throw invalidField("homeStationId", "Choose a bus park");
}

export async function listAgents(options: {
  search?: string;
  stationId?: string;
  page: number;
  pageSize: number;
}): Promise<Paginated<FieldAgentDTO>> {
  const { rows, total } = await findAgents({
    search: options.search,
    stationId: options.stationId,
    limit: options.pageSize,
    offset: (options.page - 1) * options.pageSize,
  });
  return paginated(rows.map(agentDTO), total, options.page, options.pageSize);
}

export async function createAgent(
  actor: AccessClaims,
  input: {
    name: string;
    phone: string;
    email: string | null;
    homeStationId: string | null;
    password: string;
  },
  ip: string | null,
  locale: Locale = DEFAULT_LOCALE,
): Promise<FieldAgentDTO> {
  const passwordHash = await hashPassword(input.password);
  const created = await transaction(async (client) => {
    await assertBusPark(input.homeStationId, client);
    const id = await insertAgent({ ...input, passwordHash, createdBy: actor.sub }, client);
    const row = (await findAgentById(id, client)) as AgentRow;
    await insertAuditLog(
      {
        actorType: actor.typ,
        actorId: actor.sub,
        action: "agent.create",
        entityType: "agent",
        entityId: id,
        newData: { agentCode: row.agent_code, name: input.name, homeStationId: input.homeStationId },
        ip,
      },
      client,
    );
    return row;
  });
  emailAgent(actor, created, input.password, "created", locale);
  return agentDTO(created);
}

/** The FIKA team opens every field agent account: the agent gets the details by email. */
function emailAgent(
  actor: AccessClaims,
  row: AgentRow,
  password: string,
  reason: "created" | "password_reset",
  locale: Locale,
): void {
  emailAccountDetails(
    actor,
    { to: row.email, name: row.full_name, role: "field_agent", detail: row.agent_code, password, reason },
    locale,
  );
}

export async function changeAgent(
  actor: AccessClaims,
  id: string,
  input: {
    name?: string;
    phone?: string;
    email?: string | null;
    homeStationId?: string | null;
    active?: boolean;
  },
  ip: string | null,
): Promise<FieldAgentDTO> {
  return transaction(async (client) => {
    const before = await findAgentById(id, client);
    if (!before) throw notFound();
    await assertBusPark(input.homeStationId, client);
    await updateAgent(id, input, client);
    if (input.active === false) await revokeAccountSessions("agent", id, client);
    await insertAuditLog(
      {
        actorType: actor.typ,
        actorId: actor.sub,
        action: input.active === false ? "agent.deactivate" : "agent.update",
        entityType: "agent",
        entityId: id,
        oldData: agentDTO(before),
        newData: input,
        ip,
      },
      client,
    );
    return agentDTO((await findAgentById(id, client)) as AgentRow);
  });
}

export async function resetAgentPassword(
  actor: AccessClaims,
  id: string,
  password: string,
  ip: string | null,
  locale: Locale = DEFAULT_LOCALE,
): Promise<void> {
  const passwordHash = await hashPassword(password);
  const agent = await transaction(async (client) => {
    const row = await findAgentById(id, client);
    if (!row) throw notFound();
    await setAgentPassword(id, passwordHash, client);
    await revokeAccountSessions("agent", id, client);
    await insertAuditLog(
      {
        actorType: actor.typ,
        actorId: actor.sub,
        action: "agent.password_reset",
        entityType: "agent",
        entityId: id,
        ip,
      },
      client,
    );
    return row;
  });
  emailAgent(actor, agent, password, "password_reset", locale);
}
