import { sha256 } from "./crypto";

// Bus company logos (SRS 4.1 search shows the operator, SRS 4.4 tickets match the agency's paper
// ticket). The URL carries a version that changes with the logo, so browsers can cache it for good.

export function companyLogoUrl(companyId: string, storageKey: string | null): string | null {
  return storageKey ? `/api/v1/companies/${companyId}/logo?v=${sha256(storageKey).slice(0, 10)}` : null;
}

export type LogoType = "image/png" | "image/jpeg" | "image/webp";

/** The image type from the file's first bytes (never trust the Content-Type alone), or null. */
export function logoType(data: Buffer): LogoType | null {
  if (
    data.length > 8 &&
    data.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
  ) {
    return "image/png";
  }
  if (data.length > 3 && data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff) return "image/jpeg";
  if (
    data.length > 12 &&
    data.toString("ascii", 0, 4) === "RIFF" &&
    data.toString("ascii", 8, 12) === "WEBP"
  ) {
    return "image/webp";
  }
  return null;
}
