import type { LocationDTO } from "../../shared/types";
import { slugify } from "../lib/crypto";
import { findAllLocations } from "../models/locations";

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
}
