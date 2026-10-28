import { db, type Queryable } from "../db";

// ── API requests ─────────────────────────────────────────────────────────────

export interface ApiRequestEntry {
  method: string;
  path: string;
  status: number;
  ms: number;
  actorType: string | null;
  actorId: string | null;
  ip: string | null;
  requestId: string | null;
  at: Date;
}

/** Writes a batch of requests in one statement. */
export async function insertApiRequests(entries: ApiRequestEntry[], q: Queryable = db()): Promise<void> {
  if (!entries.length) return;
  await q.query(
    `insert into api_request_logs (method, path, status_code, duration_ms, actor_type, actor_id, ip_address,
       request_id, created_at)
     select * from unnest($1::text[], $2::text[], $3::int[], $4::int[], $5::text[], $6::uuid[], $7::text[],
       $8::text[], $9::timestamptz[])`,
    [
      entries.map((e) => e.method),
      entries.map((e) => e.path),
      entries.map((e) => e.status),
      entries.map((e) => Math.round(e.ms)),
      entries.map((e) => e.actorType),
      entries.map((e) => e.actorId),
      entries.map((e) => e.ip?.slice(0, 45) ?? null),
      entries.map((e) => e.requestId),
      entries.map((e) => e.at),
    ],
  );
}

/** Creates the monthly partitions of this month and the next two, if missing; returns how many. */
export async function addApiRequestPartitions(q: Queryable = db()): Promise<number> {
  const { rows } = await q.query<{ n: number }>("select api_request_logs_add_partitions(2) as n");
  return rows[0]?.n ?? 0;
}

const API_SUMS = `count(*)::int as requests,
  count(*) filter (where status_code >= 500)::int as server_errors,
  count(*) filter (where status_code between 400 and 499)::int as client_errors,
  coalesce(round(avg(duration_ms)), 0)::int as avg_ms,
  coalesce(round(percentile_cont(0.95) within group (order by duration_ms)), 0)::int as p95_ms`;

export interface ApiSumsRow {
  requests: number;
  server_errors: number;
  client_errors: number;
  avg_ms: number;
  p95_ms: number;
}

export async function findApiTotals(from: Date, to: Date, q: Queryable = db()): Promise<ApiSumsRow> {
  const { rows } = await q.query<ApiSumsRow>(
    `select ${API_SUMS} from api_request_logs where created_at >= $1 and created_at < $2`,
    [from, to],
  );
  return rows[0];
}

/** Requests per minute or per hour. */
export async function findApiSeries(
  from: Date,
  to: Date,
  bucket: "minute" | "hour",
  q: Queryable = db(),
): Promise<(ApiSumsRow & { at: Date })[]> {
  const { rows } = await q.query<ApiSumsRow & { at: Date }>(
    `select date_trunc($3, created_at) as at, ${API_SUMS}
     from api_request_logs where created_at >= $1 and created_at < $2
     group by 1 order by 1`,
    [from, to, bucket],
  );
  return rows;
}

/** The busiest endpoints. */
export async function findApiRoutes(
  from: Date,
  to: Date,
  q: Queryable = db(),
): Promise<(ApiSumsRow & { method: string; path: string })[]> {
  const { rows } = await q.query<ApiSumsRow & { method: string; path: string }>(
    `select method, path, ${API_SUMS}
     from api_request_logs where created_at >= $1 and created_at < $2
     group by method, path order by count(*) desc limit 40`,
    [from, to],
  );
  return rows;
}

export interface ApiErrorRow {
  created_at: Date;
  method: string;
  path: string;
  status_code: number;
  duration_ms: number;
  request_id: string | null;
}

export async function findApiErrors(from: Date, to: Date, q: Queryable = db()): Promise<ApiErrorRow[]> {
  const { rows } = await q.query<ApiErrorRow>(
    `select created_at, method, path, status_code, duration_ms, request_id
     from api_request_logs where status_code >= 500 and created_at >= $1 and created_at < $2
     order by created_at desc limit 30`,
    [from, to],
  );
  return rows;
}

