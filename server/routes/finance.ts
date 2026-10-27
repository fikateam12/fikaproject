import { type Request, Router } from "express";
import { z } from "zod";
import { isValidDateString } from "../../shared/time";
import { pageQuery } from "../lib/pagination";
import { body, claimsOf, query, requireScope, validate } from "../middleware";
import {
  financeOverview,
  listDiscrepancies,
  listRefunds,
  markRefunded,
  payouts,
  reconcilePayments,
  recordPayout,
  resolveFlag,
} from "../services/clearinghouse";

// FIKA's financial clearinghouse for the master admin (SRS 2.1, 7.1, 8.2), scope finance.clearinghouse.

export const financeRouter = Router();

const scope = requireScope("finance.clearinghouse");
const id = z.object({ id: z.uuid() });
const ip = (req: Request) => req.ip ?? null;
const params = (req: Request) => req.valid.params as { id: string };
const day = z.string().refine(isValidDateString, "Use YYYY-MM-DD");
const days = z.object({ from: day, to: day });

financeRouter.get("/admin/finance/overview", scope, validate({ query: days }), async (req, res) => {
  const q = query<z.infer<typeof days>>(req);
  res.json(await financeOverview(q.from, q.to));
});

// ── Mobile Money reconciliation (SRS 8.2) ────────────────────────────────────

financeRouter.post("/admin/finance/reconcile", scope, async (_req, res) => {
  res.json({ flagged: await reconcilePayments() });
});

const discrepancyQuery = z.object({ status: z.enum(["open", "resolved"]).default("open"), ...pageQuery });

financeRouter.get(
  "/admin/finance/discrepancies",
  scope,
  validate({ query: discrepancyQuery }),
  async (req, res) => {
    const q = query<z.infer<typeof discrepancyQuery>>(req);
    res.json(await listDiscrepancies(q.status === "open", q.page, q.pageSize));
  },
);

financeRouter.post(
  "/admin/finance/discrepancies/:id/resolve",
  scope,
  validate({ params: id, body: z.object({ note: z.string().trim().min(3).max(500) }) }),
  async (req, res) => {
    await resolveFlag(claimsOf(req), params(req).id, body<{ note: string }>(req).note, ip(req));
    res.status(204).end();
  },
);

// ── Refunds of late payments (SRS 7.1) ───────────────────────────────────────

const refundQuery = z.object({ status: z.enum(["pending", "completed"]).default("pending"), ...pageQuery });

financeRouter.get("/admin/finance/refunds", scope, validate({ query: refundQuery }), async (req, res) => {
  const q = query<z.infer<typeof refundQuery>>(req);
  res.json(await listRefunds(q.status, q.page, q.pageSize));
});

financeRouter.post(
  "/admin/finance/refunds/:id/complete",
  scope,
  validate({ params: id, body: z.object({ reference: z.string().trim().min(3).max(100) }) }),
  async (req, res) => {
    await markRefunded(claimsOf(req), params(req).id, body<{ reference: string }>(req).reference, ip(req));
    res.status(204).end();
  },
);

// ── Payouts to bus companies ─────────────────────────────────────────────────

financeRouter.get("/admin/finance/payouts", scope, async (_req, res) => {
  res.json(await payouts());
});

financeRouter.post(
  "/admin/finance/payouts",
  scope,
  validate({
    body: z.object({
      companyId: z.uuid(),
      expectedNetRwf: z.number().int(),
      reference: z.string().trim().min(3).max(100),
      note: z.string().trim().max(500).nullable().default(null),
    }),
  }),
  async (req, res) => {
    res.status(201).json(await recordPayout(claimsOf(req), body(req), ip(req)));
  },
);
