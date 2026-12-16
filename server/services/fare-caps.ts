import type { Paginated, RuraCapDTO } from "../../shared/types";
import { transaction } from "../db";
import { slugify } from "../lib/crypto";
import { invalidField, notFound } from "../lib/errors";
import { paginated } from "../lib/pagination";
import { insertAuditLog } from "../models/audit";
import {
  type CapListRow,
  type CapRow,
  countCapRoutes,
  findApplicableCap,
  findCapById,
  findCapForPair,
  findCaps,
  insertCap,
  lowerPricesToCap,
  updateCapAmount,
} from "../models/fare-caps";
import { findLocationById } from "../models/locations";
import { invalidateConnections } from "./locations";
import type { AccessClaims } from "./tokens";

// The RURA price cap matrix (SRS 4.3): Master System Admins maintain the maximum fare between stops
// (and may override registry values, SRS 2.1); operator prices are checked against it.

const place = (id: string, name: string) => ({ id, slug: slugify(name), name });

export function capDTO(row: CapRow, counts = { routes: 0, routesAbove: 0 }): RuraCapDTO {
  return {
    id: row.id,
    origin: place(row.origin_id, row.origin_name),
    destination: place(row.destination_id, row.destination_name),
    via: row.via_id && row.via_name ? place(row.via_id, row.via_name) : null,
    capRwf: row.base_price_rwf,
    distanceKm: row.distance_km,
    source: row.source,
    updatedAt: row.updated_at.toISOString(),
    routes: counts.routes,
    routesAboveCap: counts.routesAbove,
  };
}

const listDTO = (row: CapListRow) => capDTO(row, { routes: row.routes, routesAbove: row.routes_above });

export async function listCaps(options: {
  search?: string;
  stopId?: string;
  page: number;
  pageSize: number;
}): Promise<Paginated<RuraCapDTO>> {
  const { rows, total } = await findCaps({
    search: options.search,
    stopId: options.stopId,
    limit: options.pageSize,
    offset: (options.page - 1) * options.pageSize,
  });
  return paginated(rows.map(listDTO), total, options.page, options.pageSize);
}

/** The ceiling for a route between two stops through the given stops, or null when RURA has none. */
export async function capForRoute(
  originId: string,
  destinationId: string,
  stopIds: string[],
): Promise<number | null> {
  return (await findApplicableCap(originId, destinationId, stopIds))?.base_price_rwf ?? null;
}

/**
 * Sets the cap between two stops (for one road when via is given), adding it or replacing the
 * current value. Returns the cap with the number of routes now priced above it.
 */
export async function setCap(
  actor: AccessClaims,
  input: {
    originId: string;
    destinationId: string;
    viaId: string | null;
    capRwf: number;
    distanceKm: number | null;
  },
  ip: string | null,
): Promise<RuraCapDTO> {
  const dto = await saveCap(actor, input, ip);
  // A new pair of stops is a new journey for the passenger app's From and To.
  invalidateConnections();
  return dto;
}

async function saveCap(
  actor: AccessClaims,
  input: Parameters<typeof setCap>[1],
  ip: string | null,
): Promise<RuraCapDTO> {
  if (input.originId === input.destinationId)
    throw invalidField("destinationId", "Choose two different stops");
  if (input.viaId && (input.viaId === input.originId || input.viaId === input.destinationId)) {
    throw invalidField("viaId", "The road must pass through another town");
  }
  return transaction(async (client) => {
    for (const [field, id] of [
      ["originId", input.originId],
      ["destinationId", input.destinationId],
      ["viaId", input.viaId],
    ] as const) {
      if (id && !(await findLocationById(id, client))) throw invalidField(field, "Unknown stop");
    }
    const existing = await findCapForPair(input.originId, input.destinationId, input.viaId, client);
    let id: string;
    if (existing) {
      id = existing.id;
      await updateCapAmount(id, input.capRwf, actor.sub, client);
    } else {
      id = await insertCap({ ...input, source: "admin", adminId: actor.sub }, client);
    }
    await insertAuditLog(
      {
        actorType: actor.typ,
        actorId: actor.sub,
        action: existing ? "fare_cap.update" : "fare_cap.create",
        entityType: "fare_cap",
        entityId: id,
        oldData: existing ? { capRwf: existing.base_price_rwf, source: existing.source } : undefined,
        newData: {
          capRwf: input.capRwf,
          originId: input.originId,
          destinationId: input.destinationId,
          viaId: input.viaId,
        },
        ip,
      },
      client,
    );
    // SRS 4.3: once the cap applies, nothing is sold above it. Routes priced higher and their trips
    // still on sale come down to the cap; each route changed is in the audit log.
    const lowered = await lowerPricesToCap(id, client);
    for (const route of lowered.routes) {
      await insertAuditLog(
        {
          actorType: actor.typ,
          actorId: actor.sub,
          action: "route.lowered_to_cap",
          entityType: "route",
          entityId: route.route_id,
          oldData: { priceRwf: route.old_price },
          newData: { priceRwf: route.cap, capId: id, companyId: route.company_id },
          ip,
        },
        client,
      );
    }
    const row = (await findCapById(id, client)) as CapRow;
    return capDTO(row, await countCapRoutes(id, client));
  });
}

export async function changeCapAmount(
  actor: AccessClaims,
  id: string,
  capRwf: number,
  ip: string | null,
): Promise<RuraCapDTO> {
  const cap = await findCapById(id);
  if (!cap) throw notFound();
  return setCap(
    actor,
    {
      originId: cap.origin_id,
      destinationId: cap.destination_id,
      viaId: cap.via_id,
      capRwf,
      distanceKm: cap.distance_km,
    },
    ip,
  );
}
