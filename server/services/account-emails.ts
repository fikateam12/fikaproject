import type { Locale, Role } from "../../shared/constants";
import { getTranslator } from "../../shared/i18n/catalog";
import { config } from "../config";
import { sendEmail } from "../integrations/messaging";
import { background } from "../lib/background";
import { signinPaths } from "../lib/signin-paths";
import type { AccessClaims } from "./tokens";

// Accounts the FIKA team opens (agency admins and their staff, field agents) get their sign-in
// details by email, through the email settings (EMAIL_PROVIDER=smtp and SMTP_*). Accounts an agency
// opens for its own people are handed over by the agency itself, and passengers sign themselves up.

export interface AccountEmail {
  /** Nothing is sent without an address. */
  to: string | null;
  name: string;
  role: Role;
  /** The agency, or the agent code of a field agent: shown next to the role. */
  detail: string | null;
  password: string;
  reason: "created" | "password_reset";
}

/** True when the FIKA team (a FIKA admin account) is the one acting. */
export function byFikaTeam(actor: AccessClaims): boolean {
  return actor.typ === "admin";
}

/** The message, in the language the FIKA admin is using. */
export function accountEmail(input: AccountEmail & { to: string }, locale: Locale) {
  const t = getTranslator(locale);
  const role = t(`statuses.role.${input.role}`);
  const vars = {
    name: input.name.split(" ")[0] || input.name,
    role: input.detail ? `${role}, ${input.detail}` : role,
    // Staff and field agents share the team sign-in page. Its address is kept off the website, so
    // this email to the person is how they learn it.
    url: `${config.webUrl}${signinPaths().staff}`,
    login: input.to,
    password: input.password,
  };
  return input.reason === "created"
    ? { subject: t("notifications.accountEmailSubject"), body: t("notifications.accountEmailBody", vars) }
    : { subject: t("notifications.passwordEmailSubject"), body: t("notifications.passwordEmailBody", vars) };
}

/**
 * Emails the details once the account is saved, without delaying the answer. A failed delivery is
 * logged and never undoes the account: the admin can still pass the password on another way.
 */
export function emailAccountDetails(actor: AccessClaims, input: AccountEmail, locale: Locale): boolean {
  if (!byFikaTeam(actor) || !input.to) return false;
  const message = accountEmail({ ...input, to: input.to }, locale);
  background("Account email not sent", sendEmail(input.to, message.subject, message.body));
  return true;
}
