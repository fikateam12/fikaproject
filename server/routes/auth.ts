import { type Request, type Response, Router } from "express";
import { z } from "zod";
import { ACCOUNT_TYPES } from "../../shared/constants";
import { config } from "../config";
import { ApiError } from "../lib/errors";
import { logger } from "../lib/logger";
import { body, byBodyField, claimsOf, rateLimit, requireAuth, validate } from "../middleware";
import * as auth from "../services/auth";
import * as google from "../services/google-auth";
import { REFRESH_COOKIE, REFRESH_COOKIE_PATH } from "../services/tokens";
import { blankToUndefined, codeSchema, emailSchema, passwordSchema, phoneSchema } from "./schemas";

export const authRouter = Router();

// ── Input ────────────────────────────────────────────────────────────────────

const registerBody = z.object({
  name: z.string().trim().min(2).max(120),
  phone: phoneSchema,
  email: z.preprocess(blankToUndefined, emailSchema.optional()).transform((v) => v ?? null),
  password: passwordSchema,
});
const loginBody = z.object({
  // "team": staff or field agent, found from the login (the staff sign-in page); "admin": the admin page.
  account: z.enum([...ACCOUNT_TYPES, "team"]).default("user"),
  login: z.string().trim().min(3).max(150),
  password: z.string().min(1).max(128),
});
const phoneBody = z.object({ phone: phoneSchema });
const verifyBody = z.object({ phone: phoneSchema, code: codeSchema });
const resetBody = z.object({ phone: phoneSchema, code: codeSchema, password: passwordSchema });
const changeBody = z.object({ currentPassword: z.string().min(1).max(128), newPassword: passwordSchema });

// SRS 8.3: at most 10 attempts a minute per IP address and per phone number (or other login).
const limits = (name: string, field = "phone") => [
  rateLimit({ name: `${name}:ip` }),
  rateLimit({ name: `${name}:id`, key: byBodyField(field) }),
];

// ── Helpers ──────────────────────────────────────────────────────────────────

function meta(req: Request): auth.RequestMeta {
  return { ip: req.ip ?? null, locale: req.locale };
}

/** The refresh token rides in an httpOnly cookie that only /api/v1/auth receives. */
function setRefreshCookie(res: Response, signIn: auth.SignIn): void {
  res.cookie(REFRESH_COOKIE, signIn.refreshToken, {
    httpOnly: true,
    secure: config.isProd,
    sameSite: "lax",
    path: REFRESH_COOKIE_PATH,
    expires: signIn.refreshExpiresAt,
  });
}

function sendSignIn(res: Response, signIn: auth.SignIn): void {
  setRefreshCookie(res, signIn);
  res.json(signIn.body);
}

function readCookie(req: Request, name: string): string | undefined {
  for (const part of (req.headers.cookie ?? "").split(";")) {
    const eq = part.indexOf("=");
    if (eq > 0 && part.slice(0, eq).trim() === name) return part.slice(eq + 1).trim();
  }
  return undefined;
}

const refreshCookie = (req: Request) => readCookie(req, REFRESH_COOKIE);

// ── Passenger registration ───────────────────────────────────────────────────

authRouter.post(
  "/auth/register",
  ...limits("register"),
  validate({ body: registerBody }),
  async (req, res) => {
    res.status(201).json(await auth.register(body(req), meta(req)));
  },
);

authRouter.post(
  "/auth/register/resend",
  ...limits("resend"),
  validate({ body: phoneBody }),
  async (req, res) => {
    res.json(await auth.resendRegistrationCode(body<{ phone: string }>(req).phone, meta(req)));
  },
);

/**
 * A new sign-in on a device ends the session the device had before, whoever it belonged to, so two
 * accounts never share one browser. Only after the new credentials were accepted.
 */
async function replaceSession(req: Request, res: Response, signIn: auth.SignIn): Promise<void> {
  await auth.logout(refreshCookie(req)).catch(() => {});
  sendSignIn(res, signIn);
}

authRouter.post("/auth/verify", ...limits("verify"), validate({ body: verifyBody }), async (req, res) => {
  await replaceSession(req, res, await auth.verifyRegistration(body(req), meta(req)));
});

// ── Sign-in, sessions ────────────────────────────────────────────────────────

authRouter.post(
  "/auth/login",
  ...limits("login", "login"),
  validate({ body: loginBody }),
  async (req, res) => {
    await replaceSession(req, res, await auth.login(body(req), meta(req)));
  },
);

// A failed refresh leaves the cookie alone: a parallel refresh in another tab may just have replaced it.
authRouter.post("/auth/refresh", async (req, res) => {
  sendSignIn(res, await auth.refresh(refreshCookie(req), meta(req)));
});

authRouter.post("/auth/logout", async (req, res) => {
  await auth.logout(refreshCookie(req));
  res.clearCookie(REFRESH_COOKIE, { path: REFRESH_COOKIE_PATH });
  res.status(204).end();
});

// ── Forgotten passwords ──────────────────────────────────────────────────────

authRouter.post(
  "/auth/password/forgot",
  ...limits("forgot"),
  validate({ body: phoneBody }),
  async (req, res) => {
    res.json(await auth.forgotPassword(body<{ phone: string }>(req).phone, meta(req)));
  },
);

