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
}

export function offlineSaleDigestInput(sale: OfflineSale): string {
  return [sale.clientId, sale.tripId, sale.seats, sale.passengerPhone, sale.amountRwf, sale.recordedAt].join(
    "|",
  );
}
