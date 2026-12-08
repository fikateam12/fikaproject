import { jwtVerify, SignJWT } from "jose";
import { ACCOUNT_TYPES, type AccountType, ROLES, type Role } from "../../shared/constants";
import { isScope, type Scope } from "../../shared/permissions";
import { config } from "../config";
import { randomToken, sha256 } from "../lib/crypto";
import { forbidden } from "../lib/errors";

// Access tokens: short-lived HS256 JWTs carrying the account, its role and its permission scopes
// (SRS 8.3). The API checks them without a database lookup, so it stays stateless (SRS 3.1).
// Refresh tokens: random strings prefixed with the account type, stored as SHA-256 and replaced on
// every use (see services/auth.ts).

const key = new TextEncoder().encode(config.jwtSecret);
const ISSUER = "fika-api";
const AUDIENCE = "fika";

export interface AccessClaims {
  sub: string;
  typ: AccountType;
  role: Role;
  scp: Scope[];
  /** Company of a staff member. */
  cid?: string;
  /** Bus park of a station desk agent, or the branch a branch manager runs. */
  sid?: string;
}

/** The bus park a branch manager's lists, reports and changes are limited to; null for anyone else. */
export function branchOf(actor: AccessClaims): string | null {
  if (actor.role !== "branch_manager") return null;
  // Never the whole company by mistake.
  if (!actor.sid) throw forbidden("NO_STATION");
  return actor.sid;
}

export async function signAccessToken(claims: AccessClaims): Promise<string> {
  const payload: Record<string, unknown> = { typ: claims.typ, role: claims.role, scp: claims.scp };
  if (claims.cid) payload.cid = claims.cid;
  if (claims.sid) payload.sid = claims.sid;
  return new SignJWT(payload)
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(claims.sub)
    .setIssuer(ISSUER)
    .setAudience(AUDIENCE)
    .setIssuedAt()
    .setExpirationTime(`${config.accessTokenTtl}s`)
    .sign(key);
}

export async function verifyAccessToken(token: string): Promise<AccessClaims | null> {
  try {
    const { payload } = await jwtVerify(token, key, {
      issuer: ISSUER,
      audience: AUDIENCE,
      algorithms: ["HS256"],
    });
    const { sub, typ, role, scp, cid, sid } = payload;
    if (
      typeof sub !== "string" ||
      !ACCOUNT_TYPES.includes(typ as AccountType) ||
      !ROLES.includes(role as Role) ||
      !Array.isArray(scp)
    ) {
      return null;
    }
    return {
      sub,
      typ: typ as AccountType,
      role: role as Role,
      scp: scp.filter(isScope),
      cid: typeof cid === "string" ? cid : undefined,
      sid: typeof sid === "string" ? sid : undefined,
    };
  } catch {
    return null;
  }
}

/** A new refresh token for an account type, e.g. "staff.Xk3…". */
export function newRefreshToken(type: AccountType): string {
  return `${type}.${randomToken(32)}`;
}

/** The account type a refresh token belongs to, or null when it is malformed. */
export function refreshTokenType(token: string): AccountType | null {
  const type = token.split(".")[0];
  return ACCOUNT_TYPES.includes(type as AccountType) ? (type as AccountType) : null;
}

export const hashToken = sha256;

export const REFRESH_COOKIE = "fika_rt";
export const REFRESH_COOKIE_PATH = "/api/v1/auth";
