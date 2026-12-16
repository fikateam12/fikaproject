import type { ApiKeyScope } from "../../shared/permissions";
import { db, type Queryable } from "../db";

export interface ApiKeyRow {
  id: string;
  company_id: string;
  name: string;
  key_prefix: string;
  scopes: ApiKeyScope[];
  created_at: Date;
  last_used_at: Date | null;
  revoked_at: Date | null;
}

const COLUMNS = "id, company_id, name, key_prefix, scopes, created_at, last_used_at, revoked_at";

export async function findApiKeysByCompany(companyId: string, q: Queryable = db()): Promise<ApiKeyRow[]> {
  const { rows } = await q.query<ApiKeyRow>(
    `select ${COLUMNS} from company_api_keys where company_id = $1 order by revoked_at nulls first, created_at desc`,
    [companyId],
  );
  return rows;
}

export async function findApiKeyById(id: string, q: Queryable = db()): Promise<ApiKeyRow | null> {
  return (
    (await q.query<ApiKeyRow>(`select ${COLUMNS} from company_api_keys where id = $1`, [id])).rows[0] ?? null
  );
}

export async function insertApiKey(
  input: {
    companyId: string;
    name: string;
    prefix: string;
    keyHash: string;
    adminId: string;
    scopes: ApiKeyScope[];
  },
  q: Queryable = db(),
): Promise<ApiKeyRow> {
  const { rows } = await q.query<ApiKeyRow>(
    `insert into company_api_keys (company_id, name, key_prefix, key_hash, created_by, scopes)
     values ($1, $2, $3, $4, $5, $6) returning ${COLUMNS}`,
    [input.companyId, input.name, input.prefix, input.keyHash, input.adminId, input.scopes],
  );
  return rows[0];
}

export async function revokeApiKey(id: string, q: Queryable = db()): Promise<boolean> {
  const { rowCount } = await q.query(
    "update company_api_keys set revoked_at = now() where id = $1 and revoked_at is null",
    [id],
  );
  return rowCount === 1;
}

/** The key with this SHA-256, if it isn't revoked and its company is approved and not suspended. */
export async function findUsableApiKey(keyHash: string, q: Queryable = db()): Promise<ApiKeyRow | null> {
  const { rows } = await q.query<ApiKeyRow>(
    `select ${COLUMNS.split(", ")
      .map((c) => `k.${c}`)
      .join(", ")}
     from company_api_keys k join companies c on c.id = k.company_id
     where k.key_hash = $1 and k.revoked_at is null and c.is_approved and not c.is_suspended`,
    [keyHash],
  );
  return rows[0] ?? null;
}

/** Notes that the key was used, at most once a minute, so the admin page shows when it last was. */
export async function touchApiKey(id: string, q: Queryable = db()): Promise<void> {
  await q.query(
    `update company_api_keys set last_used_at = now()
     where id = $1 and (last_used_at is null or last_used_at < now() - interval '1 minute')`,
    [id],
  );
}
