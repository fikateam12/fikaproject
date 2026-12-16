import { performance } from "node:perf_hooks";
import type { Locale } from "../../shared/constants";
import type { Translator } from "../../shared/i18n";
import { getTranslator } from "../../shared/i18n/catalog";
import { formatRwf, networkOf, normalizeRwPhone } from "../../shared/money";
import { addDays, formatClock, kigaliDate, kigaliDayRange } from "../../shared/time";
import { sha256 } from "../lib/crypto";
import { ApiError } from "../lib/errors";
import { errorFields, logger } from "../lib/logger";
import { findTripsOnSale } from "../models/trips";
import {
  findDestinationsOnSale,
  findOriginsOnSale,
  findUssdSession,
  saveUssdSession,
  type UssdOutcome,
  type UssdStep,
} from "../models/ussd";
import { placeBooking } from "./bookings";
import { consumeRateLimit } from "./rate-limits";

// USSD session engine for *786*X# (SRS 5): feature-phone passengers book without internet. The
// telecom aggregator posts every step of a session with the cumulative Text ("1*2*1"); the state
// of the session lives in PostgreSQL (SRS 5.1). Menus follow SRS 5.2: language, main menu, origin,
// destination, bus, confirmation. Confirming holds the lowest free seat for 60 seconds, ends the
// session and sends the Mobile Money push in the background (SRS 5.3); the payment callback books
// the seat and texts the ticket, exactly as for a web booking.

/** The longest screen a handset shows: 182 characters of the GSM alphabet (counted by gsmLength). */
export const MAX_SCREEN = 182;
/** Room kept above each list for a one-line notice such as "Invalid choice." */
export const MAX_NOTICE = 50;
const MORE = "98";
const BACK = "0";
const MAX_ITEMS = 97;

/** The GSM 03.38 basic alphabet (one character each); "ç" is shown by handsets for 0x09. */
const GSM = new Set(
  "@£$¥èéùìòÇç\nØø\rÅåΔ_ΦΓΛΩΠΨΣΘΞÆæßÉ !\"#¤%&'()*+,-./0123456789:;<=>?¡ABCDEFGHIJKLMNOPQRSTUVWXYZÄÖÑÜ§¿abcdefghijklmnopqrstuvwxyzäöñüà",
);
/** The GSM extension table: every handset shows it, but each character takes the room of two. */
const GSM_EXTENDED = new Set("^{}\\[~]|€");
const LOOKALIKES: Record<string, string> = {
  "–": "-",
  "—": "-",
  "’": "'",
  "‘": "'",
  "“": '"',
  "”": '"',
  "→": "->",
};

/** Names from the database in characters every handset can show. */
export function toGsm(text: string): string {
  let out = "";
  for (const ch of text) {
    if (GSM.has(ch) || GSM_EXTENDED.has(ch)) out += ch;
    else if (LOOKALIKES[ch]) out += LOOKALIKES[ch];
    else {
      const plain = ch.normalize("NFD").replace(/\p{M}/gu, "");
      if ([...plain].every((c) => GSM.has(c))) out += plain;
    }
  }
  return out;
}

export function isGsm(text: string): boolean {
  return [...text].every((ch) => GSM.has(ch) || GSM_EXTENDED.has(ch));
}

/** The room a text takes on a handset screen. */
export function gsmLength(text: string): number {
  let n = 0;
  for (const ch of text) n += GSM_EXTENDED.has(ch) ? 2 : 1;
  return n;
}

const short = (text: string, max: number) =>
  text.length <= max ? text : `${text.slice(0, max - 1).trimEnd()}.`;

export interface UssdRequest {
  sessionId: string;
  phoneNumber: string;
  serviceCode: string;
  text: string;
}

interface Item {
  id: string;
  label: string;
}

interface TripChoice {
  id: string;
  departureAt: string;
  priceRwf: number;
}

interface State {
  /** The list on screen (origins, destinations or buses) and its page. */
  items?: Item[];
  page?: number;
  origin?: Item;
  destination?: Item;
  /** Details of the buses listed, by trip id. */
  trips?: Record<string, TripChoice>;
  trip?: TripChoice;
}

interface Session {
  step: UssdStep;
  lang: Locale;
  state: State;
}

type Reply =
  | { end: false; notice?: string }
  | { end: true; message: string; outcome: UssdOutcome; bookingId?: string };

