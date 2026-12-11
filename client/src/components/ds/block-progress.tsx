import { cn } from "@/lib/utils";

/* ──────────────────────────────────────────────────────────────────────────
   BLOCK PROGRESS, segmented usage meter
   Filled blocks are usage, in the same success green as the dot-matrix
   numerals; the remaining blocks stay surface grey. A partial block fills
   proportionally so the meter stays accurate between steps.
   ────────────────────────────────────────────────────────────────────────── */

export interface BlockProgressProps {
  /** Usage as a percentage, 0–100. Values outside the range are clamped. */
  percent: number;
  /** Number of blocks in the meter. */
  segments?: number;
  /** Accessible name, e.g. "Storage usage". */
  label?: string;
  className?: string;
}

export function BlockProgress({ percent, segments = 10, label, className }: BlockProgressProps) {
  const clamped = Math.min(100, Math.max(0, Number.isFinite(percent) ? percent : 0));
  const exact = (clamped / 100) * segments;
  const full = Math.floor(exact);
  const remainder = exact - full;

  return (
    <div
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(clamped)}
      className={cn("flex w-full items-stretch gap-0.5", className)}
    >
      {Array.from({ length: segments }, (_, index) => {
        const fill = index < full ? 1 : index === full ? remainder : 0;
        return (
          <span
            key={index}
            aria-hidden="true"
            className="relative h-2 min-w-0 flex-1 overflow-hidden bg-[hsl(220_14%_96%)] dark:bg-[hsl(0_0%_18%)]"
          >
            <span
              className="absolute inset-y-0 left-0 bg-[hsl(152_60%_37%)] transition-[width] duration-300 dark:bg-[hsl(152_55%_42%)]"
              style={{ width: `${fill * 100}%` }}
            />
          </span>
        );
      })}
    </div>
  );
}
