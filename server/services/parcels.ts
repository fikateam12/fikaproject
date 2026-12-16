import crypto from "node:crypto";
import type { Locale } from "../../shared/constants";
import { getTranslator } from "../../shared/i18n/catalog";
import { maskPhone } from "../../shared/money";
import { HANDOVER_FROM, pickupCodeDigestInput } from "../../shared/parcels";
import { addDays, kigaliDate, kigaliDayRange, kigaliWeekday } from "../../shared/time";
import type {
  ParcelDeskSummaryDTO,
  ParcelDetailDTO,
  ParcelDTO,
  ParcelManifestDTO,
  ParcelOverviewDTO,
  ParcelPublicReceiptDTO,
  ParcelRateDTO,
  ParcelReceiptDTO,
  ParcelReportDTO,
  ParcelSyncItemResultDTO,
  ParcelSyncResultDTO,
  ParcelTrackingDTO,
} from "../../shared/types";
import { config } from "../config";
import { transaction } from "../db";
import {
  decrypt,
  encrypt,
  parcelCode,
  randomDigits,
  sha256,
  signParcelReceipt,
  slugify,
  verifyParcelReceipt,
} from "../lib/crypto";
import { toCsv } from "../lib/csv";
import { ApiError, badRequest, forbidden, notFound } from "../lib/errors";
import { companyLogoUrl } from "../lib/logos";
import { insertAuditLog } from "../models/audit";
import { findReconciliation, insertLedgerEntry, openLedgerDay } from "../models/desk";
import {
  addReprint,
  claimReservedCode,
  codeTaken,
  findAgencies,
  findAgents,
  findBranches,
  findDeskCounts,
  findExceptions,
  findIncoming,
  findManifest,
  findOutgoing,
  findParcelByClientId,
  findParcelByCode,
  findParcelById,
  findParcelEvents,
  findParcelsAwaiting,
  findParcelsLogged,
  findRates,
  findReissues,
  findReservedCodes,
  findSeries,
  findSyncHealth,
  findTotals,
  insertParcel,
  insertParcelEvent,
  insertSyncBatch,
  lockParcel,
  type MoneyRow,
  type ParcelRow,
  replaceRates,
  reserveCode,
  searchParcels,
  setDispute,
  setParcelStatus,
  stationExists,
} from "../models/parcels";
import { consumeRateLimit } from "./rate-limits";
import { getSettings } from "./settings";
import { type AccessClaims, branchOf } from "./tokens";

// Parcel logistics (SRS section 6). A station agent logs a parcel at the origin desk with the fee
// agreed with the sender (FIKA computes no price), records how it was paid, and hands over a printed
// receipt with the parcel ID and a 6-digit pickup code; cash goes into the desk's ledger (SRS 8.2).
// The destination desk hands the parcel to whoever shows the receiver's phone number and that code.
// Receipts can be reissued, each reissue audited; desks can work offline and sync in one batch
// (server wins any conflict). Agency owners have the same rights as their agents across the
// company; FIKA sees everything, reissues digital receipts, and handles nothing at a desk.

const place = (id: string, name: string) => ({ id, slug: slugify(name), name });

/** How many parcel IDs a desk keeps set aside for parcels logged offline. */
const RESERVED_CODES = 20;
/** How long a desk may stay offline and still sync its parcels. */
const OFFLINE_MAX_AGE_MS = 7 * 86_400_000;

export function parcelDTO(row: ParcelRow, options: { fullPhones?: boolean } = {}): ParcelDTO {
  const phone = (p: string) => (options.fullPhones ? p : maskPhone(p));
  return {
    id: row.id,
    code: row.parcel_code,
    status: row.status,
    company: {
      id: row.company_id,
      name: row.company_name,
      logoUrl: companyLogoUrl(row.company_id, row.company_logo),
    },
    origin: place(row.origin_station_id, row.origin_name),
    destination: place(row.destination_station_id, row.destination_name),
    sender: { name: row.sender_name, phone: phone(row.sender_phone) },
    receiver: { name: row.receiver_name, phone: phone(row.receiver_phone) },
    description: row.description,
    feeRwf: row.fee_rwf,
    paymentMethod: row.payment_method,
    loggedAt: row.logged_at.toISOString(),
    loggedBy: { id: row.logged_by, name: row.logged_by_name },
    dispatchedAt: row.dispatched_at?.toISOString() ?? null,
    arrivedAt: row.arrived_at?.toISOString() ?? null,
    deliveredAt: row.delivered_at?.toISOString() ?? null,
    deliveredBy: row.delivered_by ? { id: row.delivered_by, name: row.delivered_by_name ?? "" } : null,
    offlineVerifiedAt: row.offline_verified_at?.toISOString() ?? null,
    unclaimed: row.unclaimed,
    dispute: row.disputed_at
      ? {
          reason: row.dispute_reason ?? "",
          at: row.disputed_at.toISOString(),
          resolvedAt: row.dispute_resolved_at?.toISOString() ?? null,
          resolution: row.dispute_resolution,
        }
      : null,
    reprints: row.reprints,
  };
}

