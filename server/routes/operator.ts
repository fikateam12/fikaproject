import { type Request, Router } from "express";
import { z } from "zod";
import { DESK_PERMISSION_NAMES, type DeskPermission } from "../../shared/permissions";
import { isValidDateString } from "../../shared/time";
import { body, claimsOf, query, requireAuth, requireScope, validate } from "../middleware";
import { ownCompany } from "../services/companies";
import {
  addBus,
  addDriver,
  changeBus,
  changeDriver,
  companyOf,
  listBuses,
  listDrivers,
} from "../services/fleet";
import { driverTripLog, exportRevenue, revenueReport } from "../services/reports";
import { changeRoute, createRoute, listRoutes } from "../services/routes";
import { changeStaff, createStaff, listCompanyStaff, resetStaffPassword } from "../services/staff";
import {
  cancelCompanyTrip,
  changeTimetable,
  createExpressTrip,
  createTimetable,
  listTimetables,
  listTrips,
} from "../services/timetables";
import { branchOf } from "../services/tokens";
import { blankToUndefined, emailSchema, passwordSchema, phoneSchema } from "./schemas";

// Transport Operator Admin portal (SRS 2.1): the company's fleet and drivers, station cashiers,
// routes and fares, timetables and trips. Everything is limited to the operator's own company.

export const operatorRouter = Router();

const id = z.object({ id: z.uuid() });
const name = z.string().trim().min(2).max(120);
const ip = (req: Request) => req.ip ?? null;
const params = (req: Request) => req.valid.params as { id: string };
const fare = z.coerce.number().int().min(1).max(1_000_000);
const clock = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Use HH:MM");
const day = z.string().refine(isValidDateString, "Use YYYY-MM-DD");
const days = z.object({ from: day, to: day });

operatorRouter.get("/operator/company", requireAuth, async (req, res) => {
  res.json(await ownCompany(claimsOf(req)));
});

// ── Station cashiers (staff.manage) ──────────────────────────────────────────

operatorRouter.get("/operator/staff", requireScope("staff.manage"), async (req, res) => {
  const actor = claimsOf(req);
  res.json(await listCompanyStaff(actor, companyOf(actor)));
});

const deskPermissions = z
  .array(z.enum(DESK_PERMISSION_NAMES as [DeskPermission, ...DeskPermission[]]))
  .max(3);

operatorRouter.post(
  "/operator/staff",
  requireScope("staff.manage"),
  validate({
    body: z.object({
      name,
      phone: z.preprocess(blankToUndefined, phoneSchema.nullable().optional()).transform((v) => v ?? null),
      email: z.preprocess(blankToUndefined, emailSchema.nullable().optional()).transform((v) => v ?? null),
      // A branch manager's cashiers work at their branch, so they may leave it out.
      stationId: z.uuid().optional(),
      password: passwordSchema,
      role: z.enum(["station_agent", "branch_manager"]).default("station_agent"),
      // Desk operators: the parts of the role this person gets (SRS 2.1); all of them when left out.
      permissions: deskPermissions.optional(),
    }),
  }),
  async (req, res) => {
    const actor = claimsOf(req);
    const input = body<Omit<Parameters<typeof createStaff>[2], "stationId"> & { stationId?: string }>(req);
    const stationId = input.stationId ?? branchOf(actor);
    res.status(201).json(await createStaff(actor, companyOf(actor), { ...input, stationId }, ip(req)));
  },
);

operatorRouter.patch(
  "/operator/staff/:id",
  requireScope("staff.manage"),
  validate({
    params: id,
    body: z.object({
      name: name.optional(),
      phone: z.preprocess(blankToUndefined, phoneSchema.nullable().optional()),
      email: z.preprocess(blankToUndefined, emailSchema.nullable().optional()),
      stationId: z.uuid().optional(),
      active: z.boolean().optional(),
      permissions: deskPermissions.optional(),
    }),
  }),
  async (req, res) => {
    res.json(await changeStaff(claimsOf(req), params(req).id, body(req), ip(req)));
  },
);

