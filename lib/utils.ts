import { type ClassValue, clsx } from "clsx";
import { twMerge } from "tailwind-merge";
import type { Role } from "@/shared/constants";

export function cn(...inputs: ClassValue[]): string {
  return twMerge(clsx(inputs));
}

export function initials(name: string | null | undefined): string {
  if (!name) return "•";
  const parts = name.trim().split(/\s+/).filter(Boolean);
  return (
    ((parts[0]?.[0] ?? "") + (parts.length > 1 ? (parts[parts.length - 1]?.[0] ?? "") : "")).toUpperCase() ||
    "•"
  );
}

/** Where each role works (SRS 2.1). */
export function homeForRole(role: Role | undefined): string {
  switch (role) {
    case "field_agent":
      return "/agent";
    case "master_admin":
      return "/admin";
    case "operator_admin":
    case "branch_manager":
      return "/operator";
    case "station_agent":
      return "/station";
    default:
      return "/";
  }
}

/** 128 random bits as hex, e.g. for X-Idempotency-Key (works on plain-HTTP pages, unlike randomUUID). */
export function randomKey(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

export function safeNextPath(value: string | null | undefined): string | null {
  return value && /^\/(?!\/)/.test(value) ? value : null;
}
