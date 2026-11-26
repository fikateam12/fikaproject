import { type Request, type Response, Router } from "express";
import { z } from "zod";
import { ACCOUNT_TYPES } from "../../shared/constants";
import { config } from "../config";
import { body, byBodyField, claimsOf, rateLimit, requireAuth, validate } from "../middleware";
import * as auth from "../services/auth";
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
function sendSignIn(res: Response, signIn: auth.SignIn): void {
  res.cookie(REFRESH_COOKIE, signIn.refreshToken, {
    httpOnly: true,
    secure: config.isProd,
    sameSite: "lax",
    path: REFRESH_COOKIE_PATH,
    expires: signIn.refreshExpiresAt,
  });
  res.json(signIn.body);
}

function refreshCookie(req: Request): string | undefined {
  for (const part of (req.headers.cookie ?? "").split(";")) {
    const eq = part.indexOf("=");
    if (eq > 0 && part.slice(0, eq).trim() === REFRESH_COOKIE) return part.slice(eq + 1).trim();
  }
  return undefined;
}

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
