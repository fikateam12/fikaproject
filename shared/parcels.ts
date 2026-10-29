// Parcel logistics (SRS section 6), shared by the API and the station desk PWA.

export const PARCEL_STATUSES = ["logged", "in_transit", "ready_for_pickup", "delivered"] as const;
export type ParcelStatus = (typeof PARCEL_STATUSES)[number];

export const PARCEL_PAYMENT_METHODS = ["cash", "momo"] as const;
export type ParcelPaymentMethod = (typeof PARCEL_PAYMENT_METHODS)[number];

/** Parcel ID as printed on the receipt, e.g. FK-761932 (6.2.1 stage 3). */
export const PARCEL_CODE_PATTERN = /^FK-\d{6}$/;

/** The 6-digit pickup code the receiver shows at the destination desk. */
export const PICKUP_CODE_PATTERN = /^\d{6}$/;

/** A parcel waiting at its destination this long is flagged as unclaimed (6.2.2 C). */
export const UNCLAIMED_AFTER_HOURS = 72;

/** How long the desk keeps its offline copy of the branch's parcels (6.2.3 B). */
export const PARCEL_MANIFEST_TTL_MS = 60 * 60_000;

/**
 * What is hashed (SHA-256, hex) to check a pickup code: the parcel's own salt and the code. The API
 * stores only this hash besides the encrypted code, and the desk can check a code offline with the
 * salt and hash from its cached manifest (6.2.2 B).
 */
export function pickupCodeDigestInput(salt: string, code: string): string {
  return `fika-pickup:${salt}:${code}`;
}

/** Statuses a parcel can still be handed over from (6.2.1 stage 5). */
export const HANDOVER_FROM: readonly ParcelStatus[] = ["logged", "in_transit", "ready_for_pickup"];
