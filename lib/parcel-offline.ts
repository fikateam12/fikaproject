"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { PARCEL_MANIFEST_TTL_MS, pickupCodeDigestInput } from "@/shared/parcels";
import type { ParcelManifestDTO, ParcelSyncItemResultDTO, ParcelSyncResultDTO } from "@/shared/types";
import { ApiError, apiFetch } from "./api";
import { sha256Hex } from "./sha256";
import { randomKey } from "./utils";

// The offline parcel desk (SRS 6.2.2 B, 6.2.3 B). While online, the desk keeps in IndexedDB a copy
// of the parcels waiting at its bus park (with each pickup code's salted hash, never the codes) and
// a few parcel IDs set aside for it. Offline, it can hand a parcel over after checking the code
// against that copy, and log new parcels under the reserved IDs; both wait in a queue that is sent
// in one batch when the connection returns. The copy is refreshed every few minutes and is not used
// once it is more than an hour old.

const DB_NAME = "fika-parcels";
const STORE = "kv";
const MANIFEST = "manifest";
const QUEUE = "queue";

export interface QueuedParcel {
  kind: "parcel";
  clientId: string;
  code: string;
  pickupCode: string;
  recordedAt: string;
  destinationStationId: string;
  destinationName: string;
  senderName: string;
  senderPhone: string;
  receiverName: string;
  receiverPhone: string;
  description: string;
  feeRwf: number;
  paymentMethod: "cash" | "momo";
}

export interface QueuedHandover {
  kind: "handover";
  clientId: string;
  parcelId: string;
  code: string;
  receiverPhone: string;
  pickupCode: string;
  verifiedAt: string;
}

type QueueItem = QueuedParcel | QueuedHandover;

// ── IndexedDB, as a small key-value store ───────────────────────────────────

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function get<T>(key: string): Promise<T | null> {
  try {
    const db = await open();
    return await new Promise<T | null>((resolve, reject) => {
      const request = db.transaction(STORE).objectStore(STORE).get(key);
      request.onsuccess = () => resolve((request.result as T | undefined) ?? null);
      request.onerror = () => reject(request.error);
    });
  } catch {
    return null;
  }
}