const hashPickupCode = (salt: string, code: string) => sha256(pickupCodeDigestInput(salt, code));

function pickupMatches(row: ParcelRow, code: string): boolean {
  const expected = Buffer.from(row.pickup_code_hash);
  const given = Buffer.from(hashPickupCode(row.pickup_code_salt, code));
  return expected.length === given.length && crypto.timingSafeEqual(expected, given);
}

function receiptOf(row: ParcelRow, duplicate: boolean, locale: Locale): ParcelReceiptDTO {
  const pickupCode = decrypt(row.pickup_code_encrypted) ?? "";
  const receiptUrl = `${config.webUrl}/p/${signParcelReceipt(row.id)}`;
  const shareText = getTranslator(locale)("notifications.parcelShare", {
    code: row.parcel_code,
    company: row.company_name,
    from: row.origin_name,
    to: row.destination_name,
    receiver: row.receiver_name,
    pickupCode,
    url: receiptUrl,
  });
  const wa = (phone: string) =>
    `https://wa.me/${phone.replace(/\D/g, "")}?text=${encodeURIComponent(shareText)}`;
  return {
    parcel: parcelDTO(row, { fullPhones: true }),
    pickupCode,
    duplicate,
    receiptUrl,
    shareText,
    whatsapp: { sender: wa(row.sender_phone), receiver: wa(row.receiver_phone) },
  };
}

// ── Who is acting ────────────────────────────────────────────────────────────

interface StaffActor {
  staffId: string;
  companyId: string;
  /** The agent's bus park; none for an agency owner, who acts for every branch. */
  stationId: string | null;
}

function staffOf(actor: AccessClaims): StaffActor {
  if (actor.typ !== "staff" || !actor.cid) throw forbidden("STAFF_ONLY");
  return { staffId: actor.sub, companyId: actor.cid, stationId: actor.sid ?? null };
}

/** The parcel, if the actor may see it: its company's staff, or FIKA. */
async function visibleParcel(actor: AccessClaims, id: string): Promise<ParcelRow> {
  const row = await findParcelById(id);
  if (!row) throw notFound();
  if (actor.typ === "admin") return row;
  if (actor.typ !== "staff" || row.company_id !== actor.cid) throw notFound();
  return row;
}

// ── Intake (6.2.1 stages 1–4) ────────────────────────────────────────────────

export interface ParcelInput {
  originStationId?: string | null;
  destinationStationId: string;
  senderName: string;
  senderPhone: string;
  receiverName: string;
  receiverPhone: string;
  description: string;
  feeRwf: number;
  paymentMethod: "cash" | "momo";
}

/** Inserts a parcel with its event, cash ledger entry and audit entry; returns its id. */
async function createParcel(
  staff: StaffActor,
  input: ParcelInput & { originStationId: string },
  ids: { code: string; pickupCode: string; loggedAt: Date; clientId: string | null; offline: boolean },
  ip: string | null,
  client: Parameters<Parameters<typeof transaction>[0]>[0],
): Promise<string> {
  const salt = crypto.randomBytes(16).toString("hex");
  const id = await insertParcel(
    {
      code: ids.code,
      companyId: staff.companyId,
      originStationId: input.originStationId,
      destinationStationId: input.destinationStationId,
      senderName: input.senderName,
      senderPhone: input.senderPhone,
      receiverName: input.receiverName,
      receiverPhone: input.receiverPhone,
      description: input.description,
      feeRwf: input.feeRwf,
      paymentMethod: input.paymentMethod,
      pickupCodeEncrypted: encrypt(ids.pickupCode),
      pickupCodeSalt: salt,
      pickupCodeHash: hashPickupCode(salt, ids.pickupCode),
      loggedBy: staff.staffId,
      loggedAt: ids.loggedAt,
      offlineClientId: ids.clientId,
    },
    client,
  );
  await insertParcelEvent(
    {
      parcelId: id,
      event: "logged",
      actorType: "staff",
      actorId: staff.staffId,
      stationId: input.originStationId,
      at: ids.loggedAt,
      offline: ids.offline,
    },
    client,
  );
  // SRS 8.2: a parcel fee paid in cash is in the desk's drawer, so in its ledger.
  if (input.paymentMethod === "cash") {
    await insertLedgerEntry(
      {
        companyId: staff.companyId,
        stationId: input.originStationId,
        staffId: staff.staffId,
        businessDate: await openLedgerDay(staff.staffId, ids.loggedAt, client),
        type: "parcel_fee",
        amountRwf: input.feeRwf,
        parcelId: id,
        offlineClientId: ids.offline ? ids.clientId : null,
        recordedAt: ids.loggedAt,
      },
      client,
    );
  }
  await insertAuditLog(
    {
      actorType: "staff",
      actorId: staff.staffId,
      action: "parcel.log",
      entityType: "parcel",
      entityId: id,
      newData: {
        parcelCode: ids.code,
        feeRwf: input.feeRwf,
        channel: input.paymentMethod === "cash" ? "desk-cash" : "desk-momo",
        destinationStationId: input.destinationStationId,
        offline: ids.offline,
      },
      ip,
    },
    client,
  );
  return id;
}

