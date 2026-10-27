import { Router } from "express";
import { z } from "zod";
import { isValidDateString, kigaliDayRange } from "../../shared/time";
import { pageQuery } from "../lib/pagination";
import { query, requireScope, validate } from "../middleware";
import {
  apiTelemetry,
  auditLog,
  smsLog,
  smsTelemetry,
  ussdTelemetry,
  verifyAuditChain,
} from "../services/telemetry";

// System telemetry (scope telemetry.view) and the audit log (scope audit.view) for the master admin
// (SRS 2.1 "System Telemetry & Auditing").

export const telemetryRouter = Router();

const telemetry = requireScope("telemetry.view");
const hours = z.object({ hours: z.coerce.number().int().min(1).max(168).default(24) });

telemetryRouter.get("/admin/telemetry/api", telemetry, validate({ query: hours }), async (req, res) => {
  res.json(await apiTelemetry(query<{ hours: number }>(req).hours));
});

telemetryRouter.get("/admin/telemetry/ussd", telemetry, validate({ query: hours }), async (req, res) => {
  res.json(await ussdTelemetry(query<{ hours: number }>(req).hours));
});

telemetryRouter.get("/admin/telemetry/sms", telemetry, validate({ query: hours }), async (req, res) => {
  res.json(await smsTelemetry(query<{ hours: number }>(req).hours));
});

const smsQuery = z.object({
  status: z.enum(["queued", "sent", "delivered", "undeliverable", "failed"]).optional(),
  ...pageQuery,
});

telemetryRouter.get(
  "/admin/telemetry/sms/messages",
  telemetry,
  validate({ query: smsQuery }),
  async (req, res) => {
    const q = query<z.infer<typeof smsQuery>>(req);
    res.json(await smsLog(q.status, q.page, q.pageSize));
  },
);

// ── Audit log ────────────────────────────────────────────────────────────────

const audit = requireScope("audit.view");
const day = z.string().refine(isValidDateString, "Use YYYY-MM-DD");
const auditQuery = z.object({
  actorType: z.enum(["user", "staff", "agent", "admin", "system"]).optional(),
  actorId: z.uuid().optional(),
  action: z.string().trim().min(2).max(80).optional(),
  entityType: z.string().trim().min(2).max(40).optional(),
  entityId: z.uuid().optional(),
  from: day.optional(),
  to: day.optional(),
  ...pageQuery,
});

telemetryRouter.get("/admin/audit", audit, validate({ query: auditQuery }), async (req, res) => {
  const { page, pageSize, from, to, ...filters } = query<z.infer<typeof auditQuery>>(req);
  res.json(
    await auditLog(
      {
        ...filters,
        from: from ? kigaliDayRange(from).start : undefined,
        to: to ? kigaliDayRange(to).end : undefined,
      },
      page,
      pageSize,
    ),
  );
});

telemetryRouter.get("/admin/audit/verify", audit, async (_req, res) => {
  res.json(await verifyAuditChain());
});