// ── USSD sessions ────────────────────────────────────────────────────────────

export interface UssdTotalsRow {
  sessions: number;
  payment_requested: number;
  avg_requests: number;
  p95_slowest_ms: number;
  over_limit: number;
}

export async function findUssdTotals(from: Date, to: Date, q: Queryable = db()): Promise<UssdTotalsRow> {
  const { rows } = await q.query<UssdTotalsRow>(
    `select count(*)::int as sessions,
       count(*) filter (where outcome = 'payment_requested')::int as payment_requested,
       coalesce(round(avg(requests), 1), 0)::float as avg_requests,
       coalesce(round(percentile_cont(0.95) within group (order by slowest_ms)), 0)::int as p95_slowest_ms,
       count(*) filter (where slowest_ms > 1500)::int as over_limit
     from ussd_sessions where started_at >= $1 and started_at < $2`,
    [from, to],
  );
  return rows[0];
}

export async function findUssdOutcomes(
  from: Date,
  to: Date,
  q: Queryable = db(),
): Promise<{ outcome: string; sessions: number }[]> {
  const { rows } = await q.query<{ outcome: string; sessions: number }>(
    `select coalesce(outcome, 'open') as outcome, count(*)::int as sessions
     from ussd_sessions where started_at >= $1 and started_at < $2
     group by 1 order by 2 desc`,
    [from, to],
  );
  return rows;
}

export async function findUssdSeries(
  from: Date,
  to: Date,
  bucket: "minute" | "hour",
  q: Queryable = db(),
): Promise<{ at: Date; sessions: number; payment_requested: number }[]> {
  const { rows } = await q.query<{ at: Date; sessions: number; payment_requested: number }>(
    `select date_trunc($3, started_at) as at, count(*)::int as sessions,
       count(*) filter (where outcome = 'payment_requested')::int as payment_requested
     from ussd_sessions where started_at >= $1 and started_at < $2
     group by 1 order by 1`,
    [from, to, bucket],
  );
  return rows;
}

export interface UssdSessionLogRow {
  id: string;
  phone_number: string;
  language: string;
  requests: number;
  outcome: string | null;
  slowest_ms: number;
  started_at: Date;
  booking_reference: string | null;
}

export async function findRecentUssdSessions(
  from: Date,
  to: Date,
  q: Queryable = db(),
): Promise<UssdSessionLogRow[]> {
  const { rows } = await q.query<UssdSessionLogRow>(
    `select s.id, s.phone_number, s.language, s.requests, s.outcome, s.slowest_ms, s.started_at, b.booking_reference
     from ussd_sessions s left join bookings b on b.id = s.booking_id
     where s.started_at >= $1 and s.started_at < $2
     order by s.started_at desc limit 40`,
    [from, to],
  );
  return rows;
}

// ── SMS ──────────────────────────────────────────────────────────────────────

export async function findSmsByStatus(
  from: Date,
  to: Date,
  q: Queryable = db(),
): Promise<{ status: string; messages: number }[]> {
  const { rows } = await q.query<{ status: string; messages: number }>(
    `select status, count(*)::int as messages from sms_messages
     where created_at >= $1 and created_at < $2 group by status order by 2 desc`,
    [from, to],
  );
  return rows;
}

export async function findSmsByPurpose(
  from: Date,
  to: Date,
  q: Queryable = db(),
): Promise<{ purpose: string; messages: number; delivered: number; failed: number }[]> {
  const { rows } = await q.query<{ purpose: string; messages: number; delivered: number; failed: number }>(
    `select purpose, count(*)::int as messages,
       count(*) filter (where status = 'delivered')::int as delivered,
       count(*) filter (where status in ('failed', 'undeliverable'))::int as failed
     from sms_messages where created_at >= $1 and created_at < $2
     group by purpose order by 2 desc`,
    [from, to],
  );
  return rows;
}

export interface SmsLogRow {
  id: string;
  to_phone: string;
  purpose: string;
  language: string | null;
  status: string;
  attempts: number;
  provider: string | null;
  last_error: string | null;
  created_at: Date;
  sent_at: Date | null;
  booking_reference: string | null;
}

