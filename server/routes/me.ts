import { Router } from "express";
import { z } from "zod";
import { LOCALES } from "../../shared/constants";
import { body, claimsOf, requireAuth, validate } from "../middleware";
import { currentAccount, updateProfile } from "../services/auth";
import { emailSchema } from "./schemas";

export const meRouter = Router();

const profileBody = z.object({
  name: z.string().trim().min(2).max(120).optional(),
  email: emailSchema.nullable().optional(),
  language: z.enum(LOCALES).optional(),
});

meRouter.get("/me", requireAuth, async (req, res) => {
  res.json(await currentAccount(claimsOf(req)));
});

meRouter.patch("/me", requireAuth, validate({ body: profileBody }), async (req, res) => {
  res.json(await updateProfile(claimsOf(req), body(req)));
});
