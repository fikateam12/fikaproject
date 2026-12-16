import type { CompanyRouteDTO } from "../../shared/types";
import { type Queryable, transaction } from "../db";
import { slugify } from "../lib/crypto";
import { ApiError, badRequest, invalidField, notFound } from "../lib/errors";
import { insertAuditLog } from "../models/audit";
import { findApplicableCap } from "../models/fare-caps";
import { findLocationById } from "../models/locations";
import {
  findRouteById,
  findRoutesByCompany,
  insertRoute,
  type RouteRow,
  replaceRouteStops,
  updateRoute,
} from "../models/routes";
import { updateFutureTripPrices } from "../models/trips";
import { companyOf } from "./fleet";
import type { AccessClaims } from "./tokens";

// Routes of a bus company (SRS 4.1): origin, destination and waypoints, with the fare per seat.
// The fare can never exceed the RURA ceiling for the route (SRS 4.3): saving a higher one is a hard
// 400 "Price exceeds the legal RURA cap", and a route RURA has no ceiling for can't be priced.

const place = (id: string, name: string) => ({ id, slug: slugify(name), name });

export function routeDTO(row: RouteRow): CompanyRouteDTO {
  return {
    id: row.id,
    origin: place(row.origin_id, row.origin_name),
    destination: place(row.dest_id, row.dest_name),
    stops: row.stops.map((s) => ({ location: place(s.id, s.name), minutesFromOrigin: s.minutes })),
    priceRwf: row.price_rwf,
    capRwf: row.cap_rwf,
    durationMinutes: row.est_minutes,
    distanceKm: row.distance_km,
    active: row.is_active,
    timetables: row.timetables,
    createdAt: row.created_at.toISOString(),
  };
}

/** SRS 4.3: the fare must not exceed the RURA cap that applies to the route. */
export async function assertWithinCap(
  route: { originId: string; destinationId: string; stopIds: string[] },
  priceRwf: number,
  q?: Queryable,
): Promise<void> {
  const cap = await findApplicableCap(route.originId, route.destinationId, route.stopIds, q);
  if (!cap) throw badRequest("FARE_CAP_MISSING");
  if (priceRwf > cap.base_price_rwf) throw badRequest("FARE_ABOVE_CAP", { capRwf: cap.base_price_rwf });
}

export async function ownRoute(actor: AccessClaims, id: string, q?: Queryable): Promise<RouteRow> {
  const route = await findRouteById(id, q);
  if (!route || route.company_id !== companyOf(actor)) throw notFound();
  return route;
}

async function assertStops(
  originId: string,
  destinationId: string,
  stopIds: string[],
  q: Queryable,
): Promise<void> {
  if (originId === destinationId) throw invalidField("destinationId", "Choose two different places");
  const seen = new Set([originId, destinationId]);
  for (const [field, id] of [
    ["originId", originId],
    ["destinationId", destinationId],
    ...stopIds.map((s) => ["stops", s] as const),
  ] as const) {
    const location = await findLocationById(id, q);
    if (!location?.is_active) throw invalidField(field, "Unknown stop");
    if (field === "stops") {
      if (seen.has(id)) throw invalidField("stops", "Each stop appears once, apart from the two ends");
      seen.add(id);
    }
  }
}

export async function listRoutes(actor: AccessClaims): Promise<CompanyRouteDTO[]> {
  return (await findRoutesByCompany(companyOf(actor))).map(routeDTO);
}

export interface RouteFields {
  originId: string;
  destinationId: string;
  stops: { locationId: string; minutesFromOrigin: number | null }[];
  priceRwf: number;
  /** Optional (null): the time the trip takes, in minutes. */
  durationMinutes: number | null;
  distanceKm: number | null;
}

export async function createRoute(
  actor: AccessClaims,
  input: RouteFields,
  ip: string | null,
): Promise<CompanyRouteDTO> {
  const companyId = companyOf(actor);
  const stopIds = input.stops.map((s) => s.locationId);
  return transaction(async (client) => {
    await assertStops(input.originId, input.destinationId, stopIds, client);
    await assertWithinCap({ ...input, stopIds }, input.priceRwf, client);
    const id = await insertRoute({ ...input, companyId, estMinutes: input.durationMinutes }, client);
    await replaceRouteStops(id, input.stops, client);
    await insertAuditLog(
      {
        actorType: actor.typ,
        actorId: actor.sub,
        action: "route.create",
        entityType: "route",
        entityId: id,
        newData: input,
        ip,
      },
      client,
    );
    return routeDTO((await findRouteById(id, client)) as RouteRow);
  });
}

export async function changeRoute(
  actor: AccessClaims,
  id: string,
  input: Partial<Omit<RouteFields, "originId" | "destinationId">> & { active?: boolean },
  ip: string | null,
): Promise<CompanyRouteDTO> {
  return transaction(async (client) => {
    const route = await ownRoute(actor, id, client);
    if (input.active === false && route.timetables > 0) {
      throw new ApiError(409, "ROUTE_IN_USE", { timetables: route.timetables });
    }
    // Its timetables need the duration to know when each bus and driver is free again.
    if (input.durationMinutes === null && route.timetables > 0) {
      throw new ApiError(409, "ROUTE_DURATION_REQUIRED", { field: "durationMinutes" });
    }
    const stopIds = input.stops ? input.stops.map((s) => s.locationId) : route.stops.map((s) => s.id);
    if (input.stops) await assertStops(route.origin_id, route.dest_id, stopIds, client);
    const price = input.priceRwf ?? route.price_rwf;
    if (input.priceRwf !== undefined || input.stops || input.active) {
      await assertWithinCap(
        { originId: route.origin_id, destinationId: route.dest_id, stopIds },
        price,
        client,
      );
    }

    await updateRoute(
      id,
      {
        priceRwf: input.priceRwf,
        estMinutes: input.durationMinutes,
        distanceKm: input.distanceKm,
        active: input.active,
      },
      client,
    );
    if (input.stops) await replaceRouteStops(id, input.stops, client);
    if (input.priceRwf !== undefined && input.priceRwf !== route.price_rwf) {
      await updateFutureTripPrices(id, input.priceRwf, client);
    }
    await insertAuditLog(
      {
        actorType: actor.typ,
        actorId: actor.sub,
        action: "route.update",
        entityType: "route",
        entityId: id,
        oldData: routeDTO(route),
        newData: input,
        ip,
      },
      client,
    );
    return routeDTO((await findRouteById(id, client)) as RouteRow);
  });
}