async function checkStations(origin: string, destination: string): Promise<void> {
  if (origin === destination) throw new ApiError(400, "PARCEL_SAME_STATION");
  const [o, d] = await Promise.all([stationExists(origin), stationExists(destination)]);
  if (!o || !d) throw notFound();
}

/** Logs a parcel at the desk (6.2.1 stages 2–3) and returns its receipt (stage 4). */
export async function logParcel(
  actor: AccessClaims,
  input: ParcelInput,
  ctx: { idempotencyKey: string; ip: string | null; locale: Locale },
): Promise<ParcelReceiptDTO> {
  const staff = staffOf(actor);
  // A retried request gets the parcel the first one made.
  const previous = await findParcelByClientId(ctx.idempotencyKey);
  if (previous) {
    if (previous.logged_by !== staff.staffId) throw new ApiError(409, "IDEMPOTENCY_KEY_REUSED");
    return receiptOf(previous, false, ctx.locale);
  }
  // A station agent logs at their own bus park; an agency owner chooses the branch.
  const originStationId = staff.stationId ?? input.originStationId;
  if (!originStationId) throw new ApiError(400, "PARCEL_ORIGIN_REQUIRED");
  // The receiver proves who they are with their own phone number: it can't be the sender's.
  if (input.senderPhone === input.receiverPhone) {
    throw new ApiError(400, "PARCEL_SAME_PHONE", [{ path: "receiverPhone", message: "PARCEL_SAME_PHONE" }]);
  }
  await checkStations(originStationId, input.destinationStationId);
  if (staff.stationId && (await findReconciliation(staff.staffId, kigaliDate()))) {
    throw new ApiError(409, "DESK_CLOSED");
  }

  let id: string | null = null;
  for (let attempt = 0; attempt < 8 && !id; attempt++) {
    const code = parcelCode();
    id = await transaction(async (client) => {
      if (await codeTaken(code, client)) return null;
      return createParcel(
        staff,
        { ...input, originStationId },
        {
          code,
          pickupCode: randomDigits(6),
          loggedAt: new Date(),
          clientId: ctx.idempotencyKey,
          offline: false,
        },
        ctx.ip,
        client,
      );
    }).catch((err) => {
      // Two desks drew the same code at the same moment: draw again.
      if ((err as { constraint?: string }).constraint === "parcels_parcel_code_key") return null;
      throw err;
    });
  }
  if (!id) throw new ApiError(503, "SERVICE_BUSY");
  return receiptOf((await findParcelById(id)) as ParcelRow, false, ctx.locale);
}

// ── Custody (SRS 2.2 "Update Parcel Custody Stage") ─────────────────────────

/** The parcel left on a bus (origin desk). */
export async function dispatchParcel(actor: AccessClaims, id: string, ip: string | null): Promise<ParcelDTO> {
  const staff = staffOf(actor);
  const row = await visibleParcel(actor, id);
  if (staff.stationId && staff.stationId !== row.origin_station_id)
    throw new ApiError(409, "NOT_YOUR_STATION");
  return changeStatus(staff, row, "in_transit", ["logged"], ip);
}

/** The parcel reached its destination desk and waits for the receiver. */
export async function receiveParcel(actor: AccessClaims, id: string, ip: string | null): Promise<ParcelDTO> {
  const staff = staffOf(actor);
  const row = await visibleParcel(actor, id);
  if (staff.stationId && staff.stationId !== row.destination_station_id)
    throw new ApiError(409, "NOT_YOUR_STATION");
  return changeStatus(staff, row, "ready_for_pickup", ["logged", "in_transit"], ip);
}

