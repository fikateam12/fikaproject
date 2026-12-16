import { DEFAULT_LOCALE, type Locale } from "../../shared/constants";
import { DESK_PERMISSION_NAMES, type DeskPermission } from "../../shared/permissions";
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
import { emailAccountDetails } from "./account-emails";
import { type AccessClaims, branchOf } from "./tokens";

// Accounts of bus company staff (SRS 2.1). The Master System Admin manages every company's accounts;
// a Transport Operator Admin manages the branch managers and station cashiers (Station Desk Agents)
// of their own company; a branch manager manages the cashiers of their own branch.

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
    permissions: row.role === "station_agent" ? (row.desk_permissions ?? [...DESK_PERMISSION_NAMES]) : null,
    active: row.is_active,
    lastLoginAt: row.last_login_at?.toISOString() ?? null,
    createdAt: row.created_at.toISOString(),
  };
}

/** Whether the actor may create or change an account of this role, at this bus park, in this company. */
function assertMayManage(
  actor: AccessClaims,
  companyId: string,
  role: StaffRole,
  stationId: string | null,
): void {
  if (actor.scp.includes("companies.onboard")) return;
  if (!actor.scp.includes("staff.manage")) throw forbidden("FORBIDDEN", { needed: ["staff.manage"] });
  if (actor.cid !== companyId) throw forbidden("OTHER_COMPANY");
  const branch = branchOf(actor);
  const allowed = branch
    ? role === "station_agent" && stationId === branch
    : role === "station_agent" || role === "branch_manager";
  if (!allowed) throw forbidden(branch ? "BRANCH_OWN_DESKS_ONLY" : "CANNOT_MANAGE_ROLE");
}

/** Who the actor's staff list shows: FIKA everyone, an operator admin their branch managers and
 * cashiers, a branch manager the cashiers of their branch. */
function visibleStaff(actor: AccessClaims): { roles?: StaffRole[]; stationId?: string | null } {
  if (actor.scp.includes("companies.onboard")) return {};
  const branch = branchOf(actor);
  return branch
    ? { roles: ["station_agent"], stationId: branch }
    : { roles: ["branch_manager", "station_agent"] };
}

/** Station cashiers and branch managers work at one bus park (SRS 2.1). */
async function assertBusPark(stationId: string | null | undefined, q: Queryable): Promise<void> {
  if (stationId === undefined) return;
  const station = stationId ? await findLocationById(stationId, q) : null;
  if (!station?.is_terminal || !station.is_active) throw invalidField("stationId", "Choose a bus park");
}

/**
 * The parts of the desk role a desk operator gets: stored as null when it is all of them, so a part
 * added to the role later reaches everyone who had the whole role. Only desk operators have them.
 */
function deskPermissionsFor(
  role: StaffRole,
  permissions: DeskPermission[] | undefined,
): DeskPermission[] | null {
  if (permissions === undefined) return null;
  if (role !== "station_agent") throw invalidField("permissions", "Only desk operators have these");
  const unique = DESK_PERMISSION_NAMES.filter((name) => permissions.includes(name));
  if (unique.length === 0) throw invalidField("permissions", "Choose at least one");
  return unique.length === DESK_PERMISSION_NAMES.length ? null : unique;
}

export interface NewStaff {
  role: StaffRole;
  name: string;
  phone: string | null;
  email: string | null;
  /** First password, chosen by whoever creates the account; the person can change it after signing in. */
  password: string;
  stationId: string | null;
  /** Desk operators: the parts of the role they get; all of them when left out. */
  permissions?: DeskPermission[];
}

