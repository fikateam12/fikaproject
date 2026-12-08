"use client";

import { toast } from "sonner";
import {
  duplicateText,
  type FieldIssue,
  fieldOf,
  forbiddenText,
  issueText,
  validationText,
} from "@/shared/form-errors";
import type { Translator } from "@/shared/i18n";
import { ApiError } from "./api";

/**
 * Human message for an API error, in the current language. Input errors name the field and the
 * problem ("Password: use at least 8 characters."; "Email address: already used by another account.").
 */
export function errorMessage(err: unknown, t: Translator): string {
  if (err instanceof ApiError) {
    const specific =
      err.code === "VALIDATION_ERROR"
        ? validationText(err.details, t)
        : err.code === "DUPLICATE"
          ? duplicateText(err.details, t)
          : err.code === "FORBIDDEN"
            ? forbiddenText(err.details, t)
            : null;
    if (specific) return specific;
    const key = `errors.${err.code}`;
    const translated = t(key);
    return translated === key ? err.message || t("common.somethingWrong") : translated;
  }
  return t("common.somethingWrong");
}

function issuesOf(err: unknown): FieldIssue[] {
  if (!(err instanceof ApiError) || err.code !== "VALIDATION_ERROR") return [];
  return Array.isArray(err.details) ? (err.details as FieldIssue[]) : [];
}

/** Whether the API rejected this form field (400 VALIDATION_ERROR lists the fields at fault). */
export function hasFieldError(err: unknown, field: string): boolean {
  return issuesOf(err).some((issue) => issue.path === field);
}

/** What the API found wrong with this field, worded for the person ("Use at least 8 characters."), if anything. */
export function fieldError(err: unknown, field: string, t: Translator): string | undefined {
  const issue = issuesOf(err).find((i) => fieldOf(String(i.path ?? "")) === field);
  // Shown under the field itself, so without repeating its name.
  return issue ? issueText({ ...issue, path: "" }, t) : undefined;
}

export function toastError(err: unknown, t: Translator): void {
  toast.error(errorMessage(err, t));
}