async function changeStatus(
  staff: StaffActor,
  row: ParcelRow,
  to: "in_transit" | "ready_for_pickup",
  from: ParcelRow["status"][],
  ip: string | null,
): Promise<ParcelDTO> {
  await transaction(async (client) => {
    const locked = await lockParcel(row.id, client);
    if (!locked || !from.includes(locked.status)) throw new ApiError(409, "PARCEL_STATUS_CHANGED");
    const at = new Date();
    await setParcelStatus(row.id, { status: to, by: staff.staffId, at }, client);
    const event = to === "in_transit" ? "dispatched" : "arrived";
    await insertParcelEvent(
      { parcelId: row.id, event, actorType: "staff", actorId: staff.staffId, stationId: staff.stationId, at },
      client,
    );
    await insertAuditLog(
      {
        actorType: "staff",
        actorId: staff.staffId,
        action: `parcel.${event}`,
        entityType: "parcel",
        entityId: row.id,
        newData: { parcelCode: row.parcel_code, stationId: staff.stationId },
        ip,
      },
      client,
    );
  });
  return parcelDTO((await findParcelById(row.id)) as ParcelRow);
}

// ── Handover (6.2.1 stage 5) ─────────────────────────────────────────────────

/** Hands a parcel to whoever shows the receiver's phone number and the pickup code. */
export async function handOverParcel(
  actor: AccessClaims,
  input: { receiverPhone: string; pickupCode: string },
  ip: string | null,
): Promise<ParcelDTO> {
  const staff = staffOf(actor);
  // A 6-digit code is guessable by brute force: 10 tries a minute per receiver at a desk (SRS 8.3).
  const limit = await consumeRateLimit(
    `parcel-pickup:${staff.stationId ?? staff.companyId}:${input.receiverPhone}`,
  );
  if (!limit.allowed) throw new ApiError(429, "RATE_LIMITED", { retryAfter: limit.retryAfter });
  const candidates = await findParcelsAwaiting(
    staff.stationId ? { stationId: staff.stationId } : { companyId: staff.companyId },
    input.receiverPhone,
  );
  const match = candidates.find((row) => pickupMatches(row, input.pickupCode));
  if (!match) throw new ApiError(400, "PICKUP_CODE_INVALID");
  await deliver(staff, match, { at: new Date(), offlineVerifiedAt: null, ip });
  return parcelDTO((await findParcelById(match.id)) as ParcelRow);
}

async function deliver(
  staff: StaffActor,
  row: ParcelRow,
  when: { at: Date; offlineVerifiedAt: Date | null; ip: string | null },
  q?: Parameters<Parameters<typeof transaction>[0]>[0],
): Promise<void> {
  const run = async (client: Parameters<Parameters<typeof transaction>[0]>[0]) => {
    const locked = await lockParcel(row.id, client);
    if (!locked || !HANDOVER_FROM.includes(locked.status))
      throw new ApiError(409, "PARCEL_ALREADY_DELIVERED");
    await setParcelStatus(
      row.id,
      { status: "delivered", by: staff.staffId, at: when.at, offlineVerifiedAt: when.offlineVerifiedAt },
      client,
    );
    await insertParcelEvent(
      {
        parcelId: row.id,
        event: "delivered",
        actorType: "staff",
        actorId: staff.staffId,
        stationId: staff.stationId ?? row.destination_station_id,
        at: when.at,
        offline: when.offlineVerifiedAt !== null,
      },
      client,
    );
    await insertAuditLog(
      {
        actorType: "staff",
        actorId: staff.staffId,
        action: "parcel.handover",
        entityType: "parcel",
        entityId: row.id,
        newData: {
          parcelCode: row.parcel_code,
          stationId: staff.stationId ?? row.destination_station_id,
          offline: when.offlineVerifiedAt !== null,
        },
        ip: when.ip,
      },
      client,
    );
  };
  if (q) await run(q);
  else await transaction(run);
}

// ── Lost receipts (6.2.2 A) ──────────────────────────────────────────────────

/** Search by sender phone, receiver phone or parcel ID: the company's parcels, or all for FIKA. */
export async function findParcels(
  actor: AccessClaims,
  query: { phone: string | null; code: string | null },
): Promise<ParcelDTO[]> {
  if (!query.phone && !query.code) return [];
  const companyId = actor.typ === "admin" ? null : (actor.cid ?? null);
  if (actor.typ !== "admin" && !companyId) throw forbidden("NO_COMPANY");
  const rows = await searchParcels({ companyId, phone: query.phone, code: query.code });
  return rows.map((r) => parcelDTO(r));
}

export async function parcelDetail(actor: AccessClaims, id: string): Promise<ParcelDetailDTO> {
  const row = await visibleParcel(actor, id);
  const events = await findParcelEvents(id);
  return {
    parcel: parcelDTO(row),
    events: events.map((e) => ({
      event: e.event,
      at: e.at.toISOString(),
      actor: e.actor_name ?? "",
      station: e.station_name,
      offline: e.offline,
      details: e.details,
    })),
  };
}

/**
 * Reissues a receipt: a [DUPLICATE REPRINT] for the desk's printer, or the digital one to share
 * again. Each is an immutable audit entry with who, when, what and the terminal (SRS 6.2.2 A).
 */
