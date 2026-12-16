import { slugify } from "../lib/crypto";
import registry from "./data/rura-tariffs.json";

// The RURA intercity tariff registry: 537 fares on 8 corridors carried over from the Tega MVP, and
// the 67 fares of the Northern Province corridors from the RURA tariff of 6 April 2026 (rows 1–67),
// cleaned into places and fare caps ready to load into the database. Names in the source contain
// typos and "via" variants; they are normalised here so "MUHANGAA" and "Muhanga" become one place.

interface RegistryCorridor {
  corridor: string;
  fares: { from: string; to: string; amount: number }[];
}

export interface RuraPlace {
  slug: string;
  name: string;
  /** Upper-case search terms, e.g. KIGALI, NYABUGOGO. */
  aliases: string[];
  district: string | null;
  province: string | null;
  /** Major bus park rather than a roadside stop or town. */
  isStation: boolean;
}

export interface RuraFareCap {
  /** Place slugs. */
  origin: string;
  destination: string;
  /** Some corridors have different caps depending on the road taken (e.g. Kamembe via Huye or Karongi). */
  via: string | null;
  capRwf: number;
  corridor: string;
}

const TYPO_FIXES: Record<string, string> = {
  MUHANGAA: "MUHANGA",
  "MUHANGAVIA NGORORERO": "MUHANGA VIA NGORORERO",
  "CONGO NILE": "CONGO-NILE",
  BWEEYEE: "BWEEYEYE",
  "NYANZA (SOUTH)": "NYANZA",
};

/** Display names and search aliases for well-known places (old names help passengers search). */
const KNOWN: Record<
  string,
  { name: string; aliases: string[]; district: string; province: string; station: boolean }
> = {
  NYABUGOGO: {
    name: "Kigali (Nyabugogo)",
    aliases: ["KIGALI", "NYABUGOGO"],
    district: "Nyarugenge",
    province: "Kigali City",
    station: true,
  },
  MUSANZE: {
    name: "Musanze",
    aliases: ["RUHENGERI"],
    district: "Musanze",
    province: "Northern",
    station: true,
  },
  GICUMBI: { name: "Gicumbi", aliases: ["BYUMBA"], district: "Gicumbi", province: "Northern", station: true },
  HUYE: { name: "Huye", aliases: ["BUTARE"], district: "Huye", province: "Southern", station: true },
  RUBAVU: { name: "Rubavu", aliases: ["GISENYI"], district: "Rubavu", province: "Western", station: true },
  KARONGI: { name: "Karongi", aliases: ["KIBUYE"], district: "Karongi", province: "Western", station: true },
  MUHANGA: {
    name: "Muhanga",
    aliases: ["GITARAMA"],
    district: "Muhanga",
    province: "Southern",
    station: true,
  },
  NYANZA: { name: "Nyanza", aliases: [], district: "Nyanza", province: "Southern", station: true },
  KAMEMBE: {
    name: "Rusizi (Kamembe)",
    aliases: ["RUSIZI", "CYANGUGU", "KAMEMBE"],
    district: "Rusizi",
    province: "Western",
    station: true,
  },
  NYAGATARE: { name: "Nyagatare", aliases: [], district: "Nyagatare", province: "Eastern", station: true },
  RWAMAGANA: { name: "Rwamagana", aliases: [], district: "Rwamagana", province: "Eastern", station: true },
  KAYONZA: { name: "Kayonza", aliases: [], district: "Kayonza", province: "Eastern", station: true },
  NYAMAGABE: {
    name: "Nyamagabe",
    aliases: ["GIKONGORO"],
    district: "Nyamagabe",
    province: "Southern",
    station: true,
  },
  NGOMA: {
    name: "Ngoma (Kibungo)",
    aliases: ["KIBUNGO"],
    district: "Ngoma",
    province: "Eastern",
    station: true,
  },
  NYAMATA: {
    name: "Nyamata",
    aliases: ["BUGESERA"],
    district: "Bugesera",
    province: "Eastern",
    station: true,
  },
  RUSUMO: { name: "Rusumo", aliases: [], district: "Kirehe", province: "Eastern", station: true },
  NGORORERO: { name: "Ngororero", aliases: [], district: "Ngororero", province: "Western", station: true },
  RUHANGO: { name: "Ruhango", aliases: [], district: "Ruhango", province: "Southern", station: true },
  NYAMASHEKE: { name: "Nyamasheke", aliases: [], district: "Nyamasheke", province: "Western", station: true },
  NYAKARAMBI: {
    name: "Nyakarambi (Kirehe)",
    aliases: ["KIREHE"],
    district: "Kirehe",
    province: "Eastern",
    station: true,
  },
  "NYANZA (KICUKIRO)": {
    name: "Nyanza (Kicukiro)",
    aliases: ["KICUKIRO"],
    district: "Kicukiro",
    province: "Kigali City",
    station: false,
  },
};

