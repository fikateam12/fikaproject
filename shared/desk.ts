// Offline cash sales at a station desk (SRS 3.5). While offline, the desk keeps each sale in a local
// queue with a SHA-256 hash of the text below; the API recomputes it at sync to make sure the sale
// arrives exactly as it was recorded.

export interface OfflineSale {
  clientId: string;
  tripId: string;
  seats: number;
  /** E.164, e.g. +250788123456 */
  passengerPhone: string;
  amountRwf: number;
  /** ISO 8601, from Date.prototype.toISOString(). */
  recordedAt: string;
  /** The buyer's name and each traveller's, as printed on the tickets. */
  passengerName?: string | null;
  passengerNames?: (string | null)[] | null;
}

/** A name as the API keeps it: trimmed, and a blank one is no name. */
const cleanName = (name: string | null | undefined) => name?.trim() || null;

/**
 * What is hashed for an offline sale. The names are part of it, so the names printed on the paper
 * tickets can't be changed before the sale reaches the API; they are written as JSON, so no name
 * can imitate the separator.
 */
export function offlineSaleDigestInput(sale: OfflineSale): string {
  const names = JSON.stringify([cleanName(sale.passengerName), (sale.passengerNames ?? []).map(cleanName)]);
  return [
    sale.clientId,
    sale.tripId,
    sale.seats,
    sale.passengerPhone,
    sale.amountRwf,
    sale.recordedAt,
    names,
  ].join("|");
}
