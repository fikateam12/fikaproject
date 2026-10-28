import Link from "next/link";
import { cn } from "@/lib/utils";

/**
 * The FIKA mark (public/icons): the black one on light backgrounds, the light one (`inverse`) on the
 * black portal sidebar. Its height is set by className; the width follows its proportions.
 */
export function FikaMark({ className, inverse = false }: { className?: string; inverse?: boolean }) {
  return (
    // biome-ignore lint/performance/noImgElement: a small static SVG; nothing for next/image to optimise
    <img
      src={inverse ? "/icons/dark-logo.svg" : "/icons/light-logo.svg"}
      alt=""
      aria-hidden
      width={349}
      height={247}
      className={cn("h-6 w-auto shrink-0", className)}
    />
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
