import type { AccountType } from "../../shared/constants";
import { isLocale } from "../../shared/i18n";
import { deskOperatorScopes, isScope, ROLE_SCOPES } from "../../shared/permissions";
import type { AccountDTO, LocationLite } from "../../shared/types";
import { db, type Queryable } from "../db";
import { slugify } from "../lib/crypto";
import { type AdminRow, findAdminById, findRolePermissions } from "../models/admins";
import { type AgentRow, findAgentById } from "../models/agents";
import { findStaffById, type StaffRow } from "../models/staff";
import { findUserById, type UserRow } from "../models/users";
import type { AccessClaims } from "./tokens";

// One shape for the four kinds of accounts (passengers, bus company staff, field agents and FIKA
// admins): what the client sees (dto), what goes into the access token (claims) and whether the
// account may sign in at all (active).

export interface Account {
  dto: AccountDTO;
  claims: AccessClaims;
  /** False when the account, or its bus company, is suspended. */
  active: boolean;
}

function station(id: string | null, name: string | null): LocationLite | null {
  return id && name ? { id, slug: slugify(name), name } : null;
}

export function userAccount(row: UserRow): Account {
  const scopes = [...ROLE_SCOPES.passenger];
  return {
    dto: {
      id: row.id,
      type: "user",
      role: "passenger",
      name: row.full_name,
      phone: row.phone_number,
      email: row.email,
      verified: row.is_verified,
      // user_preferences defaults to Kinyarwanda (SRS 5.2).
      language: isLocale(row.language) ? row.language : "rw",
      scopes,
      company: null,
      station: null,
      agentCode: null,
    },
    claims: { sub: row.id, typ: "user", role: "passenger", scp: scopes },
    active: row.is_active,
  };
}

export function staffAccount(row: StaffRow): Account {
  // A desk operator may have parts of the role switched off by their agency (SRS 2.1).
  const scopes =
    row.role === "station_agent" ? deskOperatorScopes(row.desk_permissions) : [...ROLE_SCOPES[row.role]];
  return {
    dto: {
      id: row.id,
      type: "staff",
      role: row.role,
      name: row.full_name,
      phone: row.phone_number,
      email: row.email,
      verified: true,
      language: null,
      scopes,
      company: { id: row.company_id, name: row.company_name, approved: row.company_approved },
      station: station(row.station_id, row.station_name),
      agentCode: null,
    },
    claims: {
      sub: row.id,
      typ: "staff",
      role: row.role,
      scp: scopes,
      cid: row.company_id,
      sid: row.station_id ?? undefined,
    },
    active: row.is_active && !row.company_suspended,
  };
}

export function agentAccount(row: AgentRow): Account {
  const scopes = [...ROLE_SCOPES.field_agent];
  return {
    dto: {
      id: row.id,
      type: "agent",
      role: "field_agent",
      name: row.full_name,
      phone: row.phone_number,
      email: row.email,
      verified: true,
      language: null,
      scopes,
      company: null,
      station: station(row.home_station_id, row.home_station_name),
      agentCode: row.agent_code,
    },
    claims: { sub: row.id, typ: "agent", role: "field_agent", scp: scopes },
    active: row.is_active,
  };
}

/** Admin rights come from the admin's role in admin_role_permissions (migration 003 grants master_admin). */
export async function adminAccount(row: AdminRow, q: Queryable = db()): Promise<Account> {
  const scopes = (await findRolePermissions(row.role_id, q)).filter(isScope);
  return {
    dto: {
      id: row.id,
      type: "admin",
      role: "master_admin",
      name: row.full_name,
      phone: null,
      email: row.email,
      verified: true,
      language: null,
      scopes,
      company: null,
      station: null,
      agentCode: null,
    },
    claims: { sub: row.id, typ: "admin", role: "master_admin", scp: scopes },
    active: row.is_active,
  };
}

export async function loadAccount(
  type: AccountType,
  id: string,
  q: Queryable = db(),
): Promise<Account | null> {
  switch (type) {
    case "user": {
      const row = await findUserById(id, q);
      return row && userAccount(row);
    }
    case "staff": {
      const row = await findStaffById(id, q);
      return row && staffAccount(row);
    }
    case "agent": {
      const row = await findAgentById(id, q);
      return row && agentAccount(row);
    }
    case "admin": {
      const row = await findAdminById(id, q);
      return row && adminAccount(row, q);
    }
  }
}
