import { maskPhone } from "../../shared/money";
import type {
  ApiTelemetryDTO,
  AuditEntryDTO,
  AuditVerificationDTO,
  Paginated,
  SmsLogEntryDTO,
  SmsTelemetryDTO,
  UssdTelemetryDTO,
} from "../../shared/types";
import { errorFields, logger } from "../lib/logger";
import { paginated } from "../lib/pagination";
import {
  type ApiRequestEntry,
  type AuditFilters,
  addApiRequestPartitions,
  findApiErrors,
  findApiRoutes,
  findApiSeries,
  findApiTotals,
  findAuditChainBatch,
  findAuditEntries,
  findRecentUssdSessions,
  findSmsByPurpose,
  findSmsByStatus,
  findSmsLog,
  findUssdOutcomes,
  findUssdSeries,
  findUssdTotals,
  insertApiRequests,
} from "../models/telemetry";

// System telemetry and auditing for the master admin (SRS 2.1): API monitoring, USSD session
// telemetry, SMS delivery logs, and the hash-chained audit log with its verification.

/** The last `hours` hours, counted by minute up to 2 hours and by hour beyond. */
function window(hours: number): { from: Date; to: Date; bucket: "minute" | "hour" } {
  const to = new Date();
  return { from: new Date(to.getTime() - hours * 3_600_000), to, bucket: hours <= 2 ? "minute" : "hour" };
}

// ── API requests ─────────────────────────────────────────────────────────────

/** Requests waiting to be written; at most MAX_BUFFER, the oldest dropped first if writing fails. */
const buffer: ApiRequestEntry[] = [];
const MAX_BUFFER = 20_000;

/** Notes a finished request; never delays it (written in batches by flushApiRequests). */
export function recordApiRequest(entry: ApiRequestEntry): void {
  buffer.push(entry);
  if (buffer.length > MAX_BUFFER) buffer.splice(0, buffer.length - MAX_BUFFER);
}

/** Writes the waiting requests (every 5 seconds, and when the API stops). */
export async function flushApiRequests(): Promise<number> {
  const batch = buffer.splice(0, 5_000);
  if (!batch.length) return 0;
  try {
    await insertApiRequests(batch);
    return batch.length;
  } catch (err) {
    buffer.unshift(...batch);
    if (buffer.length > MAX_BUFFER) buffer.splice(0, buffer.length - MAX_BUFFER);
    logger.warn("API request log not written", errorFields(err));
    return 0;
  }
}

/**
 * Keeps a partition ready for this month and the next two (the log is split by month). Requests of
 * a month without one land in the default partition and move when it is created.
 */
export async function prepareApiRequestPartitions(): Promise<number> {
  return addApiRequestPartitions();
}

export async function apiTelemetry(hours: number): Promise<ApiTelemetryDTO> {
  const { from, to, bucket } = window(hours);
  const [totals, series, routes, errors] = await Promise.all([
    findApiTotals(from, to),
    findApiSeries(from, to, bucket),
    findApiRoutes(from, to),
    findApiErrors(from, to),
  ]);
  return {
    from: from.toISOString(),
    to: to.toISOString(),
    bucket,
    totals: {
      requests: totals.requests,
      serverErrors: totals.server_errors,
      clientErrors: totals.client_errors,
      avgMs: totals.avg_ms,
      p95Ms: totals.p95_ms,
    },
    series: series.map((s) => ({
      at: s.at.toISOString(),
      requests: s.requests,
      serverErrors: s.server_errors,
      p95Ms: s.p95_ms,
    })),
    routes: routes.map((r) => ({
      method: r.method,
      path: r.path,
      requests: r.requests,
      serverErrors: r.server_errors,
      clientErrors: r.client_errors,
      avgMs: r.avg_ms,
      p95Ms: r.p95_ms,
    })),
    recentErrors: errors.map((e) => ({
      at: e.created_at.toISOString(),
      method: e.method,
      path: e.path,
      status: e.status_code,
      ms: e.duration_ms,
      requestId: e.request_id,
    })),
  };
}

// ── USSD and SMS ─────────────────────────────────────────────────────────────

