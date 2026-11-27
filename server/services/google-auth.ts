import { decodeJwt, jwtVerify, SignJWT } from "jose";
import type { CodeSentResponse } from "../../shared/types";
import { config } from "../config";
import { transaction } from "../db";
import { randomToken, safeEqual, sha256 } from "../lib/crypto";
import { ApiError, badRequest, forbidden } from "../lib/errors";
import { logger } from "../lib/logger";
import { insertAuditLog } from "../models/audit";
import {
  findUserByGoogleSub,
  findUserById,
  findUserByPhone,
  insertUser,
  linkGoogleAccount,
  upsertUserLanguage,
} from "../models/users";
import { userAccount } from "./accounts";
import { openSession, type RequestMeta, type SignIn } from "./auth";
import { checkCode, consumeCode, sendCodeUnlessRecent } from "./verification";

// "Continue with Google" for passengers: OpenID Connect, authorization code flow with PKCE.
//
//  1. GET /auth/google           → a signed cookie keeps state, nonce and the PKCE verifier; the
//                                  browser goes to Google's consent screen.
//  2. GET /auth/google/callback  → the code is swapped for an ID token at Google. A Google account
//                                  linked before signs in at once (the usual session cookie).
//  3. Not linked yet             → the person confirms their phone number once by SMS code
//                                  (/auth/google/phone, then /auth/google/verify). The number is the
//                                  passenger's identity everywhere (tickets, USSD, desks), so the
//                                  Google account joins the account of that number, or a new one.

const AUTHORIZE_URL = "https://accounts.google.com/o/oauth2/v2/auth";
const TOKEN_URL = "https://oauth2.googleapis.com/token";
const ISSUERS = new Set(["https://accounts.google.com", "accounts.google.com"]);

export const GOOGLE_COOKIE_PATH = "/api/v1/auth/google";
/** The sign-in under way: state, nonce, PKCE verifier and where to go afterwards. */
export const GOOGLE_STATE_COOKIE = "fika_google";
/** A Google account not linked yet, waiting for its phone number to be confirmed. */
export const GOOGLE_PENDING_COOKIE = "fika_google_pending";
export const GOOGLE_STATE_TTL_SECONDS = 10 * 60;
export const GOOGLE_PENDING_TTL_SECONDS = 30 * 60;

// Signed with the API secret under their own audiences, so neither can pass for an access token.
const key = new TextEncoder().encode(config.jwtSecret);
const ISSUER = "fika-api";
const STATE_AUDIENCE = "fika-google-state";
const PENDING_AUDIENCE = "fika-google-pending";

export interface GoogleProfile {
  sub: string;
  name: string | null;
  /** Only an address Google has verified. */
  email: string | null;
}

interface GoogleState {
  state: string;
  nonce: string;
  verifier: string;
  redirectUri: string;
  next: string | null;
}

function sign(payload: Record<string, unknown>, audience: string, ttlSeconds: number): Promise<string> {
  return new SignJWT(payload)
    .setProtectedHeader({ alg: "HS256" })
    .setIssuer(ISSUER)
    .setAudience(audience)
    .setIssuedAt()
    .setExpirationTime(`${ttlSeconds}s`)
    .sign(key);
}

async function read(token: string | undefined, audience: string): Promise<Record<string, unknown> | null> {
  if (!token) return null;
  try {
    return (await jwtVerify(token, key, { issuer: ISSUER, audience, algorithms: ["HS256"] })).payload;
  } catch {
    return null;
  }
}

const failed = () => new ApiError(400, "GOOGLE_SIGN_IN_FAILED");

export function googleEnabled(): boolean {
  return config.google.enabled;
}

/** The callback URL: GOOGLE_REDIRECT_URI, or this site's own address (localhost and the live site alike). */
export function googleRedirectUri(origin: string): string {
  return config.google.redirectUri ?? `${origin}${GOOGLE_COOKIE_PATH}/callback`;
}

/** Step 1: where to send the browser, and the cookie that remembers this attempt. */
export async function startGoogleSignIn(input: {
  redirectUri: string;
  next: string | null;
}): Promise<{ url: string; cookie: string }> {
  if (!config.google.clientId) throw new ApiError(404, "GOOGLE_NOT_CONFIGURED");
  const state: GoogleState = {
    state: randomToken(24),
    nonce: randomToken(24),
    verifier: randomToken(48),
    redirectUri: input.redirectUri,
    next: input.next,
  };
  const challenge = Buffer.from(sha256(state.verifier), "hex").toString("base64url");
  const url = new URL(AUTHORIZE_URL);
  url.search = new URLSearchParams({
    client_id: config.google.clientId,
    redirect_uri: state.redirectUri,
    response_type: "code",
    scope: "openid email profile",
    state: state.state,
    nonce: state.nonce,
    code_challenge: challenge,
    code_challenge_method: "S256",
    prompt: "select_account",
  }).toString();
  return { url: url.toString(), cookie: await sign({ ...state }, STATE_AUDIENCE, GOOGLE_STATE_TTL_SECONDS) };
}

/** Where the person was going before signing in, from the cookie of step 1 (even when it failed). */
export async function googleNext(stateCookie: string | undefined): Promise<string | null> {
  const saved = await read(stateCookie, STATE_AUDIENCE);
  return typeof saved?.next === "string" ? saved.next : null;
}

