import { type Request, Router } from "express";
import { z } from "zod";
import { isValidDateString } from "../../shared/time";
import { body, claimsOf, query, requireScope, validate } from "../middleware";
import {
  closeDesk,
  companyCash,
  companyCashCsv,
  deskLedger,
  globalCash,
  listDeskTrips,
  refundConflict,
  sellForCash,
} from "../services/desk";
import { boardPassenger } from "../services/tickets";
import { idempotencyKey, phoneSchema } from "./schemas";

// The station desk (SRS 2.1, 3.5, 8.2) and the cash views of the operator and of FIKA (SRS 2.2).
// Desk routes are not rate-limited: a busy cashier sells many tickets a minute.

export const deskRouter = Router();

const id = z.object({ id: z.uuid() });
const params = (req: Request) => req.valid.params as { id: string };
const day = z.string().refine(isValidDateString, "Use YYYY-MM-DD");
const dateQuery = z.object({ date: day.optional() });

deskRouter.get(
  "/desk/trips",
  requireScope("tickets.cash"),
  validate({ query: dateQuery }),
  async (req, res) => {
    res.json(await listDeskTrips(claimsOf(req), query<{ date?: string }>(req).date));
  },
);

const saleBody = z.object({
  tripId: z.uuid(),
  seats: z.number().int().min(1).max(20).default(1),
  passengerPhone: phoneSchema,
  passengerName: z.string().trim().min(2).max(120).nullable().default(null),
  // Each traveller's name, one per seat, in seat order; a blank one takes passengerName.
  passengerNames: z
    .array(
      z.preprocess(
        (v) => (typeof v === "string" && v.trim() === "" ? null : v),
        z.string().trim().min(2).max(120).nullable(),
      ),
    )
    .max(20)
    .optional(),
  offline: z
    .object({
      recordedAt: z.coerce.date(),
      amountRwf: z.number().int().min(1).max(10_000_000),
      clientHash: z.string().regex(/^[0-9a-f]{64}$/),
    })
    .nullable()
    .default(null),
});

// SRS 2.2 "Issue Cash Ticket"; also used to sync sales made offline (SRS 3.5).
deskRouter.post(
  "/desk/sales",
  requireScope("tickets.cash"),
  validate({ body: saleBody }),
  async (req, res) => {
    const result = await sellForCash(claimsOf(req), body(req), {
      idempotencyKey: idempotencyKey(req),
      ip: req.ip ?? null,
    });
    res.status(result.status === "issued" ? 201 : 200).json(result);
  },
);

deskRouter.post(
  "/desk/conflicts/:id/refund",
  requireScope("tickets.cash"),
  validate({ params: id }),
  async (req, res) => {
    res.json(await refundConflict(claimsOf(req), params(req).id, req.ip ?? null));
  },
);

deskRouter.get(
  "/desk/ledger",
  requireScope("reconciliation.desk"),
  validate({ query: dateQuery }),
  async (req, res) => {
    res.json(await deskLedger(claimsOf(req), query<{ date?: string }>(req).date));
  },
);

deskRouter.post(
  "/desk/close",
  requireScope("reconciliation.desk"),
  validate({
    body: z.object({
      date: day,
      countedRwf: z.number().int().min(0).max(1_000_000_000),
      note: z.string().trim().max(500).nullable().default(null),
    }),
  }),
  async (req, res) => {
    res.json(await closeDesk(claimsOf(req), body(req), req.ip ?? null));
  },
);

// Boarding at the bus (SRS 2.2 "Boarding Verification & Ticket Check").
deskRouter.post(
  "/tickets/board",
  requireScope("boarding.verify"),
  validate({ body: z.object({ code: z.string().trim().min(4).max(400) }) }),
  async (req, res) => {
    res.json(await boardPassenger(claimsOf(req), body(req), req.ip ?? null));
  },
);

// ── Cash views (SRS 2.2 "View Station Cash Reconciliation Audits") ───────────

deskRouter.get(
  "/operator/cash",
  requireScope("reconciliation.company"),
  validate({ query: dateQuery }),
  async (req, res) => {
    res.json(await companyCash(claimsOf(req), query<{ date?: string }>(req).date));
  },
);

const range = z.object({ from: day, to: day });

deskRouter.get(
  "/operator/cash/export",
  requireScope("reconciliation.company"),
  validate({ query: range }),
  async (req, res) => {
    const { from, to } = query<z.infer<typeof range>>(req);
    const csv = await companyCashCsv(claimsOf(req), from, to);
    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader("Content-Disposition", `attachment; filename="fika-cash-${from}-to-${to}.csv"`);
    res.send(csv);
  },
);

deskRouter.get(
  "/admin/cash",
  requireScope("reconciliation.global"),
  validate({ query: dateQuery }),
  async (req, res) => {
    res.json(await globalCash(query<{ date?: string }>(req).date));
  },
);
