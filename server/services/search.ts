import { kigaliDate, kigaliDayRange } from "../../shared/time";
import type { PopularRouteDTO, TripDTO } from "../../shared/types";
import { slugify } from "../lib/crypto";
import { notFound } from "../lib/errors";
import { companyLogoUrl } from "../lib/logos";
import { findPopularRoutes } from "../models/routes";
import { findTripDatesOnSale, findTripOnSale, findTripsOnSale, type PublicTripRow } from "../models/trips";

// Live search (SRS 4.1): trips between two stops on a Kigali day, with the seats free right now,
// the bus plate, the bus company, departure times and prices. Open to everyone, signed in or not.

const place = (id: string, name: string) => ({ id, slug: slugify(name), name });

export function publicTripDTO(row: PublicTripRow): TripDTO {
  return {
    id: row.id,
    company: {
      id: row.company_id,
      name: row.company_name,
      logoUrl: companyLogoUrl(row.company_id, row.company_logo),
    },
    origin: place(row.origin_id, row.origin_name),
    destination: place(row.dest_id, row.dest_name),
    stops: row.stops.map((s) => place(s.id, s.name)),
    departureAt: row.departure_time.toISOString(),
    arrivalAt: row.arrival_time?.toISOString() ?? null,
    durationMinutes: row.est_minutes,
    priceRwf: row.price_rwf,
    plateNumber: row.plate_number,
    seatsTotal: row.seats_total,
    seatsAvailable: row.seats_total - row.seats_booked - row.seats_held,
    status: row.status,
  };
}

export async function searchTrips(input: {
  originId: string;
  destinationId: string;
  date?: string;
}): Promise<TripDTO[]> {
  const { start, end } = kigaliDayRange(input.date ?? kigaliDate());
  const rows = await findTripsOnSale({
    originId: input.originId,
    destinationId: input.destinationId,
    from: start,
    to: end,
  });
  return rows.map(publicTripDTO);
}

/** The travel dates with trips on sale between two stops, earliest to latest, for the date filter. */
export async function tripDates(input: { originId: string; destinationId: string }): Promise<string[]> {
  return findTripDatesOnSale(input);
}

/** Routes to suggest on the home page. */
export async function popularRoutes(): Promise<PopularRouteDTO[]> {
  return (await findPopularRoutes(8)).map((r) => ({
    origin: place(r.origin_id, r.origin_name),
    destination: place(r.dest_id, r.dest_name),
    durationMinutes: r.min_minutes ?? 0,
    fromPriceRwf: r.min_price,
    operators: r.companies,
  }));
}

export async function getTripOnSale(id: string): Promise<TripDTO> {
  const row = await findTripOnSale(id);
  if (!row) throw notFound();
  return publicTripDTO(row);
}