authRouter.post(
  "/auth/password/reset",
  ...limits("reset"),
  validate({ body: resetBody }),
  async (req, res) => {
    await replaceSession(req, res, await auth.resetPassword(body(req), meta(req)));
  },
);

// Any signed-in account; the other sessions end and a new one replaces this one.
authRouter.post(
  "/auth/password/change",
  requireAuth,
  rateLimit({ name: "change:ip" }),
  validate({ body: changeBody }),
  async (req, res) => {
    sendSignIn(res, await auth.changePassword(claimsOf(req), body(req), meta(req)));
  },
);

// ── Continue with Google (passengers) ────────────────────────────────────────

/** A path on this site to return to; anything else (another site, "//host", "/\host") is dropped. */
function localPath(value: unknown): string | null {
  return typeof value === "string" && value.length <= 500 && /^\/(?![/\\])\S*$/.test(value) ? value : null;
}

function withQuery(path: string, query: Record<string, string | null>): string {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(query)) if (v) q.set(k, v);
  const text = q.toString();
  return text ? `${path}?${text}` : path;
}

function setGoogleCookie(res: Response, name: string, value: string, ttlSeconds: number): void {
  res.cookie(name, value, {
    httpOnly: true,
    secure: config.isProd,
    // Google sends the person back with a top-level GET, which carries "lax" cookies.
    sameSite: "lax",
    path: google.GOOGLE_COOKIE_PATH,
    maxAge: ttlSeconds * 1000,
  });
}

const clearGoogleCookie = (res: Response, name: string) =>
  res.clearCookie(name, { path: google.GOOGLE_COOKIE_PATH });

// Opened by the "Continue with Google" button: off to Google's account chooser.
authRouter.get("/auth/google", rateLimit({ name: "google:ip" }), async (req, res) => {
  const next = localPath(req.query.next);
  if (!google.googleEnabled()) {
    res.redirect(303, withQuery("/auth/login", { error: "GOOGLE_NOT_CONFIGURED", next }));
    return;
  }
  const origin = `${req.protocol}://${req.get("host")}`;
  const start = await google.startGoogleSignIn({ redirectUri: google.googleRedirectUri(origin), next });
  setGoogleCookie(res, google.GOOGLE_STATE_COOKIE, start.cookie, google.GOOGLE_STATE_TTL_SECONDS);
  res.redirect(303, start.url);
});

// Google sends the person back here (the "Authorized redirect URI").
authRouter.get("/auth/google/callback", rateLimit({ name: "google:ip" }), async (req, res) => {
  const stateCookie = readCookie(req, google.GOOGLE_STATE_COOKIE);
  clearGoogleCookie(res, google.GOOGLE_STATE_COOKIE);
  const next = localPath(await google.googleNext(stateCookie));
  const toLogin = (error: string | null) => res.redirect(303, withQuery("/auth/login", { error, next }));

  const { code, state, error } = req.query;
  // The person closed Google's screen or chose "Cancel": back to the sign-in page, nothing to report.
  if (error === "access_denied") return toLogin(null);
  if (typeof code !== "string" || typeof state !== "string") return toLogin("GOOGLE_SIGN_IN_FAILED");
  try {
    const outcome = await google.finishGoogleSignIn({ code, state, stateCookie }, meta(req));
    if (outcome.kind === "signed_in") {
      // As with a password sign-in, the session this device had before ends.
      await auth.logout(refreshCookie(req)).catch(() => {});
      setRefreshCookie(res, outcome.signIn);
      return res.redirect(303, next ?? "/");
    }
    setGoogleCookie(
      res,
      google.GOOGLE_PENDING_COOKIE,
      outcome.pendingCookie,
      google.GOOGLE_PENDING_TTL_SECONDS,
    );
    return res.redirect(303, withQuery("/auth/google", { next }));
  } catch (err) {
    if (!(err instanceof ApiError)) logger.error("Google sign-in failed", { error: String(err) });
    return toLogin(err instanceof ApiError ? err.code : "GOOGLE_SIGN_IN_FAILED");
  }
});

// The Google account waiting for a phone number: its name and email, for the page that asks for it.
authRouter.get("/auth/google/pending", async (req, res) => {
  const profile = await google.pendingGoogle(readCookie(req, google.GOOGLE_PENDING_COOKIE));
  if (!profile) throw new ApiError(400, "GOOGLE_SESSION_EXPIRED");
  res.json({ name: profile.name, email: profile.email });
});

authRouter.post(
  "/auth/google/phone",
  ...limits("google-phone"),
  validate({ body: phoneBody }),
  async (req, res) => {
    const cookie = readCookie(req, google.GOOGLE_PENDING_COOKIE);
    res.json(await google.sendGooglePhoneCode(cookie, body<{ phone: string }>(req).phone, meta(req)));
  },
);

authRouter.post(
  "/auth/google/verify",
  ...limits("google-verify"),
  validate({ body: verifyBody }),
  async (req, res) => {
    const cookie = readCookie(req, google.GOOGLE_PENDING_COOKIE);
    const signIn = await google.verifyGooglePhone(cookie, body(req), meta(req));
    clearGoogleCookie(res, google.GOOGLE_PENDING_COOKIE);
    await replaceSession(req, res, signIn);
  },
);
