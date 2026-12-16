import type { AccountType, Locale } from "../../shared/constants";
import { isLocale } from "../../shared/i18n";
import { normalizeRwPhone } from "../../shared/money";
import type { AccountDTO, AuthResponse, CodeSentResponse } from "../../shared/types";
import { config } from "../config";
import { db, type Queryable, transaction } from "../db";
import { ApiError, badRequest, conflict, forbidden, unauthorized } from "../lib/errors";
import { logger } from "../lib/logger";
import { hashPassword, verifyPassword } from "../lib/password";
import { findAdminByEmail, findAdminById, setAdminPassword, touchAdminLogin } from "../models/admins";
import { findAgentById, findAgentByLogin, setAgentPassword, touchAgentLogin } from "../models/agents";
import { insertAuditLog } from "../models/audit";
import {
  findSessionByToken,
  insertSession,
  replaceSession,
  revokeAccountSessions,
  revokeSession,
} from "../models/sessions";
import { findStaffById, findStaffByLogin, setStaffPassword, touchStaffLogin } from "../models/staff";
import {
  findUserByEmail,
  findUserById,
  findUserByPhone,
  insertUser,
  markUserVerified,
  setUserPassword,
  updateUserProfile,
  updateUserRegistration,
  upsertUserLanguage,
} from "../models/users";
import { type Account, adminAccount, agentAccount, loadAccount, staffAccount, userAccount } from "./accounts";
import { type AccessClaims, hashToken, newRefreshToken, refreshTokenType, signAccessToken } from "./tokens";
import { checkCode, codeSentResponse, consumeCode, sendCode, sendCodeUnlessRecent } from "./verification";

// Sign-in for the five roles of SRS 2.1. Passengers register on the web with their phone number and
// a password and confirm the number with an SMS code. Bus company staff, field agents and FIKA
// admins get their accounts from an admin and sign in with a password. Every sign-in returns a
// short-lived access token (JWT with role scopes) and opens a session whose refresh token is
// replaced on every use; a replaced token that comes back ends all of the account's sessions.

export interface RequestMeta {
  ip: string | null;
  locale: Locale;
}

/** A new session: the JSON for the client and the refresh token for its httpOnly cookie. */
export interface SignIn {
  body: AuthResponse;
  refreshToken: string;
  refreshExpiresAt: Date;
}

/** Two tabs refreshing at once both send the same token; the slower one is not treated as theft. */
const PARALLEL_REFRESH_SECONDS = 30;

export async function openSession(account: Account, meta: RequestMeta, q: Queryable): Promise<SignIn> {
  const refreshToken = newRefreshToken(account.dto.type);
  const refreshExpiresAt = new Date(Date.now() + config.refreshTokenTtlDays * 86_400_000);
  await insertSession(
    account.dto.type,
    account.dto.id,
    hashToken(refreshToken),
    refreshExpiresAt,
    meta.ip,
    q,
  );
  const accessToken = await signAccessToken(account.claims);
  return {
    body: { accessToken, expiresIn: config.accessTokenTtl, account: account.dto },
    refreshToken,
    refreshExpiresAt,
  };
}

// ── Passenger registration ───────────────────────────────────────────────────

export interface Registration {
  name: string;
  phone: string;
  email: string | null;
  password: string;
}

/**
 * Creates the passenger account, or completes one opened at a station desk, through a field agent
 * or by an earlier unfinished registration, then texts a code to confirm the number.
 */
export async function register(input: Registration, meta: RequestMeta): Promise<CodeSentResponse> {
  const passwordHash = await hashPassword(input.password);
  const userId = await transaction(async (client) => {
    const existing = await findUserByPhone(input.phone, client);
    if (existing?.is_verified) throw conflict("PHONE_REGISTERED", { field: "phone" });
    if (existing && !existing.is_active) throw forbidden("ACCOUNT_SUSPENDED");
    // An email address belongs to one account. Sign-up never says whether one is taken, or anyone
    // could find out who has a FIKA account: a taken address is simply left off this account, and
    // the passenger can add an email from their profile once signed in.
    let email = input.email;
    if (email) {
      const owner = await findUserByEmail(email, client);
      if (owner && owner.id !== existing?.id) email = null;
    }
    let id: string;
    if (existing) {
      id = existing.id;
      await updateUserRegistration(id, { fullName: input.name, email, passwordHash }, client);
    } else {
      const user = { fullName: input.name, phone: input.phone, email, passwordHash };
      id = await insertUser({ ...user, channel: "web" }, client);
    }
    await upsertUserLanguage(id, meta.locale, client);
    await insertAuditLog(
      {
        actorType: "user",
        actorId: id,
        action: "user.register",
        entityType: "user",
        entityId: id,
        newData: { channel: "web", completedExisting: !!existing },
        ip: meta.ip,
      },
      client,
    );
    return id;
  });
  return sendCodeUnlessRecent({ userId, phone: input.phone }, "registration", meta.locale);
}

