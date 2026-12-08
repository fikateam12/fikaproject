import type { PoolClient } from "pg";
import { closeDatabase, connectDatabase, db } from "../db";
import { errorFields, logger } from "../lib/logger";
import locationData from "./data/locations.json";
import { ruraRegistry } from "./rura";

// npm run db:seed: loads real reference data. Safe to run again: it only adds rows that are missing
// and never changes or deletes existing ones.
//   - Rwanda's provinces and districts
//   - the stops of the RURA tariff registry with their district and coordinates (data/locations.json,
//     from OpenStreetMap; stops whose position is not known yet are listed there under "missing")
//   - the RURA fares between those stops (a fare covers both directions). They also tell the
//     passenger app which journeys exist: From and To only offer pairs with a fare.

/** Rwanda's provinces and their districts (administrative map since the 2006 reform). */
const DISTRICTS: Record<string, string[]> = {
  "Kigali City": ["Gasabo", "Kicukiro", "Nyarugenge"],
  "Northern Province": ["Burera", "Gakenke", "Gicumbi", "Musanze", "Rulindo"],
  "Southern Province": [
    "Gisagara",
    "Huye",
    "Kamonyi",
    "Muhanga",
    "Nyamagabe",
    "Nyanza",
    "Nyaruguru",
    "Ruhango",
  ],
  "Eastern Province": ["Bugesera", "Gatsibo", "Kayonza", "Kirehe", "Ngoma", "Nyagatare", "Rwamagana"],
  "Western Province": ["Karongi", "Ngororero", "Nyabihu", "Nyamasheke", "Rubavu", "Rusizi", "Rutsiro"],
};

async function seedDivisions(client: PoolClient): Promise<{ provinces: number; districts: number }> {
  let provinces = 0;
  let districts = 0;
  for (const [province, names] of Object.entries(DISTRICTS)) {
    provinces +=
      (
        await client.query("insert into provinces (name) values ($1) on conflict (name) do nothing", [
          province,
        ])
      ).rowCount ?? 0;
    const { rows } = await client.query<{ id: string }>("select id from provinces where name = $1", [
      province,
    ]);
    for (const name of names) {
      const added = await client.query(
        `insert into districts (province_id, name)
         select $1::uuid, $2::varchar where not exists (select 1 from districts where province_id = $1 and name = $2)`,
        [rows[0].id, name],
      );
      districts += added.rowCount ?? 0;
    }
  }
  return { provinces, districts };
}

async function seedStopsAndFares(
  client: PoolClient,
): Promise<{ locations: number; fares: number; faresSkipped: number }> {
  const { places, caps } = ruraRegistry();
  const geo = new Map(locationData.places.map((p) => [p.slug, p]));
  const districtIds = new Map(
    (await client.query<{ id: string; name: string }>("select id, name from districts")).rows.map((r) => [
      r.name,
      r.id,
    ]),
  );
  const stops = places.flatMap((p) => {
    const g = geo.get(p.slug);
    if (!g) return [];
    const districtId = districtIds.get(g.district);
    if (!districtId) throw new Error(`Unknown district "${g.district}" for ${p.name}`);
    return [{ name: p.name, districtId, lat: g.lat, lng: g.lng, terminal: p.isStation }];
  });
  const locations = await client.query(
    `insert into locations (district_id, name, lat, lng, is_terminal)
     select s.district_id, s.name, s.lat, s.lng, s.is_terminal
     from unnest($1::uuid[], $2::varchar[], $3::float8[], $4::float8[], $5::bool[]) as s(district_id, name, lat, lng, is_terminal)
     where not exists (select 1 from locations l where l.name = s.name)`,
    [
      stops.map((s) => s.districtId),
      stops.map((s) => s.name),
      stops.map((s) => s.lat),
      stops.map((s) => s.lng),
      stops.map((s) => s.terminal),
    ],
  );

  const ids = new Map(
    (await client.query<{ id: string; name: string }>("select id, name from locations")).rows.map((r) => [
      r.name,
      r.id,
    ]),
  );
  const idOf = (slug: string | null) =>
    slug ? (ids.get(places.find((p) => p.slug === slug)?.name ?? "") ?? null) : null;
  // A fare needs both ends (and its road, if any) to be stops in the database.
  const fares = caps
    .map((c) => ({
      origin: idOf(c.origin),
      destination: idOf(c.destination),
      via: idOf(c.via),
      viaWanted: !!c.via,
      price: c.capRwf,
    }))
    .filter((f) => f.origin && f.destination && (!f.viaWanted || f.via));
  const added = await client.query(
    `insert into location_fares (origin_id, destination_id, via_id, base_price_rwf)
     select f.origin_id, f.destination_id, f.via_id, f.price
     from unnest($1::uuid[], $2::uuid[], $3::uuid[], $4::float8[]) as f(origin_id, destination_id, via_id, price)
     where not exists (
       select 1 from location_fares x
       where least(x.origin_id, x.destination_id) = least(f.origin_id, f.destination_id)
         and greatest(x.origin_id, x.destination_id) = greatest(f.origin_id, f.destination_id)
         and x.via_id is not distinct from f.via_id
     )`,
    [
      fares.map((f) => f.origin),
      fares.map((f) => f.destination),
      fares.map((f) => f.via),
      fares.map((f) => f.price),
    ],
  );
  return {
    locations: locations.rowCount ?? 0,
    fares: added.rowCount ?? 0,
    faresSkipped: caps.length - fares.length,
  };
}

async function main() {
  if (!(await connectDatabase())) throw new Error("Set DATABASE_URL in .env first");
  const client = await db().connect();
  try {
    await client.query("begin");
    const divisions = await seedDivisions(client);
    const stops = await seedStopsAndFares(client);
    await client.query("commit");
    logger.info("Seed complete (rows added)", {
      ...divisions,
      ...stops,
      stopsWithoutCoordinates: locationData.missing.length,
    });
  } catch (err) {
    await client.query("rollback");
    throw err;
  } finally {
    client.release();
    await closeDatabase();
  }
}

main().catch((err) => {
  logger.error("Seed failed", errorFields(err));
  process.exit(1);
});