export async function createStaff(
  actor: AccessClaims,
  companyId: string,
  input: NewStaff,
  ip: string | null,
  options: {
    /** Inside the caller's transaction: the caller sends the welcome email once it commits. */
    q?: Queryable;
    /** Language of the welcome email (the FIKA admin's). */
    locale?: Locale;
  } = {},
): Promise<StaffMemberDTO> {
  assertMayManage(actor, companyId, input.role, input.stationId);
  if (!input.phone && !input.email) throw invalidField("phone", "Give a phone number or an email address");
  const run = async (client: Queryable) => {
    if (input.role !== "operator_admin") await assertBusPark(input.stationId, client);
    const id = await insertStaff(
      {
        ...input,
        companyId,
        passwordHash: await hashPassword(input.password),
        deskPermissions: deskPermissionsFor(input.role, input.permissions),
      },
      client,
    );
    await insertAuditLog(
      {
        actorType: actor.typ,
        actorId: actor.sub,
        action: "staff.create",
        entityType: "staff",
        entityId: id,
        newData: {
          companyId,
          role: input.role,
          name: input.name,
          stationId: input.stationId,
          permissions: input.permissions,
        },
        ip,
      },
      client,
    );
    return (await findStaffById(id, client)) as StaffRow;
  };
  if (options.q) return staffDTO(await run(options.q));
  const created = await transaction(run);
  emailNewStaff(actor, created, input.password, options.locale);
  return staffDTO(created);
}

/** An account the FIKA team opened gets its sign-in details by email (see account-emails.ts). */
export function emailNewStaff(
  actor: AccessClaims,
  staff: Pick<StaffRow, "email" | "full_name" | "role" | "company_name">,
  password: string,
  locale: Locale = DEFAULT_LOCALE,
): boolean {
  return emailAccountDetails(
    actor,
    {
      to: staff.email,
      name: staff.full_name,
      role: staff.role,
      detail: staff.company_name,
      password,
      reason: "created",
    },
    locale,
  );
}

export async function listCompanyStaff(actor: AccessClaims, companyId: string): Promise<StaffMemberDTO[]> {
  if (!actor.scp.includes("companies.onboard") && actor.cid !== companyId) throw forbidden("OTHER_COMPANY");
  return (await findStaffByCompany(companyId, visibleStaff(actor), db())).map(staffDTO);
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
    permissions?: DeskPermission[];
  },
  ip: string | null,
): Promise<StaffMemberDTO> {
  return transaction(async (client) => {
    const before = await findStaffById(staffId, client);
    if (!before) throw notFound();
    assertMayManage(actor, before.company_id, before.role, before.station_id);
    if (actor.typ === "staff" && actor.sub === staffId && input.active === false)
      throw forbidden("CANNOT_DEACTIVATE_SELF");
    if (input.stationId !== undefined && before.role !== "operator_admin") {
      // A branch manager can't move a cashier to another branch.
      assertMayManage(actor, before.company_id, before.role, input.stationId);
      await assertBusPark(input.stationId, client);
    }
    const phone = input.phone === undefined ? before.phone_number : input.phone;
    const email = input.email === undefined ? before.email : input.email;
    if (!phone && !email) throw invalidField("phone", "Give a phone number or an email address");

    const deskPermissions = deskPermissionsFor(before.role, input.permissions);
    const permissionsChanged =
      input.permissions !== undefined &&
      JSON.stringify(deskPermissions) !== JSON.stringify(before.desk_permissions);
    await updateStaff(
      staffId,
      { ...input, deskPermissions: input.permissions === undefined ? undefined : deskPermissions },
      client,
    );
    // A deactivated account is signed out at once (its access token expires within 15 minutes), and
    // so is one whose permissions changed, so the new ones apply from its next sign-in.
    if (input.active === false || permissionsChanged) await revokeAccountSessions("staff", staffId, client);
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
  locale: Locale = DEFAULT_LOCALE,
): Promise<void> {
  const passwordHash = await hashPassword(password);
  const staff = await transaction(async (client) => {
    const staff = await findStaffById(staffId, client);
    if (!staff) throw notFound();
    assertMayManage(actor, staff.company_id, staff.role, staff.station_id);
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
    return staff;
  });
  emailAccountDetails(
    actor,
    {
      to: staff.email,
      name: staff.full_name,
      role: staff.role,
      detail: staff.company_name,
      password,
      reason: "password_reset",
    },
    locale,
  );
}
