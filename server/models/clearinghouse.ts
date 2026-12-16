import { db, type Queryable } from "../db";

// ── Automatic reconciliation (SRS 8.2) ───────────────────────────────────────

/** Provider statuses meaning paid, and meaning not paid (MTN and Airtel spellings). */
const PAID = "('SUCCESSFUL', 'TS')";
const NOT_PAID = "('FAILED', 'TF', 'REJECTED', 'EXPIRED', 'CANCELLED')";

/**
 * Each check finds one kind of mismatch between payments, provider callbacks and bookings, as rows of
 * (subject, payment, booking, callback, details). Fixed SQL only.
 */
const CHECKS: Record<string, string> = {
  // The money arrived but the booking isn't confirmed (late payments are refund_due, not successful).
  paid_not_booked: `select p.id as subject_id, p.id as payment_id, b.id as booking_id, null::uuid as callback_id,
      json_build_object('bookingStatus', b.status, 'amountRwf', p.amount_rwf)::text as details
    from payments p join bookings b on b.id = p.booking_id
    where p.status = 'successful' and b.status <> 'confirmed'`,
  // A confirmed booking whose payment didn't succeed.
  booked_not_paid: `select b.id as subject_id, p.id as payment_id, b.id as booking_id, null::uuid as callback_id,
      json_build_object('paymentStatus', coalesce(p.status, 'none'))::text as details
    from bookings b left join payments p on p.booking_id = b.id
    where b.status = 'confirmed' and (p.id is null or p.status <> 'successful')`,
  // The amount charged differs from the booking's price.
  amount_mismatch: `select p.id as subject_id, p.id as payment_id, b.id as booking_id, null::uuid as callback_id,
      json_build_object('paymentRwf', p.amount_rwf, 'bookingRwf', b.total_amount_rwf)::text as details
    from payments p join bookings b on b.id = p.booking_id
    where p.status in ('successful', 'refund_due', 'refunded') and round(p.amount_rwf) <> round(b.total_amount_rwf)`,
  // The provider said paid while FIKA recorded no payment, or the other way round (5 minutes' grace).
  callback_conflict: `select c.id as subject_id, p.id as payment_id, p.booking_id, c.id as callback_id,
      json_build_object('providerStatus', c.status, 'paymentStatus', p.status)::text as details
    from mobile_money_callbacks c join payments p on p.id = c.payment_id
    where c.received_at < now() - interval '5 minutes'
      and ((c.status in ${PAID} and p.status in ('pending', 'failed', 'cancelled', 'expired'))
        or (c.status in ${NOT_PAID} and p.status = 'successful'))`,
  // A callback for no known payment.
  unmatched_callback: `select c.id as subject_id, null::uuid as payment_id, null::uuid as booking_id, c.id as callback_id,
      json_build_object('provider', c.provider, 'providerStatus', c.status)::text as details
    from mobile_money_callbacks c where c.payment_id is null`,
  // Still pending long after its 60-second hold: the expiry job or the provider failed.
  stuck_pending: `select p.id as subject_id, p.id as payment_id, p.booking_id, null::uuid as callback_id,
      json_build_object('since', p.created_at)::text as details
    from payments p where p.status = 'pending' and p.created_at < now() - interval '15 minutes'`,
};

/** Flags every mismatch not flagged yet; returns how many were new. */
export async function flagDiscrepancies(q: Queryable = db()): Promise<number> {
  let added = 0;
  for (const [kind, sql] of Object.entries(CHECKS)) {
    const { rowCount } = await q.query(
      `insert into payment_discrepancies (kind, subject_id, payment_id, booking_id, callback_id, details)
       select $1, x.subject_id, x.payment_id, x.booking_id, x.callback_id, x.details from (${sql}) x
       on conflict (kind, subject_id) do nothing`,
      [kind],
    );
    added += rowCount ?? 0;
  }
  return added;
}

export interface DiscrepancyRow {
  id: string;
  kind: string;
  payment_id: string | null;
  booking_id: string | null;
  callback_id: string | null;
  booking_reference: string | null;
  company_name: string | null;
  provider: string | null;
  amount_rwf: number | null;
  details: string | null;
  detected_at: Date;
  resolved_at: Date | null;
  resolved_by_name: string | null;
  resolution_note: string | null;
}

