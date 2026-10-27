"use client";

import { useQuery } from "@tanstack/react-query";
import type { BusDTO, CompanyRouteDTO, CompanyTripDTO, DriverDTO, TimetableDTO } from "@/shared/types";
import { apiFetch } from "./api";

// Data of the Transport Operator Admin's own company, shared by the portal pages.

export const OPS = ["ops"] as const;

export function useCompanyRoutes() {
  return useQuery({
    queryKey: [...OPS, "routes"],
    queryFn: () => apiFetch<CompanyRouteDTO[]>("/operator/routes"),
  });
}

export function useBuses() {
  return useQuery({ queryKey: [...OPS, "buses"], queryFn: () => apiFetch<BusDTO[]>("/operator/buses") });
}

export function useDrivers() {
  return useQuery({
    queryKey: [...OPS, "drivers"],
    queryFn: () => apiFetch<DriverDTO[]>("/operator/drivers"),
  });
}

export function useTimetables() {
  return useQuery({
    queryKey: [...OPS, "timetables"],
    queryFn: () => apiFetch<TimetableDTO[]>("/operator/timetables"),
  });
}

/** Trips over `days` Kigali days from `date` (today when omitted). */
export function useCompanyTrips(options: { date?: string; days: number }) {
  return useQuery({
    queryKey: [...OPS, "trips", options.date ?? "today", options.days],
    queryFn: () => apiFetch<CompanyTripDTO[]>("/operator/trips", { query: options }),
    refetchInterval: 30_000,
  });
}
