import type { LocationDTO } from "../../shared/types";
import { db } from "../db";
import { slugify } from "../lib/crypto";

// Stops with their district and province. They change rarely (admins add stops), so the list is
// cached briefly; call invalidateLocations() after changing a location.

const TTL_MS = 60_000;
let cache: { at: number; list: LocationDTO[] } | null = null;

export async function listLocations(): Promise<LocationDTO[]> {
  if (cache && Date.now() - cache.at < TTL_MS) return cache.list;
  const { rows } = await db().query<{
    id: string;
    name: string;
    is_terminal: boolean;
    is_active: boolean;
    district: string;
    province: string;
  }>(
    `select l.id, l.name, l.is_terminal, l.is_active, d.name as district, p.name as province
     from locations l
     join districts d on d.id = l.district_id
     join provinces p on p.id = d.province_id
     order by l.is_terminal desc, l.name`,
  );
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
