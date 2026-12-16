import express, { type Request, Router } from "express";
import { z } from "zod";
import { API_KEY_SCOPE_NAMES, type ApiKeyScope } from "../../shared/permissions";
import type { IncentiveTierDTO } from "../../shared/types";
import { pageQuery } from "../lib/pagination";
import { body, claimsOf, query, requireScope, validate } from "../middleware";
import { agentLeaderboard, getIncentiveTiers, setIncentiveTiers } from "../services/agent-performance";
import { changeAgent, createAgent, listAgents, resetAgentPassword } from "../services/agents";
import { issueApiKey, listApiKeys, revokeKey } from "../services/api-keys";
import {
  changeCompany,
  getCompany,
  listCompanies,
  MAX_LOGO_BYTES,
  onboardCompany,
  removeLogo,
  setCompanySuspension,
  setLogo,
} from "../services/companies";
import { changeCapAmount, listCaps, setCap } from "../services/fare-caps";
import { getSettings, setCommission } from "../services/settings";
import { changeStaff, createStaff, listCompanyStaff, resetStaffPassword } from "../services/staff";
import { blankToUndefined, emailSchema, passwordSchema, phoneSchema } from "./schemas";

// Master System Admin back office (SRS 2.1): bus companies and their accounts, field agents, the
// RURA cap matrix, platform commission and company API keys. Each route checks its SRS 2.2 scope.

export const adminRouter = Router();

const id = z.object({ id: z.uuid() });
const optionalEmail = z.preprocess(blankToUndefined, emailSchema.nullable().optional());
const optionalPhone = z.preprocess(blankToUndefined, phoneSchema.nullable().optional());
const name = z.string().trim().min(2).max(120);
const ip = (req: Request) => req.ip ?? null;
const params = (req: Request) => req.valid.params as { id: string };

// ── Bus companies (companies.onboard) ────────────────────────────────────────

const companyFields = {
  name: z.string().trim().min(2).max(150),
  registrationNumber: z.string().trim().min(2).max(50),
  // Rwanda Revenue Authority TIN: 9 digits.
  tin: z
    .string()
    .trim()
    .regex(/^\d{9}$/, "A TIN has 9 digits"),
  contactPhone: phoneSchema,
  contactEmail: optionalEmail.transform((v) => v ?? null),
  headquartersId: z.uuid().nullable().default(null),
};
const staffAccount = z.object({
  name,
  phone: optionalPhone.transform((v) => v ?? null),
  email: optionalEmail.transform((v) => v ?? null),
  password: passwordSchema,
});

const companyList = z.object({
  q: z.string().max(100).optional(),
  status: z.enum(["all", "active", "pending", "suspended"]).default("all"),
  ...pageQuery,
});
const onboarding = z.object({ ...companyFields, admin: staffAccount });

adminRouter.get(
  "/admin/companies",
  requireScope("companies.onboard"),
  validate({ query: companyList }),
  async (req, res) => {
    const q = query<z.infer<typeof companyList>>(req);
    res.json(await listCompanies({ search: q.q, filter: q.status, page: q.page, pageSize: q.pageSize }));
  },
);

// Onboards a company with its first Transport Operator Admin account.
adminRouter.post(
  "/admin/companies",
  requireScope("companies.onboard"),
  validate({ body: onboarding }),
  async (req, res) => {
    const { admin, ...company } = body<z.infer<typeof onboarding>>(req);
    res.status(201).json(await onboardCompany(claimsOf(req), { company, admin }, ip(req), req.locale));
  },
);

adminRouter.get(
  "/admin/companies/:id",
  requireScope("companies.onboard"),
  validate({ params: id }),
  async (req, res) => {
    res.json(await getCompany(params(req).id));
  },
);

adminRouter.patch(
  "/admin/companies/:id",
  requireScope("companies.onboard"),
  validate({ params: id, body: z.object(companyFields).partial() }),
  async (req, res) => {
    res.json(await changeCompany(claimsOf(req), params(req).id, body(req), ip(req)));
  },
);

// The logo is sent as the request body, with its image type as Content-Type (SRS 4.1, 4.4).
adminRouter.put(
  "/admin/companies/:id/logo",
  requireScope("companies.onboard"),
  express.raw({ type: ["image/png", "image/jpeg", "image/webp"], limit: MAX_LOGO_BYTES }),
  validate({ params: id }),
  async (req, res) => {
    const data = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
    res.json(await setLogo(claimsOf(req), params(req).id, data, ip(req)));
  },
);