const go: Reply = { end: false };

const LIST_TITLES: Partial<Record<UssdStep, string>> = {
  origin: "ussd.origin",
  destination: "ussd.destination",
  trip: "ussd.trips",
};

/**
 * The new choices in the cumulative Text: after "1*2", the Text "1*2*3" brings ["3"]. A first request
 * has none, unless digits were dialled with the code.
 */
export function newInputs(previous: string | null, text: string): string[] {
  if (!text) return [];
  if (!previous) return text.split("*");
  if (text.startsWith(`${previous}*`)) return text.slice(previous.length + 1).split("*");
  // A Text that doesn't extend the last one (an aggregator that sends only the latest choice).
  return [text.split("*").at(-1) ?? ""];
}

/** Which items each page of a list shows, so that every screen fits MAX_SCREEN. */
export function pageBounds(title: string, labels: string[], t: Translator): [number, number][] {
  const head = Math.max(gsmLength(title), MAX_NOTICE);
  const more = gsmLength(t("ussd.more")) + 1;
  const pages: [number, number][] = [];
  let start = 0;
  while (start < labels.length) {
    let end = start;
    let used = head + 1 + gsmLength(t("ussd.back"));
    while (end < labels.length) {
      const line = gsmLength(`${end + 1}. ${labels[end]}`) + 1;
      const needsMore = end + 1 < labels.length;
      if (end > start && used + line + (needsMore ? more : 0) > MAX_SCREEN) break;
      used += line;
      end += 1;
    }
    pages.push([start, end]);
    start = end;
  }
  return pages;
}

/** Departure time as the buses list shows it: "08:00", or "Ejo 08:00" for tomorrow. */
function when(iso: string, t: Translator): string {
  const clock = formatClock(iso);
  return kigaliDate(new Date(iso)) === kigaliDate() ? clock : `${t("ussd.tomorrow")} ${clock}`;
}

/** Buses are offered for the rest of today and tomorrow. */
const saleWindowEnd = () => kigaliDayRange(addDays(kigaliDate(), 1)).end;

// ── Screens ──────────────────────────────────────────────────────────────────

function render(s: Session, notice?: string): string {
  const t = getTranslator(s.lang);
  const withNotice = (body: string) => (notice ? `${notice}\n${body}` : body);
  switch (s.step) {
    case "language":
      return withNotice(t("ussd.welcome"));
    case "menu":
      return withNotice(t("ussd.menu"));
    case "confirm":
      return confirmScreen(s, t, notice);
    default:
      return listScreen(s, t, notice);
  }
}

function listScreen(s: Session, t: Translator, notice?: string): string {
  const labels = (s.state.items ?? []).map((i) => i.label);
  return listPage(t(LIST_TITLES[s.step] ?? "ussd.origin"), labels, s.state.page ?? 0, t, notice);
}

/** One page of a numbered list: "1. Kigali … 98. More / 0. Back", numbered across pages. */
export function listPage(
  title: string,
  labels: string[],
  page: number,
  t: Translator,
  notice?: string,
): string {
  const pages = pageBounds(title, labels, t);
  const [from, to] = pages[page] ?? pages[0] ?? [0, 0];
  const lines = labels.slice(from, to).map((label, i) => `${from + i + 1}. ${label}`);
  if (to < labels.length) lines.push(t("ussd.more"));
  lines.push(t("ussd.back"));
  const body = lines.join("\n");
  if (!notice) return `${title}\n${body}`;
  const full = `${notice}\n${title}\n${body}`;
  return gsmLength(full) <= MAX_SCREEN ? full : `${notice}\n${body}`;
}

function confirmScreen(s: Session, t: Translator, notice?: string): string {
  const { origin, destination, trip } = s.state;
  let screen = "";
  for (const max of [40, 16, 10]) {
    const body = t("ussd.confirm", {
      from: short(origin?.label ?? "", max),
      to: short(destination?.label ?? "", max),
      time: when(trip?.departureAt ?? new Date().toISOString(), t),
      total: formatRwf(trip?.priceRwf ?? 0),
    });
    screen = notice ? `${notice}\n${body}` : body;
    if (gsmLength(screen) <= MAX_SCREEN) return screen;
  }
  return screen;
}

