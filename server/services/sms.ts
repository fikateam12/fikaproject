import { smsProvider } from "../integrations/messaging";
import { background } from "../lib/background";
import { decrypt, encrypt } from "../lib/crypto";
import { errorFields, logger } from "../lib/logger";
import {
  claimDueSms,
  findSmsById,
  insertSms,
  markSmsAttemptFailed,
  markSmsSent,
  updateSmsDelivery,
} from "../models/sms";

// The SMS gateway (SRS 7.2). Every message is logged in sms_messages with its delivery status
// (sent, delivered, undeliverable, failed). The first attempt starts at once; when the gateway
// fails, the message is retried twice within 5 minutes. A gateway outage never fails the action
// that sends the message (SRS 8.4): the message stays queued.

const RETRY_DELAYS_MS = [60_000, 4 * 60_000];

export interface TextMessage {
  to: string;
  /** What the message is for: verification, ticket, … */
  purpose: string;
  body: string;
  language?: string | null;
  bookingId?: string | null;
}

async function attempt(id: string): Promise<boolean> {
  const sms = await findSmsById(id);
  if (!sms || (sms.status !== "queued" && sms.status !== "failed")) return false;
  const body = decrypt(sms.body_encrypted);
  const provider = smsProvider();
  if (body === null) {
    await markSmsAttemptFailed(id, provider.name, "Message text can't be decrypted", null);
    return false;
  }
  try {
    const { providerRef } = await provider.send(sms.to_phone, body);
    await markSmsSent(id, provider.name, providerRef ?? null);
    return true;
  } catch (err) {
    const delay = RETRY_DELAYS_MS[sms.attempts];
    const next = delay === undefined ? null : new Date(Date.now() + delay);
    await markSmsAttemptFailed(id, provider.name, (err as Error).message ?? String(err), next);
    logger.warn("SMS not sent", {
      id,
      purpose: sms.purpose,
      retry: next?.toISOString() ?? "none",
      ...errorFields(err),
    });
    return false;
  }
}

/**
 * Logs the message and sends it. With `wait`, resolves after the first attempt (a person is
 * waiting for a verification code); otherwise sending happens in the background.
 */
export async function sendTextMessage(message: TextMessage, options: { wait?: boolean } = {}): Promise<void> {
  const id = await insertSms({
    to: message.to,
    purpose: message.purpose,
    language: message.language ?? null,
    bodyEncrypted: encrypt(message.body),
    bookingId: message.bookingId ?? null,
  });
  const sending = attempt(id).catch((err) => {
    logger.error("SMS attempt crashed", { id, ...errorFields(err) });
    return false;
  });
  if (options.wait) await sending;
  else background("SMS attempt crashed", sending);
}

/** Retries the messages whose next attempt is due (run every 30 seconds). */
export async function retryDueSms(): Promise<number> {
  let sent = 0;
  for (const id of await claimDueSms(20)) {
    if (await attempt(id)) sent += 1;
  }
  return sent;
}

/** Africa's Talking delivery report statuses. */
export async function recordSmsDelivery(providerRef: string, providerStatus: string): Promise<boolean> {
  if (providerStatus === "Success") return updateSmsDelivery(providerRef, "delivered");
  if (["Failed", "Rejected", "AbsentSubscriber", "Expired"].includes(providerStatus)) {
    return updateSmsDelivery(providerRef, "undeliverable");
  }
  return false;
}