export async function findDiscrepancies(
  options: { open: boolean; limit: number; offset: number },
  q: Queryable = db(),
): Promise<{ rows: DiscrepancyRow[]; total: number }> {
  const { rows } = await q.query<DiscrepancyRow & { total: number }>(
    `select x.id, x.kind, x.payment_id, x.booking_id, x.callback_id, b.booking_reference, co.name as company_name,
       coalesce(p.provider, cb.provider) as provider, round(p.amount_rwf)::int as amount_rwf, x.details,
       x.detected_at, x.resolved_at, a.full_name as resolved_by_name, x.resolution_note,
       count(*) over ()::int as total
     from payment_discrepancies x
     left join payments p on p.id = x.payment_id
     left join bookings b on b.id = x.booking_id
     left join trips t on t.id = b.trip_id
     left join routes r on r.id = t.route_id
     left join companies co on co.id = r.company_id
     left join mobile_money_callbacks cb on cb.id = x.callback_id
     left join admins a on a.id = x.resolved_by
     where (x.resolved_at is null) = $1
     order by x.detected_at desc limit $2 offset $3`,
    [options.open, options.limit, options.offset],
  );
  return { rows, total: rows[0]?.total ?? 0 };
}

export async function resolveDiscrepancy(
  id: string,
  input: { adminId: string; note: string },
  q: Queryable = db(),
): Promise<boolean> {
  const { rowCount } = await q.query(
    `update payment_discrepancies set resolved_at = now(), resolved_by = $2, resolution_note = $3
     where id = $1 and resolved_at is null`,
    [id, input.adminId, input.note],
  );
  return rowCount === 1;
}

export async function countOpenDiscrepancies(q: Queryable = db()): Promise<number> {
  const { rows } = await q.query<{ n: number }>(
    "select count(*)::int as n from payment_discrepancies where resolved_at is null",
  );
  return rows[0].n;
}

// ── Refunds of late payments (SRS 7.1) ───────────────────────────────────────

export interface RefundRow {
  id: string;
  payment_id: string;
  amount_rwf: number;
  reason: string | null;
  status: "pending" | "completed";
  created_at: Date;
  completed_at: Date | null;
  reference: string | null;
  provider: string;
  phone_number: string;
  booking_reference: string;
  completed_by_name: string | null;
}

export async function findRefunds(
  options: { status: "pending" | "completed"; limit: number; offset: number },
  q: Queryable = db(),
): Promise<{ rows: RefundRow[]; total: number }> {
  const { rows } = await q.query<RefundRow & { total: number }>(
    `select f.id, f.payment_id, round(f.amount_rwf)::int as amount_rwf, f.reason, f.status, f.created_at,
       f.completed_at, f.reference, p.provider, p.phone_number, b.booking_reference,
       a.full_name as completed_by_name, count(*) over ()::int as total
     from payment_refunds f
     join payments p on p.id = f.payment_id
     join bookings b on b.id = p.booking_id
     left join admins a on a.id = f.completed_by
     where f.status = $1
     order by f.created_at desc limit $2 offset $3`,
    [options.status, options.limit, options.offset],
  );
  return { rows, total: rows[0]?.total ?? 0 };
}

export async function findPendingRefundTotals(
  q: Queryable = db(),
): Promise<{ count: number; amount_rwf: number }> {
  const { rows } = await q.query<{ count: number; amount_rwf: number }>(
    `select count(*)::bigint as count, round(coalesce(sum(amount_rwf), 0))::bigint as amount_rwf
     from payment_refunds where status = 'pending'`,
  );
  return rows[0];
}

/** Records that a refund was paid back; the payment becomes refunded. False if it wasn't pending. */
export async function completeRefund(
  id: string,
  input: { adminId: string; reference: string },
  q: Queryable = db(),
): Promise<{ payment_id: string; amount_rwf: number } | null> {
  const { rows } = await q.query<{ payment_id: string; amount_rwf: number }>(
    `update payment_refunds set status = 'completed', completed_at = now(), completed_by = $2, reference = $3
     where id = $1 and status = 'pending'
     returning payment_id, round(amount_rwf)::int as amount_rwf`,
    [id, input.adminId, input.reference],
  );
  if (!rows[0]) return null;
  await q.query(
    "update payments set status = 'refunded', updated_at = now() where id = $1 and status = 'refund_due'",
    [rows[0].payment_id],
  );
  return rows[0];
}

