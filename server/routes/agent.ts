import { type Request, Router } from "express";
import { z } from "zod";
import { LOCALES } from "../../shared/constants";
import { pageQuery } from "../lib/pagination";
import { body, claimsOf, query, requireScope, validate } from "../middleware";
import { agentDashboard, listAgentPassengers, registerPassenger } from "../services/agent-performance";
import { phoneSchema } from "./schemas";

// The field agent portal (SRS 2.1): assisted registration and the agent's own performance. Assisted
// bookings go through POST /bookings like everyone else's, with the agent's id attached.

export const agentRouter = Router();

const ip = (req: Request) => req.ip ?? null;

agentRouter.get("/agent/dashboard", requireScope("agent.metrics"), async (req, res) => {
  res.json(await agentDashboard(claimsOf(req)));
});

agentRouter.get(
  "/agent/passengers",
  requireScope("passengers.register"),
  validate({ query: z.object(pageQuery) }),
  async (req, res) => {
    const q = query<{ page: number; pageSize: number }>(req);
    res.json(await listAgentPassengers(claimsOf(req), q.page, q.pageSize));
  },
);

agentRouter.post(
  "/agent/passengers",
  requireScope("passengers.register"),
  validate({
    body: z.object({
      name: z.string().trim().min(2).max(120),
      phone: phoneSchema,
      language: z.enum(LOCALES).default("rw"),
    }),
  }),
  async (req, res) => {
    res.status(201).json(await registerPassenger(claimsOf(req), body(req), ip(req)));
  },
);
