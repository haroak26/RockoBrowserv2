import { Sparkles } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * The compact Arc signature. Used wherever an Arc-powered action appears so
 * the agent is recognisable without repeating a wordmark.
 */
export function ArcMark({
  size = "md",
  className,
}: {
  size?: "sm" | "md";
  className?: string;
}) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        "inline-flex shrink-0 items-center justify-center rounded-full bg-brand/10 text-brand",
        size === "sm" ? "h-7 w-7" : "h-8 w-8",
        className,
      )}
    >
      <Sparkles size={size === "sm" ? 13 : 15} strokeWidth={2} />
    </span>
  );
}
