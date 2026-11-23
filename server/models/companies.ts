import { db, type Queryable } from "../db";

/** A bus company with its head office bus park and how many staff, buses and routes it has. */
export interface CompanyRow {
  id: string;
  name: string;
  registration_number: string;
  /** Tax number; agencies registered before the TIN was asked have none. */
  tin: string | null;
  contact_phone: string;
  contact_email: string | null;
  headquarters_id: string | null;
  headquarters_name: string | null;
  is_approved: boolean;
  is_suspended: boolean;
  suspension_reason: string | null;
  approved_at: Date | null;
  created_at: Date;
  /** Storage key of the logo. */
  logo_url: string | null;
  staff_count: number;
  bus_count: number;
  route_count: number;
}

const SELECT_COMPANY = `select c.id, c.name, c.registration_number, c.tin, c.contact_phone, c.contact_email,
  c.headquarters_id, l.name as headquarters_name, c.is_approved, c.is_suspended, c.suspension_reason,
  c.approved_at, c.created_at, c.logo_url,
  (select count(*)::int from company_staff s where s.company_id = c.id) as staff_count,
  (select count(*)::int from buses b where b.company_id = c.id and b.status <> 'retired') as bus_count,
  (select count(*)::int from routes r where r.company_id = c.id and r.is_active) as route_count
  from companies c left join locations l on l.id = c.headquarters_id`;

export type CompanyFilter = "all" | "active" | "pending" | "suspended";

const FILTERS: Record<CompanyFilter, string> = {
  all: "true",
  active: "c.is_approved and not c.is_suspended",
  pending: "not c.is_approved and not c.is_suspended",
  suspended: "c.is_suspended",
};

export async function findCompanies(
  options: { search?: string; filter: CompanyFilter; limit: number; offset: number },
  q: Queryable = db(),
): Promise<{ rows: CompanyRow[]; total: number }> {
  const where = `${FILTERS[options.filter]} and ($1::text is null or c.name ilike '%' || $1 || '%'
    or c.registration_number ilike '%' || $1 || '%' or c.tin = $1)`;
  const search = options.search?.trim() || null;
  const { rows } = await q.query<CompanyRow>(
    `${SELECT_COMPANY} where ${where} order by c.name limit $2 offset $3`,
    [search, options.limit, options.offset],
  );
  const count = await q.query<{ n: number }>(`select count(*)::int as n from companies c where ${where}`, [
    search,
  ]);
  return { rows, total: count.rows[0].n };
}

export async function findCompanyById(id: string, q: Queryable = db()): Promise<CompanyRow | null> {
  return (await q.query<CompanyRow>(`${SELECT_COMPANY} where c.id = $1`, [id])).rows[0] ?? null;
}

export interface CompanyInput {
  name: string;
  registrationNumber: string;
  tin: string;
  contactPhone: string;
  contactEmail: string | null;
  headquartersId: string | null;
}

/** Companies onboarded by FIKA start approved (SRS 2.1). */
export async function insertCompany(input: CompanyInput, q: Queryable = db()): Promise<string> {
  const { rows } = await q.query<{ id: string }>(
    `insert into companies (name, registration_number, tin, contact_phone, contact_email, headquarters_id, is_approved, approved_at)
     values ($1, $2, $3, $4, $5, $6, true, now()) returning id`,
    [
      input.name,
      input.registrationNumber,
      input.tin,
      input.contactPhone,
      input.contactEmail,
      input.headquartersId,
    ],
  );
  return rows[0].id;
}

/** Changes the fields that are given. */
export async function updateCompany(
  id: string,
  input: Partial<CompanyInput>,
  q: Queryable = db(),
): Promise<void> {
  await q.query(
    `update companies set
       name = coalesce($2, name),
       registration_number = coalesce($3, registration_number),
       contact_phone = coalesce($4, contact_phone),
       contact_email = case when $5 then $6 else contact_email end,
       headquarters_id = case when $7 then $8::uuid else headquarters_id end,
       tin = coalesce($9, tin),
       updated_at = now()
     where id = $1`,
    [
      id,
      input.name ?? null,
      input.registrationNumber ?? null,
      input.contactPhone ?? null,
      input.contactEmail !== undefined,
      input.contactEmail ?? null,
      input.headquartersId !== undefined,
      input.headquartersId ?? null,
      input.tin ?? null,
    ],
  );
}

export async function setCompanySuspended(
  id: string,
  suspended: boolean,
  reason: string | null,
  q: Queryable = db(),
): Promise<void> {
  await q.query(
    "update companies set is_suspended = $2, suspension_reason = $3, updated_at = now() where id = $1",
    [id, suspended, suspended ? reason : null],
  );
}

/** Sets or clears the company's logo (its storage key); returns the previous key. */
export async function setCompanyLogo(
  id: string,
  storageKey: string | null,
  q: Queryable = db(),
): Promise<{ previous: string | null } | null> {
  const { rows } = await q.query<{ previous: string | null }>(
    `update companies c set logo_url = $2, updated_at = now() from (select logo_url as previous from companies where id = $1) p
     where c.id = $1 returning p.previous`,
    [id, storageKey],
  );
  return rows[0] ?? null;
}

export async function findCompanyLogo(id: string, q: Queryable = db()): Promise<string | null> {
  const { rows } = await q.query<{ logo_url: string | null }>(
    "select logo_url from companies where id = $1",
    [id],
  );
  return rows[0]?.logo_url ?? null;
}
