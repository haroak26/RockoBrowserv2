import { Alert02Icon, SaveIcon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { cn } from "@/lib/utils";

/**
 * Auto-save status for the builder headers. Dashed amber while edits are not
 * persisted, filled green once the server has them, red when the last save
 * failed. Clicking while dirty or failed flushes the save immediately.
 */
export function SaveStatus({
  dirty,
  saving,
  error = false,
  onSave,
  className,
}: {
  dirty: boolean;
  saving: boolean;
  error?: boolean;
  onSave?: () => void;
  className?: string;
}) {
  const saved = !dirty && !saving && !error;
  const label = saving
    ? "Saving changes…"
    : error
      ? "Save failed, click to retry"
      : dirty
        ? "Save now"
        : "All changes saved";
  return (
    <button
      type="button"
      onClick={onSave}
      disabled={saved || saving}
      aria-label={label}
      title={label}
      className={cn("group grid h-8 w-8 shrink-0 place-items-center", className)}
    >
      <span
        className={cn(
          "grid h-6 w-6 place-items-center rounded-full border transition-colors",
          error
            ? "border-transparent bg-danger text-white group-hover:bg-danger/85"
            : saved
              ? "border-transparent bg-success text-white"
              : "border-dashed border-orange-400 text-orange-500 group-hover:bg-orange-500/10",
          saving && "animate-pulse",
        )}
      >
        <HugeiconsIcon icon={error ? Alert02Icon : SaveIcon} size={13} strokeWidth={2} />
      </span>
    </button>
  );
}
