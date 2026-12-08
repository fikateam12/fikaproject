import { isLocale } from "../../shared/i18n";
import { getTranslator } from "../../shared/i18n/catalog";
import { maskPhone } from "../../shared/money";
import { addDays, kigaliDate, kigaliDateTime, kigaliDayRange } from "../../shared/time";
import type {
  AgentDashboardDTO,
  AgentEarningsDTO,
  AgentLeaderboardDTO,
  AgentPassengerDTO,
  AgentPerformanceDTO,
  IncentiveTierDTO,
  Paginated,
} from "../../shared/types";
import { config } from "../config";
import { transaction } from "../db";
import { background } from "../lib/background";
import { slugify } from "../lib/crypto";
import { conflict, forbidden, invalidField, notFound } from "../lib/errors";
import { paginated } from "../lib/pagination";
import {
  type AgentPerformanceRow,
  findAgentDays,
  findAgentPassengers,
  findAgentPerformance,
  findIncentiveTiers,
  insertAgentHour,
  replaceIncentiveTiers,
} from "../models/agent-performance";
import { findAgentById } from "../models/agents";
import { insertAuditLog } from "../models/audit";
import { findUserByPhone, insertUser, upsertUserLanguage } from "../models/users";
import { sendTextMessage } from "./sms";
import type { AccessClaims } from "./tokens";

// Field agents' performance (SRS 2.1): the agent's own dashboard (daily assisted bookings,
// conversion of the passengers they register, active hours, earned incentives), the master admin's
// leaderboard and acquisition per bus park, the incentive tiers, and assisted registration.

const place = (id: string | null, name: string | null) =>
  id && name ? { id, slug: slugify(name), name } : null;

/** The Kigali month (YYYY-MM) as a time range. */
export function monthRange(month: string): { from: Date; to: Date } {
  const [year, m] = month.split("-").map(Number);
  const next = m === 12 ? `${year + 1}-01` : `${year}-${String(m + 1).padStart(2, "0")}`;
  return { from: kigaliDateTime(`${month}-01`, "00:00"), to: kigaliDateTime(`${next}-01`, "00:00") };
}

const currentMonth = () => kigaliDate().slice(0, 7);

function performanceDTO(row: AgentPerformanceRow): AgentPerformanceDTO {
  return {
    bookings: row.bookings,
    seats: row.seats,
    valueRwf: row.value_rwf,
    registrations: row.registrations,
    conversions: row.conversions,
    conversionRate: row.registrations ? row.conversions / row.registrations : null,
    activeHours: row.active_hours,
  };
}

const tierDTO = (row: { min_bookings: number; per_booking_rwf: number; per_conversion_rwf: number }) => ({
  minBookings: row.min_bookings,
  perBookingRwf: row.per_booking_rwf,
  perConversionRwf: row.per_conversion_rwf,
});

/** A month's earnings: the highest tier reached applies to every booking of the month. */
export function earningsFor(
  month: string,
  result: { bookings: number; conversions: number },
  tiers: IncentiveTierDTO[],
): AgentEarningsDTO {
  const reached = tiers.filter((t) => t.minBookings <= result.bookings);
  const tier = reached.at(-1) ?? null;
  const nextTier = tiers.find((t) => t.minBookings > result.bookings) ?? null;
  return {
    month,
    tier,
    nextTier,
    bookingsToNextTier: nextTier ? nextTier.minBookings - result.bookings : null,
    earnedRwf: tier ? result.bookings * tier.perBookingRwf + result.conversions * tier.perConversionRwf : 0,
  };
}

export async function getIncentiveTiers(): Promise<IncentiveTierDTO[]> {
  return (await findIncentiveTiers()).map(tierDTO);
}

export async function setIncentiveTiers(
  actor: AccessClaims,
  tiers: IncentiveTierDTO[],
  ip: string | null,
): Promise<IncentiveTierDTO[]> {
  const sorted = [...tiers].sort((a, b) => a.minBookings - b.minBookings);
  if (new Set(sorted.map((t) => t.minBookings)).size !== sorted.length) {
    throw invalidField("tiers", "Each tier needs a different number of bookings");
  }
  return transaction(async (client) => {
    const before = (await findIncentiveTiers(client)).map(tierDTO);
    await replaceIncentiveTiers(sorted, client);
    await insertAuditLog(
      {
        actorType: "admin",
        actorId: actor.sub,
        action: "agents.incentives",
        entityType: "agent_incentive_tiers",
        entityId: null,
        oldData: before,
        newData: sorted,
        ip,
      },
      client,
    );
    return sorted;
  });
}

// ── The agent's own dashboard (agent.metrics) ────────────────────────────────

function agentOf(actor: AccessClaims): string {
  if (actor.typ !== "agent") throw forbidden("AGENTS_ONLY");
  return actor.sub;
}

async function performance(agentId: string, from: Date, to: Date): Promise<AgentPerformanceRow> {
  const [row] = await findAgentPerformance({ from, to, agentId });
  if (!row) throw notFound();
  return row;
}