operatorRouter.post(
  "/operator/staff/:id/password",
  requireScope("staff.manage"),
  validate({ params: id, body: z.object({ password: passwordSchema }) }),
  async (req, res) => {
    await resetStaffPassword(
      claimsOf(req),
      params(req).id,
      body<{ password: string }>(req).password,
      ip(req),
    );
    res.status(204).end();
  },
);

// ── Fleet and drivers (fleet.manage) ─────────────────────────────────────────

const busStatus = z.enum(["active", "maintenance", "retired"]);
const seats = z.coerce.number().int().min(1).max(99);

operatorRouter.get("/operator/buses", requireScope("fleet.manage", "trips.manage"), async (req, res) => {
  res.json(await listBuses(claimsOf(req)));
});

operatorRouter.post(
  "/operator/buses",
  requireScope("fleet.manage"),
  validate({
    body: z.object({
      plateNumber: z.string().trim().min(4).max(20),
      model: z
        .preprocess(blankToUndefined, z.string().trim().max(100).optional())
        .transform((v) => v ?? null),
      totalSeats: seats,
    }),
  }),
  async (req, res) => {
    res.status(201).json(await addBus(claimsOf(req), body(req), ip(req)));
  },
);

operatorRouter.patch(
  "/operator/buses/:id",
  requireScope("fleet.manage"),
  validate({
    params: id,
    body: z.object({
      plateNumber: z.string().trim().min(4).max(20).optional(),
      model: z.string().trim().max(100).nullable().optional(),
      totalSeats: seats.optional(),
      status: busStatus.optional(),
    }),
  }),
  async (req, res) => {
    res.json(await changeBus(claimsOf(req), params(req).id, body(req), ip(req)));
  },
);

operatorRouter.get("/operator/drivers", requireScope("fleet.manage", "trips.manage"), async (req, res) => {
  res.json(await listDrivers(claimsOf(req)));
});

const license = z.string().trim().min(3).max(50);

// SRS 2.1 "track driver trip logs".
operatorRouter.get(
  "/operator/drivers/:id/trips",
  requireScope("fleet.manage"),
  validate({ params: id, query: days }),
  async (req, res) => {
    const q = query<z.infer<typeof days>>(req);
    res.json(await driverTripLog(claimsOf(req), params(req).id, q.from, q.to));
  },
);

operatorRouter.post(
  "/operator/drivers",
  requireScope("fleet.manage"),
  validate({ body: z.object({ name, phone: phoneSchema, licenseNumber: license }) }),
  async (req, res) => {
    res.status(201).json(await addDriver(claimsOf(req), body(req), ip(req)));
  },
);

operatorRouter.patch(
  "/operator/drivers/:id",
  requireScope("fleet.manage"),
  validate({
    params: id,
    body: z.object({
      name: name.optional(),
      phone: phoneSchema.optional(),
      licenseNumber: license.optional(),
      status: z.enum(["available", "inactive"]).optional(),
    }),
  }),
  async (req, res) => {
    res.json(await changeDriver(claimsOf(req), params(req).id, body(req), ip(req)));
  },
);

// ── Routes and fares (timetables.manage) ─────────────────────────────────────

const stops = z
  .array(
    z.object({
      locationId: z.uuid(),
      minutesFromOrigin: z.number().int().min(1).max(2000).nullable().default(null),
    }),
  )
  .max(30);
const minutes = z.coerce.number().int().min(10).max(2000);
const distance = z.coerce.number().positive().max(2000).nullable();

operatorRouter.get(
  "/operator/routes",
  requireScope("timetables.manage", "trips.manage"),
  async (req, res) => {
    res.json(await listRoutes(claimsOf(req)));
  },
);

operatorRouter.post(
  "/operator/routes",
  requireScope("timetables.manage"),
  validate({
    body: z.object({
      originId: z.uuid(),
      destinationId: z.uuid(),
      stops: stops.default([]),
      priceRwf: fare,
      // Optional: without it, trips are given an hour when checking that a bus or driver is free.
      durationMinutes: minutes.nullable().default(null),
      distanceKm: distance.default(null),
    }),
  }),
  async (req, res) => {
    res.status(201).json(await createRoute(claimsOf(req), body(req), ip(req)));
  },
);

