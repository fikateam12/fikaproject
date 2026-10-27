import type { Locale } from "../shared/constants";
import type { AccessClaims } from "./services/tokens";

declare global {
  namespace Express {
    interface Request {
      locale: Locale;
      requestId: string;
      /** The signed-in account, from a valid bearer access token (set by the authenticate middleware). */
      auth?: AccessClaims;
      /** Parsed and validated input (set by the validate middleware). */
      valid: {
        body?: unknown;
        query?: unknown;
        params?: unknown;
      };
    }
  }
}