// ── Steps ────────────────────────────────────────────────────────────────────

async function showOrigins(s: Session): Promise<Reply> {
  const origins = await findOriginsOnSale(saleWindowEnd());
  if (!origins.length) {
    return { end: true, message: getTranslator(s.lang)("ussd.noTrips"), outcome: "no_trips" };
  }
  s.step = "origin";
  s.state = {
    items: origins.slice(0, MAX_ITEMS).map((o) => ({ id: o.id, label: short(toGsm(o.name), 30) })),
  };
  return go;
}

async function showDestinations(s: Session, notice?: string): Promise<Reply> {
  const origin = s.state.origin;
  const places = origin ? await findDestinationsOnSale(origin.id, saleWindowEnd()) : [];
  if (!origin || !places.length) {
    const reply = await showOrigins(s);
    return reply.end ? reply : { end: false, notice: getTranslator(s.lang)("ussd.noTripsRoute") };
  }
  s.step = "destination";
  s.state = {
    origin,
    items: places.slice(0, MAX_ITEMS).map((p) => ({ id: p.id, label: short(toGsm(p.name), 30) })),
  };
  return { end: false, notice };
}

async function showTrips(s: Session, notice?: string): Promise<Reply> {
  const t = getTranslator(s.lang);
  const { origin, destination } = s.state;
  const rows =
    origin && destination
      ? await findTripsOnSale({
          originId: origin.id,
          destinationId: destination.id,
          from: new Date(),
          to: saleWindowEnd(),
        })
      : [];
  const open = rows.filter((r) => r.seats_total - r.seats_booked - r.seats_held > 0).slice(0, MAX_ITEMS);
  // No bus left on this route: back to the destinations, saying so.
  if (!open.length) return showDestinations(s, t("ussd.noTripsRoute"));
  s.step = "trip";
  s.state = {
    origin,
    destination,
    items: open.map((r) => ({
      id: r.id,
      label: t("ussd.tripLine", {
        company: short(toGsm(r.company_name), 20),
        time: when(r.departure_time.toISOString(), t),
        price: String(r.price_rwf),
      }),
    })),
    trips: Object.fromEntries(
      open.map((r) => [
        r.id,
        { id: r.id, departureAt: r.departure_time.toISOString(), priceRwf: r.price_rwf },
      ]),
    ),
  };
  return { end: false, notice };
}

async function pay(s: Session, phoneNumber: string, sessionKey: string): Promise<Reply> {
  const t = getTranslator(s.lang);
  const phone = normalizeRwPhone(phoneNumber);
  const trip = s.state.trip;
  if (!phone || !networkOf(phone)) return { end: true, message: t("ussd.notMobileMoney"), outcome: "failed" };
  if (!trip) return showTrips(s);
  try {
    const bookingId = await placeBooking(
      null,
      { tripId: trip.id, seats: 1, payerPhone: phone, passengerPhone: phone },
      { idempotencyKey: `ussd:${sessionKey}`, locale: s.lang, payInBackground: true },
    );
    return { end: true, message: t("ussd.pushSent"), outcome: "payment_requested", bookingId };
  } catch (err) {
    if (err instanceof ApiError && (err.code === "TRIP_FULL" || err.code === "TRIP_NOT_BOOKABLE")) {
      return showTrips(s, t(err.code === "TRIP_FULL" ? "ussd.tripFull" : "ussd.tripGone"));
    }
    throw err;
  }
}

