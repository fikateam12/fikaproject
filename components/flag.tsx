import type { ReactNode } from "react";
import { cn } from "@/lib/utils";
import type { Locale } from "@/shared/constants";

// Drawn here, square and shown in a circle, because Windows shows flag emoji as letters.
const FLAGS: Record<Locale, ReactNode> = {
  rw: (
    <>
      <rect width="20" height="20" fill="#20603D" />
      <rect width="20" height="15" fill="#FAD201" />
      <rect width="20" height="10" fill="#00A1DE" />
      <circle
        cx="14"
        cy="5"
        r="3"
        fill="none"
        stroke="#FAD201"
        strokeWidth="1.4"
        strokeDasharray="0.9 0.75"
      />
      <circle cx="14" cy="5" r="1.7" fill="#FAD201" />
    </>
  ),
  en: (
    <>
      <rect width="20" height="20" fill="#012169" />
      <path d="M0 0l20 20M20 0L0 20" stroke="#FFFFFF" strokeWidth="4" />
      <path d="M0 0l20 20M20 0L0 20" stroke="#C8102E" strokeWidth="1.5" />
      <path d="M10 0v20M0 10h20" stroke="#FFFFFF" strokeWidth="6" />
      <path d="M10 0v20M0 10h20" stroke="#C8102E" strokeWidth="3.4" />
    </>
  ),
  // Swahili belongs to no single country: Tanzania's flag is the one most used for it.
  sw: (
    <>
      <rect width="20" height="20" fill="#1EB53A" />
      <path d="M20 0V20H0Z" fill="#00A3DD" />
      <path d="M0 20L20 0" stroke="#FCD116" strokeWidth="7.4" />
      <path d="M0 20L20 0" stroke="#000000" strokeWidth="4.8" />
    </>
  ),
  fr: (
    <>
      <rect width="20" height="20" fill="#FFFFFF" />
      <rect width="6.7" height="20" fill="#002395" />
      <rect x="13.3" width="6.7" height="20" fill="#ED2939" />
    </>
  ),
};

/** The flag of a language in a circle, to find it without reading. */
export function Flag({
  locale,
  size = 22,
  className,
}: {
  locale: Locale;
  size?: number;
  className?: string;
}) {
  return (
    <span
      aria-hidden
      className={cn("inline-block shrink-0 overflow-hidden rounded-full ring-1 ring-black/10", className)}
      style={{ width: size, height: size }}
    >
      <svg viewBox="0 0 20 20" style={{ width: "100%", height: "100%", display: "block" }}>
        {FLAGS[locale]}
      </svg>
    </span>
  );
}
