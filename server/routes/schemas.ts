import type { Request } from "express";
import { z } from "zod";
import { normalizeRwPhone } from "../../shared/money";
import { config } from "../config";
import { safeEqual } from "../lib/crypto";
import { badRequest, forbidden } from "../lib/errors";

// Input fields shared by several routes.

/** A Rwandan mobile number in any common spelling, normalised to +2507XXXXXXXX. */
export const phoneSchema = z
  .string()
  .trim()
  .transform((value, ctx) => {
    const phone = normalizeRwPhone(value);
    if (!phone) {
      ctx.addIssue({ code: "custom", message: "PHONE_INVALID" });
      return z.NEVER;
    }
    return phone;
  });

export const emailSchema = z.string().trim().toLowerCase().pipe(z.email().max(150));

export const passwordSchema = z.string().min(8).max(128);

/** A 6-digit code sent by SMS. */
export const codeSchema = z
  .string()
  .trim()
  .regex(/^\d{6}$/);

/** SRS 3.3: payment requests carry an X-Idempotency-Key, so a network retry never charges twice. */
export function idempotencyKey(req: Request): string {
  const key = req.header("x-idempotency-key")?.trim();
  if (!key || !/^[\w.:-]{8,100}$/.test(key)) throw badRequest("IDEMPOTENCY_KEY_REQUIRED");
  return key;
}

/**
 * Webhooks from providers (payments, SMS reports, USSD) must carry the shared secret in the
 * X-Webhook-Secret header or as ?secret= in the callback URL. In production a webhook whose secret
 * isn't set is refused: anyone could post to it. On a development machine it is optional.
 */
export function assertWebhookSecret(req: Request, secret: string | undefined): void {
  if (!secret) {
    if (config.isProd) throw forbidden();
    return;
  }
  const given =
    req.header("x-webhook-secret") ?? (typeof req.query.secret === "string" ? req.query.secret : "");
  if (!safeEqual(given, secret)) throw forbidden();
}

/** Treats "" from an emptied form field as absent. */
export const blankToUndefined = (value: unknown) =>
  typeof value === "string" && value.trim() === "" ? undefined : value;
