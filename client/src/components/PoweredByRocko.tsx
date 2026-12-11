import type { CSSProperties } from "react";
import { cn } from "@/lib/utils";

/**
 * Shared attribution lockup used on waitlists, communities and the widget.
 * Two words, shared size and colour; "Rocko" is one weight step bolder.
 */
export function PoweredByRocko({
  tone = "default",
  className,
  style,
}: {
  tone?: "default" | "light";
  className?: string;
  style?: CSSProperties;
}) {
  const light = tone === "light";
  return (
    <span
      className={cn(
        "inline-flex select-none items-baseline gap-[3px] overflow-visible whitespace-nowrap font-sans text-[12.5px] leading-[1.35] tracking-[-0.01em]",
        light ? "text-white" : "text-current",
        className,
      )}
      style={style}
      aria-label="Powered by Rocko"
    >
      <span className="font-medium">Powered by</span>
      <span className="font-semibold">Rocko</span>
    </span>
  );
}
