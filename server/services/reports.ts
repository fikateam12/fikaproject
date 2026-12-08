import type { TripStatus } from "../../shared/constants";
import { addDays, kigaliDayRange } from "../../shared/time";
import type { DriverTripLogDTO, RevenueLineDTO, RevenueReportDTO } from "../../shared/types";
import { toCsv } from "../lib/csv";
import { badRequest, forbidden, notFound } from "../lib/errors";
import { toXlsx, XLSX_TYPE } from "../lib/xlsx";
import { findDriverById } from "../models/drivers";
import {
  findDeskDays,
  findDriverTrips,
  findRevenue,
  findRevenueBookings,
  type RevenueGroupRow,
} from "../models/reports";
import { advanceTripStatuses } from "../models/trips";
import { type AccessClaims, branchOf } from "./tokens";

// Operator reports (SRS 2.1 "Financial Audits & Reporting", "track driver trip logs"): ticket
// revenue by day, route, channel and payment method with the daily desk reconciliation, its
// CSV/Excel export, and each driver's trips.

/** Reports cover at most this many days. */
export const MAX_REPORT_DAYS = 92;

function companyOf(actor: AccessClaims): string {
  if (!actor.cid) throw forbidden("NO_COMPANY");
  return actor.cid;
}

/** Kigali days first..last as a time range, refusing reversed or too long ranges. */
function dayRange(first: string, last: string): { from: Date; to: Date } {
  if (last < first || addDays(first, MAX_REPORT_DAYS - 1) < last) throw badRequest();
  return { from: kigaliDayRange(first).start, to: kigaliDayRange(last).end };
}

const line = (row?: RevenueGroupRow): RevenueLineDTO => ({
  bookings: row?.bookings ?? 0,
  seats: row?.seats ?? 0,
  grossRwf: row?.gross_rwf ?? 0,
  feesRwf: row?.fees_rwf ?? 0,
  netRwf: (row?.gross_rwf ?? 0) - (row?.fees_rwf ?? 0),
  momoRwf: row?.momo_rwf ?? 0,
  cashRwf: row?.cash_rwf ?? 0,
});

function sumLines(lines: RevenueLineDTO[]): RevenueLineDTO {
  const total = line();
  for (const l of lines) {
    for (const key of Object.keys(total) as (keyof RevenueLineDTO)[]) total[key] += l[key];
  }
  return total;
}

export async function revenueReport(
  actor: AccessClaims,
  first: string,
  last: string,
): Promise<RevenueReportDTO> {
  const companyId = companyOf(actor);
  const branch = branchOf(actor);
  const range = dayRange(first, last);
  const [days, routes, channels, methods, desks] = await Promise.all([
    findRevenue(companyId, range, "day", undefined, branch),
    findRevenue(companyId, range, "route", undefined, branch),
    findRevenue(companyId, range, "channel", undefined, branch),
    findRevenue(companyId, range, "method", undefined, branch),
    findDeskDays(companyId, { first, last }, undefined, branch),
  ]);
  const byDay = new Map(days.map((d) => [d.key, d]));
  const deskByDay = new Map(desks.map((d) => [d.day, d]));
  const dates: string[] = [];
  for (let d = first; d <= last; d = addDays(d, 1)) dates.push(d);
  const dayLines = dates.map((date) => {
    const desk = deskByDay.get(date);
    return {
      ...line(byDay.get(date)),
      date,
      desk: {
        cashRwf: desk?.cash_rwf ?? 0,
        desks: desk?.desks ?? 0,
        desksClosed: desk?.desks_closed ?? 0,
        countedRwf: desk?.counted_rwf ?? 0,
        differenceRwf: desk?.difference_rwf ?? 0,
      },
    };
  });
  return {
    from: first,
    to: last,
    totals: sumLines(dayLines),
    days: dayLines,
    routes: routes.map((r) => ({ ...line(r), route: { id: r.key, name: r.label ?? "" } })),
    channels: channels.map((r) => ({ ...line(r), channel: r.key })),
    methods: methods.map((r) => ({ ...line(r), method: r.key })),
  };
}

const LINE_HEADERS = [
  "Bookings",
  "Seats",
  "Gross (RWF)",
  "Mobile Money (RWF)",
  "Cash (RWF)",
  "FIKA commission (RWF)",
  "Net (RWF)",
];
const lineCells = (l: RevenueLineDTO) => [
  l.bookings,
  l.seats,
  l.grossRwf,
  l.momoRwf,
  l.cashRwf,
  l.feesRwf,
  l.netRwf,
];