export async function reissueReceipt(
  actor: AccessClaims,
  id: string,
  kind: "reprint" | "resend",
  ctx: { ip: string | null; locale: Locale },
): Promise<ParcelReceiptDTO> {
  // SRS 6.3.2: FIKA may look up and resend a receipt, but prints nothing at a desk.
  if (kind === "reprint" && actor.typ !== "staff") throw forbidden("REPRINT_AT_DESK_ONLY");
  if (actor.typ !== "staff" && actor.typ !== "admin") throw forbidden("STAFF_ONLY");
  const row = await visibleParcel(actor, id);
  const stationId = actor.typ === "staff" ? (actor.sid ?? null) : null;
  const event = kind === "reprint" ? "reprinted" : "resent";
  await transaction(async (client) => {
    if (kind === "reprint") await addReprint(id, client);
    await insertParcelEvent(
      {
        parcelId: id,
        event,
        actorType: actor.typ as "staff" | "admin",
        actorId: actor.sub,
        stationId,
        at: new Date(),
      },
      client,
    );
    await insertAuditLog(
      {
        actorType: actor.typ,
        actorId: actor.sub,
        action: `parcel.${kind}`,
        entityType: "parcel",
        entityId: id,
        newData: { parcelCode: row.parcel_code, terminal: stationId },
        ip: ctx.ip,
      },
      client,
    );
  });
  return receiptOf((await findParcelById(id)) as ParcelRow, true, ctx.locale);
}

// ── Disputes (6.2.2 C, 6.3.2 "Flag / Resolve Disputed Parcels") ─────────────

export async function flagDispute(
  actor: AccessClaims,
  id: string,
  input: { reason: string } | { resolution: string },
  ip: string | null,
): Promise<ParcelDTO> {
  const staff = staffOf(actor);
  const row = await visibleParcel(actor, id);
  const resolving = "resolution" in input;
  if (resolving && (!row.disputed_at || row.dispute_resolved_at))
    throw new ApiError(409, "PARCEL_NOT_DISPUTED");
  await transaction(async (client) => {
    await setDispute(id, { ...input, by: staff.staffId }, client);
    await insertParcelEvent(
      {
        parcelId: id,
        event: resolving ? "resolved" : "disputed",
        actorType: "staff",
        actorId: staff.staffId,
        stationId: staff.stationId,
        at: new Date(),
        details: resolving ? input.resolution : input.reason,
      },
      client,
    );
    await insertAuditLog(
      {
        actorType: "staff",
        actorId: staff.staffId,
        action: resolving ? "parcel.dispute_resolved" : "parcel.disputed",
        entityType: "parcel",
        entityId: id,
        newData: { parcelCode: row.parcel_code, ...input },
        ip,
      },
      client,
    );
  });
  return parcelDTO((await findParcelById(id)) as ParcelRow);
}

// ── Station agent dashboard (6.3.3 A) ───────────────────────────────────────

export async function deskSummary(actor: AccessClaims): Promise<ParcelDeskSummaryDTO> {
  const staff = staffOf(actor);
  if (!staff.stationId) throw forbidden("NO_STATION");
  const today = kigaliDate();
  const [counts, incoming, outgoing, exceptions, rates, closed, station] = await Promise.all([
    findDeskCounts(staff.stationId, staff.staffId, kigaliDayRange(today)),
    findIncoming(staff.stationId),
    findOutgoing(staff.stationId),
    findExceptions({ companyId: staff.companyId, stationId: staff.stationId }),
    findRates(staff.companyId),
    findReconciliation(staff.staffId, today),
    stationExists(staff.stationId),
  ]);
  return {
    station: place(staff.stationId, station?.name ?? ""),
    today: { logged: counts.logged, handedOver: counts.handed_over },
    pendingPickup: counts.pending,
    shift: { cashRwf: counts.shift_cash, momoRwf: counts.shift_momo, parcels: counts.shift_parcels },
    unclaimed: exceptions.filter((r) => r.unclaimed).map((r) => parcelDTO(r)),
    incoming: incoming.map((r) => parcelDTO(r)),
    outgoing: outgoing.map((r) => parcelDTO(r)),
    rates: rates.map(rateDTO),
    deskClosed: !!closed,
  };
}

// ── Offline desk (6.2.2 B, 6.2.3 B) ─────────────────────────────────────────

