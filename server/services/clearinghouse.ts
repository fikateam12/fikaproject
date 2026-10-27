import { addDays, kigaliDayRange } from "../../shared/time";
import type {
  DiscrepancyDTO,
  DiscrepancyKind,
  FinanceOverviewDTO,
  Paginated,
  PartnerBalanceDTO,
  PayoutDTO,
  PayoutsDTO,
  RefundDTO,
  RevenueLineDTO,
} from "../../shared/types";
import { transaction } from "../db";
import { badRequest, conflict, notFound } from "../lib/errors";
import { paginated } from "../lib/pagination";
import { insertAuditLog } from "../models/audit";
import {
  type BalanceRow,
  completeRefund,
  countOpenDiscrepancies,
  findBalances,
  findDiscrepancies,
  findPayouts,
  findPendingRefundTotals,
  findRefunds,
  flagDiscrepancies,
  insertPayout,
  lockCompanyBalance,
  type PayoutRow,
  resolveDiscrepancy,
  settleFees,
} from "../models/clearinghouse";
import { findRevenue, type RevenueGroupRow } from "../models/reports";
import { MAX_REPORT_DAYS } from "./reports";
import type { AccessClaims } from "./tokens";

// FIKA's financial clearinghouse (SRS 2.1 "transaction volume, automated MoMo reconciliation,
// platform revenue collections, and partner payout settlements"; SRS 8.2 discrepancy reporting).
// Mobile Money is still simulated: no real provider is connected yet.

const line = (row?: RevenueGroupRow): RevenueLineDTO => ({
  bookings: row?.bookings ?? 0,
  seats: row?.seats ?? 0,
  grossRwf: row?.gross_rwf ?? 0,
  feesRwf: row?.fees_rwf ?? 0,
  netRwf: (row?.gross_rwf ?? 0) - (row?.fees_rwf ?? 0),
  momoRwf: row?.momo_rwf ?? 0,
  cashRwf: row?.cash_rwf ?? 0,
});

export async function financeOverview(first: string, last: string): Promise<FinanceOverviewDTO> {
  if (last < first || addDays(first, MAX_REPORT_DAYS - 1) < last) throw badRequest();
  const range = { from: kigaliDayRange(first).start, to: kigaliDayRange(last).end };
  const [days, companies, channels, methods, openDiscrepancies, refunds] = await Promise.all([
    findRevenue(null, range, "day"),
    findRevenue(null, range, "company"),
    findRevenue(null, range, "channel"),
    findRevenue(null, range, "method"),
    countOpenDiscrepancies(),
    findPendingRefundTotals(),
  ]);
  const byDay = new Map(days.map((d) => [d.key, d]));
  const dayLines: FinanceOverviewDTO["days"] = [];
  for (let d = first; d <= last; d = addDays(d, 1)) dayLines.push({ ...line(byDay.get(d)), date: d });
  const totals = line();
  for (const d of dayLines) {
    for (const key of Object.keys(totals) as (keyof RevenueLineDTO)[]) totals[key] += d[key];
  }
  return {
    from: first,
    to: last,
    totals,
    days: dayLines,
    companies: companies.map((r) => ({ ...line(r), company: { id: r.key, name: r.label ?? "" } })),
    channels: channels.map((r) => ({ ...line(r), channel: r.key })),
    methods: methods.map((r) => ({ ...line(r), method: r.key })),
    openDiscrepancies,
    pendingRefunds: { count: refunds.count, amountRwf: refunds.amount_rwf },
  };
}

// ── Automatic reconciliation (SRS 8.2) ───────────────────────────────────────

/** Compares payments, provider callbacks and bookings, and flags new mismatches (run every 10 minutes). */
export function reconcilePayments(): Promise<number> {
  return flagDiscrepancies();
}

const parseDetails = (text: string | null) => {
  try {
    return text ? (JSON.parse(text) as Record<string, unknown>) : null;
  } catch {
    return null;
  }
};

export async function listDiscrepancies(
  open: boolean,
  page: number,
  pageSize: number,
): Promise<Paginated<DiscrepancyDTO>> {
  const { rows, total } = await findDiscrepancies({ open, limit: pageSize, offset: (page - 1) * pageSize });
  return paginated(
    rows.map((r) => ({
      id: r.id,
      kind: r.kind as DiscrepancyKind,
      paymentId: r.payment_id,
      bookingId: r.booking_id,
      bookingReference: r.booking_reference,
      company: r.company_name,
      provider: r.provider,
      amountRwf: r.amount_rwf,
      details: parseDetails(r.details),
      detectedAt: r.detected_at.toISOString(),
      resolvedAt: r.resolved_at?.toISOString() ?? null,
      resolvedBy: r.resolved_by_name,
      note: r.resolution_note,
    })),
    total,
    page,
    pageSize,
  );
}

export async function resolveFlag(
  actor: AccessClaims,
  id: string,
  note: string,
  ip: string | null,
): Promise<void> {
  await transaction(async (client) => {
    if (!(await resolveDiscrepancy(id, { adminId: actor.sub, note }, client)))
      throw conflict("INVALID_STATE");
    await insertAuditLog(
      {
        actorType: "admin",
        actorId: actor.sub,
        action: "finance.discrepancy_resolved",
        entityType: "payment_discrepancy",
        entityId: id,
        newData: { note },
        ip,
      },
      client,
    );
  });
}