// ── Payouts to bus companies ─────────────────────────────────────────────────

export interface BalanceRow {
  company_id: string;
  company_name: string;
  payments: number;
  momo_rwf: number;
  momo_fees_rwf: number;
  cash_fees_rwf: number;
  since: Date;
}

const BALANCE_SUMS = `count(*)::int as payments,
  round(coalesce(sum(p.amount_rwf) filter (where p.provider in ('mtn', 'airtel')), 0))::bigint as momo_rwf,
  round(coalesce(sum(f.fee_rwf) filter (where p.provider in ('mtn', 'airtel')), 0))::bigint as momo_fees_rwf,
  round(coalesce(sum(f.fee_rwf) filter (where p.provider = 'cash'), 0))::bigint as cash_fees_rwf,
  min(f.created_at) as since`;

/** What each company is owed (or owes) for the paid tickets not settled yet, up to `until`. */
export async function findBalances(until: Date, q: Queryable = db()): Promise<BalanceRow[]> {
  const { rows } = await q.query<BalanceRow>(
    `select f.company_id, c.name as company_name, ${BALANCE_SUMS}
     from platform_fees f join payments p on p.id = f.payment_id join companies c on c.id = f.company_id
     where not f.settled and f.created_at <= $1
     group by f.company_id, c.name
     order by c.name`,
    [until],
  );
  return rows;
}

/** Locks one company's unsettled commission rows up to `until` and sums them. */
export async function lockCompanyBalance(
  companyId: string,
  until: Date,
  q: Queryable,
): Promise<Omit<BalanceRow, "company_name"> | null> {
  await q.query(
    "select id from platform_fees where company_id = $1 and not settled and created_at <= $2 for update",
    [companyId, until],
  );
  const { rows } = await q.query<Omit<BalanceRow, "company_name">>(
    `select f.company_id, ${BALANCE_SUMS}
     from platform_fees f join payments p on p.id = f.payment_id
     where f.company_id = $1 and not f.settled and f.created_at <= $2
     group by f.company_id`,
    [companyId, until],
  );
  return rows[0] ?? null;
}

export async function insertPayout(
  input: {
    companyId: string;
    coversUntil: Date;
    payments: number;
    momoRwf: number;
    momoFeesRwf: number;
    cashFeesRwf: number;
    netRwf: number;
    reference: string;
    note: string | null;
    adminId: string;
  },
  q: Queryable,
): Promise<string> {
  const { rows } = await q.query<{ id: string }>(
    `insert into partner_payouts (company_id, covers_until, payments, momo_rwf, momo_fees_rwf, cash_fees_rwf,
       net_rwf, reference, note, created_by)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) returning id`,
    [
      input.companyId,
      input.coversUntil,
      input.payments,
      input.momoRwf,
      input.momoFeesRwf,
      input.cashFeesRwf,
      input.netRwf,
      input.reference,
      input.note,
      input.adminId,
    ],
  );
  return rows[0].id;
}

export async function settleFees(
  companyId: string,
  until: Date,
  payoutId: string,
  q: Queryable,
): Promise<number> {
  const { rowCount } = await q.query(
    `update platform_fees set settled = true, settled_at = now(), payout_id = $3
     where company_id = $1 and not settled and created_at <= $2`,
    [companyId, until, payoutId],
  );
  return rowCount ?? 0;
}

export interface PayoutRow {
  id: string;
  company_id: string;
  company_name: string;
  covers_until: Date;
  payments: number;
  momo_rwf: number;
  momo_fees_rwf: number;
  cash_fees_rwf: number;
  net_rwf: number;
  reference: string;
  note: string | null;
  paid_at: Date;
  created_by_name: string;
}

export async function findPayouts(
  options: { companyId?: string; limit: number },
  q: Queryable = db(),
): Promise<PayoutRow[]> {
  const { rows } = await q.query<PayoutRow>(
    `select o.id, o.company_id, c.name as company_name, o.covers_until, o.payments, o.momo_rwf, o.momo_fees_rwf,
       o.cash_fees_rwf, o.net_rwf, o.reference, o.note, o.paid_at, a.full_name as created_by_name
     from partner_payouts o join companies c on c.id = o.company_id join admins a on a.id = o.created_by
     where $1::uuid is null or o.company_id = $1
     order by o.paid_at desc limit $2`,
    [options.companyId ?? null, options.limit],
  );
  return rows;
}
