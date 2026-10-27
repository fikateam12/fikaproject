import type { Request } from "express";
import { z } from "zod";
import { normalizeRwPhone } from "../../shared/money";
import { badRequest } from "../lib/errors";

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

/** Treats "" from an emptied form field as absent. */
export const blankToUndefined = (value: unknown) =>
  typeof value === "string" && value.trim() === "" ? undefined : value;