// ── Refunds of late payments (SRS 7.1) ───────────────────────────────────────

export async function listRefunds(
  status: "pending" | "completed",
  page: number,
  pageSize: number,
): Promise<Paginated<RefundDTO>> {
  const { rows, total } = await findRefunds({ status, limit: pageSize, offset: (page - 1) * pageSize });
  return paginated(
    rows.map((r) => ({
      id: r.id,
      paymentId: r.payment_id,
      amountRwf: r.amount_rwf,
      reason: r.reason,
      status: r.status,
      provider: r.provider,
      phone: r.phone_number,
      bookingReference: r.booking_reference,
      createdAt: r.created_at.toISOString(),
      completedAt: r.completed_at?.toISOString() ?? null,
      reference: r.reference,
      completedBy: r.completed_by_name,
    })),
    total,
    page,
    pageSize,
  );
}

/** Records that the admin sent a late payment back to the passenger (a financial transaction, SRS 8.2). */
export async function markRefunded(
  actor: AccessClaims,
  id: string,
  reference: string,
  ip: string | null,
): Promise<void> {
  await transaction(async (client) => {
    const refund = await completeRefund(id, { adminId: actor.sub, reference }, client);
    if (!refund) throw conflict("INVALID_STATE");
    await insertAuditLog(
      {
        actorType: "admin",
        actorId: actor.sub,
        action: "finance.refund",
        entityType: "payment",
        entityId: refund.payment_id,
        newData: { refundId: id, amountRwf: refund.amount_rwf, reference, channel: "mobile_money" },
        ip,
      },
      client,
    );
  });
}

// ── Payouts to bus companies ─────────────────────────────────────────────────

const net = (b: Pick<BalanceRow, "momo_rwf" | "momo_fees_rwf" | "cash_fees_rwf">) =>
  b.momo_rwf - b.momo_fees_rwf - b.cash_fees_rwf;

function balanceDTO(row: BalanceRow): PartnerBalanceDTO {
  return {
    company: { id: row.company_id, name: row.company_name },
    payments: row.payments,
    momoRwf: row.momo_rwf,
    momoFeesRwf: row.momo_fees_rwf,
    cashFeesRwf: row.cash_fees_rwf,
    netRwf: net(row),
    since: row.since.toISOString(),
  };
}

function payoutDTO(row: PayoutRow): PayoutDTO {
  return {
    id: row.id,
    company: { id: row.company_id, name: row.company_name },
    payments: row.payments,
    momoRwf: row.momo_rwf,
    momoFeesRwf: row.momo_fees_rwf,
    cashFeesRwf: row.cash_fees_rwf,
    netRwf: row.net_rwf,
    coversUntil: row.covers_until.toISOString(),
    reference: row.reference,
    note: row.note,
    paidAt: row.paid_at.toISOString(),
    paidBy: row.created_by_name,
  };
}

export async function payouts(): Promise<PayoutsDTO> {
  const asOf = new Date();
  const [balances, history] = await Promise.all([findBalances(asOf), findPayouts({ limit: 50 })]);
  return { asOf: asOf.toISOString(), balances: balances.map(balanceDTO), history: history.map(payoutDTO) };
}

/**
 * Records a settlement with a company: every paid ticket not settled yet, up to now. The admin sends
 * the net (or collects it, when negative) and gives the transfer's reference. expectedNetRwf is the
 * amount the admin saw, so a payment that came in meanwhile can't be settled unseen.
 */
export async function recordPayout(
  actor: AccessClaims,
  input: { companyId: string; expectedNetRwf: number; reference: string; note: string | null },
  ip: string | null,
): Promise<PayoutDTO> {
  const until = new Date();
  const id = await transaction(async (client) => {
    const balance = await lockCompanyBalance(input.companyId, until, client);
    if (!balance) throw conflict("NOTHING_TO_SETTLE");
    const netRwf = net(balance);
    if (netRwf !== input.expectedNetRwf) throw conflict("BALANCE_CHANGED", { netRwf });
    const payoutId = await insertPayout(
      {
        companyId: input.companyId,
        coversUntil: until,
        payments: balance.payments,
        momoRwf: balance.momo_rwf,
        momoFeesRwf: balance.momo_fees_rwf,
        cashFeesRwf: balance.cash_fees_rwf,
        netRwf,
        reference: input.reference,
        note: input.note,
        adminId: actor.sub,
      },
      client,
    );
    await settleFees(input.companyId, until, payoutId, client);
    await insertAuditLog(
      {
        actorType: "admin",
        actorId: actor.sub,
        action: "finance.payout",
        entityType: "partner_payout",
        entityId: payoutId,
        newData: {
          companyId: input.companyId,
          netRwf,
          payments: balance.payments,
          reference: input.reference,
        },
        ip,
      },
      client,
    );
    return payoutId;
  });
  const [row] = (await findPayouts({ companyId: input.companyId, limit: 1 })).filter((p) => p.id === id);
  if (!row) throw notFound();
  return payoutDTO(row);
}