export async function resendRegistrationCode(phone: string, meta: RequestMeta): Promise<CodeSentResponse> {
  const user = await findUserByPhone(phone);
  if (!user || user.is_verified || !user.password_hash || !user.is_active) return codeSentResponse(phone);
  return sendCode({ userId: user.id, phone }, "registration", meta.locale);
}

export async function verifyRegistration(
  input: { phone: string; code: string },
  meta: RequestMeta,
): Promise<SignIn> {
  const user = await findUserByPhone(input.phone);
  if (!user || !user.password_hash) throw badRequest("OTP_INVALID");
  if (user.is_verified) throw badRequest("OTP_EXPIRED");
  if (!user.is_active) throw forbidden("ACCOUNT_SUSPENDED");
  const codeId = await checkCode({ userId: user.id, phone: user.phone_number }, "registration", input.code);
  return transaction(async (client) => {
    await consumeCode(codeId, client);
    await markUserVerified(user.id, client);
    await insertAuditLog(
      {
        actorType: "user",
        actorId: user.id,
        action: "user.verify_phone",
        entityType: "user",
        entityId: user.id,
        ip: meta.ip,
      },
      client,
    );
    return openSession(userAccount({ ...user, is_verified: true }), meta, client);
  });
}

// ── Sign-in ──────────────────────────────────────────────────────────────────

export interface Credentials {
  /** "team" is the staff sign-in: one form for company staff and field agents. FIKA admins sign in
   * as "admin" on their own page. */
  account: AccountType | "team";
  /** Phone number, email address or, for field agents, agent code (FA-00042). */
  login: string;
  password: string;
}

interface LoginId {
  phone?: string;
  email?: string;
  code?: string;
}

function parseLogin(login: string): LoginId | null {
  const value = login.trim();
  if (value.includes("@")) return { email: value.toLowerCase() };
  const agentCode = /^FA-?(\d{1,10})$/i.exec(value);
  if (agentCode) return { code: `FA-${agentCode[1].padStart(5, "0")}` };
  const phone = normalizeRwPhone(value);
  return phone ? { phone } : null;
}

async function findForLogin(
  type: AccountType,
  id: LoginId,
): Promise<{ account: Account; passwordHash: string | null } | null> {
  switch (type) {
    case "user": {
      const row = id.phone
        ? await findUserByPhone(id.phone)
        : id.email
          ? await findUserByEmail(id.email)
          : null;
      return row && { account: userAccount(row), passwordHash: row.password_hash };
    }
    case "staff": {
      const row = id.code ? null : await findStaffByLogin(id);
      return row && { account: staffAccount(row), passwordHash: row.password_hash };
    }
    case "agent": {
      const row = await findAgentByLogin(id);
      return row && { account: agentAccount(row), passwordHash: row.password_hash };
    }
    case "admin": {
      const row = id.email ? await findAdminByEmail(id.email) : null;
      return row && { account: await adminAccount(row), passwordHash: row.password_hash };
    }
  }
}

const TEAM_ACCOUNTS: AccountType[] = ["staff", "agent"];

