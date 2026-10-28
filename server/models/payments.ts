import { db, type Queryable } from "../db";

export type PaymentStatus =
  | "pending"
  | "successful"
  | "failed"
  | "cancelled"
  | "expired"
  | "refund_due"
  | "refunded";

export interface PaymentRow {
  id: string;
  booking_id: string;
  provider: "mtn" | "airtel" | "cash";
  phone_number: string;
  status: PaymentStatus;
  amount_rwf: number;
  provider_ref: string | null;
  idempotency_key: string | null;
  failure_reason: string | null;
  created_at: Date;
}

const COLUMNS = `id, booking_id, provider, phone_number, status, amount_rwf, provider_ref, idempotency_key,
  failure_reason, created_at`;

export async function insertPayment(
  input: {
    bookingId: string;
    provider: string;
    phone: string;
    amountRwf: number;
    idempotencyKey: string | null;
  },
  q: Queryable = db(),
): Promise<string> {
  const { rows } = await q.query<{ id: string }>(
    `insert into payments (booking_id, provider, phone_number, amount_rwf, idempotency_key, status)
     values ($1, $2, $3, $4, $5, 'pending') returning id`,
    [input.bookingId, input.provider, input.phone, input.amountRwf, input.idempotencyKey],
  );
  return rows[0].id;
}

export async function findPaymentById(id: string, q: Queryable = db()): Promise<PaymentRow | null> {
  return (await q.query<PaymentRow>(`select ${COLUMNS} from payments where id = $1`, [id])).rows[0] ?? null;
}

/** A booking has one payment; its id is the external ID sent to the provider (SRS 7.1). */
export async function findPaymentByBookingId(
  bookingId: string,
  q: Queryable = db(),
): Promise<PaymentRow | null> {
  const { rows } = await q.query<PaymentRow>(`select ${COLUMNS} from payments where booking_id = $1`, [
    bookingId,
  ]);
  return rows[0] ?? null;
}

export async function findPaymentByIdempotencyKey(
  key: string,
  q: Queryable = db(),
): Promise<PaymentRow | null> {
  const { rows } = await q.query<PaymentRow>(`select ${COLUMNS} from payments where idempotency_key = $1`, [
    key,
  ]);
  return rows[0] ?? null;
}

export async function findPaymentByProviderRef(
  provider: string,
  providerRef: string,
  q: Queryable = db(),
): Promise<PaymentRow | null> {
  const { rows } = await q.query<PaymentRow>(
    `select ${COLUMNS} from payments where provider = $1 and provider_ref = $2`,
    [provider, providerRef],
  );
  return rows[0] ?? null;
}

/** Locks the payment for the rest of the transaction, so a callback is applied once. */
export async function lockPayment(id: string, q: Queryable): Promise<PaymentRow | null> {
  return (
    (await q.query<PaymentRow>(`select ${COLUMNS} from payments where id = $1 for update`, [id])).rows[0] ??
    null
  );
}

export async function setPaymentProviderRef(
  id: string,
  providerRef: string,
  q: Queryable = db(),
): Promise<void> {
  await q.query("update payments set provider_ref = $2, updated_at = now() where id = $1", [id, providerRef]);
}

export async function updatePayment(
  id: string,
  input: { status: PaymentStatus; failureReason?: string | null; platformFeeRwf?: number; paid?: boolean },
  q: Queryable,
): Promise<void> {
  await q.query(
    `update payments set status = $2, failure_reason = coalesce($3, failure_reason),
       platform_fee_rwf = coalesce($4, platform_fee_rwf),
       paid_at = case when $5 then now() else paid_at end, updated_at = now()
     where id = $1`,
    [id, input.status, input.failureReason ?? null, input.platformFeeRwf ?? null, input.paid ?? false],
  );
}

/** The booking's hold ran out before the payment answered (SRS 7.1: the transaction becomes EXPIRED). */
export async function expirePendingPayment(bookingId: string, q: Queryable): Promise<void> {
  await q.query(
    `update payments set status = 'expired', failure_reason = coalesce(failure_reason, 'Not paid within 60 seconds'),
       updated_at = now()
     where booking_id = $1 and status = 'pending'`,
    [bookingId],
  );
}

/** Mobile Money payments still waiting for an answer, oldest first (live providers are polled). */
export async function findPendingPayments(
  options: { olderThanSeconds: number; newerThanSeconds: number; limit: number },
  q: Queryable = db(),
): Promise<PaymentRow[]> {
  const { rows } = await q.query<PaymentRow>(
    `select ${COLUMNS} from payments
     where status = 'pending' and provider_ref is not null
       and created_at < now() - make_interval(secs => $1) and created_at > now() - make_interval(secs => $2)
     order by created_at limit $3`,
    [options.olderThanSeconds, options.newerThanSeconds, options.limit],
  );
  return rows;
}

/** The raw callback as received, before anything is decided from it. */
export async function insertCallback(
  input: { paymentId: string | null; provider: string; payload: unknown; status: string },
  q: Queryable = db(),
): Promise<void> {
  await q.query(
    "insert into mobile_money_callbacks (payment_id, provider, raw_payload, status) values ($1, $2, $3, $4)",
    [
      input.paymentId,
      input.provider,
      JSON.stringify(input.payload ?? null).slice(0, 20_000),
      input.status.slice(0, 20),
    ],
  );
}

export async function insertRefund(
  input: { paymentId: string; amountRwf: number; reason: string },
  q: Queryable,
): Promise<void> {
  await q.query(
    "insert into payment_refunds (payment_id, amount_rwf, reason, status) values ($1, $2, $3, 'pending')",
    [input.paymentId, input.amountRwf, input.reason],
  );
}

export async function insertPlatformFee(
  input: { paymentId: string; companyId: string; feeRwf: number; percentage: number },
  q: Queryable,
): Promise<void> {
  await q.query(
    "insert into platform_fees (payment_id, company_id, fee_rwf, percentage) values ($1, $2, $3, $4)",
    [input.paymentId, input.companyId, input.feeRwf, input.percentage],
  );
}
