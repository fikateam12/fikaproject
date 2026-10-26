import type { Locale } from "../shared/constants";

declare global {
  namespace Express {
    interface Request {
      locale: Locale;
      requestId: string;
      /** Parsed and validated input (set by the validate middleware). */
      valid: {
        body?: unknown;
        query?: unknown;
        params?: unknown;
      };
    }
  }
}