/** The report as a file: CSV holds the paid bookings; Excel holds every breakdown plus the bookings. */
export async function exportRevenue(
  actor: AccessClaims,
  first: string,
  last: string,
  format: "csv" | "xlsx",
): Promise<{ filename: string; contentType: string; body: string | Buffer }> {
  const report = await revenueReport(actor, first, last);
  const bookings = await findRevenueBookings(
    companyOf(actor),
    dayRange(first, last),
    undefined,
    branchOf(actor),
  );
  const bookingRows = [
    [
      "Reference",
      "Booked at",
      "Paid at",
      "Departure",
      "From",
      "To",
      "Bus",
      "Channel",
      "Paid with",
      "Seats",
      "Amount (RWF)",
      "FIKA commission (RWF)",
    ],
    ...bookings.map((b) => [
      b.booking_reference,
      b.booked_at.toISOString(),
      b.confirmed_at.toISOString(),
      b.departure_time.toISOString(),
      b.origin_name,
      b.dest_name,
      b.plate_number,
      b.channel,
      b.provider ?? "",
      b.seats_count,
      b.total_rwf,
      b.fee_rwf,
    ]),
  ];
  const filename = `fika-revenue-${first}-to-${last}`;
  if (format === "csv")
    return { filename: `${filename}.csv`, contentType: "text/csv; charset=utf-8", body: toCsv(bookingRows) };
  return {
    filename: `${filename}.xlsx`,
    contentType: XLSX_TYPE,
    body: toXlsx([
      {
        name: "Summary",
        rows: [
          ["", ...LINE_HEADERS],
          [`${first} to ${last}`, ...lineCells(report.totals)],
        ],
      },
      {
        name: "By day",
        rows: [
          [
            "Date",
            ...LINE_HEADERS,
            "Desk cash (RWF)",
            "Desks",
            "Desks closed",
            "Counted (RWF)",
            "Difference (RWF)",
          ],
          ...report.days.map((d) => [
            d.date,
            ...lineCells(d),
            d.desk.cashRwf,
            d.desk.desks,
            d.desk.desksClosed,
            d.desk.countedRwf,
            d.desk.differenceRwf,
          ]),
        ],
      },
      {
        name: "By route",
        rows: [["Route", ...LINE_HEADERS], ...report.routes.map((r) => [r.route.name, ...lineCells(r)])],
      },
      {
        name: "By channel",
        rows: [["Channel", ...LINE_HEADERS], ...report.channels.map((r) => [r.channel, ...lineCells(r)])],
      },
      {
        name: "By payment",
        rows: [["Paid with", ...LINE_HEADERS], ...report.methods.map((r) => [r.method, ...lineCells(r)])],
      },
      { name: "Bookings", rows: bookingRows },
    ]),
  };
}

export async function driverTripLog(
  actor: AccessClaims,
  driverId: string,
  first: string,
  last: string,
): Promise<DriverTripLogDTO> {
  const companyId = companyOf(actor);
  const driver = await findDriverById(driverId);
  if (!driver || driver.company_id !== companyId) throw notFound();
  const rows = await findDriverTrips(companyId, driverId, dayRange(first, last));
  const left = rows.filter((r) => r.status === "departed" || r.status === "arrived");
  const hours = left.reduce(
    (sum, r) =>
      sum + ((r.arrival_time ?? r.departure_time).getTime() - r.departure_time.getTime()) / 3_600_000,
    0,
  );
  return {
    driver: { id: driver.id, name: driver.full_name, licenseNumber: driver.license_number },
    from: first,
    to: last,
    summary: {
      driven: left.length,
      cancelled: rows.filter((r) => r.status === "cancelled").length,
      upcoming: rows.filter((r) => r.status === "scheduled" || r.status === "boarding").length,
      passengersBoarded: left.reduce((sum, r) => sum + r.boarded, 0),
      hoursDriven: Math.round(hours * 10) / 10,
    },
    trips: rows.map((r) => ({
      id: r.id,
      departureAt: r.departure_time.toISOString(),
      arrivalAt: r.arrival_time?.toISOString() ?? null,
      status: r.status as TripStatus,
      origin: r.origin_name,
      destination: r.dest_name,
      plateNumber: r.plate_number,
      seatsTotal: r.seats_total,
      seatsBooked: r.seats_booked,
      boarded: r.boarded,
      cancelReason: r.cancel_reason,
    })),
  };
}

/** Moves trips to departed and arrived as their times pass (run every minute). */
export function moveTripsAlong(): Promise<{ departed: number; arrived: number }> {
  return advanceTripStatuses();
}
