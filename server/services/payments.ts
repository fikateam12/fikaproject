import { isLocale } from "../../shared/i18n";
import { getTranslator } from "../../shared/i18n/catalog";
import { formatPhone, formatRwf } from "../../shared/money";
import type { CommissionDTO } from "../../shared/types";
import { config } from "../config";
import { type Queryable, transaction } from "../db";
import { getProvider, mockOutcome, type ProviderMethod } from "../integrations/mobile-money";
import { background } from "../lib/background";
import { errorFields, logger } from "../lib/logger";
import { insertAuditLog } from "../models/audit";
import {
  type BookingRow,
  bookHeldSeats,
  findBookingById,
  lockBooking,
  lockExpiredHolds,
  lockValidHolds,
  refreshAvailableSeats,
  releaseHeldSeats,
  setBookingStatus,
} from "../models/bookings";
import {
  expirePendingPayment,
  findPaymentByBookingId,
  findPaymentById,
  findPendingPayments,
  insertCallback,
  insertPlatformFee,
  insertRefund,
  lockPayment,
  type PaymentRow,
  setPaymentProviderRef,
  updatePayment,
} from "../models/payments";
import { emit, rooms } from "../realtime";
import { getSettings } from "./settings";
import { sendTextMessage } from "./sms";
import { issueTickets, sendTicketReceipts } from "./tickets";

// Mobile Money (SRS 7.1). Checkout pushes a payment request to the passenger's phone; the answer
// comes by callback (or, for live providers, by polling). A success within the 60-second hold
// books the seats and issues the tickets in one transaction (SRS 3.2). A failure, a cancellation or
// no answer within 60 seconds expires the booking and puts the seats back on sale. A success that
// arrives after that is never applied to the seats: the payment is flagged for refund instead
// (double-credit protection). Each payment is settled once, under a row lock.

export type Outcome = { status: "success" } | { status: "failed" | "cancelled"; reason?: string };

const LATE_REASON = "Paid after the 60-second seat hold expired";

/**
 * Inside the caller's transaction, turns a booking whose seats are validly held into a paid one:
 * seats booked, payment successful with the platform fee, tickets issued, and the hash-chained audit
 * entry of the ticket purchase with its actor and channel (SRS 8.2). The actor is the passenger,
 * unless staff took the money (a cash sale at a desk).
 */
export async function confirmPaidBooking(
  input: {
    bookingId: string;
    payment: PaymentRow;
    commission: CommissionDTO;
    source: string;
    actor: { type: "staff" | "agent"; id: string } | null;
  },
  q: Queryable,
): Promise<BookingRow> {
  const { bookingId, payment, commission } = input;
  await bookHeldSeats(bookingId, q);
  const booking = (await findBookingById(bookingId, q)) as BookingRow;
  const fee =
    commission.model === "percent"
      ? Math.round((payment.amount_rwf * commission.value) / 100)
      : commission.value * booking.seats_count;
  await updatePayment(payment.id, { status: "successful", platformFeeRwf: fee, paid: true }, q);
  await setBookingStatus(bookingId, "confirmed", q);
  await issueTickets(bookingId, q);
  await insertPlatformFee(
    {
      paymentId: payment.id,
      companyId: booking.company_id,
      feeRwf: fee,
      percentage: commission.model === "percent" ? commission.value : 0,
    },
    q,
  );
  await refreshAvailableSeats(booking.trip_id, q);
  await insertAuditLog(
    {
      actorType: input.actor?.type ?? "user",
      actorId: input.actor?.id ?? booking.user_id,
      action: "payment.success",
      entityType: "payment",
      entityId: payment.id,
      newData: {
        bookingId,
        reference: booking.booking_reference,
        amountRwf: payment.amount_rwf,
        feeRwf: fee,
        provider: payment.provider,
        providerRef: payment.provider_ref,
        channel: booking.channel,
        source: input.source,
      },
    },
    q,
  );
  return booking;
}

