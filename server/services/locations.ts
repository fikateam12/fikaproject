import type { LocationConnectionsDTO, LocationDTO } from "../../shared/types";
import { slugify } from "../lib/crypto";
import { findAllLocations, findConnectedPairs } from "../models/locations";

// Stops with their district and province. They change rarely (admins add stops), so the list is
// cached briefly; call invalidateLocations() after changing a location.

const TTL_MS = 60_000;
let cache: { at: number; list: LocationDTO[] } | null = null;

export async function listLocations(): Promise<LocationDTO[]> {
  if (cache && Date.now() - cache.at < TTL_MS) return cache.list;
  const rows = await findAllLocations();
  const list = rows.map((r) => ({
    id: r.id,
    slug: slugify(r.name),
    name: r.name,
    isStation: r.is_terminal,
    district: r.district,
    province: r.province,
    aliases: [],
    active: r.is_active,
  }));
  cache = { at: Date.now(), list };
  return list;
}

export function invalidateLocations(): void {
  cache = null;
  connections = null;
}

let connections: { at: number; dto: LocationConnectionsDTO } | null = null;

export function invalidateConnections(): void {
  connections = null;
}

/**
 * The journeys that exist: pairs of stops with a RURA fare between them (SRS 4.3). The passenger
 * app offers only these, so From and To never make a trip nobody may legally run.
 */
export async function listConnections(): Promise<LocationConnectionsDTO> {
  if (connections && Date.now() - connections.at < TTL_MS) return connections.dto;
  const dto = { pairs: await findConnectedPairs() };
  connections = { at: Date.now(), dto };
  return dto;
}
