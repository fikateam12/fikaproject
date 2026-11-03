// Bookings made without an account are followed with the link their checkout returns (FKB1…). This
// device keeps those links, so the passenger finds the tickets again under My trips.

const KEY = "fika_guest_bookings";

export interface GuestLink {
  id: string;
  token: string;
}

export function guestLinks(): GuestLink[] {
  try {
    const value = JSON.parse(localStorage.getItem(KEY) ?? "[]");
    return Array.isArray(value) ? value : [];
  } catch {
    return [];
  }
}

export function rememberGuestBooking(link: GuestLink): void {
  try {
    localStorage.setItem(
      KEY,
      JSON.stringify([link, ...guestLinks().filter((l) => l.id !== link.id)].slice(0, 30)),
    );
  } catch {
    // Storage blocked: the ticket still arrives by SMS.
  }
}

export function guestToken(bookingId: string): string | null {
  return guestLinks().find((l) => l.id === bookingId)?.token ?? null;
}

/** Where a booking is read: its guest link when this device made it without an account. */
export function bookingPath(bookingId: string): string {
  const token = guestToken(bookingId);
  return token ? `/bookings/guest/${encodeURIComponent(token)}` : `/bookings/${bookingId}`;
}