/** Applies the provider's answer. Repeated answers for the same payment change nothing. */
export async function settlePayment(paymentId: string, outcome: Outcome, source: string): Promise<void> {
  const { commission } = await getSettings();
  const result = await transaction(async (client) => {
    const payment = await lockPayment(paymentId, client);
    const booking = payment && (await lockBooking(payment.booking_id, client));
    if (!payment || !booking) return null;
    const actor = { actorType: "system" as const, actorId: null, entityType: "payment", entityId: paymentId };

    if (outcome.status !== "success") {
      if (payment.status !== "pending") return null;
      await updatePayment(
        paymentId,
        { status: outcome.status, failureReason: outcome.reason ?? null },
        client,
      );
      if (booking.status === "pending_payment") {
        await setBookingStatus(booking.id, "expired", client);
        await releaseHeldSeats(booking.id, client);
      }
      await insertAuditLog(
        {
          ...actor,
          action: `payment.${outcome.status}`,
          newData: { source, reason: outcome.reason ?? null },
        },
        client,
      );
      return { kind: "closed" as const, bookingId: booking.id };
    }

    // Already settled: a second success callback must not book or credit anything twice.
    if (!["pending", "expired", "failed", "cancelled"].includes(payment.status)) return null;

    const inTime =
      payment.status === "pending" &&
      booking.status === "pending_payment" &&
      (await lockValidHolds(booking.id, client)) === booking.seats_count;
    if (inTime) {
      await confirmPaidBooking({ bookingId: booking.id, payment, commission, source, actor: null }, client);
      return { kind: "confirmed" as const, bookingId: booking.id };
    }

    // Too late: the seats may already belong to someone else, so the money goes back.
    await updatePayment(paymentId, { status: "refund_due", failureReason: LATE_REASON, paid: true }, client);
    await insertRefund({ paymentId, amountRwf: payment.amount_rwf, reason: LATE_REASON }, client);
    if (booking.status === "pending_payment") {
      await setBookingStatus(booking.id, "expired", client);
      await releaseHeldSeats(booking.id, client);
    }
    await insertAuditLog(
      { ...actor, action: "payment.late_success", newData: { source, amountRwf: payment.amount_rwf } },
      client,
    );
    return { kind: "late" as const, bookingId: booking.id, payment };
  });

  if (!result) return;
  const booking = await findBookingById(result.bookingId);
  if (booking)
    emit(rooms.account(booking.user_id), "booking.updated", { id: booking.id, status: booking.status });
  if (result.kind === "confirmed") {
    // SRS 7.2: the receipt leaves within seconds, without holding up the confirmation.
    background(
      `Ticket receipts not queued (booking ${result.bookingId})`,
      sendTicketReceipts(result.bookingId),
    );
  }
  if (result.kind === "late" && booking) {
    const t = getTranslator(isLocale(booking.language) ? booking.language : "rw");
    background(
      "Late payment SMS not queued",
      sendTextMessage({
        to: result.payment.phone_number,
        purpose: "late_payment",
        language: booking.language,
        bookingId: booking.id,
        body: t("notifications.latePaymentSms", {
          amount: formatRwf(result.payment.amount_rwf),
          reference: booking.booking_reference,
          phone: formatPhone(result.payment.phone_number),
        }),
      }),
    );
  }
}

/**
 * Sends the Mobile Money push for a new payment. A request the provider refuses settles as failed
 * at once. With the mock provider, the answer is simulated after MOCK_PAYMENT_DELAY_MS.
 */
export async function requestPayment(input: {
  paymentId: string;
  bookingId: string;
  method: ProviderMethod;
  phone: string;
  amountRwf: number;
  reference: string;
}): Promise<void> {
  const provider = getProvider(input.method);
  let result: { providerRef: string | null; status: "pending" | "failed"; reason?: string };
  try {
    result = await provider.initiate({
      externalId: input.bookingId,
      amount: input.amountRwf,
      phone: input.phone,
      description: `FIKA ${input.reference}`,
    });
  } catch (err) {
    logger.error("Mobile Money request failed", { payment: input.paymentId, ...errorFields(err) });
    result = { providerRef: null, status: "failed", reason: "Mobile Money could not be reached" };
  }
  if (result.providerRef) await setPaymentProviderRef(input.paymentId, result.providerRef);
  if (result.status === "failed") {
    await settlePayment(input.paymentId, { status: "failed", reason: result.reason }, "initiate");
    return;
  }
  const outcome = mockOutcome(input.phone);
  if (provider.mode === "mock" && outcome.status !== "pending") {
    background(
      "Mock payment settlement failed",
      new Promise((resolve) => setTimeout(resolve, config.payments.mockDelayMs)).then(() =>
        settlePayment(input.paymentId, mockAnswer(outcome), "mock"),
      ),
    );
  }
}

const mockAnswer = (outcome: ReturnType<typeof mockOutcome>): Outcome =>
  outcome.status === "success" ? { status: "success" } : { status: "failed", reason: outcome.reason };

/**
 * Brings a booking whose payment screen is waiting up to date, without waiting for the background
 * jobs (on Vercel they don't run every few seconds): a simulated payment whose answer is due is
 * settled, and a hold past its 60 seconds is released. Returns whether anything changed.
 */