/** The SMS log, newest first; the texts stay encrypted and are never returned. */
export async function findSmsLog(
  options: { status?: string; limit: number; offset: number },
  q: Queryable = db(),
): Promise<{ rows: SmsLogRow[]; total: number }> {
  const { rows } = await q.query<SmsLogRow & { total: number }>(
    `select m.id, m.to_phone, m.purpose, m.language, m.status, m.attempts, m.provider, m.last_error,
       m.created_at, m.sent_at, b.booking_reference, count(*) over ()::int as total
     from sms_messages m left join bookings b on b.id = m.booking_id
     where $1::text is null or m.status = $1
     order by m.created_at desc limit $2 offset $3`,
    [options.status ?? null, options.limit, options.offset],
  );
  return { rows, total: rows[0]?.total ?? 0 };
}

// ── Audit log ────────────────────────────────────────────────────────────────

export interface AuditRow {
  id: string;
  seq: string;
  created_at: Date;
  actor_type: string;
  actor_id: string | null;
  actor_name: string | null;
  action: string;
  entity_type: string;
  entity_id: string | null;
  old_data: string | null;
  new_data: string | null;
  ip_address: string | null;
  hash: string;
  prev_hash: string | null;
}

export interface AuditFilters {
  actorType?: string;
  actorId?: string;
  action?: string;
  entityType?: string;
  entityId?: string;
  from?: Date;
  to?: Date;
}

export async function findAuditEntries(
  filters: AuditFilters,
  options: { limit: number; offset: number },
  q: Queryable = db(),
): Promise<{ rows: AuditRow[]; total: number }> {
  const { rows } = await q.query<AuditRow & { total: number }>(
    `select a.id, a.seq::text, a.created_at, a.actor_type, a.actor_id,
       coalesce(ad.full_name, st.full_name, ag.full_name, u.full_name) as actor_name,
       a.action, a.entity_type, a.entity_id, a.old_data, a.new_data, a.ip_address, a.hash, a.prev_hash,
       count(*) over ()::int as total
     from audit_logs a
     left join admins ad on a.actor_type = 'admin' and ad.id = a.actor_id
     left join company_staff st on a.actor_type = 'staff' and st.id = a.actor_id
     left join field_agents ag on a.actor_type = 'agent' and ag.id = a.actor_id
     left join users u on a.actor_type = 'user' and u.id = a.actor_id
     where ($1::text is null or a.actor_type = $1)
       and ($2::uuid is null or a.actor_id = $2)
       and ($3::text is null or a.action like $3 || '%')
       and ($4::text is null or a.entity_type = $4)
       and ($5::uuid is null or a.entity_id = $5)
       and ($6::timestamptz is null or a.created_at >= $6)
       and ($7::timestamptz is null or a.created_at < $7)
     order by a.seq desc limit $8 offset $9`,
    [
      filters.actorType ?? null,
      filters.actorId ?? null,
      filters.action ?? null,
      filters.entityType ?? null,
      filters.entityId ?? null,
      filters.from ?? null,
      filters.to ?? null,
      options.limit,
      options.offset,
    ],
  );
  return { rows, total: rows[0]?.total ?? 0 };
}

export interface AuditCheckRow {
  seq: string;
  id: string;
  created_at: Date;
  hash: string;
  prev_hash: string | null;
  /** Whether the stored hash matches the entry as it is now. */
  hash_ok: boolean;
}

/** A batch of the chain after `afterSeq`, each entry's hash recomputed by the database's own function. */
export async function findAuditChainBatch(
  afterSeq: string,
  limit: number,
  q: Queryable = db(),
): Promise<AuditCheckRow[]> {
  const { rows } = await q.query<AuditCheckRow>(
    `select a.seq::text, a.id, a.created_at, a.hash, a.prev_hash,
       a.hash = audit_log_entry_hash(a, a.prev_hash) as hash_ok
     from audit_logs a where a.seq > $1::bigint order by a.seq limit $2`,
    [afterSeq, limit],
  );
  return rows;
}
