import { jwtVerify, SignJWT } from "jose";
import type { Role } from "../../shared/constants";
import { config } from "../config";

// Access tokens: short-lived HS256 JWTs (default 15 min), checked without a database lookup.

const key = new TextEncoder().encode(config.jwtSecret);
const ISSUER = "fika-api";
const AUDIENCE = "fika";

export interface AccessClaims {
  sub: string;
  role: Role;
  op?: string;
  st?: string;
}

export interface TokenSubject {
  id: string;
  role: string;
  operatorId?: string | null;
  stationId?: string | null;
}

export async function signAccessToken(user: TokenSubject): Promise<string> {
  const claims: Record<string, string> = { role: user.role };
  if (user.operatorId) claims.op = user.operatorId;
  if (user.stationId) claims.st = user.stationId;
  return new SignJWT(claims)
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(user.id)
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
    if (typeof payload.sub !== "string" || typeof payload.role !== "string") return null;
    return {
      sub: payload.sub,
      role: payload.role as Role,
      op: typeof payload.op === "string" ? payload.op : undefined,
      st: typeof payload.st === "string" ? payload.st : undefined,
    };
  } catch {
    return null;
  }
}