export function parsePlace(raw: string): { base: string; via: string | null } {
  let s = raw.trim().toUpperCase().replace(/\s+/g, " ");
  s = TYPO_FIXES[s] ?? s;
  s = s.replace(/\(\s*VIA\s+([^)]+)\)/, "VIA $1").trim();
  const m = /^(.*?)\s+VIA\s+(.+)$/.exec(s);
  const base = m ? m[1].trim() : s;
  const via = m ? m[2].trim() : null;
  return { base: TYPO_FIXES[base] ?? base, via: via ? (TYPO_FIXES[via] ?? via) : null };
}

export function displayName(key: string): string {
  if (KNOWN[key]) return KNOWN[key].name;
  return key
    .toLowerCase()
    .replace(/(^|[\s(-])(\p{L})/gu, (_m, sep: string, ch: string) => `${sep}${ch.toUpperCase()}`);
}

function cleanCorridor(name: string): string {
  return name.replace("IGYEREKEZO", "ICYEREKEZO").replace("MUHANGAG", "MUHANGA").replace(/\s+/g, " ").trim();
}

const slugOf = (key: string) =>
  slugify(key === "NYABUGOGO" ? "kigali" : key === "KAMEMBE" ? "rusizi" : displayName(key));

/** Every place and fare cap in the registry. Places are unique by slug; caps by origin, destination and via. */
export function ruraRegistry(): { places: RuraPlace[]; caps: RuraFareCap[] } {
  const corridors = registry as RegistryCorridor[];
  const keys = new Set<string>();
  for (const c of corridors) {
    for (const f of c.fares) {
      for (const raw of [f.from, f.to]) {
        const { base, via } = parsePlace(raw);
        keys.add(base);
        if (via) keys.add(via);
      }
    }
  }

  // Spellings that end up with the same slug are one place; the first one seen names it.
  const places = new Map<string, RuraPlace>();
  for (const key of keys) {
    const slug = slugOf(key);
    if (places.has(slug)) continue;
    const known = KNOWN[key];
    places.set(slug, {
      slug,
      name: displayName(key),
      aliases: [...new Set([key, ...(known?.aliases ?? [])])],
      district: known?.district ?? null,
      province: known?.province ?? null,
      isStation: known?.station ?? false,
    });
  }

  // When the registry lists a route twice, the later fare wins.
  const caps = new Map<string, RuraFareCap>();
  for (const c of corridors) {
    for (const f of c.fares) {
      const from = parsePlace(f.from);
      const to = parsePlace(f.to);
      const origin = slugOf(from.base);
      const destination = slugOf(to.base);
      if (origin === destination) continue;
      const viaKey = to.via ?? from.via;
      const via = viaKey ? slugOf(viaKey) : null;
      caps.set(`${origin}|${destination}|${via ?? ""}`, {
        origin,
        destination,
        via,
        capRwf: f.amount,
        corridor: cleanCorridor(c.corridor),
      });
    }
  }
  return { places: [...places.values()], caps: [...caps.values()] };
}
