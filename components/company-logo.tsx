import { cn } from "@/lib/utils";

/**
 * A bus company's logo (SRS 4.1, 4.4), or its initials when it has none. Logos are images the
 * master admin uploaded, served by the API.
 */
export function CompanyLogo({
  name,
  url,
  size = 32,
  className,
}: {
  name: string;
  url: string | null | undefined;
  size?: number;
  className?: string;
}) {
  if (url) {
    return (
      // biome-ignore lint/performance/noImgElement: logos come from the API and are tiny; no optimisation needed
      <img
        src={url}
        alt=""
        width={size}
        height={size}
        className={cn("shrink-0 rounded-input object-contain", className)}
        style={{ width: size, height: size }}
      />
    );
  }
  const initials = name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase())
    .join("");
  return (
    <span
      aria-hidden
      className={cn(
        "inline-flex shrink-0 items-center justify-center rounded-input bg-subtle font-semibold text-muted",
        className,
      )}
      style={{ width: size, height: size, fontSize: Math.round(size * 0.38) }}
    >
      {initials}
    </span>
  );
}
