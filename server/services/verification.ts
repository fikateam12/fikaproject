import type { Locale } from "../../shared/constants";
import { getTranslator } from "../../shared/i18n/catalog";
import { maskPhone } from "../../shared/money";
import type { CodeSentResponse } from "../../shared/types";
import { type Queryable, transaction } from "../db";
import { sendSms } from "../integrations/messaging";
import { hashSecret, randomDigits, safeEqual } from "../lib/crypto";
import { ApiError, badRequest } from "../lib/errors";
import {
  type CodeType,
  claimCode,
  closeOpenCodes,
  codeStats,
  deleteVerificationCode,
  findLatestOpenCode,
  insertVerificationCode,
  useCodeAttempt,
} from "../models/verification-codes";

// Codes that prove a person holds a phone number, sent by SMS (SRS 7.2): 6 digits, valid for
// 10 minutes, at most one a minute and 5 an hour per number, 5 tries each. Only a keyed hash is
// stored, bound to the number and the purpose, so a code can't be reused for anything else.

export const CODE_TTL_SECONDS = 10 * 60;
export const RESEND_AFTER_SECONDS = 60;
const MAX_CODES_PER_HOUR = 5;
const MAX_ATTEMPTS = 5;

export interface CodeRecipient {
  userId: string;
  phone: string;
}

function hashCode(code: string, type: CodeType, phone: string): string {
  return hashSecret(code, `${type}:${phone}`);
}

/** What the client is told after a code request, also when nothing was sent (no account enumeration). */
export function codeSentResponse(phone: string): CodeSentResponse {
  return { destination: maskPhone(phone), expiresIn: CODE_TTL_SECONDS, resendIn: RESEND_AFTER_SECONDS };
}

/** Sends a new code by SMS, retiring older ones. 429 RATE_LIMITED when asked too soon or too often. */
export async function sendCode(to: CodeRecipient, type: CodeType, locale: Locale): Promise<CodeSentResponse> {
  const now = Date.now();
  const sent = await codeStats(to.userId, type, new Date(now - 3_600_000));
  if (sent.last_at && now - sent.last_at.getTime() < RESEND_AFTER_SECONDS * 1000) {
    const retryAfter = Math.ceil((sent.last_at.getTime() + RESEND_AFTER_SECONDS * 1000 - now) / 1000);
    throw new ApiError(429, "RATE_LIMITED", { retryAfter });
  }
  if (sent.count >= MAX_CODES_PER_HOUR && sent.first_at) {
    throw new ApiError(429, "RATE_LIMITED", {
      retryAfter: Math.ceil((sent.first_at.getTime() + 3_600_000 - now) / 1000),
    });
  }

  const code = randomDigits(6);
  const expiresAt = new Date(now + CODE_TTL_SECONDS * 1000);
  const id = await transaction(async (client) => {
    await closeOpenCodes(to.userId, type, client);
    return insertVerificationCode(to.userId, type, hashCode(code, type, to.phone), expiresAt, client);
  });
  const text = getTranslator(locale)("notifications.otpSms", { code, minutes: CODE_TTL_SECONDS / 60 });
  try {
    await sendSms(to.phone, text);
  } catch {
    // Nothing reached the phone, so the request doesn't count against the limits.
    await deleteVerificationCode(id);
    throw new ApiError(502, "SMS_FAILED");
  }
  return codeSentResponse(to.phone);
}

/** Like sendCode, but a code sent moments ago (a double submit) still works, so it answers as if sent. */
export async function sendCodeUnlessRecent(
  to: CodeRecipient,
  type: CodeType,
  locale: Locale,
): Promise<CodeSentResponse> {
  try {
    return await sendCode(to, type, locale);
  } catch (err) {
    if (!(err instanceof ApiError && err.code === "RATE_LIMITED")) throw err;
    const retryAfter = (err.details as { retryAfter?: number } | undefined)?.retryAfter;
    return { ...codeSentResponse(to.phone), resendIn: retryAfter ?? RESEND_AFTER_SECONDS };
  }
}

/**
 * Checks a code the person typed and counts the attempt (kept even when the request fails).
 * Returns the code's id, which the caller passes to consumeCode() in its own transaction.
 */
export async function checkCode(to: CodeRecipient, type: CodeType, code: string): Promise<string> {
  const open = await findLatestOpenCode(to.userId, type);
  if (!open || open.expires_at.getTime() <= Date.now()) throw badRequest("OTP_EXPIRED");
  const attempts = await useCodeAttempt(open.id, MAX_ATTEMPTS);
  if (attempts === null) throw new ApiError(429, "OTP_TOO_MANY_ATTEMPTS");
  if (!safeEqual(open.code, hashCode(code, type, to.phone))) {
    if (attempts >= MAX_ATTEMPTS) throw new ApiError(429, "OTP_TOO_MANY_ATTEMPTS");
    throw badRequest("OTP_INVALID", { attemptsLeft: MAX_ATTEMPTS - attempts });
  }
  return open.id;
}

/** Uses up a checked code; fails when a parallel request used it first. */
export async function consumeCode(id: string, q: Queryable): Promise<void> {
  if (!(await claimCode(id, q))) throw badRequest("OTP_EXPIRED");
}
