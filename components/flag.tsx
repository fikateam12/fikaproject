import type { ReactNode } from "react";
import type { Locale } from "@/shared/constants";

// Drawn here because Windows shows flag emoji as letters.
const FLAGS: Record<Locale, ReactNode> = {
  rw: (
    <>
      <rect width="24" height="16" fill="#20603D" />
      <rect width="24" height="12" fill="#FAD201" />
      <rect width="24" height="8" fill="#00A1DE" />
      <circle cx="19.5" cy="3.8" r="2" fill="#FAD201" />
    </>
  ),
  en: (
    <>
      <rect width="24" height="16" fill="#012169" />
      <path d="M0 0l24 16M24 0L0 16" stroke="#FFFFFF" strokeWidth="3" />
      <path d="M0 0l24 16M24 0L0 16" stroke="#C8102E" strokeWidth="1.2" />
      <path d="M12 0v16M0 8h24" stroke="#FFFFFF" strokeWidth="5" />
      <path d="M12 0v16M0 8h24" stroke="#C8102E" strokeWidth="3" />
    </>
  ),
  fr: (
    <>
      <rect width="24" height="16" fill="#FFFFFF" />
      <rect width="8" height="16" fill="#002395" />
      <rect x="16" width="8" height="16" fill="#ED2939" />
    </>
  ),
};

/** The flag of a language, to find it without reading. */
export function Flag({ locale }: { locale: Locale }) {
  return (
    <svg
      viewBox="0 0 24 16"
      aria-hidden
      className="shrink-0 rounded-[2px] ring-1 ring-black/15"
      style={{ width: 21, height: 14 }}
    >
      {FLAGS[locale]}
    </svg>
  );
}