export async function agentDashboard(actor: AccessClaims): Promise<AgentDashboardDTO> {
  const agentId = agentOf(actor);
  const today = kigaliDate();
  const month = currentMonth();
  const day = kigaliDayRange(today);
  const { from: monthStart, to: monthEnd } = monthRange(month);
  const first = addDays(today, -13);
  const [todayRow, monthRow, days, tiers] = await Promise.all([
    performance(agentId, day.start, day.end),
    performance(agentId, monthStart, monthEnd),
    findAgentDays(agentId, { first, last: today, from: kigaliDayRange(first).start, to: day.end }),
    getIncentiveTiers(),
  ]);
  return {
    agent: {
      code: monthRow.agent_code,
      name: monthRow.full_name,
      homeStation: place(monthRow.home_station_id, monthRow.home_station_name),
    },
    today: performanceDTO(todayRow),
    month: { ...performanceDTO(monthRow), earnings: earningsFor(month, monthRow, tiers) },
    days: days.map((d) => ({
      date: d.day,
      bookings: d.bookings,
      registrations: d.registrations,
      activeHours: d.active_hours,
    })),
  };
}

// ── Master admin: leaderboard and acquisition per bus park (agents.manage) ────

export async function agentLeaderboard(month = currentMonth()): Promise<AgentLeaderboardDTO> {
  const { from, to } = monthRange(month);
  const [rows, tiers] = await Promise.all([findAgentPerformance({ from, to }), getIncentiveTiers()]);
  const parks = new Map<string, { row: AgentPerformanceRow; agents: number }>();
  for (const row of rows) {
    const key = row.home_station_id ?? "";
    const park = parks.get(key);
    if (!park) {
      parks.set(key, { row: { ...row }, agents: 1 });
      continue;
    }
    park.agents += 1;
    for (const field of [
      "bookings",
      "seats",
      "value_rwf",
      "registrations",
      "conversions",
      "active_hours",
    ] as const) {
      park.row[field] += row[field];
    }
  }
  return {
    month,
    agents: rows.map((row, i) => ({
      ...performanceDTO(row),
      rank: i + 1,
      agent: {
        id: row.agent_id,
        code: row.agent_code,
        name: row.full_name,
        active: row.is_active,
        homeStation: place(row.home_station_id, row.home_station_name),
      },
      earnedRwf: earningsFor(month, row, tiers).earnedRwf,
    })),
    busParks: [...parks.values()]
      .map(({ row, agents }) => ({
        ...performanceDTO(row),
        station: place(row.home_station_id, row.home_station_name),
        agents,
      }))
      .sort((a, b) => b.registrations - a.registrations || b.bookings - a.bookings),
  };
}

// ── Assisted registration (passengers.register) ──────────────────────────────

export async function registerPassenger(
  actor: AccessClaims,
  input: { name: string; phone: string; language: string },
  ip: string | null,
): Promise<AgentPassengerDTO> {
  const agentId = agentOf(actor);
  const agent = await findAgentById(agentId);
  if (!agent?.is_active) throw forbidden("ACCOUNT_SUSPENDED");
  // A number that already has an account was registered before: it isn't a new passenger.
  if (await findUserByPhone(input.phone)) throw conflict("PASSENGER_EXISTS");
  const language = isLocale(input.language) ? input.language : "rw";
  const id = await transaction(async (client) => {
    const userId = await insertUser(
      {
        fullName: input.name,
        phone: input.phone,
        email: null,
        passwordHash: null,
        channel: "agent",
        agentId,
      },
      client,
    );
    await upsertUserLanguage(userId, language, client);
    await insertAuditLog(
      {
        actorType: "agent",
        actorId: agentId,
        action: "passenger.register",
        entityType: "user",
        entityId: userId,
        newData: { channel: "agent", agentCode: agent.agent_code },
        ip,
      },
      client,
    );
    return userId;
  });
  // The passenger learns how to use FIKA; a gateway failure doesn't undo the registration (SRS 8.4).
  const t = getTranslator(language);
  background(
    "Welcome SMS not queued",
    sendTextMessage({
      to: input.phone,
      purpose: "welcome",
      language,
      body: t("notifications.agentWelcomeSms", {
        name: input.name.split(" ")[0],
        agentCode: agent.agent_code,
        url: config.webUrl,
      }),
    }),
  );
  return {
    id,
    name: input.name,
    phone: maskPhone(input.phone),
    registeredAt: new Date().toISOString(),
    bookings: 0,
  };
}

export async function listAgentPassengers(
  actor: AccessClaims,
  page: number,
  pageSize: number,
): Promise<Paginated<AgentPassengerDTO>> {
  const { rows, total } = await findAgentPassengers(agentOf(actor), {
    limit: pageSize,
    offset: (page - 1) * pageSize,
  });
  return paginated(
    rows.map((r) => ({
      id: r.id,
      name: r.full_name,
      phone: maskPhone(r.phone_number),
      registeredAt: r.created_at.toISOString(),
      bookings: r.bookings,
    })),
    total,
    page,
    pageSize,
  );
}

// ── Active hours ─────────────────────────────────────────────────────────────

/** The hour each agent was last recorded in, so that each hour is written once per API instance. */
const recordedHour = new Map<string, number>();

/** Notes that an agent is using the portal now (SRS 2.1 "active hours"); never delays the request. */
export function noteAgentActivity(agentId: string): void {
  const hour = Math.floor(Date.now() / 3_600_000) * 3_600_000;
  if (recordedHour.get(agentId) === hour) return;
  recordedHour.set(agentId, hour);
  background(
    "Agent activity not recorded",
    insertAgentHour(agentId, new Date(hour)).catch((err) => {
      recordedHour.delete(agentId);
      throw err;
    }),
  );
}
