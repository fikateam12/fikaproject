// Parcel logistics (SRS section 6), shared by the API and the station desk PWA.

export const PARCEL_STATUSES = ["logged", "in_transit", "ready_for_pickup", "delivered"] as const;
export type ParcelStatus = (typeof PARCEL_STATUSES)[number];

export const PARCEL_PAYMENT_METHODS = ["cash", "momo"] as const;
export type ParcelPaymentMethod = (typeof PARCEL_PAYMENT_METHODS)[number];

/**
 * Parcel ID as printed on the receipt (6.2.1 stage 3). New IDs have 8 letters and digits, e.g.
 * FK-7H3K9QXM (over a trillion possible IDs, from the alphabet of booking references, which leaves
 * out I, L, O and U); parcels logged before that keep their 6-digit IDs, e.g. FK-761932.
 */
export const PARCEL_CODE_PATTERN = /^FK-(?:\d{6}|[0-9A-HJKMNP-TV-Z]{8})$/;

/**
 * A parcel ID as someone typed it ("fk 7h3k 9qxm", "761932") in its printed form, or null when it
 * can't be one. Letters people confuse with digits are read as the digits.
 */
export function normalizeParcelCode(input: string): string | null {
  const body = input
    .toUpperCase()
    .replace(/[\s-]/g, "")
    .replace(/^FK/, "")
    .replace(/O/g, "0")
    .replace(/[IL]/g, "1");
  const code = `FK-${body}`;
  return PARCEL_CODE_PATTERN.test(code) ? code : null;
}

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
