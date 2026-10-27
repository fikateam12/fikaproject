"use client";

// Carries a phone confirmation from the page that sent the SMS code (registration, sign-in of an
// unconfirmed account, forgotten password) to the page where it is typed, within the tab.

export interface CodeFlow {
  /** "register" confirms a new account's number; "reset" sets a new password. */
  purpose: "register" | "reset";
  /** E.164 number the code was sent to. */
  phone: string;
  /** Masked number shown to the person. */
  destination: string;
  /** When another code may be requested (ms since epoch). */
  resendAt: number;
  next?: string | null;
}

const KEY = "fika_code_flow";

export function saveCodeFlow(flow: CodeFlow): void {
  try {
    sessionStorage.setItem(KEY, JSON.stringify(flow));
  } catch {
    // Storage blocked (private mode): the code page sends the person back to start again.
  }
}

export function readCodeFlow(purpose: CodeFlow["purpose"]): CodeFlow | null {
  try {
    const raw = sessionStorage.getItem(KEY);
    const flow = raw ? (JSON.parse(raw) as CodeFlow) : null;
    return flow?.purpose === purpose ? flow : null;
  } catch {
    return null;
  }
}

export function clearCodeFlow(): void {
  try {
    sessionStorage.removeItem(KEY);
  } catch {
    // Nothing to clear.
  }
}