export async function ussdTelemetry(hours: number): Promise<UssdTelemetryDTO> {
  const { from, to, bucket } = window(hours);
  const [totals, outcomes, series, recent] = await Promise.all([
    findUssdTotals(from, to),
    findUssdOutcomes(from, to),
    findUssdSeries(from, to, bucket),
    findRecentUssdSessions(from, to),
  ]);
  return {
    from: from.toISOString(),
    to: to.toISOString(),
    bucket,
    totals: {
      sessions: totals.sessions,
      paymentRequested: totals.payment_requested,
      completionRate: totals.sessions ? totals.payment_requested / totals.sessions : null,
      avgRequests: totals.avg_requests,
      p95SlowestMs: totals.p95_slowest_ms,
      overLimit: totals.over_limit,
    },
    outcomes,
    series: series.map((s) => ({
      at: s.at.toISOString(),
      sessions: s.sessions,
      paymentRequested: s.payment_requested,
    })),
    recent: recent.map((s) => ({
      id: s.id,
      phone: maskPhone(s.phone_number),
      language: s.language,
      requests: s.requests,
      outcome: s.outcome,
      slowestMs: s.slowest_ms,
      startedAt: s.started_at.toISOString(),
      bookingReference: s.booking_reference,
    })),
  };
}

export async function smsTelemetry(hours: number): Promise<SmsTelemetryDTO> {
  const { from, to } = window(hours);
  const [byStatus, byPurpose] = await Promise.all([findSmsByStatus(from, to), findSmsByPurpose(from, to)]);
  const left = byStatus.filter((s) => s.status !== "queued").reduce((sum, s) => sum + s.messages, 0);
  const delivered = byStatus.find((s) => s.status === "delivered")?.messages ?? 0;
  return {
    from: from.toISOString(),
    to: to.toISOString(),
    byStatus,
    byPurpose,
    deliveryRate: left ? delivered / left : null,
  };
}

export async function smsLog(
  status: string | undefined,
  page: number,
  pageSize: number,
): Promise<Paginated<SmsLogEntryDTO>> {
  const { rows, total } = await findSmsLog({ status, limit: pageSize, offset: (page - 1) * pageSize });
  return paginated(
    rows.map((m) => ({
      id: m.id,
      phone: maskPhone(m.to_phone),
      purpose: m.purpose,
      language: m.language,
      status: m.status,
      attempts: m.attempts,
      provider: m.provider,
      lastError: m.last_error,
      createdAt: m.created_at.toISOString(),
      sentAt: m.sent_at?.toISOString() ?? null,
      bookingReference: m.booking_reference,
    })),
    total,
    page,
    pageSize,
  );
}

// ── Audit log ────────────────────────────────────────────────────────────────

const parse = (text: string | null): unknown => {
  if (text === null) return null;
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
};

export async function auditLog(
  filters: AuditFilters,
  page: number,
  pageSize: number,
): Promise<Paginated<AuditEntryDTO>> {
  const { rows, total } = await findAuditEntries(filters, { limit: pageSize, offset: (page - 1) * pageSize });
  return paginated(
    rows.map((a) => ({
      id: a.id,
      seq: Number(a.seq),
      at: a.created_at.toISOString(),
      actor: { type: a.actor_type, id: a.actor_id, name: a.actor_name },
      action: a.action,
      entity: { type: a.entity_type, id: a.entity_id },
      oldData: parse(a.old_data),
      newData: parse(a.new_data),
      ip: a.ip_address,
      hash: a.hash,
      prevHash: a.prev_hash,
    })),
    total,
    page,
    pageSize,
  );
}

/**
 * Recomputes every entry's hash with the database's own function and checks that each entry links to
 * the one before it (SRS 8.2): any edit, deletion or insertion in the middle shows up here.
 */
export async function verifyAuditChain(batchSize = 5_000): Promise<AuditVerificationDTO> {
  let after = "0";
  let previous: string | null = null;
  let checked = 0;
  for (;;) {
    const rows = await findAuditChainBatch(after, batchSize);
    for (const row of rows) {
      const reason = !row.hash_ok ? "hash" : row.prev_hash !== previous ? "link" : null;
      if (reason) {
        return {
          ok: false,
          checked,
          brokenAt: { seq: Number(row.seq), id: row.id, at: row.created_at.toISOString(), reason },
        };
      }
      previous = row.hash;
      checked += 1;
    }
    if (rows.length < batchSize) return { ok: true, checked, brokenAt: null };
    after = rows[rows.length - 1].seq;
  }
}