export async function refreshPendingBooking(booking: {
  id: string;
  status: string;
  hold_expires_at: Date | null;
}): Promise<boolean> {
  if (booking.status !== "pending_payment") return false;
  const payment = await findPaymentByBookingId(booking.id);
  if (payment?.status === "pending" && payment.provider !== "cash" && payment.provider_ref) {
    const due = Date.now() - payment.created_at.getTime() >= config.payments.mockDelayMs;
    const outcome = mockOutcome(payment.phone_number);
    if (getProvider(payment.provider).mode === "mock" && due && outcome.status !== "pending") {
      await settlePayment(payment.id, mockAnswer(outcome), "mock");
      return true;
    }
  }
  if (booking.hold_expires_at && booking.hold_expires_at.getTime() <= Date.now()) {
    await expireStaleHolds();
    return true;
  }
  return false;
}

/** SRS 4.2, 7.1: bookings not paid within their 60 seconds expire and free their seats (run every 5 s). */
export async function expireStaleHolds(): Promise<number> {
  return transaction(async (client) => {
    const ids = await lockExpiredHolds(100, client);
    for (const id of ids) {
      await setBookingStatus(id, "expired", client);
      await releaseHeldSeats(id, client);
      await expirePendingPayment(id, client);
      await insertAuditLog(
        {
          actorType: "system",
          actorId: null,
          action: "booking.expired",
          entityType: "booking",
          entityId: id,
        },
        client,
      );
    }
    return ids.length;
  });
}

/** Asks live providers about payments still pending, in case a callback was lost (run every 15 s). */
export async function pollPendingPayments(): Promise<number> {
  let settled = 0;
  for (const payment of await findPendingPayments({
    olderThanSeconds: 5,
    newerThanSeconds: 600,
    limit: 50,
  })) {
    if (payment.provider === "cash" || !payment.provider_ref) continue;
    const provider = getProvider(payment.provider);
    let status: Awaited<ReturnType<typeof provider.checkStatus>>;
    if (provider.mode === "live") {
      status = await provider.checkStatus(payment.provider_ref).catch(() => ({ status: "pending" as const }));
    } else {
      // The simulated provider's answer could not be recorded when it came (e.g. every database
      // connection was busy): a live payment would be asked again, so this one is too.
      if (Date.now() - payment.created_at.getTime() < config.payments.mockDelayMs + 10_000) continue;
      status = mockOutcome(payment.phone_number);
    }
    if (status.status === "pending") continue;
    const outcome: Outcome =
      status.status === "success" ? { status: "success" } : { status: "failed", reason: status.reason };
    await settlePayment(payment.id, outcome, "poll");
    settled += 1;
  }
  return settled;
}

/**
 * A provider's callback (SRS 7.1). It is stored as received; live payments are then confirmed with
 * the provider's API rather than trusting the posted status. Simulated payments accept the posted
 * status on a development machine only (tests post them); in production the simulator settles
 * them itself, so a posted "SUCCESSFUL" can never make a ticket free.
 */
export async function handlePaymentCallback(provider: ProviderMethod, payload: unknown): Promise<void> {
  const body = (payload ?? {}) as {
    externalId?: string;
    status?: string;
    reason?: unknown;
    transaction?: { id?: string; status_code?: string; message?: string };
  };
  // The external ID is the booking's id (SRS 7.1); pushes sent before that used the payment's id.
  const externalId = body.externalId ?? body.transaction?.id ?? "";
  const claimed = body.status ?? body.transaction?.status_code ?? "UNKNOWN";
  const payment = /^[0-9a-f-]{36}$/i.test(externalId)
    ? ((await findPaymentByBookingId(externalId)) ?? (await findPaymentById(externalId)))
    : null;
  await insertCallback({ paymentId: payment?.id ?? null, provider, payload, status: claimed });
  if (!payment || payment.provider !== provider || !payment.provider_ref) return;

  const impl = getProvider(provider);
  let outcome: Outcome | null = null;
  if (impl.mode === "live") {
    const status = await impl.checkStatus(payment.provider_ref);
    if (status.status === "success") outcome = { status: "success" };
    else if (status.status === "failed") outcome = { status: "failed", reason: status.reason };
  } else if (config.isProd) {
    return;
  } else if (["SUCCESSFUL", "TS"].includes(claimed)) {
    outcome = { status: "success" };
  } else if (["FAILED", "TF", "REJECTED", "EXPIRED"].includes(claimed)) {
    outcome = { status: "failed", reason: claimed };
  } else if (claimed === "CANCELLED") {
    outcome = { status: "cancelled", reason: claimed };
  }
  if (outcome) await settlePayment(payment.id, outcome, "callback");
}
