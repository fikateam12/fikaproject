import Link from "next/link";
import { cn } from "@/lib/utils";

// The FIKA mark: an F drawn as a route whose top arm ends at a stop ("fika" means arrive). The same
// glyph is in scripts/generate-icons.mjs, which renders the app icons and favicon.
const FIKA_GLYPH = {
  path: "M6.5 19.5V8A2.5 2.5 0 0 1 9 5.5h4.5M6.5 12.5h5",
  stop: { cx: 16.25, cy: 5.5, r: 2.75 },
};

export function FikaMark({ className, inverse = false }: { className?: string; inverse?: boolean }) {
  return (
    <span
      className={cn(
        "inline-flex size-8 shrink-0 items-center justify-center rounded-[8px]",
        inverse ? "bg-white text-ink" : "bg-ink text-white",
        className,
      )}
      aria-hidden
    >
      <svg viewBox="0 0 24 24" className="size-[64%]">
        <path
          d={FIKA_GLYPH.path}
          fill="none"
          stroke="currentColor"
          strokeWidth={3}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <circle {...FIKA_GLYPH.stop} fill="currentColor" />
      </svg>
    </span>
  );
}

export function Logo({
  href = "/",
  className,
  label,
}: {
  href?: string;
  className?: string;
  label?: string;
}) {
  return (
    <Link href={href} className={cn("inline-flex items-center gap-2.5", className)} aria-label="FIKA home">
      <FikaMark />
      <span className="text-xl font-bold tracking-tight">FIKA</span>
      {label ? (
        <span className="text-xs font-medium uppercase tracking-[0.18em] text-muted">{label}</span>
      ) : null}
    </Link>
  );
}
