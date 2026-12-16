import { API_KEY_SCOPE_NAMES, API_KEY_SCOPES, type ApiKeyScope } from "../../shared/permissions";
import type { ApiKeyDTO, IssuedApiKeyDTO } from "../../shared/types";
import { transaction } from "../db";
import { randomToken, sha256 } from "../lib/crypto";
import { notFound } from "../lib/errors";
import {
  type ApiKeyRow,
  findApiKeyById,
  findApiKeysByCompany,
  findUsableApiKey,
  insertApiKey,
  revokeApiKey,
  touchApiKey,
} from "../models/api-keys";
import { insertAuditLog } from "../models/audit";
import { findCompanyById } from "../models/companies";
import type { AccessClaims } from "./tokens";

// API keys for bus companies' own systems (SRS 2.1). The key is shown once when issued; FIKA keeps
// its SHA-256 only, so a lost key is revoked and replaced rather than recovered. A key reads its
// company's data through /api/v1/partner (routes/partner.ts), within the scopes it was issued with.

const KEY_PREFIX = "fika_live_";

export function apiKeyDTO(row: ApiKeyRow): ApiKeyDTO {
  return {
    id: row.id,
    name: row.name,
    prefix: row.key_prefix,
    scopes: row.scopes,
    createdAt: row.created_at.toISOString(),
    lastUsedAt: row.last_used_at?.toISOString() ?? null,
    revokedAt: row.revoked_at?.toISOString() ?? null,
  };
}

export async function listApiKeys(companyId: string): Promise<ApiKeyDTO[]> {
  if (!(await findCompanyById(companyId))) throw notFound();
  return (await findApiKeysByCompany(companyId)).map(apiKeyDTO);
}

export async function issueApiKey(
  actor: AccessClaims,
  companyId: string,
  name: string,
  ip: string | null,
  /** What the key may read; everything when left out. */
  scopes: ApiKeyScope[] = [...API_KEY_SCOPE_NAMES],
): Promise<IssuedApiKeyDTO> {
  const key = `${KEY_PREFIX}${randomToken(32)}`;
  return transaction(async (client) => {
    if (!(await findCompanyById(companyId, client))) throw notFound();
    const row = await insertApiKey(
      {
        companyId,
        name,
        prefix: key.slice(0, KEY_PREFIX.length + 6),
        keyHash: sha256(key),
        adminId: actor.sub,
        scopes: API_KEY_SCOPE_NAMES.filter((scope) => scopes.includes(scope)),
      },
      client,
    );
    await insertAuditLog(
      {
        actorType: actor.typ,
        actorId: actor.sub,
        action: "api_key.issue",
        entityType: "company",
        entityId: companyId,
        newData: { keyId: row.id, name, prefix: row.key_prefix, scopes: row.scopes },
        ip,
      },
      client,
    );
    return { ...apiKeyDTO(row), key };
  });
}

export async function revokeKey(actor: AccessClaims, keyId: string, ip: string | null): Promise<ApiKeyDTO> {
  return transaction(async (client) => {
    const row = await findApiKeyById(keyId, client);
    if (!row) throw notFound();
    if (await revokeApiKey(keyId, client)) {
      await insertAuditLog(
        {
          actorType: actor.typ,
          actorId: actor.sub,
          action: "api_key.revoke",
          entityType: "company",
          entityId: row.company_id,
          newData: { keyId, prefix: row.key_prefix },
          ip,
        },
        client,
      );
    }
    return apiKeyDTO((await findApiKeyById(keyId, client)) as ApiKeyRow);
  });
}

/**
 * What a request presenting this key may do: read-only claims of an agency owner of the key's
 * company, narrowed to the key's scopes. Null for an unknown or revoked key, or a suspended company.
 */
export async function claimsForApiKey(
  key: string,
): Promise<{ claims: AccessClaims; scopes: ApiKeyScope[] } | null> {
  if (!key.startsWith(KEY_PREFIX) || key.length > 100) return null;
  const row = await findUsableApiKey(sha256(key));
  if (!row) return null;
  await touchApiKey(row.id);
  return {
    scopes: row.scopes,
    claims: {
      sub: row.id,
      typ: "staff",
      role: "operator_admin",
      scp: row.scopes.flatMap((scope) => [...API_KEY_SCOPES[scope]]),
      cid: row.company_id,
    },
  };
}
