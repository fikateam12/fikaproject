import { Router } from "express";
import { config } from "../config";
import { invalidField } from "../lib/errors";
import { handleUssd } from "../services/ussd";
import { assertWebhookSecret } from "./schemas";

// The USSD webhook (SRS 5.1): the telecom aggregator posts each step of a *786*X# session and gets
// back plain text starting with CON (the session goes on) or END (it ends).

export const ussdRouter = Router();

/**
 * A payload field, form-encoded or JSON: Africa's Talking sends sessionId, phoneNumber, serviceCode
 * and text; the SRS names them SessionId, PhoneNumber, ServiceCode and Text.
 */
function field(body: Record<string, unknown>, name: string, max: number): string {
  const value = body[name] ?? body[name[0].toUpperCase() + name.slice(1)];
  const text = typeof value === "string" ? value : typeof value === "number" ? String(value) : "";
  if (text.length > max) throw invalidField(name, `At most ${max} characters`);
  return text;
}

ussdRouter.post("/ussd", async (req, res) => {
  assertWebhookSecret(req, config.ussd.webhookSecret);
  const body = (req.body ?? {}) as Record<string, unknown>;
  const sessionId = field(body, "sessionId", 100);
  const phoneNumber = field(body, "phoneNumber", 20);
  if (!sessionId) throw invalidField("sessionId", "Required");
  if (!phoneNumber) throw invalidField("phoneNumber", "Required");
  const answer = await handleUssd({
    sessionId,
    phoneNumber,
    serviceCode: field(body, "serviceCode", 40),
    text: field(body, "text", 400),
  });
  res.type("text/plain").send(answer);
});