async function put(key: string, value: unknown): Promise<void> {
  const db = await open();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE, "readwrite");
    tx.objectStore(STORE).put(value, key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

// ── The branch manifest ─────────────────────────────────────────────────────

/** Fetches the bus park's parcels and the reserved IDs, and keeps them on the device. */
export async function refreshManifest(): Promise<ParcelManifestDTO> {
  const manifest = await apiFetch<ParcelManifestDTO>("/desk/parcels/manifest");
  // Reserved IDs already used by parcels waiting in the queue stay used.
  const queued = new Set((await readQueue()).filter((i) => i.kind === "parcel").map((i) => i.code));
  await put(MANIFEST, { ...manifest, reservedCodes: manifest.reservedCodes.filter((c) => !queued.has(c)) });
  return manifest;
}

/** The cached manifest if it is less than an hour old (6.2.3 B "rolling 1-hour cache"). */
export async function cachedManifest(): Promise<ParcelManifestDTO | null> {
  const manifest = await get<ParcelManifestDTO>(MANIFEST);
  if (!manifest || Date.now() - new Date(manifest.fetchedAt).getTime() > PARCEL_MANIFEST_TTL_MS) return null;
  return manifest;
}

// ── The queue ───────────────────────────────────────────────────────────────

export async function readQueue(): Promise<QueueItem[]> {
  return (await get<QueueItem[]>(QUEUE)) ?? [];
}

async function writeQueue(items: QueueItem[]): Promise<void> {
  await put(QUEUE, items);
  window.dispatchEvent(new Event("fika:parcel-queue"));
}

/** A 6-digit pickup code from the browser's cryptographic random source. */
function randomPickupCode(): string {
  const values = new Uint32Array(6);
  crypto.getRandomValues(values);
  return Array.from(values, (v) => String(v % 10)).join("");
}

/**
 * Logs a parcel offline under one of the desk's reserved parcel IDs, with a pickup code made here:
 * both are final, so the printed receipt stays valid after the sync. Null when no ID is left.
 */
export async function queueOfflineParcel(
  input: Omit<QueuedParcel, "kind" | "clientId" | "code" | "pickupCode" | "recordedAt">,
): Promise<QueuedParcel | null> {
  const manifest = await get<ParcelManifestDTO>(MANIFEST);
  const code = manifest?.reservedCodes[0];
  if (!manifest || !code) return null;
  const item: QueuedParcel = {
    ...input,
    kind: "parcel",
    clientId: `offline-${randomKey()}`,
    code,
    pickupCode: randomPickupCode(),
    recordedAt: new Date().toISOString(),
  };
  await put(MANIFEST, { ...manifest, reservedCodes: manifest.reservedCodes.slice(1) });
  await writeQueue([...(await readQueue()), item]);
  return item;
}

export type OfflineCheck =
  | { status: "ok"; parcel: ParcelManifestDTO["parcels"][number] }
  | { status: "invalid" }
  | { status: "no_cache" };

/**
 * Checks a receiver's phone and pickup code against the cached manifest; on a match the handover
 * is queued and the parcel marked as handed over on this device (6.2.2 B).
 */
export async function handOverOffline(receiverPhone: string, pickupCode: string): Promise<OfflineCheck> {
  const manifest = await cachedManifest();
  if (!manifest) return { status: "no_cache" };
  const queue = await readQueue();
  const done = new Set(queue.filter((i) => i.kind === "handover").map((i) => (i as QueuedHandover).parcelId));
  for (const parcel of manifest.parcels) {
    if (parcel.receiverPhone !== receiverPhone || parcel.status === "delivered" || done.has(parcel.id))
      continue;
    if ((await sha256Hex(pickupCodeDigestInput(parcel.salt, pickupCode))) !== parcel.hash) continue;
    await writeQueue([
      ...queue,
      {
        kind: "handover",
        clientId: `handover-${randomKey()}`,
        parcelId: parcel.id,
        code: parcel.code,
        receiverPhone,
        pickupCode,
        verifiedAt: new Date().toISOString(),
      },
    ]);
    return { status: "ok", parcel };
  }
  return { status: "invalid" };
}

/**
 * Sends everything queued in one batch (6.2.3 B). The API answers item by item: applied, a conflict
 * it settled its way (server wins), or refused; all of them leave the queue. A network failure
 * leaves the queue as it was, for the next try.
 */
export async function syncQueue(): Promise<{
  results: ParcelSyncItemResultDTO[];
  items: QueueItem[];
} | null> {
  const items = await readQueue();
  if (!items.length) return null;
  const parcels = items.filter((i): i is QueuedParcel => i.kind === "parcel");
  const handovers = items.filter((i): i is QueuedHandover => i.kind === "handover");
  const result = await apiFetch<ParcelSyncResultDTO>("/desk/parcels/sync", {
    method: "POST",
    body: {
      parcels: parcels.map(({ kind: _kind, destinationName: _name, ...p }) => p),
      handovers: handovers.map(({ kind: _kind, code: _code, ...h }) => h),
    },
  });
  const answered = new Set(result.results.map((r) => r.clientId));
  await writeQueue((await readQueue()).filter((i) => !answered.has(i.clientId)));
  return { results: result.results, items };
}

/**
 * The desk's connection state, its queue length, and the upkeep: the manifest refreshed every five
 * minutes while online, the queue sent on reconnection and every 20 seconds.
 */
export function useParcelDesk(
  onSynced?: (result: NonNullable<Awaited<ReturnType<typeof syncQueue>>>) => void,
  /** False for a desk operator whose agency switched parcels off: nothing is fetched or sent. */
  enabled = true,
) {
  const [online, setOnline] = useState(true);
  const [pending, setPending] = useState(0);
  const [syncing, setSyncing] = useState(false);
  const running = useRef(false);
  const lastManifest = useRef(0);
  const onSyncedRef = useRef(onSynced);
  useEffect(() => {
    onSyncedRef.current = onSynced;
  }, [onSynced]);

  const tick = useCallback(async () => {
    if (!enabled) return;
    setPending((await readQueue()).length);
    if (running.current || !navigator.onLine) return;
    running.current = true;
    try {
      if ((await readQueue()).length) {
        setSyncing(true);
        const result = await syncQueue();
        if (result) onSyncedRef.current?.(result);
      }
      if (Date.now() - lastManifest.current > 5 * 60_000) {
        await refreshManifest();
        lastManifest.current = Date.now();
      }
    } catch (err) {
      // Offline or the API is busy: the queue waits for the next try.
      if (!(err instanceof ApiError)) throw err;
    } finally {
      running.current = false;
      setSyncing(false);
      setPending((await readQueue()).length);
    }
  }, [enabled]);

  useEffect(() => {
    const update = () => {
      setOnline(navigator.onLine);
      void tick();
    };
    update();
    window.addEventListener("online", update);
    window.addEventListener("offline", update);
    window.addEventListener("fika:parcel-queue", update);
    const timer = setInterval(() => void tick(), 20_000);
    return () => {
      window.removeEventListener("online", update);
      window.removeEventListener("offline", update);
      window.removeEventListener("fika:parcel-queue", update);
      clearInterval(timer);
    };
  }, [tick]);

  return { online, pending, syncing, sync: tick };
}