/** The branch's parcels to hand over, with the hashes to check codes offline, and spare IDs. */
export async function parcelManifest(actor: AccessClaims): Promise<ParcelManifestDTO> {
  const staff = staffOf(actor);
  if (!staff.stationId) throw forbidden("NO_STATION");
  let reserved = await findReservedCodes(staff.staffId);
  for (let tries = 0; reserved.length < RESERVED_CODES && tries < RESERVED_CODES * 3; tries++) {
    const code = parcelCode();
    if (await reserveCode(code, staff.staffId)) reserved = [...reserved, code];
  }
  const [rows, station] = await Promise.all([findManifest(staff.stationId), stationExists(staff.stationId)]);
  return {
    station: place(staff.stationId, station?.name ?? ""),
    fetchedAt: new Date().toISOString(),
    parcels: rows.map((r) => ({
      id: r.id,
      code: r.parcel_code,
      status: r.status,
      receiverName: r.receiver_name,
      receiverPhone: r.receiver_phone,
      senderName: r.sender_name,
      description: r.description,
      origin: r.origin_name,
      salt: r.pickup_code_salt,
      hash: r.pickup_code_hash,
    })),
    reservedCodes: reserved,
  };
}

export interface OfflineParcel extends ParcelInput {
  clientId: string;
  code: string;
  pickupCode: string;
  recordedAt: Date;
}

export interface OfflineHandover {
  clientId: string;
  parcelId: string;
  receiverPhone: string;
  pickupCode: string;
  verifiedAt: Date;
}

/**
 * What a desk did offline, sent back in one batch (6.2.3 B). Everything is applied in one
 * transaction, each item on its own savepoint: an item that can't be applied is reported, the rest
 * stand. On a conflict the server's record wins (a parcel another desk already handed over stays as
 * it was).
 */
export async function syncOffline(
  actor: AccessClaims,
  batch: { parcels: OfflineParcel[]; handovers: OfflineHandover[] },
  ip: string | null,
): Promise<ParcelSyncResultDTO> {
  const staff = staffOf(actor);
  if (!staff.stationId) throw forbidden("NO_STATION");
  const stationId = staff.stationId;
  const results: ParcelSyncItemResultDTO[] = [];
  await transaction(async (client) => {
    const item = async (clientId: string, work: () => Promise<ParcelSyncItemResultDTO>) => {
      await client.query("savepoint item");
      try {
        results.push(await work());
        await client.query("release savepoint item");
      } catch (err) {
        await client.query("rollback to savepoint item");
        const code = err instanceof ApiError ? err.code : "SYNC_FAILED";
        results.push({ clientId, status: "rejected", reason: code });
      }
    };
    for (const p of [...batch.parcels].sort((a, b) => a.recordedAt.getTime() - b.recordedAt.getTime())) {
      await item(p.clientId, async () => {
        const existing = await findParcelByClientId(p.clientId, client);
        if (existing) return { clientId: p.clientId, status: "applied", parcel: parcelDTO(existing) };
        const age = Date.now() - p.recordedAt.getTime();
        if (age < -5 * 60_000 || age > OFFLINE_MAX_AGE_MS) throw new ApiError(400, "OFFLINE_PARCEL_TOO_OLD");
        if (!(await claimReservedCode(p.code, staff.staffId, client)))
          throw new ApiError(409, "PARCEL_CODE_NOT_RESERVED");
        if (p.destinationStationId === stationId) throw new ApiError(400, "PARCEL_SAME_STATION");
        if (!(await stationExists(p.destinationStationId, client))) throw notFound();
        const id = await createParcel(
          staff,
          { ...p, originStationId: stationId },
          {
            code: p.code,
            pickupCode: p.pickupCode,
            loggedAt: p.recordedAt,
            clientId: p.clientId,
            offline: true,
          },
          ip,
          client,
        );
        return {
          clientId: p.clientId,
          status: "applied",
          parcel: parcelDTO((await findParcelById(id, client)) as ParcelRow),
        };
      });
    }
    for (const h of [...batch.handovers].sort((a, b) => a.verifiedAt.getTime() - b.verifiedAt.getTime())) {
      await item(h.clientId, async () => {
        const row = await findParcelById(h.parcelId, client);
        if (!row || row.company_id !== staff.companyId) throw notFound();
        // The code is checked again here: an offline handover is only as good as its code.
        if (row.receiver_phone !== h.receiverPhone || !pickupMatches(row, h.pickupCode)) {
          throw new ApiError(400, "PICKUP_CODE_INVALID");
        }
        if (row.status === "delivered") {
          // Server wins: already handed over (here, synced earlier, or by another desk).
          const same =
            row.delivered_by === staff.staffId &&
            row.offline_verified_at?.getTime() === h.verifiedAt.getTime();
          return same
            ? { clientId: h.clientId, status: "applied", parcel: parcelDTO(row) }
            : {
                clientId: h.clientId,
                status: "conflict",
                reason: "PARCEL_ALREADY_DELIVERED",
                parcel: parcelDTO(row),
              };
        }
        await deliver(staff, row, { at: h.verifiedAt, offlineVerifiedAt: h.verifiedAt, ip }, client);
        return {
          clientId: h.clientId,
          status: "applied",
          parcel: parcelDTO((await findParcelById(row.id, client)) as ParcelRow),
        };
      });
    }
    await insertSyncBatch(
      {
        staffId: staff.staffId,
        companyId: staff.companyId,
        stationId,
        parcels: batch.parcels.length,
        handovers: batch.handovers.length,
        conflicts: results.filter((r) => r.status === "conflict").length,
        rejected: results.filter((r) => r.status === "rejected").length,
      },
      client,
    );
  });
  return { results };
}