adminRouter.delete(
  "/admin/companies/:id/logo",
  requireScope("companies.onboard"),
  validate({ params: id }),
  async (req, res) => {
    res.json(await removeLogo(claimsOf(req), params(req).id, ip(req)));
  },
);

adminRouter.post(
  "/admin/companies/:id/suspend",
  requireScope("companies.onboard"),
  validate({ params: id, body: z.object({ reason: z.string().trim().min(3).max(500) }) }),
  async (req, res) => {
    res.json(await setCompanySuspension(claimsOf(req), params(req).id, body(req), ip(req)));
  },
);

adminRouter.post(
  "/admin/companies/:id/reinstate",
  requireScope("companies.onboard"),
  validate({ params: id }),
  async (req, res) => {
    res.json(await setCompanySuspension(claimsOf(req), params(req).id, null, ip(req)));
  },
);

// ── Operator accounts (companies.onboard) ────────────────────────────────────

adminRouter.get(
  "/admin/companies/:id/staff",
  requireScope("companies.onboard"),
  validate({ params: id }),
  async (req, res) => {
    res.json(await listCompanyStaff(claimsOf(req), params(req).id));
  },
);

adminRouter.post(
  "/admin/companies/:id/staff",
  requireScope("companies.onboard"),
  validate({
    params: id,
    body: staffAccount.extend({
      role: z.enum(["operator_admin", "branch_manager", "station_agent"]),
      stationId: z.uuid().nullable().default(null),
    }),
  }),
  async (req, res) => {
    res
      .status(201)
      .json(await createStaff(claimsOf(req), params(req).id, body(req), ip(req), { locale: req.locale }));
  },
);

const staffChanges = z.object({
  name: name.optional(),
  phone: optionalPhone,
  email: optionalEmail,
  stationId: z.uuid().optional(),
  active: z.boolean().optional(),
});

adminRouter.patch(
  "/admin/staff/:id",
  requireScope("companies.onboard"),
  validate({ params: id, body: staffChanges }),
  async (req, res) => {
    res.json(await changeStaff(claimsOf(req), params(req).id, body(req), ip(req)));
  },
);

adminRouter.post(
  "/admin/staff/:id/password",
  requireScope("companies.onboard"),
  validate({ params: id, body: z.object({ password: passwordSchema }) }),
  async (req, res) => {
    await resetStaffPassword(
      claimsOf(req),
      params(req).id,
      body<{ password: string }>(req).password,
      ip(req),
      req.locale,
    );
    res.status(204).end();
  },
);

// ── Company API keys (apikeys.manage) ────────────────────────────────────────

adminRouter.get(
  "/admin/companies/:id/api-keys",
  requireScope("apikeys.manage"),
  validate({ params: id }),
  async (req, res) => {
    res.json(await listApiKeys(params(req).id));
  },
);

adminRouter.post(
  "/admin/companies/:id/api-keys",
  requireScope("apikeys.manage"),
  validate({
    params: id,
    body: z.object({
      name: z.string().trim().min(2).max(80),
      // What the key reads (read-only); everything when left out.
      scopes: z
        .array(z.enum(API_KEY_SCOPE_NAMES as [ApiKeyScope, ...ApiKeyScope[]]))
        .min(1)
        .max(3)
        .optional(),
    }),
  }),
  async (req, res) => {
    const input = body<{ name: string; scopes?: ApiKeyScope[] }>(req);
    const key = await issueApiKey(claimsOf(req), params(req).id, input.name, ip(req), input.scopes);
    res.status(201).json(key);
  },
);

adminRouter.delete(
  "/admin/api-keys/:id",
  requireScope("apikeys.manage"),
  validate({ params: id }),
  async (req, res) => {
    res.json(await revokeKey(claimsOf(req), params(req).id, ip(req)));
  },
);

// ── Field agents (agents.manage) ─────────────────────────────────────────────

adminRouter.get(
  "/admin/agents",
  requireScope("agents.manage"),
  validate({
    query: z.object({ q: z.string().max(100).optional(), stationId: z.uuid().optional(), ...pageQuery }),
  }),
  async (req, res) => {
    const q = query<{ q?: string; stationId?: string; page: number; pageSize: number }>(req);
    res.json(await listAgents({ search: q.q, stationId: q.stationId, page: q.page, pageSize: q.pageSize }));
  },
);