operatorRouter.patch(
  "/operator/routes/:id",
  requireScope("timetables.manage"),
  validate({
    params: id,
    body: z.object({
      stops: stops.optional(),
      priceRwf: fare.optional(),
      durationMinutes: minutes.nullable().optional(),
      distanceKm: distance.optional(),
      active: z.boolean().optional(),
    }),
  }),
  async (req, res) => {
    res.json(await changeRoute(claimsOf(req), params(req).id, body(req), ip(req)));
  },
);

// ── Timetables and trips (timetables.manage) ─────────────────────────────────

const weekdays = z.array(z.number().int().min(1).max(7)).min(1).max(7);

operatorRouter.get("/operator/timetables", requireScope("timetables.manage"), async (req, res) => {
  res.json(await listTimetables(claimsOf(req)));
});

operatorRouter.post(
  "/operator/timetables",
  requireScope("timetables.manage"),
  validate({
    body: z.object({
      routeId: z.uuid(),
      departureTime: clock,
      daysOfWeek: weekdays,
      busId: z.uuid(),
      driverId: z.uuid(),
    }),
  }),
  async (req, res) => {
    res.status(201).json(await createTimetable(claimsOf(req), body(req), ip(req)));
  },
);

operatorRouter.patch(
  "/operator/timetables/:id",
  requireScope("timetables.manage"),
  validate({
    params: id,
    body: z.object({
      departureTime: clock.optional(),
      daysOfWeek: weekdays.optional(),
      busId: z.uuid().optional(),
      driverId: z.uuid().optional(),
      active: z.boolean().optional(),
    }),
  }),
  async (req, res) => {
    res.json(await changeTimetable(claimsOf(req), params(req).id, body(req), ip(req)));
  },
);

const tripList = z.object({
  date: z.string().refine(isValidDateString, "Use YYYY-MM-DD").optional(),
  days: z.coerce.number().int().min(1).max(31).default(7),
  routeId: z.uuid().optional(),
});

operatorRouter.get(
  "/operator/trips",
  requireScope("trips.manage"),
  validate({ query: tripList }),
  async (req, res) => {
    res.json(await listTrips(claimsOf(req), query<z.infer<typeof tripList>>(req)));
  },
);

operatorRouter.post(
  "/operator/trips",
  requireScope("trips.manage"),
  validate({
    body: z.object({
      routeId: z.uuid(),
      departureAt: z.coerce.date(),
      busId: z.uuid(),
      driverId: z.uuid(),
      priceRwf: fare.nullable().default(null),
    }),
  }),
  async (req, res) => {
    res.status(201).json(await createExpressTrip(claimsOf(req), body(req), ip(req)));
  },
);

operatorRouter.post(
  "/operator/trips/:id/cancel",
  requireScope("trips.manage"),
  validate({ params: id, body: z.object({ reason: z.string().trim().min(3).max(500) }) }),
  async (req, res) => {
    res.json(
      await cancelCompanyTrip(claimsOf(req), params(req).id, body<{ reason: string }>(req).reason, ip(req)),
    );
  },
);

// ── Reports (SRS 2.1 "Financial Audits & Reporting") ─────────────────────────

operatorRouter.get(
  "/operator/reports/revenue",
  requireScope("reconciliation.company"),
  validate({ query: days }),
  async (req, res) => {
    const q = query<z.infer<typeof days>>(req);
    res.json(await revenueReport(claimsOf(req), q.from, q.to));
  },
);

const exportQuery = days.extend({ format: z.enum(["csv", "xlsx"]).default("xlsx") });

operatorRouter.get(
  "/operator/reports/revenue/export",
  requireScope("reconciliation.company"),
  validate({ query: exportQuery }),
  async (req, res) => {
    const q = query<z.infer<typeof exportQuery>>(req);
    const file = await exportRevenue(claimsOf(req), q.from, q.to, q.format);
    res.setHeader("Content-Type", file.contentType);
    res.setHeader("Content-Disposition", `attachment; filename="${file.filename}"`);
    res.send(file.body);
  },
);