export async function login(input: Credentials, meta: RequestMeta): Promise<SignIn> {
  const id = parseLogin(input.login);
  const types = input.account === "team" ? TEAM_ACCOUNTS : [input.account];
  // Every kind is looked up and a password hashed for each, so the response time doesn't reveal
  // whether, or as what, the account exists.
  const tried = await Promise.all(
    types.map(async (type) => {
      const found = id ? await findForLogin(type, id) : null;
      return { found, passwordOk: await verifyPassword(input.password, found?.passwordHash ?? null) };
    }),
  );
  const matches = tried.flatMap((t) => (t.found && t.passwordOk ? [t.found] : []));
  // The same login can belong to more than one kind of account; an active one wins, then the order above.
  const found = matches.find((m) => m.account.active) ?? matches[0];
  if (!found) {
    for (const t of tried) {
      if (t.found && t.found.account.dto.type !== "user") {
        logger.warn("Failed staff sign-in", {
          type: t.found.account.dto.type,
          account: t.found.account.dto.id,
          ip: meta.ip,
        });
      }
    }
    throw unauthorized("INVALID_CREDENTIALS");
  }

  const { account } = found;
  if (!account.active) throw forbidden("ACCOUNT_SUSPENDED");
  if (account.dto.type === "user" && !account.dto.verified) {
    const phone = account.dto.phone as string;
    // A code lets the person finish confirming the number they registered with.
    const language = account.dto.language ?? meta.locale;
    const sent = await sendCodeUnlessRecent({ userId: account.dto.id, phone }, "registration", language);
    throw new ApiError(403, "PHONE_NOT_VERIFIED", { phone, ...sent });
  }

  return transaction(async (client) => {
    const accountId = account.dto.id;
    if (account.dto.type === "staff") await touchStaffLogin(accountId, client);
    if (account.dto.type === "agent") await touchAgentLogin(accountId, client);
    if (account.dto.type === "admin") await touchAdminLogin(accountId, client);
    if (account.dto.type !== "user") {
      await insertAuditLog(
        {
          actorType: account.dto.type,
          actorId: accountId,
          action: "auth.login",
          entityType: account.dto.type,
          entityId: accountId,
          ip: meta.ip,
        },
        client,
      );
    }
    return openSession(account, meta, client);
  });
}

// ── Sessions ─────────────────────────────────────────────────────────────────

/** Swaps a refresh token for a new access token and a new refresh token. */
export async function refresh(token: string | undefined, meta: RequestMeta): Promise<SignIn> {
  const type = token ? refreshTokenType(token) : null;
  if (!token || !type) throw unauthorized();
  const session = await findSessionByToken(type, hashToken(token));
  if (!session) throw unauthorized();

  if (session.revoked) {
    const replacedAgo = session.replaced_seconds_ago;
    if (replacedAgo !== null && replacedAgo > PARALLEL_REFRESH_SECONDS) {
      // A replaced token came back: someone may have copied it, so every session of the account ends.
      await revokeAccountSessions(type, session.account_id);
      await insertAuditLog({
        actorType: "system",
        actorId: null,
        action: "auth.refresh_token_reused",
        entityType: type,
        entityId: session.account_id,
        ip: meta.ip,
      });
      logger.warn("Refresh token reused: all sessions of the account revoked", {
        type,
        account: session.account_id,
      });
    }
    // Replaced a moment ago by a parallel refresh: the browser now holds the new cookie, so retrying works.
    if (replacedAgo !== null && replacedAgo <= PARALLEL_REFRESH_SECONDS) throw conflict("SESSION_REPLACED");
    throw unauthorized();
  }
  if (session.expires_at.getTime() <= Date.now()) throw unauthorized();

  const account = await loadAccount(type, session.account_id);
  if (!account?.active) {
    await revokeSession(type, session.id);
    throw account ? forbidden("ACCOUNT_SUSPENDED") : unauthorized();
  }
  return transaction(async (client) => {
    // Another request refreshed with this token at the same moment; it got the new session.
    if (!(await replaceSession(type, session.id, client))) throw conflict("SESSION_REPLACED");
    return openSession(account, meta, client);
  });
}

export async function logout(token: string | undefined): Promise<void> {
  const type = token ? refreshTokenType(token) : null;
  if (!token || !type) return;
  const session = await findSessionByToken(type, hashToken(token));
  if (session && !session.revoked) await revokeSession(type, session.id);
}

// ── Forgotten passwords (passengers) ─────────────────────────────────────────

/** Texts a reset code. The answer is the same whether or not the number has an account. */
export async function forgotPassword(phone: string, meta: RequestMeta): Promise<CodeSentResponse> {
  const user = await findUserByPhone(phone);
  if (!user?.is_active) return codeSentResponse(phone);
  const locale = isLocale(user.language) ? user.language : meta.locale;
  try {
    return await sendCode({ userId: user.id, phone }, "password_reset", locale);
  } catch (err) {
    if (err instanceof ApiError && err.code === "RATE_LIMITED") return codeSentResponse(phone);
    throw err;
  }
}

