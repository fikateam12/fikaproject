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

/**
 * Where each role works. Field agents use the passenger app until their portal (SRS 2.1) is built.
 */
export function homeForRole(role: Role | undefined): string {
  switch (role) {
    case "master_admin":
      return "/admin";
    case "operator_admin":
      return "/operator";
    case "station_agent":
      return "/station";
    default:
      return "/";
  }
}

export function safeNextPath(value: string | null | undefined): string | null {
  return value && /^\/(?!\/)/.test(value) ? value : null;
}