// Leaderboard and acquisition per bus park for a Kigali month (SRS 2.1).
adminRouter.get(
  "/admin/agents/leaderboard",
  requireScope("agents.manage"),
  validate({
    query: z.object({
      month: z
        .string()
        .regex(/^\d{4}-(0[1-9]|1[0-2])$/)
        .optional(),
    }),
  }),
  async (req, res) => {
    res.json(await agentLeaderboard(query<{ month?: string }>(req).month));
  },
);

adminRouter.get("/admin/agents/incentives", requireScope("agents.manage"), async (_req, res) => {
  res.json(await getIncentiveTiers());
});

const rwf = z.number().int().min(0).max(1_000_000);

adminRouter.put(
  "/admin/agents/incentives",
  requireScope("agents.manage"),
  validate({
    body: z.object({
      tiers: z
        .array(
          z.object({
            minBookings: z.number().int().min(0).max(100_000),
            perBookingRwf: rwf,
            perConversionRwf: rwf,
          }),
        )
        .max(10),
    }),
  }),
  async (req, res) => {
    res.json(await setIncentiveTiers(claimsOf(req), body<{ tiers: IncentiveTierDTO[] }>(req).tiers, ip(req)));
  },
);

adminRouter.post(
  "/admin/agents",
  requireScope("agents.manage"),
  validate({
    body: z.object({
      name,
      phone: phoneSchema,
      email: optionalEmail.transform((v) => v ?? null),
      homeStationId: z.uuid().nullable().default(null),
      password: passwordSchema,
    }),
  }),
  async (req, res) => {
    res.status(201).json(await createAgent(claimsOf(req), body(req), ip(req), req.locale));
  },
);

adminRouter.patch(
  "/admin/agents/:id",
  requireScope("agents.manage"),
  validate({
    params: id,
    body: z.object({
      name: name.optional(),
      phone: phoneSchema.optional(),
      email: optionalEmail,
      homeStationId: z.uuid().nullable().optional(),
      active: z.boolean().optional(),
    }),
  }),
  async (req, res) => {
    res.json(await changeAgent(claimsOf(req), params(req).id, body(req), ip(req)));
  },
);

adminRouter.post(
  "/admin/agents/:id/password",
  requireScope("agents.manage"),
  validate({ params: id, body: z.object({ password: passwordSchema }) }),
  async (req, res) => {
    await resetAgentPassword(
      claimsOf(req),
      params(req).id,
      body<{ password: string }>(req).password,
      ip(req),
      req.locale,
    );
    res.status(204).end();
  },
);

// ── RURA fare caps (rura.view to read, rura.manage to change) ────────────────

const money = z.coerce.number().int().min(1).max(1_000_000);

adminRouter.get(
  "/fare-caps",
  requireScope("rura.view", "rura.manage"),
  validate({
    query: z.object({ q: z.string().max(100).optional(), stopId: z.uuid().optional(), ...pageQuery }),
  }),
  async (req, res) => {
    const q = query<{ q?: string; stopId?: string; page: number; pageSize: number }>(req);
    res.json(await listCaps({ search: q.q, stopId: q.stopId, page: q.page, pageSize: q.pageSize }));
  },
);

adminRouter.put(
  "/admin/fare-caps",
  requireScope("rura.manage"),
  validate({
    body: z.object({
      originId: z.uuid(),
      destinationId: z.uuid(),
      viaId: z.uuid().nullable().default(null),
      capRwf: money,
      distanceKm: z.coerce.number().positive().max(1000).nullable().default(null),
    }),
  }),
  async (req, res) => {
    res.json(await setCap(claimsOf(req), body(req), ip(req)));
  },
);

adminRouter.patch(
  "/admin/fare-caps/:id",
  requireScope("rura.manage"),
  validate({ params: id, body: z.object({ capRwf: money }) }),
  async (req, res) => {
    res.json(
      await changeCapAmount(claimsOf(req), params(req).id, body<{ capRwf: number }>(req).capRwf, ip(req)),
    );
  },
);

// ── Platform commission (commission.manage) ──────────────────────────────────

adminRouter.get("/admin/settings/commission", requireScope("commission.manage"), async (_req, res) => {
  res.json((await getSettings()).commission);
});

adminRouter.put(
  "/admin/settings/commission",
  requireScope("commission.manage"),
  validate({
    body: z.discriminatedUnion("model", [
      z.object({ model: z.literal("percent"), value: z.number().min(0).max(100) }),
      z.object({ model: z.literal("flat"), value: z.number().int().min(0).max(100_000) }),
    ]),
  }),
  async (req, res) => {
    res.json(await setCommission(claimsOf(req), body(req), ip(req)));
  },
);
