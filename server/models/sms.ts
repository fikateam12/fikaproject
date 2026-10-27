import { db, type Queryable } from "../db";

export type SmsStatus = "queued" | "sent" | "delivered" | "undeliverable" | "failed";

export interface SmsRow {
  id: string;
  to_phone: string;
  purpose: string;
  body_encrypted: string;
  status: SmsStatus;
  attempts: number;
}

export async function insertSms(
  input: {
    to: string;
    purpose: string;
    language: string | null;
    bodyEncrypted: string;
    bookingId: string | null;
  },
  q: Queryable = db(),
): Promise<string> {
  const { rows } = await q.query<{ id: string }>(
    `insert into sms_messages (to_phone, purpose, language, body_encrypted, booking_id, next_attempt_at)
     values ($1, $2, $3, $4, $5, now()) returning id`,
    [input.to, input.purpose, input.language, input.bodyEncrypted, input.bookingId],
  );
  return rows[0].id;
}

export async function findSmsById(id: string, q: Queryable = db()): Promise<SmsRow | null> {
  const { rows } = await q.query<SmsRow>(
    "select id, to_phone, purpose, body_encrypted, status, attempts from sms_messages where id = $1",
    [id],
  );
  return rows[0] ?? null;
}

export async function markSmsSent(
  id: string,
  provider: string,
  providerRef: string | null,
  q: Queryable = db(),
): Promise<void> {
  await q.query(
    `update sms_messages set status = 'sent', provider = $2, provider_ref = $3, attempts = attempts + 1,
       next_attempt_at = null, last_error = null, sent_at = now(), updated_at = now()
     where id = $1`,
    [id, provider, providerRef],
  );
}

/** A failed attempt: queued again for nextAttemptAt, or failed for good when it is null. */
export async function markSmsAttemptFailed(
  id: string,
  provider: string,
  error: string,
  nextAttemptAt: Date | null,
  q: Queryable = db(),
): Promise<void> {
  await q.query(
    `update sms_messages set status = case when $4::timestamptz is null then 'failed' else 'queued' end,
       provider = $2, last_error = $3, attempts = attempts + 1, next_attempt_at = $4, updated_at = now()
     where id = $1`,
    [id, provider, error.slice(0, 500), nextAttemptAt],
  );
}

/**
 * Claims queued messages whose retry is due, for one instance at a time: each claimed message is
 * pushed two minutes ahead, so another instance won't pick it up while it is being sent.
 */
export async function claimDueSms(limit: number, q: Queryable = db()): Promise<string[]> {
  const { rows } = await q.query<{ id: string }>(
    `update sms_messages set next_attempt_at = now() + interval '2 minutes'
     where id in (
       select id from sms_messages
       where status = 'queued' and attempts > 0 and next_attempt_at <= now()
       order by next_attempt_at limit $1 for update skip locked
     )
     returning id`,
    [limit],
  );
  return rows.map((r) => r.id);
}

/** Delivery report from the SMS gateway. */
export async function updateSmsDelivery(
  providerRef: string,
  status: "delivered" | "undeliverable",
  q: Queryable = db(),
): Promise<boolean> {
  const { rowCount } = await q.query(
    "update sms_messages set status = $2, updated_at = now() where provider_ref = $1",
    [providerRef, status],
  );
  return rowCount === 1;
}