// ── Guide prices ─────────────────────────────────────────────────────────────

const rateDTO = (r: { id: string; label: string; fee_rwf: number }): ParcelRateDTO => ({
  id: r.id,
  label: r.label,
  feeRwf: r.fee_rwf,
});

/** The company's guide prices; FIKA may read and set any company's (platform overrides). */
function rateCompany(actor: AccessClaims, companyId?: string): string {
  if (actor.typ === "admin") {
    if (!companyId) throw badRequest();
    return companyId;
  }
  if (actor.typ !== "staff" || !actor.cid) throw forbidden("STAFF_ONLY");
  return actor.cid;
}

export async function listRates(actor: AccessClaims, companyId?: string): Promise<ParcelRateDTO[]> {
  return (await findRates(rateCompany(actor, companyId))).map(rateDTO);
}

export async function saveRates(
  actor: AccessClaims,
  rates: { label: string; feeRwf: number }[],
  ip: string | null,
  companyId?: string,
): Promise<ParcelRateDTO[]> {
  const company = rateCompany(actor, companyId);
  await transaction(async (client) => {
    const before = await findRates(company, client);
    await replaceRates(company, rates, client);
    await insertAuditLog(
      {
        actorType: actor.typ,
        actorId: actor.sub,
        action: "parcel.rates",
        entityType: "company",
        entityId: company,
        oldData: before.map(rateDTO),
        newData: rates,
        ip,
      },
      client,
    );
  });
  return listRates(actor, company);
}

// ── Reports (6.3.3 B, C) ─────────────────────────────────────────────────────

function rangeOf(from: string, to: string): { start: Date; end: Date } {
  if (to < from || addDays(from, 366) < to) throw badRequest();
  return { start: kigaliDayRange(from).start, end: kigaliDayRange(to).end };
}

/** Every day, week (from Monday) or month between two days, as the database keys them. */
function periodsBetween(from: string, to: string, period: "day" | "week" | "month"): string[] {
  const keys: string[] = [];
  for (let day = from; day <= to; day = addDays(day, 1)) {
    const key =
      period === "day"
        ? day
        : period === "week"
          ? addDays(day, -((kigaliWeekday(day) + 6) % 7))
          : `${day.slice(0, 7)}-01`;
    if (keys.at(-1) !== key) keys.push(key);
  }
  return keys;
}

const money = (r: MoneyRow) => ({
  parcels: r.parcels,
  grossRwf: r.gross_rwf,
  cashRwf: r.cash_rwf,
  momoRwf: r.momo_rwf,
});

export async function companyReport(
  actor: AccessClaims,
  q: { from: string; to: string; period: "day" | "week" | "month" },
): Promise<ParcelReportDTO> {
  const staff = staffOf(actor);
  // A branch manager's report covers their branch only.
  const branch = branchOf(actor);
  const range = rangeOf(q.from, q.to);
  const [totals, series, allBranches, agents, reissues, exceptions] = await Promise.all([
    findTotals(staff.companyId, range, undefined, branch),
    findSeries(staff.companyId, range, q.period, undefined, branch),
    findBranches(staff.companyId, range),
    findAgents(staff.companyId, range, undefined, branch),
    findReissues(staff.companyId, range, undefined, branch),
    findExceptions({ companyId: staff.companyId, stationId: branch }),
  ]);
  const branches = allBranches.filter((b) => !branch || b.station_id === branch);
  return {
    from: q.from,
    to: q.to,
    period: q.period,
    totals: { ...money(totals), delivered: totals.delivered },
    // Periods without parcels count as zero, so the chart shows the whole range.
    series: periodsBetween(q.from, q.to, q.period).map((period) => {
      const found = series.find((s) => s.period === period);
      return { period, ...(found ? money(found) : { parcels: 0, grossRwf: 0, cashRwf: 0, momoRwf: 0 }) };
    }),
    branches: branches.map((b) => ({
      station: place(b.station_id, b.station_name),
      ...money(b),
      received: b.received,
      delivered: b.delivered,
    })),
    agents: agents.map((a) => ({
      agent: { id: a.staff_id, name: a.staff_name },
      ...money(a),
      handovers: a.handovers,
      reprints: a.reprints,
    })),
    reprints: reissues.map((r) => ({
      at: r.at.toISOString(),
      parcelCode: r.parcel_code,
      agent: r.actor_name ?? "",
      action: r.event,
      station: r.station_name,
    })),
    exceptions: exceptions.map((r) => parcelDTO(r)),
  };
}

