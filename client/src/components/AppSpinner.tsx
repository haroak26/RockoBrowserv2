import { cn } from "@/lib/utils";

const GRID_SCALES = {
  sm: "scale-100",
  md: "scale-150",
  lg: "scale-[1.75]",
} as const;

export function AppSpinner({
  label = "Loading…",
  size = "md",
  showLabel = false,
  className,
}: {
  label?: string;
  size?: keyof typeof GRID_SCALES;
  showLabel?: boolean;
  className?: string;
}) {
  return (
    <div
      role="status"
      aria-live="polite"
      className={cn("inline-flex items-center justify-center gap-2", className)}
    >
      <span
        aria-hidden="true"
        className={cn("marco-thinking-grid text-fg-muted", GRID_SCALES[size])}
      >
        <span />
        <span />
        <span />
        <span />
      </span>
      {showLabel ? (
        <span className="text-[12.5px] font-medium text-fg-muted">{label}</span>
      ) : (
        <span className="sr-only">{label}</span>
      )}
    </div>
  );
}

export function PageSpinner({
  label = "Loading…",
  showLabel = false,
  className,
}: {
  label?: string;
  showLabel?: boolean;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "flex min-h-[240px] w-full items-center justify-center bg-page px-6 py-12",
        className,
      )}
      aria-busy="true"
    >
      <AppSpinner label={label} showLabel={showLabel} size="md" />
    </div>
  );
}
