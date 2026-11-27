import type { Locale } from "../../shared/constants";
import type { CompanyDetailDTO, CompanyDTO, Paginated } from "../../shared/types";
import { db, transaction } from "../db";
import { objectKey, putObject } from "../integrations/storage";
import { slugify } from "../lib/crypto";
import { badRequest, notFound } from "../lib/errors";
import { companyLogoUrl, logoType } from "../lib/logos";
import { paginated } from "../lib/pagination";
import { insertAuditLog } from "../models/audit";
import {
  type CompanyFilter,
  type CompanyInput,
  type CompanyRow,
  findCompanies,
  findCompanyById,
  findCompanyLogo,
  insertCompany,
  setCompanyLogo,
  setCompanySuspended,
  updateCompany,
} from "../models/companies";
import { revokeCompanySessions } from "../models/sessions";
import { findStaffByCompany } from "../models/staff";
import { createStaff, emailNewStaff, type NewStaff, staffDTO } from "./staff";
import type { AccessClaims } from "./tokens";

// Bus companies (multi-tenant administration, SRS 2.1): the Master System Admin onboards them with
// their first Transport Operator Admin, changes their details and suspends or reinstates them.

export function companyDTO(row: CompanyRow): CompanyDTO {
  return {
    id: row.id,
    name: row.name,
    logoUrl: companyLogoUrl(row.id, row.logo_url),
    registrationNumber: row.registration_number,
    tin: row.tin,
    contactPhone: row.contact_phone,
    contactEmail: row.contact_email,
    headquarters:
      row.headquarters_id && row.headquarters_name
        ? { id: row.headquarters_id, slug: slugify(row.headquarters_name), name: row.headquarters_name }
        : null,
    status: row.is_suspended ? "suspended" : row.is_approved ? "active" : "pending",
    suspensionReason: row.suspension_reason,
    approvedAt: row.approved_at?.toISOString() ?? null,
    createdAt: row.created_at.toISOString(),
    counts: { staff: row.staff_count, buses: row.bus_count, routes: row.route_count },
  };
}

export async function listCompanies(options: {
  search?: string;
  filter: CompanyFilter;
  page: number;
  pageSize: number;
}): Promise<Paginated<CompanyDTO>> {
  const { rows, total } = await findCompanies({
    search: options.search,
    filter: options.filter,
    limit: options.pageSize,
    offset: (options.page - 1) * options.pageSize,
  });
  return paginated(rows.map(companyDTO), total, options.page, options.pageSize);
}

export async function getCompany(id: string): Promise<CompanyDetailDTO> {
  const row = await findCompanyById(id);
  if (!row) throw notFound();
  const staff = await findStaffByCompany(id);
  return { ...companyDTO(row), staff: staff.map(staffDTO) };
}

/** Creates the company (approved) and its first Transport Operator Admin in one transaction. */
export async function onboardCompany(
  actor: AccessClaims,
  input: { company: CompanyInput; admin: Omit<NewStaff, "role" | "stationId"> },
  ip: string | null,
  locale?: Locale,
): Promise<CompanyDetailDTO> {
  const { companyId, admin } = await transaction(async (client) => {
    const companyId = await insertCompany(input.company, client);
    await insertAuditLog(
      {
        actorType: actor.typ,
        actorId: actor.sub,
        action: "company.onboard",
        entityType: "company",
        entityId: companyId,
        newData: input.company,
        ip,
      },
      client,
    );
    const admin = await createStaff(
      actor,
      companyId,
      { ...input.admin, role: "operator_admin", stationId: null },
      ip,
      { q: client },
    );
    return { companyId, admin };
  });
  // The agency's first admin gets their sign-in details once the agency is saved.
  emailNewStaff(
    actor,
    { email: admin.email, full_name: admin.name, role: admin.role, company_name: input.company.name },
    input.admin.password,
    locale,
  );
  return getCompany(companyId);
}

export async function changeCompany(
  actor: AccessClaims,
  id: string,
  input: Partial<CompanyInput>,
  ip: string | null,
): Promise<CompanyDetailDTO> {
  await transaction(async (client) => {
    const before = await findCompanyById(id, client);
    if (!before) throw notFound();
    await updateCompany(id, input, client);
    await insertAuditLog(
      {
        actorType: actor.typ,
        actorId: actor.sub,
        action: "company.update",
        entityType: "company",
        entityId: id,
        oldData: companyDTO(before),
        newData: input,
        ip,
      },
      client,
    );
  });
  return getCompany(id);
}

/** Logos are PNG, JPEG or WebP up to 512 KB (no SVG: it can carry scripts). */
export const MAX_LOGO_BYTES = 512 * 1024;

/** Stores a company's logo, shown in search results and on tickets (SRS 4.1, 4.4). */
export async function setLogo(
  actor: AccessClaims,
  id: string,
  data: Buffer,
  ip: string | null,
): Promise<CompanyDetailDTO> {
  if (!(await findCompanyById(id))) throw notFound();
  const type = logoType(data);
  if (!type || data.length > MAX_LOGO_BYTES) throw badRequest("LOGO_INVALID");
  const stored = await putObject(objectKey("logos", `${id}.${type.split("/")[1]}`), data, type);
  await transaction(async (client) => {
    const change = await setCompanyLogo(id, stored.key, client);
    await insertAuditLog(
      {
        actorType: actor.typ,
        actorId: actor.sub,
        action: "company.logo",
        entityType: "company",
        entityId: id,
        oldData: { logo: change?.previous ?? null },
        newData: { logo: stored.key, bytes: data.length, type },
        ip,
      },
      client,
    );
  });
  return getCompany(id);
}

export async function removeLogo(
  actor: AccessClaims,
  id: string,
  ip: string | null,
): Promise<CompanyDetailDTO> {
  await transaction(async (client) => {
    const change = await setCompanyLogo(id, null, client);
    if (!change) throw notFound();
    await insertAuditLog(
      {
        actorType: actor.typ,
        actorId: actor.sub,
        action: "company.logo",
        entityType: "company",
        entityId: id,
        oldData: { logo: change.previous },
        newData: { logo: null },
        ip,
      },
      client,
    );
  });
  return getCompany(id);
}

/** The storage key of a company's logo, for the public logo URL. */
export async function logoKey(id: string): Promise<string> {
  const key = await findCompanyLogo(id);
  if (!key) throw notFound();
  return key;
}

/** Suspending signs every member of the company's staff out; they can't sign in until reinstated. */
export async function setCompanySuspension(
  actor: AccessClaims,
  id: string,
  suspend: { reason: string } | null,
  ip: string | null,
): Promise<CompanyDetailDTO> {
  await transaction(async (client) => {
    const before = await findCompanyById(id, client);
    if (!before) throw notFound();
    await setCompanySuspended(id, !!suspend, suspend?.reason ?? null, client);
    if (suspend) await revokeCompanySessions(id, client);
    await insertAuditLog(
      {
        actorType: actor.typ,
        actorId: actor.sub,
        action: suspend ? "company.suspend" : "company.reinstate",
        entityType: "company",
        entityId: id,
        newData: suspend ?? undefined,
        ip,
      },
      client,
    );
  });
  return getCompany(id);
}

/** The company a staff member belongs to, for their own portal. */
export async function ownCompany(actor: AccessClaims): Promise<CompanyDTO> {
  const row = actor.cid ? await findCompanyById(actor.cid, db()) : null;
  if (!row) throw notFound();
  return companyDTO(row);
}
