import type { NextFunction, Request, RequestHandler, Response } from "express";
import { ZodError, type ZodType } from "zod";
import { duplicateText, forbiddenText, issueOf, validationText } from "../../shared/form-errors";
import { resolveLocale } from "../../shared/i18n";
import { getTranslator } from "../../shared/i18n/catalog";
import { normalizeRwPhone } from "../../shared/money";
import type { Scope } from "../../shared/permissions";
import { config } from "../config";
import { isDatabaseBusy } from "../db";
import { randomToken } from "../lib/crypto";
import { ApiError, forbidden, unauthorized } from "../lib/errors";
import { errorFields, logger } from "../lib/logger";
import { noteAgentActivity } from "../services/agent-performance";
import { consumeRateLimit, DEFAULT_LIMIT } from "../services/rate-limits";
import { recordApiRequest } from "../services/telemetry";
import { type AccessClaims, verifyAccessToken } from "../services/tokens";

// ── Request context, logging, security headers, CORS ─────────────────────────

export const requestContext: RequestHandler = (req, res, next) => {
  req.requestId = randomToken(8);
  req.valid = {};
  req.locale = resolveLocale(
    (req.headers["x-fika-locale"] as string | undefined) ?? req.headers["accept-language"],
  );
  res.setHeader("X-Request-Id", req.requestId);
  next();
};

export const requestLogger: RequestHandler = (req, res, next) => {
  const started = process.hrtime.bigint();
  res.on("finish", () => {
    // req.path is relative to the router by now; the original URL is not.
    // Without the query string, which can hold a searched name or phone number (SRS 8.3).
    const url = req.originalUrl.split("?")[0];
    if (url === "/api/v1/health") return;
    const ms = Number(process.hrtime.bigint() - started) / 1e6;
    const fields = { status: res.statusCode, ms: Math.round(ms), id: req.requestId };
    if (res.statusCode >= 500) logger.error(`${req.method} ${url}`, fields);
    else logger.debug(`${req.method} ${url}`, fields);
    // API monitoring (SRS 2.1): grouped by route pattern, never by the ids in the URL.
    recordApiRequest({
      method: req.method,
      path: req.route ? `/api/v1${String(req.route.path)}` : "(no route)",
      status: res.statusCode,
      ms,
      actorType: req.auth?.typ ?? null,
      actorId: req.auth?.sub ?? null,
      ip: req.ip ?? null,
      requestId: req.requestId ?? null,
      at: new Date(),
    });
  });
  next();
};

