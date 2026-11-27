import nodemailer from "nodemailer";
import { maskEmail, maskPhone } from "../../shared/money";
import { config } from "../config";
import { errorFields, logger } from "../lib/logger";

// SMS and email delivery behind small provider interfaces. The SMS gateway is "TBD by FIKA", so
// Africa's Talking is implemented as the first live provider and the console provider is the default.

export interface SmsProvider {
  name: string;
  send(to: string, message: string): Promise<{ providerRef?: string }>;
}

export interface EmailProvider {
  name: string;
  send(to: string, subject: string, text: string): Promise<{ providerRef?: string }>;
}

/** The last messages the console provider "sent", newest last (tests read verification codes here). */
export const consoleOutbox: { to: string; message: string; at: Date }[] = [];

const consoleSms: SmsProvider = {
  name: "console",
  async send(to, message) {
    // Texts hold verification codes and tickets: printed for development only (SRS 8.3).
    if (config.isProd) logger.warn(`[SMS → ${maskPhone(to)}] not sent: no SMS gateway set (SMS_PROVIDER)`);
    else logger.info(`[SMS → ${to}] ${message}`);
    consoleOutbox.push({ to, message, at: new Date() });
    if (consoleOutbox.length > 100) consoleOutbox.shift();
    return {};
  },
};

const africasTalking: SmsProvider = {
  name: "africastalking",
  async send(to, message) {
    const at = config.sms.africastalking;
    if (!at.apiKey) throw new Error("AT_API_KEY is not configured");
    const url = at.sandbox
      ? "https://api.sandbox.africastalking.com/version1/messaging"
      : "https://api.africastalking.com/version1/messaging";
    const body = new URLSearchParams({ username: at.username, to, message });
    if (at.senderId) body.set("from", at.senderId);
    const res = await fetch(url, {
      method: "POST",
      headers: {
        apiKey: at.apiKey,
        Accept: "application/json",
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body,
    });
    if (!res.ok) throw new Error(`Africa's Talking responded ${res.status}: ${await res.text()}`);
    const json = (await res.json()) as {
      SMSMessageData?: { Recipients?: { status: string; messageId?: string; statusCode?: number }[] };
    };
    const recipient = json.SMSMessageData?.Recipients?.[0];
    if (!recipient || (recipient.status !== "Success" && recipient.statusCode !== 101)) {
      throw new Error(`SMS rejected: ${recipient?.status ?? "no recipient"}`);
    }
    return { providerRef: recipient.messageId };
  },
};

/** The last emails the console provider "sent", newest last (tests read them here). */
export const consoleEmailOutbox: { to: string; subject: string; text: string; at: Date }[] = [];

const consoleEmail: EmailProvider = {
  name: "console",
  async send(to, subject, text) {
    // Account emails hold passwords: printed for development only, like SMS codes.
    if (config.isProd)
      logger.warn(`[EMAIL → ${maskEmail(to)}] not sent: no SMTP server set (EMAIL_PROVIDER)`);
    else logger.info(`[EMAIL → ${to}] ${subject}\n${text}`);
    consoleEmailOutbox.push({ to, subject, text, at: new Date() });
    if (consoleEmailOutbox.length > 100) consoleEmailOutbox.shift();
    return {};
  },
};

let smtpTransport: ReturnType<typeof nodemailer.createTransport> | null = null;
const smtpEmail: EmailProvider = {
  name: "smtp",
  async send(to, subject, text) {
    const smtp = config.email.smtp;
    if (!smtp.host) throw new Error("SMTP_HOST is not configured");
    smtpTransport ??= nodemailer.createTransport({
      host: smtp.host,
      port: smtp.port,
      secure: smtp.secure,
      auth: smtp.user ? { user: smtp.user, pass: smtp.pass } : undefined,
    });
    const info = await smtpTransport.sendMail({ from: config.email.from, to, subject, text });
    return { providerRef: info.messageId };
  },
};

export function smsProvider(): SmsProvider {
  return config.sms.provider === "africastalking" ? africasTalking : consoleSms;
}

export function emailProvider(): EmailProvider {
  return config.email.provider === "smtp" ? smtpEmail : consoleEmail;
}

export function isConsoleDelivery(channel: "sms" | "email"): boolean {
  return channel === "sms" ? config.sms.provider === "console" : config.email.provider === "console";
}

export async function sendSms(to: string, body: string): Promise<void> {
  try {
    await smsProvider().send(to, body);
  } catch (err) {
    logger.error("SMS delivery failed", { to: maskPhone(to), ...errorFields(err) });
    throw err;
  }
}

export async function sendEmail(to: string, subject: string, body: string): Promise<void> {
  try {
    await emailProvider().send(to, subject, body);
  } catch (err) {
    logger.error("Email delivery failed", { to: maskEmail(to), ...errorFields(err) });
    throw err;
  }
}