/** FIKA's commission on a parcel fee: the platform commission, as on tickets (SRS 6.3.3 C). */
async function commissionOn(parcels: number, grossRwf: number): Promise<number> {
  const { commission } = await getSettings();
  return commission.model === "flat"
    ? Math.min(commission.value * parcels, grossRwf)
    : Math.round((grossRwf * commission.value) / 100);
}

export async function platformOverview(q: { from: string; to: string }): Promise<ParcelOverviewDTO> {
  const range = rangeOf(q.from, q.to);
  const [totals, agencies, exceptions, sync] = await Promise.all([
    findTotals(null, range),
    findAgencies(range),
    findExceptions({ companyId: null }),
    findSyncHealth(range),
  ]);
  const withCommission = await Promise.all(
    agencies.map(async (a) => ({
      company: { id: a.company_id, name: a.company_name },
      ...money(a),
      commissionRwf: await commissionOn(a.parcels, a.gross_rwf),
      delivered: a.delivered,
      unclaimed: a.unclaimed,
      disputed: a.disputed,
    })),
  );
  return {
    from: q.from,
    to: q.to,
    totals: {
      ...money(totals),
      delivered: totals.delivered,
      agencies: agencies.filter((a) => a.parcels > 0).length,
      commissionRwf: withCommission.reduce((sum, a) => sum + a.commissionRwf, 0),
    },
    agencies: withCommission,
    unclaimed: exceptions.filter((r) => r.unclaimed).map((r) => parcelDTO(r)),
    sync: {
      ...sync.totals,
      recent: sync.recent.map((b) => ({
        at: b.received_at.toISOString(),
        agent: b.staff_name,
        company: b.company_name,
        parcels: b.parcels,
        handovers: b.handovers,
        conflicts: b.conflicts,
        rejected: b.rejected,
      })),
    },
  };
}

/** Parcels logged between two days as CSV, for one company or (FIKA) all (6.3.2 exports). */
export async function parcelsCsv(actor: AccessClaims, from: string, to: string): Promise<string> {
  const companyId = actor.typ === "admin" ? null : staffOf(actor).companyId;
  const rows = await findParcelsLogged(companyId, rangeOf(from, to), undefined, branchOf(actor));
  return toCsv([
    [
      "parcel_id",
      "company",
      "logged_at",
      "origin",
      "destination",
      "description",
      "fee_rwf",
      "payment",
      "status",
      "logged_by",
      "delivered_at",
      "delivered_by",
      "handed_over_offline",
      "reprints",
      "disputed",
    ],
    ...rows.map((r) => [
      r.parcel_code,
      r.company_name,
      r.logged_at.toISOString(),
      r.origin_name,
      r.destination_name,
      r.description,
      r.fee_rwf,
      r.payment_method,
      r.status,
      r.logged_by_name,
      r.delivered_at?.toISOString() ?? null,
      r.delivered_by_name,
      r.offline_verified_at ? "yes" : "no",
      r.reprints,
      r.disputed_at ? (r.dispute_resolved_at ? "resolved" : "open") : "no",
    ]),
  ]);
}

// ── Public tracking and digital receipt ─────────────────────────────────────

function trackingOf(row: ParcelRow): ParcelTrackingDTO {
  return {
    code: row.parcel_code,
    status: row.status,
    company: { name: row.company_name, logoUrl: companyLogoUrl(row.company_id, row.company_logo) },
    origin: place(row.origin_station_id, row.origin_name),
    destination: place(row.destination_station_id, row.destination_name),
    loggedAt: row.logged_at.toISOString(),
    deliveredAt: row.delivered_at?.toISOString() ?? null,
  };
}

/** Anyone with the parcel ID sees where it is, nothing personal (SRS 2.2 "Track Parcel Status"). */
export async function trackParcel(code: string): Promise<ParcelTrackingDTO> {
  const row = await findParcelByCode(code.trim().toUpperCase());
  if (!row) throw notFound();
  return trackingOf(row);
}

/** The digital receipt behind a link FIKA issued; the pickup code until the parcel is collected. */
export async function publicReceipt(token: string): Promise<ParcelPublicReceiptDTO> {
  const id = verifyParcelReceipt(token);
  const row = id ? await findParcelById(id) : null;
  if (!row) throw notFound();
  return {
    ...trackingOf(row),
    senderName: row.sender_name,
    receiverName: row.receiver_name,
    receiverPhone: maskPhone(row.receiver_phone),
    description: row.description,
    feeRwf: row.fee_rwf,
    paymentMethod: row.payment_method,
    pickupCode: row.status === "delivered" ? null : decrypt(row.pickup_code_encrypted),
  };
}
