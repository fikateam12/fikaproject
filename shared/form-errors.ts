import type { Translator } from "./i18n";

// Specific error messages for form input: which field is at fault and what is wrong with it
// ("Password: use at least 8 characters."), instead of "Please check the highlighted fields."
// Used by the API to word its error messages and by the web app to show them, in every language.

/** One problem with one field, as the API reports it in a 400 VALIDATION_ERROR. */
export interface FieldIssue {
  /** "email", or "passengerNames.1" for an item of a list. */
  path: string;
  message?: string;
  /** Zod's issue code: too_small, too_big, invalid_type, invalid_format, custom, … */
  code?: string;
  minimum?: number;
  maximum?: number;
  /** What was measured: "string" (characters), "number", "array" (items). */
  origin?: string;
  format?: string;
}

/** The field a path names: its last part that isn't a list position. */
export function fieldOf(path: string): string {
  const parts = path.split(".").filter((p) => p && !/^\d+$/.test(p));
  return parts[parts.length - 1] ?? "";
}

/** "Email address" for "email"; a field without a translated name is spelled out ("plateNumber" → "Plate number"). */
export function fieldLabel(path: string, t: Translator): string | null {
  const field = fieldOf(path);
  if (!field) return null;
  const key = `formErrors.fields.${field}`;
  const label = t(key);
  if (label !== key) return label;
  const words = field
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/[_-]+/g, " ")
    .toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** What is wrong, without the field's name. */
function reason(issue: FieldIssue, t: Translator): string {
  const coded = issue.message && /^[A-Z_]+$/.test(issue.message) ? `errors.${issue.message}` : null;
  if (coded && t(coded) !== coded) return t(coded);
  const text = issue.message ?? "";
  switch (issue.code) {
    case "invalid_type":
      return /received (undefined|null)/.test(text) ? t("formErrors.required") : t("formErrors.invalid");
    case "too_small":
      if (issue.origin === "string") {
        return issue.minimum === 1
          ? t("formErrors.required")
          : t("formErrors.tooShort", { min: issue.minimum });
      }
      if (issue.origin === "array") return t("formErrors.required");
      return t("formErrors.tooSmall", { min: issue.minimum });
    case "too_big":
      return issue.origin === "string"
        ? t("formErrors.tooLong", { max: issue.maximum })
        : t("formErrors.tooBig", { max: issue.maximum });
    case "invalid_format":
      return issue.format === "email" ? t("errors.EMAIL_INVALID") : t("formErrors.invalid");
    default:
      return t("formErrors.invalid");
  }
}

/** "Password: use at least 8 characters." for one issue. */
export function issueText(issue: FieldIssue, t: Translator): string {
  const label = fieldLabel(issue.path, t);
  const why = reason(issue, t);
  return label ? t("formErrors.withField", { field: label, reason: why }) : why;
}

/** The message for a 400 VALIDATION_ERROR: each field at fault (at most three), or null without details. */
export function validationText(details: unknown, t: Translator): string | null {
  const issues = Array.isArray(details)
    ? (details as FieldIssue[]).filter((i) => i && typeof i === "object")
    : [];
  if (!issues.length) return null;
  const seen = new Set<string>();
  const texts: string[] = [];
  for (const issue of issues) {
    const field = fieldOf(String(issue.path ?? ""));
    if (seen.has(field)) continue;
    seen.add(field);
    texts.push(issueText({ ...issue, path: String(issue.path ?? "") }, t));
  }
  const shown = texts.slice(0, 3).join(" ");
  return texts.length > 3 ? `${shown} ${t("formErrors.more", { count: texts.length - 3 })}` : shown;
}

/** The message for a 409 DUPLICATE naming its field: "Email address: already used by another account." */
export function duplicateText(details: unknown, t: Translator): string | null {
  const field = (details as { field?: unknown } | null | undefined)?.field;
  if (typeof field !== "string" || !field) return null;
  const label = fieldLabel(field, t);
  return label ? t("formErrors.withField", { field: label, reason: t("formErrors.duplicate") }) : null;
}

/** Zod's issue, reduced to what a client needs to word the message (never the value typed). */
export function issueOf(issue: {
  path: PropertyKey[];
  message: string;
  code: string;
  minimum?: unknown;
  maximum?: unknown;
  origin?: unknown;
  format?: unknown;
}): FieldIssue {
  const out: FieldIssue = {
    path: issue.path.map(String).join("."),
    message: issue.message,
    code: issue.code,
  };
  if (issue.minimum !== undefined) out.minimum = Number(issue.minimum);
  if (issue.maximum !== undefined) out.maximum = Number(issue.maximum);
  if (typeof issue.origin === "string") out.origin = issue.origin;
  if (typeof issue.format === "string") out.format = issue.format;
  return out;
}

/** What the API attaches to a 403 FORBIDDEN: the account's role and the permissions it lacked. */
export interface ForbiddenDetails {
  role?: string;
  needed?: string[];
}

/**
 * The message for a 403 FORBIDDEN: which account is signed in and what it can't do ("You're signed
 * in as Agency Super Admin, and that account can't buy passenger tickets."), or null without details.
 */
export function forbiddenText(details: unknown, t: Translator): string | null {
  if (!details || typeof details !== "object") return null;
  const { role, needed } = details as ForbiddenDetails;
  const scope = Array.isArray(needed) && typeof needed[0] === "string" ? needed[0] : null;
  const actionKey = scope ? `access.actions.${scope.replace(/\./g, "_")}` : null;
  const action = actionKey && t(actionKey) !== actionKey ? t(actionKey) : null;
  const roleKey = role ? `statuses.role.${role}` : null;
  const roleName = roleKey && t(roleKey) !== roleKey ? t(roleKey) : null;
  if (!action && !roleName) return null;
  const text = roleName
    ? action
      ? t("access.signedInAs", { role: roleName, action })
      : t("access.noAction", { role: roleName })
    : t("access.cannot", { action });
  // Someone signed in to staff work trying to buy a ticket: say how to get it done.
  return scope === "bookings.self" ? `${text} ${t("access.bookingHint")}` : text;
}