/** Swaps the authorization code for the person's Google identity. */
async function exchangeCode(code: string, saved: GoogleState): Promise<GoogleProfile> {
  const { clientId, clientSecret } = config.google;
  if (!clientId || !clientSecret) throw new ApiError(404, "GOOGLE_NOT_CONFIGURED");
  const res = await fetch(TOKEN_URL, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" },
    body: new URLSearchParams({
      code,
      client_id: clientId,
      client_secret: clientSecret,
      redirect_uri: saved.redirectUri,
      grant_type: "authorization_code",
      code_verifier: saved.verifier,
    }),
    signal: AbortSignal.timeout(10_000),
  }).catch((err) => {
    logger.warn("Google token request failed", { error: String(err) });
    throw failed();
  });
  const body = (await res.json().catch(() => ({}))) as { id_token?: string; error?: string };
  if (!res.ok || !body.id_token) {
    // e.g. redirect_uri_mismatch or invalid_client: a setup mistake worth seeing in the logs.
    logger.warn("Google refused the sign-in code", { status: res.status, error: body.error });
    throw failed();
  }
  // The ID token came straight from Google over TLS, so its claims are checked rather than its
  // signature (OpenID Connect Core 3.1.3.7).
  let claims: ReturnType<typeof decodeJwt>;
  try {
    claims = decodeJwt(body.id_token);
  } catch {
    throw failed();
  }
  const audience = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
  const valid =
    typeof claims.sub === "string" &&
    ISSUERS.has(String(claims.iss)) &&
    audience.includes(clientId) &&
    typeof claims.exp === "number" &&
    claims.exp * 1000 > Date.now() &&
    typeof claims.nonce === "string" &&
    safeEqual(claims.nonce, saved.nonce);
  if (!valid) throw failed();
  const name =
    typeof claims.name === "string" && claims.name.trim() ? claims.name.trim().slice(0, 120) : null;
  const email =
    claims.email_verified === true && typeof claims.email === "string" ? claims.email.toLowerCase() : null;
  return { sub: claims.sub as string, name, email: email && email.length <= 150 ? email : null };
}

export type GoogleOutcome =
  | { kind: "signed_in"; signIn: SignIn }
  | { kind: "needs_phone"; pendingCookie: string };

/** Step 2: Google sent the person back with a code. */
export async function finishGoogleSignIn(
  input: { code: string; state: string; stateCookie: string | undefined },
  meta: RequestMeta,
): Promise<GoogleOutcome> {
  const saved = (await read(input.stateCookie, STATE_AUDIENCE)) as GoogleState | null;
  // No cookie (it expired, or the sign-in started on another address) or a forged answer.
  if (!saved || typeof saved.state !== "string" || !safeEqual(saved.state, input.state)) throw failed();
  const profile = await exchangeCode(input.code, saved);

  const user = await findUserByGoogleSub(profile.sub);
  if (user?.is_verified) {
    if (!user.is_active) throw forbidden("ACCOUNT_SUSPENDED");
    return {
      kind: "signed_in",
      signIn: await transaction((client) => openSession(userAccount(user), meta, client)),
    };
  }
  const pendingCookie = await sign({ ...profile }, PENDING_AUDIENCE, GOOGLE_PENDING_TTL_SECONDS);
  return { kind: "needs_phone", pendingCookie };
}

/** The Google account waiting for its phone number; null once that cookie is gone or too old. */
export async function pendingGoogle(cookie: string | undefined): Promise<GoogleProfile | null> {
  const p = await read(cookie, PENDING_AUDIENCE);
  if (!p || typeof p.sub !== "string") return null;
  return {
    sub: p.sub,
    name: typeof p.name === "string" ? p.name : null,
    email: typeof p.email === "string" ? p.email : null,
  };
}

async function requirePending(cookie: string | undefined): Promise<GoogleProfile> {
  const profile = await pendingGoogle(cookie);
  if (!profile) throw badRequest("GOOGLE_SESSION_EXPIRED");
  return profile;
}

/** Step 3a: texts a code to the number the person gave. Their existing account, or a new one. */
export async function sendGooglePhoneCode(
  cookie: string | undefined,
  phone: string,
  meta: RequestMeta,
): Promise<CodeSentResponse> {
  const profile = await requirePending(cookie);
  const userId = await transaction(async (client) => {
    const existing = await findUserByPhone(phone, client);
    if (existing && !existing.is_active) throw forbidden("ACCOUNT_SUSPENDED");
    if (existing) return existing.id;
    // A new passenger, confirmed (and named from Google) once the code comes back.
    const id = await insertUser(
      { fullName: profile.name, phone, email: null, passwordHash: null, channel: "web" },
      client,
    );
    await upsertUserLanguage(id, meta.locale, client);
    return id;
  });
  return sendCodeUnlessRecent({ userId, phone }, "google_link", meta.locale);
}

/** Step 3b: the code proves the number; the Google account is linked to it and the person signed in. */
export async function verifyGooglePhone(
  cookie: string | undefined,
  input: { phone: string; code: string },
  meta: RequestMeta,
): Promise<SignIn> {
  const profile = await requirePending(cookie);
  const user = await findUserByPhone(input.phone);
  if (!user) throw badRequest("OTP_INVALID");
  if (!user.is_active) throw forbidden("ACCOUNT_SUSPENDED");
  const codeId = await checkCode({ userId: user.id, phone: user.phone_number }, "google_link", input.code);
  return transaction(async (client) => {
    await consumeCode(codeId, client);
    await linkGoogleAccount(user.id, profile, client);
    await insertAuditLog(
      {
        actorType: "user",
        actorId: user.id,
        action: "user.google_link",
        entityType: "user",
        entityId: user.id,
        newData: { email: profile.email, newAccount: !user.is_verified && !user.password_hash },
        ip: meta.ip,
      },
      client,
    );
    const linked = await findUserById(user.id, client);
    if (!linked) throw badRequest("OTP_INVALID");
    return openSession(userAccount(linked), meta, client);
  });
}