export const securityHeaders: RequestHandler = (_req, res, next) => {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("Referrer-Policy", "no-referrer");
  res.setHeader("Cross-Origin-Resource-Policy", "same-site");
  // Answers carry personal data (SRS 8.3): no browser or proxy keeps them. Public routes that may be
  // cached (locations, logos) set their own.
  res.setHeader("Cache-Control", "no-store");
  if (config.isProd) res.setHeader("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
  next();
};

export const cors: RequestHandler = (req, res, next) => {
  const origin = req.headers.origin;
  if (origin && config.corsOrigins.includes(origin.replace(/\/$/, ""))) {
    res.setHeader("Access-Control-Allow-Origin", origin);
    res.setHeader("Access-Control-Allow-Credentials", "true");
    res.setHeader("Vary", "Origin");
    if (req.method === "OPTIONS") {
      res.setHeader("Access-Control-Allow-Methods", "GET,POST,PATCH,PUT,DELETE,OPTIONS");
      res.setHeader(
        "Access-Control-Allow-Headers",
        "Authorization,Content-Type,X-Fika-Locale,X-Idempotency-Key,X-Webhook-Secret",
      );
      res.setHeader("Access-Control-Max-Age", "600");
      res.status(204).end();
      return;
    }
  }
  next();
};

// ── Validation ───────────────────────────────────────────────────────────────

export function validate(schemas: { body?: ZodType; query?: ZodType; params?: ZodType }): RequestHandler {
  return (req, _res, next) => {
    try {
      if (schemas.body) req.valid.body = schemas.body.parse(req.body ?? {});
      if (schemas.query) req.valid.query = schemas.query.parse(req.query ?? {});
      if (schemas.params) req.valid.params = schemas.params.parse(req.params ?? {});
      next();
    } catch (err) {
      next(err);
    }
  };
}

export function body<T>(req: Request): T {
  return req.valid.body as T;
}
export function query<T>(req: Request): T {
  return req.valid.query as T;
}

// ── Authentication and permissions (SRS 2.2, 8.3) ────────────────────────────

/** Reads the bearer access token, if any. Invalid or expired tokens leave the request anonymous. */
export const authenticate: RequestHandler = async (req, _res, next) => {
  const header = req.headers.authorization;
  if (header?.startsWith("Bearer "))
    req.auth = (await verifyAccessToken(header.slice(7).trim())) ?? undefined;
  // A field agent's requests mark the hours they worked (SRS 2.1 "active hours").
  if (req.auth?.typ === "agent") noteAgentActivity(req.auth.sub);
  next();
};

export const requireAuth: RequestHandler = (req, _res, next) => {
  next(req.auth ? undefined : unauthorized());
};

/** The signed-in account of a request that passed requireAuth or requireScope. */
export function claimsOf(req: Request): AccessClaims {
  if (!req.auth) throw unauthorized();
  return req.auth;
}

/** Lets the request through when the access token carries at least one of the scopes. */
export function requireScope(...scopes: Scope[]): RequestHandler {
  return (req, _res, next) => {
    if (!req.auth) return next(unauthorized());
    // The refusal names what was needed, so the person is told what their account can't do.
    next(
      scopes.some((scope) => req.auth?.scp.includes(scope))
        ? undefined
        : forbidden("FORBIDDEN", { needed: scopes }),
    );
  };
}

// ── Rate limiting (SRS 8.3; counters live in PostgreSQL so every API instance shares them) ──

export function rateLimit(options: {
  name: string;
  /** What to count by; the client IP address by default. Requests without a key aren't counted. */
  key?: (req: Request) => string | null;
  max?: number;
  windowMs?: number;
}): RequestHandler {
  const limit = {
    max: options.max ?? DEFAULT_LIMIT.max,
    windowMs: options.windowMs ?? DEFAULT_LIMIT.windowMs,
  };
  return async (req, res, next) => {
    const id = options.key ? options.key(req) : (req.ip ?? null);
    if (!id) return next();
    try {
      const { allowed, retryAfter } = await consumeRateLimit(`${options.name}:${id}`, limit);
      if (!allowed) {
        res.setHeader("Retry-After", String(retryAfter));
        return next(new ApiError(429, "RATE_LIMITED", { retryAfter }));
      }
    } catch (err) {
      // Fail closed: a request that couldn't be counted isn't let through, or an outage of the
      // counters would lift the limits on sign-in, payments and codes (SRS 8.3). The client is told
      // to come back, as under a surge (SRS 8.4).
      logger.warn("Rate limit check failed: request refused", errorFields(err));
      res.setHeader("Retry-After", "3");
      return next(new ApiError(503, "SERVICE_BUSY", { retryAfter: 3 }));
    }
    next();
  };
}

/** Counts by the phone number, email or agent code in a body field (07… and +2507… count together). */
export function byBodyField(field: string): (req: Request) => string | null {
  return (req) => {
    const value = (req.body as Record<string, unknown> | undefined)?.[field];
    if (typeof value !== "string" || !value.trim()) return null;
    return normalizeRwPhone(value) ?? value.trim().toLowerCase().slice(0, 150);
  };
}

// ── Errors ───────────────────────────────────────────────────────────────────

export function notFoundHandler(_req: Request, _res: Response, next: NextFunction): void {
  next(new ApiError(404, "NOT_FOUND"));
}

export function errorHandler(err: unknown, req: Request, res: Response, _next: NextFunction): void {
  const t = getTranslator(req.locale ?? "en");
  if (err instanceof ZodError) {
    // Each field at fault and what is wrong with it, e.g. "Password: use at least 8 characters."
    const details = err.issues.map((i) => issueOf(i as Parameters<typeof issueOf>[0]));
    res.status(400).json({
      error: {
        code: "VALIDATION_ERROR",
        message: validationText(details, t) ?? t("errors.VALIDATION_ERROR"),
        details,
      },
    });
    return;
  }
  if (err instanceof ApiError) {
    // A refusal says which account is signed in, so "no permission" is never a mystery.
    const details =
      err.code === "FORBIDDEN" && req.auth
        ? { role: req.auth.role, ...(err.details as object | undefined) }
        : err.details;
    const specific =
      err.code === "VALIDATION_ERROR"
        ? validationText(details, t)
        : err.code === "DUPLICATE"
          ? duplicateText(details, t)
          : err.code === "FORBIDDEN"
            ? forbiddenText(details, t)
            : null;
    res.status(err.status).json({
      error: { code: err.code, message: specific ?? t(`errors.${err.code}`), details },
    });
    return;
  }
  // PostgreSQL unique violation: report the column ("Key (email)=(…) already exists"), never the value.
  if ((err as { code?: string }).code === "23505") {
    const field = /^Key \(([^)]+)\)/.exec((err as { detail?: string }).detail ?? "")?.[1];
    const details = field ? { field } : undefined;
    res.status(409).json({
      error: { code: "DUPLICATE", message: duplicateText(details, t) ?? t("errors.DUPLICATE"), details },
    });
    return;
  }
  // Graceful degradation (SRS 8.4): under a surge the client is told to come back, not that it
  // failed; retries are safe (reads, and checkouts with their idempotency key).
  if (isDatabaseBusy(err)) {
    logger.warn("Database busy: request refused", { id: req.requestId, path: req.originalUrl.split("?")[0] });
    res.setHeader("Retry-After", "3");
    res.status(503).json({
      error: { code: "SERVICE_BUSY", message: t("errors.SERVICE_BUSY"), details: { retryAfter: 3 } },
    });
    return;
  }
  if ((err as { type?: string }).type === "entity.too.large") {
    res.status(413).json({ error: { code: "FILE_TOO_LARGE", message: t("errors.FILE_TOO_LARGE") } });
    return;
  }
  logger.error("Unhandled API error", {
    id: req.requestId,
    path: req.originalUrl.split("?")[0],
    ...errorFields(err),
  });
  res.status(500).json({
    error: { code: "INTERNAL", message: t("errors.INTERNAL"), details: { requestId: req.requestId } },
  });
}
