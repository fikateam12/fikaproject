import { db, type Queryable } from "../db";

export interface BusRow {
  id: string;
  company_id: string;
  plate_number: string;
  model: string | null;
  total_seats: number;
  status: "active" | "maintenance" | "retired";
  created_at: Date;
  /** Trips that have not left yet. */
  upcoming_trips: number;
  /** Trips ever planned with this bus, past ones included. */
  all_trips: number;
}

const SELECT_BUS = `select b.id, b.company_id, b.plate_number, b.model, b.total_seats, b.status, b.created_at,
  (select count(*)::int from trips t where t.bus_id = b.id and t.status in ('scheduled', 'boarding')
     and t.departure_time > now()) as upcoming_trips,
  (select count(*)::int from trips t where t.bus_id = b.id) as all_trips
  from buses b`;

export async function findBusesByCompany(companyId: string, q: Queryable = db()): Promise<BusRow[]> {
  const { rows } = await q.query<BusRow>(
    `${SELECT_BUS} where b.company_id = $1 order by b.status = 'retired', b.plate_number`,
    [companyId],
  );
  return rows;
}

export async function findBusById(id: string, q: Queryable = db()): Promise<BusRow | null> {
  return (await q.query<BusRow>(`${SELECT_BUS} where b.id = $1`, [id])).rows[0] ?? null;
}

/** Seat numbers 01, 02, … for the capacity map (SRS 4.2 assigns the lowest free one). */
export function seatNumbers(totalSeats: number): string[] {
  return Array.from({ length: totalSeats }, (_, i) => String(i + 1).padStart(2, "0"));
}

export async function insertBus(
  input: { companyId: string; plateNumber: string; model: string | null; totalSeats: number },
  q: Queryable = db(),
): Promise<string> {
  const { rows } = await q.query<{ id: string }>(
    "insert into buses (company_id, plate_number, model, total_seats) values ($1, $2, $3, $4) returning id",
    [input.companyId, input.plateNumber, input.model, input.totalSeats],
  );
  await replaceBusSeats(rows[0].id, input.totalSeats, q);
  return rows[0].id;
}

/** Rebuilds the seat map; only for a bus no trip has used yet. */
export async function replaceBusSeats(busId: string, totalSeats: number, q: Queryable = db()): Promise<void> {
  await q.query("delete from bus_seats where bus_id = $1", [busId]);
  await q.query("insert into bus_seats (bus_id, seat_number) select $1, unnest($2::varchar[])", [
    busId,
    seatNumbers(totalSeats),
  ]);
}

export async function updateBus(
  id: string,
  input: { plateNumber?: string; model?: string | null; totalSeats?: number; status?: BusRow["status"] },
  q: Queryable = db(),
): Promise<void> {
  await q.query(
    `update buses set
       plate_number = coalesce($2, plate_number),
       model = case when $3 then $4 else model end,
       total_seats = coalesce($5, total_seats),
       status = coalesce($6, status),
       updated_at = now()
     where id = $1`,
    [
      id,
      input.plateNumber ?? null,
      input.model !== undefined,
      input.model ?? null,
      input.totalSeats ?? null,
      input.status ?? null,
    ],
  );
  if (input.totalSeats !== undefined) await replaceBusSeats(id, input.totalSeats, q);
}

/** Seats of a bus in seat-number order, for a new trip's inventory. */
export async function findBusSeats(
  busId: string,
  q: Queryable = db(),
): Promise<{ id: string; seat_number: string }[]> {
  const { rows } = await q.query<{ id: string; seat_number: string }>(
    "select id, seat_number from bus_seats where bus_id = $1 order by seat_number",
    [busId],
  );
  return rows;
}
