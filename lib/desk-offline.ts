"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { type OfflineSale, offlineSaleDigestInput } from "@/shared/desk";
import type { CompanyTripDTO, DeskSaleResultDTO } from "@/shared/types";
import { ApiError, apiFetch } from "./api";
import { sha256Hex } from "./sha256";
import { randomKey } from "./utils";

// Offline-first station desk (SRS 3.5). While the network is down, cash sales are kept on this device
// in order, each with a SHA-256 hash of what was sold; the day's departures are cached so the cashier
// can keep selling. When the connection returns, the queue is sent oldest first; the API gives each
// sale its seat then, or keeps it as a conflict when the bus filled up meanwhile.

export interface QueuedSale extends OfflineSale {
  passengerName: string | null;
  /** Each traveller's name, one per seat, when several seats were sold. */
  passengerNames?: string[];
  hash: string;
  /** "08:00 Kigali → Musanze", for the provisional receipt and the queue list. */
  label: string;
}

export interface SyncProblem {
  sale: QueuedSale;
  message: string;
}

const QUEUE_KEY = "fika_desk_queue";
const TRIPS_KEY = "fika_desk_trips";

function read<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

function write(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Storage full or blocked: the in-memory state still works for this session.
  }
}

export function readQueue(): QueuedSale[] {
  return read<QueuedSale[]>(QUEUE_KEY, []);
}

/**
 * Records a cash sale made while offline; it is sent when the connection returns. Pass the
 * idempotency key of an online attempt that failed on the network: if that attempt did reach the
 * API, the sync then returns its booking instead of selling twice.
 */
export async function enqueueSale(input: {
  clientId?: string;
  tripId: string;
  seats: number;
  passengerPhone: string;
  passengerName: string | null;
  passengerNames?: string[];
  amountRwf: number;
  label: string;
}): Promise<QueuedSale> {
  const sale: OfflineSale = {
    clientId: input.clientId ?? `offline-${randomKey()}`,
    tripId: input.tripId,
    seats: input.seats,
    passengerPhone: input.passengerPhone,
    amountRwf: input.amountRwf,
    recordedAt: new Date().toISOString(),
    passengerName: input.passengerName,
    passengerNames: input.passengerNames,
  };
  const queued: QueuedSale = {
    ...sale,
    passengerName: input.passengerName,
    passengerNames: input.passengerNames,
    label: input.label,
    hash: await sha256Hex(offlineSaleDigestInput(sale)),
  };
  write(QUEUE_KEY, [...readQueue(), queued]);
  return queued;
}

/** Keeps the day's departures for when the desk goes offline. */
export function cacheTrips(date: string, trips: CompanyTripDTO[]): void {
  write(TRIPS_KEY, { date, trips });
}

export function cachedTrips(date: string): CompanyTripDTO[] | null {
  const cached = read<{ date: string; trips: CompanyTripDTO[] } | null>(TRIPS_KEY, null);
  return cached?.date === date ? cached.trips : null;
}

/**
 * Sends the queue oldest first. Stops at the first network error (the rest waits for the next try);
 * a sale the API refuses for good is reported and dropped from the queue.
 */
export async function flushQueue(): Promise<{
  sent: number;
  conflicts: DeskSaleResultDTO[];
  problems: SyncProblem[];
}> {
  const queue = readQueue().sort((a, b) => a.recordedAt.localeCompare(b.recordedAt));
  const conflicts: DeskSaleResultDTO[] = [];
  const problems: SyncProblem[] = [];
  let sent = 0;
  for (const sale of queue) {
    try {
      const result = await apiFetch<DeskSaleResultDTO>("/desk/sales", {
        method: "POST",
        headers: { "x-idempotency-key": sale.clientId },
        body: {
          tripId: sale.tripId,
          seats: sale.seats,
          passengerPhone: sale.passengerPhone,
          passengerName: sale.passengerName,
          passengerNames: sale.passengerNames,
          offline: { recordedAt: sale.recordedAt, amountRwf: sale.amountRwf, clientHash: sale.hash },
        },
      });
      if (result.status === "conflict") conflicts.push(result);
      sent += 1;
    } catch (err) {
      if (err instanceof ApiError && err.code !== "NETWORK" && err.status < 500 && err.status !== 401) {
        problems.push({ sale, message: err.message });
      } else {
        break;
      }
    }
    write(
      QUEUE_KEY,
      readQueue().filter((s) => s.clientId !== sale.clientId),
    );
  }
  return { sent, conflicts, problems };
}

/** Whether the browser is online, the queue length and a sync that runs on reconnection and every 15 s. */
export function useDeskQueue(onSynced?: (result: Awaited<ReturnType<typeof flushQueue>>) => void) {
  const [online, setOnline] = useState(true);
  const [queued, setQueued] = useState(0);
  const [syncing, setSyncing] = useState(false);
  const running = useRef(false);
  const onSyncedRef = useRef(onSynced);
  useEffect(() => {
    onSyncedRef.current = onSynced;
  }, [onSynced]);

  const sync = useCallback(async () => {
    setQueued(readQueue().length);
    if (running.current || readQueue().length === 0 || !navigator.onLine) return;
    running.current = true;
    setSyncing(true);
    try {
      const result = await flushQueue();
      if (result.sent || result.problems.length) onSyncedRef.current?.(result);
    } finally {
      running.current = false;
      setSyncing(false);
      setQueued(readQueue().length);
    }
  }, []);

  useEffect(() => {
    const update = () => {
      setOnline(navigator.onLine);
      if (navigator.onLine) void sync();
    };
    update();
    window.addEventListener("online", update);
    window.addEventListener("offline", update);
    window.addEventListener("fika:desk-queue", update);
    const timer = setInterval(() => void sync(), 15_000);
    return () => {
      window.removeEventListener("online", update);
      window.removeEventListener("offline", update);
      window.removeEventListener("fika:desk-queue", update);
      clearInterval(timer);
    };
  }, [sync]);

  return { online, queued, syncing, sync };
}

/** Lets the banner know a sale was queued. */
export function announceQueueChange(): void {
  window.dispatchEvent(new Event("fika:desk-queue"));
}