async function advance(s: Session, input: string, phoneNumber: string, sessionKey: string): Promise<Reply> {
  const t = getTranslator(s.lang);
  const invalid: Reply = { end: false, notice: t("ussd.invalid") };
  switch (s.step) {
    case "language": {
      const lang = ({ "1": "rw", "2": "en", "3": "fr", "4": "sw" } as const)[input as "1" | "2" | "3" | "4"];
      if (!lang) return invalid;
      s.lang = lang;
      s.step = "menu";
      return go;
    }
    case "menu":
      if (input === BACK) {
        s.step = "language";
        return go;
      }
      return input === "1" ? showOrigins(s) : invalid;
    case "origin":
    case "destination":
    case "trip": {
      const items = s.state.items ?? [];
      const page = s.state.page ?? 0;
      const pages = pageBounds(
        t(LIST_TITLES[s.step] ?? "ussd.origin"),
        items.map((i) => i.label),
        t,
      );
      if (input === MORE) {
        if (page + 1 >= pages.length) return invalid;
        s.state.page = page + 1;
        return go;
      }
      if (input === BACK) {
        if (page > 0) {
          s.state.page = page - 1;
          return go;
        }
        if (s.step === "origin") {
          s.step = "menu";
          s.state = {};
          return go;
        }
        return s.step === "destination" ? showOrigins(s) : showDestinations(s);
      }
      const [from, to] = pages[page] ?? [0, 0];
      const n = /^\d{1,2}$/.test(input) ? Number(input) : 0;
      if (n < from + 1 || n > to) return invalid;
      const item = items[n - 1];
      if (s.step === "origin") {
        s.state.origin = item;
        return showDestinations(s);
      }
      if (s.step === "destination") {
        s.state.destination = item;
        return showTrips(s);
      }
      const trip = s.state.trips?.[item.id];
      if (!trip) return invalid;
      s.state.trip = trip;
      s.step = "confirm";
      return go;
    }
    case "confirm":
      if (input === "2") return { end: true, message: t("ussd.cancelled"), outcome: "cancelled" };
      return input === "1" ? pay(s, phoneNumber, sessionKey) : invalid;
    default:
      return invalid;
  }
}

/** Answers one step of a USSD session with "CON …" (more to come) or "END …" (SRS 5.1). */
export async function handleUssd(req: UssdRequest): Promise<string> {
  const started = performance.now();
  const phone = normalizeRwPhone(req.phoneNumber) ?? req.phoneNumber.trim();
  const text = req.text.trim();
  // SRS 8.3: at most 10 requests a minute per phone number. Counted alongside the session lookup,
  // since every database round trip counts against the 1.5 seconds.
  const [row, limit] = await Promise.all([
    findUssdSession(req.sessionId, phone),
    // Fails closed: a step that couldn't be counted gets the "too many requests" answer.
    consumeRateLimit(`ussd:${phone}`).catch((err) => {
      logger.warn("Rate limit check failed: USSD step refused", errorFields(err));
      return { allowed: false };
    }),
  ]);
  // The network repeats a request it got no answer to: it gets the same answer, handled once.
  if (row && (row.last_text === text || row.step === "ended") && row.last_response) return row.last_response;

  const s: Session = row
    ? { step: row.step, lang: row.language, state: row.state as State }
    : { step: "language", lang: "rw", state: {} };
  const sessionKey = sha256(`${req.sessionId}|${phone}`).slice(0, 40);
  let response: string;
  let outcome: UssdOutcome | null = null;
  let bookingId: string | null = null;
  try {
    if (!limit.allowed) {
      response = `END ${getTranslator(s.lang)("ussd.tooMany")}`;
      outcome = "rate_limited";
      s.step = "ended";
    } else {
      let notice: string | undefined;
      let ending: Extract<Reply, { end: true }> | null = null;
      for (const input of newInputs(row?.last_text ?? null, text)) {
        const reply = await advance(s, input.trim(), req.phoneNumber, sessionKey);
        if (reply.end) {
          ending = reply;
          break;
        }
        notice = reply.notice;
      }
      if (ending) {
        response = `END ${ending.message}`;
        outcome = ending.outcome;
        bookingId = ending.bookingId ?? null;
        s.step = "ended";
      } else {
        response = `CON ${render(s, notice)}`;
      }
    }
  } catch (err) {
    logger.error("USSD request failed", { step: s.step, ...errorFields(err) });
    response = `END ${getTranslator(s.lang)("ussd.unavailable")}`;
    outcome = "failed";
    s.step = "ended";
  }

  const elapsedMs = performance.now() - started;
  // SRS 8.1: the answer must reach the telecom within 1.5 seconds.
  if (elapsedMs > 1500) logger.warn("Slow USSD answer", { ms: Math.round(elapsedMs), step: s.step });
  await saveUssdSession({
    sessionId: req.sessionId,
    phone,
    serviceCode: req.serviceCode,
    language: s.lang,
    step: s.step,
    state: s.state as Record<string, unknown>,
    lastText: text,
    lastResponse: response,
    elapsedMs,
    bookingId,
    outcome,
  }).catch((err) => logger.error("USSD session not saved", errorFields(err)));
  return response;
}
