import type { StaffMemberDTO } from "../../shared/types";
import { db, type Queryable, transaction } from "../db";
import { slugify } from "../lib/crypto";
import { forbidden, invalidField, notFound } from "../lib/errors";
import { hashPassword } from "../lib/password";
import { insertAuditLog } from "../models/audit";
import { findLocationById } from "../models/locations";
import { revokeAccountSessions } from "../models/sessions";
import {
  findStaffByCompany,
  findStaffById,
  insertStaff,
  type StaffRole,
  type StaffRow,
  setStaffPassword,
  updateStaff,
} from "../models/staff";
import type { AccessClaims } from "./tokens";

// Accounts of bus company staff (SRS 2.1). The Master System Admin manages every company's accounts;
// a Transport Operator Admin manages the station cashiers (Station Desk Agents) of their own company.

export function staffDTO(row: StaffRow): StaffMemberDTO {
  return {
    id: row.id,
    companyId: row.company_id,
    role: row.role,
    name: row.full_name,
    phone: row.phone_number,
    email: row.email,
    station:
      row.station_id && row.station_name
        ? { id: row.station_id, slug: slugify(row.station_name), name: row.station_name }
        : null,
    active: row.is_active,
    lastLoginAt: row.last_login_at?.toISOString() ?? null,
    createdAt: row.created_at.toISOString(),
  };
}

function assertMayManage(actor: AccessClaims, companyId: string, role: StaffRole): void {
  if (actor.scp.includes("companies.onboard")) return;
  const ownCashiers =
    actor.scp.includes("staff.manage") && actor.cid === companyId && role === "station_agent";
  if (!ownCashiers) throw forbidden();
}

/** Station cashiers work at one bus park (SRS 2.1). */
async function assertBusPark(stationId: string | null | undefined, q: Queryable): Promise<void> {
  if (stationId === undefined) return;
  const station = stationId ? await findLocationById(stationId, q) : null;
  if (!station?.is_terminal || !station.is_active) throw invalidField("stationId", "Choose a bus park");
}

export interface NewStaff {
  role: StaffRole;
  name: string;
  phone: string | null;
  email: string | null;
  /** First password, chosen by whoever creates the account; the person can change it after signing in. */
  password: string;
  stationId: string | null;
}

export async function createStaff(
  actor: AccessClaims,
  companyId: string,
  input: NewStaff,
  ip: string | null,
  q?: Queryable,
): Promise<StaffMemberDTO> {
  assertMayManage(actor, companyId, input.role);
  if (!input.phone && !input.email) throw invalidField("phone", "Give a phone number or an email address");
  const run = async (client: Queryable) => {
    if (input.role === "station_agent") await assertBusPark(input.stationId, client);
    const id = await insertStaff(
      { ...input, companyId, passwordHash: await hashPassword(input.password) },
      client,
    );
    await insertAuditLog(
      {
        actorType: actor.typ,
        actorId: actor.sub,
        action: "staff.create",
        entityType: "staff",
        entityId: id,
        newData: { companyId, role: input.role, name: input.name, stationId: input.stationId },
        ip,
      },
      client,
    );
    const row = await findStaffById(id, client);
    return staffDTO(row as StaffRow);
  };
  return q ? run(q) : transaction(run);
}

export async function listCompanyStaff(actor: AccessClaims, companyId: string): Promise<StaffMemberDTO[]> {
  if (!actor.scp.includes("companies.onboard") && actor.cid !== companyId) throw forbidden();
  // Operator admins see their station cashiers; FIKA sees everyone.
  const role = actor.scp.includes("companies.onboard") ? null : "station_agent";
  return (await findStaffByCompany(companyId, role, db())).map(staffDTO);
}

export async function changeStaff(
  actor: AccessClaims,
  staffId: string,
  input: {
    name?: string;
    phone?: string | null;
    email?: string | null;
    stationId?: string;
    active?: boolean;
  },
  ip: string | null,
): Promise<StaffMemberDTO> {
  return transaction(async (client) => {
    const before = await findStaffById(staffId, client);
    if (!before) throw notFound();
    assertMayManage(actor, before.company_id, before.role);
    if (actor.typ === "staff" && actor.sub === staffId && input.active === false) throw forbidden();
    if (input.stationId !== undefined && before.role === "station_agent") {
      await assertBusPark(input.stationId, client);
    }
    const phone = input.phone === undefined ? before.phone_number : input.phone;
    const email = input.email === undefined ? before.email : input.email;
    if (!phone && !email) throw invalidField("phone", "Give a phone number or an email address");

    await updateStaff(staffId, input, client);
    // A deactivated account is signed out at once (its access token expires within 15 minutes).
    if (input.active === false) await revokeAccountSessions("staff", staffId, client);
    await insertAuditLog(
      {
        actorType: actor.typ,
        actorId: actor.sub,
        action: input.active === false ? "staff.deactivate" : "staff.update",
        entityType: "staff",
        entityId: staffId,
        oldData: staffDTO(before),
        newData: input,
        ip,
      },
      client,
    );
    return staffDTO((await findStaffById(staffId, client)) as StaffRow);
  });
}

/** Sets a new password chosen by an admin and signs the person out everywhere. */
export async function resetStaffPassword(
  actor: AccessClaims,
  staffId: string,
  password: string,
  ip: string | null,
): Promise<void> {
  const passwordHash = await hashPassword(password);
  await transaction(async (client) => {
    const staff = await findStaffById(staffId, client);
    if (!staff) throw notFound();
    assertMayManage(actor, staff.company_id, staff.role);
    await setStaffPassword(staffId, passwordHash, client);
    await revokeAccountSessions("staff", staffId, client);
    await insertAuditLog(
      {
        actorType: actor.typ,
        actorId: actor.sub,
        action: "staff.password_reset",
        entityType: "staff",
        entityId: staffId,
        ip,
      },
      client,
    );
  });
}
