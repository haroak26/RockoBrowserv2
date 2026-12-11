import { cn } from "@/lib/utils";

/*
 * RockoWordmark, the brand lockup: the mark plus the wordmark,
 * shipped as one asset so every surface renders the exact final artwork.
 * `tone="inverse"` swaps to the white-wordmark cut for dark and accent
 * backgrounds. The rendered height follows the inherited font size.
 */
export function RockoWordmark({
  className,
  tone = "default",
}: {
  className?: string;
  tone?: "default" | "inverse";
}) {
  return (
    <img
      src={tone === "inverse" ? "/RockoFullWhite.png?v=15" : "/RockoFull.png?v=15"}
      alt="Rocko"
      width={2400}
      height={395}
      className={cn("w-auto shrink-0 select-none", className)}
      style={{ height: "0.85em" }}
    />
  );
}
