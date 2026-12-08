import type { BusDTO, DriverDTO } from "../../shared/types";
import { type Queryable, transaction } from "../db";
import { ApiError, forbidden, notFound } from "../lib/errors";
import { insertAuditLog } from "../models/audit";
import { type BusRow, findBusById, findBusesByCompany, insertBus, updateBus } from "../models/buses";
import {
  type DriverRow,
  findDriverById,
  findDriversByCompany,
  insertDriver,
  updateDriver,
} from "../models/drivers";
import type { AccessClaims } from "./tokens";

// Fleet and driver rosters of a bus company (SRS 2.1), managed by its Transport Operator Admin.

export function companyOf(actor: AccessClaims): string {
  if (!actor.cid) throw forbidden("NO_COMPANY");
  return actor.cid;
}

/** "rad123a" → "RAD 123 A"; other formats are only upper-cased. */
export function normalizePlate(value: string): string {
  const compact = value.toUpperCase().replace(/[\s-]+/g, "");
  const m = /^(R[A-Z]{2})(\d{3})([A-Z])$/.exec(compact);
  return m ? `${m[1]} ${m[2]} ${m[3]}` : value.trim().toUpperCase().replace(/\s+/g, " ");
}

export function busDTO(row: BusRow): BusDTO {
  return {
    id: row.id,
    plateNumber: row.plate_number,
    model: row.model,
    totalSeats: row.total_seats,
    status: row.status,
    upcomingTrips: row.upcoming_trips,
    createdAt: row.created_at.toISOString(),
  };
}

export function driverDTO(row: DriverRow): DriverDTO {
  return {
    id: row.id,
    name: row.full_name,
    phone: row.phone_number,
    licenseNumber: row.license_number,
    status: row.status,
    upcomingTrips: row.upcoming_trips,
    createdAt: row.created_at.toISOString(),
  };
}

/** A bus or driver of the actor's own company, or 404 (other companies' assets don't exist for them). */
export async function ownBus(actor: AccessClaims, id: string, q?: Queryable): Promise<BusRow> {
  const bus = await findBusById(id, q);
  if (!bus || bus.company_id !== companyOf(actor)) throw notFound();
  return bus;
}

export async function ownDriver(actor: AccessClaims, id: string, q?: Queryable): Promise<DriverRow> {
  const driver = await findDriverById(id, q);
  if (!driver || driver.company_id !== companyOf(actor)) throw notFound();
  return driver;
}

// ── Buses ────────────────────────────────────────────────────────────────────

export async function listBuses(actor: AccessClaims): Promise<BusDTO[]> {
  return (await findBusesByCompany(companyOf(actor))).map(busDTO);
}

export async function addBus(
  actor: AccessClaims,
  input: { plateNumber: string; model: string | null; totalSeats: number },
  ip: string | null,
): Promise<BusDTO> {
  const companyId = companyOf(actor);
  const plateNumber = normalizePlate(input.plateNumber);
  return transaction(async (client) => {
    const id = await insertBus({ ...input, plateNumber, companyId }, client);
    await insertAuditLog(
      {
        actorType: actor.typ,
        actorId: actor.sub,
        action: "bus.create",
        entityType: "bus",
        entityId: id,
        newData: { plateNumber, model: input.model, totalSeats: input.totalSeats },
        ip,
      },
      client,
    );
    return busDTO((await findBusById(id, client)) as BusRow);
  });
}

export async function changeBus(
  actor: AccessClaims,
  id: string,
  input: { plateNumber?: string; model?: string | null; totalSeats?: number; status?: BusRow["status"] },
  ip: string | null,
): Promise<BusDTO> {
  return transaction(async (client) => {
    const bus = await ownBus(actor, id, client);
    // The seat map of a bus that already ran trips is part of their history.
    if (input.totalSeats !== undefined && input.totalSeats !== bus.total_seats && bus.all_trips > 0) {
      throw new ApiError(409, "VEHICLE_IN_USE");
    }
    if (input.status && input.status !== "active" && bus.upcoming_trips > 0) {
      throw new ApiError(409, "VEHICLE_IN_USE", { upcomingTrips: bus.upcoming_trips });
    }
    const changes = {
      ...input,
      plateNumber: input.plateNumber ? normalizePlate(input.plateNumber) : undefined,
      totalSeats: input.totalSeats === bus.total_seats ? undefined : input.totalSeats,
    };
    await updateBus(id, changes, client);
    await insertAuditLog(
      {
        actorType: actor.typ,
        actorId: actor.sub,
        action: "bus.update",
        entityType: "bus",
        entityId: id,
        oldData: busDTO(bus),
        newData: changes,
        ip,
      },
      client,
    );
    return busDTO((await findBusById(id, client)) as BusRow);
  });
}

// ── Drivers ──────────────────────────────────────────────────────────────────

export async function listDrivers(actor: AccessClaims): Promise<DriverDTO[]> {
  return (await findDriversByCompany(companyOf(actor))).map(driverDTO);
}

export async function addDriver(
  actor: AccessClaims,
  input: { name: string; phone: string; licenseNumber: string },
  ip: string | null,
): Promise<DriverDTO> {
  const companyId = companyOf(actor);
  return transaction(async (client) => {
    const id = await insertDriver(
      { ...input, licenseNumber: input.licenseNumber.toUpperCase(), companyId },
      client,
    );
    await insertAuditLog(
      {
        actorType: actor.typ,
        actorId: actor.sub,
        action: "driver.create",
        entityType: "driver",
        entityId: id,
        newData: { name: input.name, licenseNumber: input.licenseNumber },
        ip,
      },
      client,
    );
    return driverDTO((await findDriverById(id, client)) as DriverRow);
  });
}

export async function changeDriver(
  actor: AccessClaims,
  id: string,
  input: { name?: string; phone?: string; licenseNumber?: string; status?: DriverRow["status"] },
  ip: string | null,
): Promise<DriverDTO> {
  return transaction(async (client) => {
    const driver = await ownDriver(actor, id, client);
    if (input.status === "inactive" && driver.upcoming_trips > 0) {
      throw new ApiError(409, "DRIVER_IN_USE", { upcomingTrips: driver.upcoming_trips });
    }
    const changes = { ...input, licenseNumber: input.licenseNumber?.toUpperCase() };
    await updateDriver(id, changes, client);
    await insertAuditLog(
      {
        actorType: actor.typ,
        actorId: actor.sub,
        action: "driver.update",
        entityType: "driver",
        entityId: id,
        oldData: driverDTO(driver),
        newData: changes,
        ip,
      },
      client,
    );
    return driverDTO((await findDriverById(id, client)) as DriverRow);
  });
}