/** Sets a new password with a reset code, signs out every other session and signs in. */
export async function resetPassword(
  input: { phone: string; code: string; password: string },
  meta: RequestMeta,
): Promise<SignIn> {
  const user = await findUserByPhone(input.phone);
  if (!user) throw badRequest("OTP_INVALID");
  if (!user.is_active) throw forbidden("ACCOUNT_SUSPENDED");
  const codeId = await checkCode({ userId: user.id, phone: user.phone_number }, "password_reset", input.code);
  const passwordHash = await hashPassword(input.password);
  return transaction(async (client) => {
    await consumeCode(codeId, client);
    await setUserPassword(user.id, passwordHash, client);
    // The code proved the number, which also completes an unconfirmed registration.
    if (!user.is_verified) await markUserVerified(user.id, client);
    await revokeAccountSessions("user", user.id, client);
    await insertAuditLog(
      {
        actorType: "user",
        actorId: user.id,
        action: "user.password_reset",
        entityType: "user",
        entityId: user.id,
        ip: meta.ip,
      },
      client,
    );
    return openSession(userAccount({ ...user, is_verified: true }), meta, client);
  });
}

// ── Changing one's own password (every role) ─────────────────────────────────

const PASSWORDS: Record<
  AccountType,
  {
    hashOf: (id: string, q: Queryable) => Promise<string | null | undefined>;
    set: (id: string, hash: string, q: Queryable) => Promise<void>;
  }
> = {
  user: { hashOf: async (id, q) => (await findUserById(id, q))?.password_hash, set: setUserPassword },
  staff: { hashOf: async (id, q) => (await findStaffById(id, q))?.password_hash, set: setStaffPassword },
  agent: { hashOf: async (id, q) => (await findAgentById(id, q))?.password_hash, set: setAgentPassword },
  admin: { hashOf: async (id, q) => (await findAdminById(id, q))?.password_hash, set: setAdminPassword },
};

/** Replaces the password after checking the current one, ends every session and opens a new one. */
export async function changePassword(
  claims: AccessClaims,
  input: { currentPassword: string; newPassword: string },
  meta: RequestMeta,
): Promise<SignIn> {
  const store = PASSWORDS[claims.typ];
  const account = await loadAccount(claims.typ, claims.sub);
  if (!account) throw unauthorized();
  if (!account.active) throw forbidden("ACCOUNT_SUSPENDED");
  if (!(await verifyPassword(input.currentPassword, await store.hashOf(claims.sub, db())))) {
    throw badRequest("WRONG_PASSWORD");
  }
  const passwordHash = await hashPassword(input.newPassword);
  return transaction(async (client) => {
    await store.set(claims.sub, passwordHash, client);
    await revokeAccountSessions(claims.typ, claims.sub, client);
    await insertAuditLog(
      {
        actorType: claims.typ,
        actorId: claims.sub,
        action: "auth.password_change",
        entityType: claims.typ,
        entityId: claims.sub,
        ip: meta.ip,
      },
      client,
    );
    return openSession(account, meta, client);
  });
}

// ── The signed-in account ────────────────────────────────────────────────────

export async function currentAccount(claims: AccessClaims): Promise<AccountDTO> {
  const account = await loadAccount(claims.typ, claims.sub);
  if (!account) throw unauthorized();
  if (!account.active) throw forbidden("ACCOUNT_SUSPENDED");
  return account.dto;
}

/** Passengers edit their own name, email and language; staff details are managed by their admins. */
export async function updateProfile(
  claims: AccessClaims,
  input: { name?: string; email?: string | null; language?: Locale },
): Promise<AccountDTO> {
  if (claims.typ !== "user") throw forbidden("PASSENGERS_ONLY");
  await transaction(async (client) => {
    const user = await findUserById(claims.sub, client);
    if (!user) throw unauthorized();
    await updateUserProfile(user.id, { fullName: input.name, email: input.email }, client);
    if (input.language) await upsertUserLanguage(user.id, input.language, client);
    // Which details changed, not their values: the log keeps no more personal data than it needs.
    const changed = (["name", "email", "language"] as const).filter((field) => input[field] !== undefined);
    if (changed.length) {
      await insertAuditLog(
        {
          actorType: "user",
          actorId: user.id,
          action: "user.profile_update",
          entityType: "user",
          entityId: user.id,
          newData: { changed },
        },
        client,
      );
    }
  });
  return currentAccount(claims);
}
