import { db, type Queryable } from "../db";

export type UssdStep = "language" | "menu" | "origin" | "destination" | "trip" | "confirm" | "ended";
export type UssdOutcome = "payment_requested" | "cancelled" | "no_trips" | "failed" | "rate_limited";

export interface UssdSessionRow {
  id: string;
  session_id: string;
  phone_number: string;
  service_code: string;
  language: "rw" | "en" | "fr";
  step: UssdStep;
  state: Record<string, unknown>;
  last_text: string;
  last_response: string;
  requests: number;
}

export async function findUssdSession(
  sessionId: string,
  phone: string,
  q: Queryable = db(),
): Promise<UssdSessionRow | null> {
  const { rows } = await q.query<UssdSessionRow>(
    `select id, session_id, phone_number, service_code, language, step, state, last_text, last_response, requests
     from ussd_sessions where session_id = $1 and phone_number = $2`,
    [sessionId, phone],
  );
  return rows[0] ?? null;
}

/** Saves the session after an answer; creates it on the first request of the session. */
export async function saveUssdSession(
  session: {
    sessionId: string;
    phone: string;
    serviceCode: string;
    language: string;
    step: UssdStep;
    state: Record<string, unknown>;
    lastText: string;
    lastResponse: string;
    elapsedMs: number;
    bookingId?: string | null;
    outcome?: UssdOutcome | null;
  },
  q: Queryable = db(),
): Promise<void> {
  await q.query(
    `insert into ussd_sessions (session_id, phone_number, service_code, language, step, state, last_text,
       last_response, requests, slowest_ms, booking_id, outcome)
     values ($1, $2, $3, $4, $5, $6, $7, $8, 1, $9, $10, $11)
     on conflict (session_id, phone_number) do update set
       language = excluded.language, step = excluded.step, state = excluded.state,
       last_text = excluded.last_text, last_response = excluded.last_response,
       requests = ussd_sessions.requests + 1,
       slowest_ms = greatest(ussd_sessions.slowest_ms, excluded.slowest_ms),
       booking_id = coalesce(excluded.booking_id, ussd_sessions.booking_id),
       outcome = coalesce(excluded.outcome, ussd_sessions.outcome),
       updated_at = now()`,
    [
      session.sessionId,
      session.phone,
      session.serviceCode,
      session.language,
      session.step,
      JSON.stringify(session.state),
      session.lastText,
      session.lastResponse,
      Math.round(session.elapsedMs),
      session.bookingId ?? null,
      session.outcome ?? null,
    ],
  );
}

export interface PlaceCountRow {
  id: string;
  name: string;
  trips: number;
}

/** Trips on sale (as in findTripsOnSale) leaving before `until`. */
const ON_SALE_SOON = `t.status in ('scheduled', 'boarding') and t.departure_time > now() and t.departure_time < $1
  and c.is_approved and not c.is_suspended and r.is_active`;

/** Where buses leave from before `until`, busiest first (the "Aho Uva" menu, SRS 5.2). */
export async function findOriginsOnSale(until: Date, q: Queryable = db()): Promise<PlaceCountRow[]> {
  const { rows } = await q.query<PlaceCountRow>(
    `select l.id, l.name, count(*)::int as trips
     from trips t join routes r on r.id = t.route_id join companies c on c.id = r.company_id
     join locations l on l.id = r.origin_id
     where ${ON_SALE_SOON}
     group by l.id, l.name order by count(*) desc, l.name`,
    [until],
  );
  return rows;
}

/** Where buses from `originId` go before `until`, busiest first (the "Aho Ujya" menu). */
export async function findDestinationsOnSale(
  originId: string,
  until: Date,
  q: Queryable = db(),
): Promise<PlaceCountRow[]> {
  const { rows } = await q.query<PlaceCountRow>(
    `select l.id, l.name, count(*)::int as trips
     from trips t join routes r on r.id = t.route_id join companies c on c.id = r.company_id
     join locations l on l.id = r.dest_id
     where ${ON_SALE_SOON} and r.origin_id = $2
     group by l.id, l.name order by count(*) desc, l.name`,
    [until, originId],
  );
  return rows;
}
