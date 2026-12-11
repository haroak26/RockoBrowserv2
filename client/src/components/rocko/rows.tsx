import React from "react";
import { cn } from "@/lib/utils";

/**
 * Interactive list row, the suggestion-row grammar from the chat landing:
 * 13px medium label + 12px muted description, soft hover fill, actions that
 * reveal on hover/focus. Use `onClick` to make the whole row a button.
 */
export function ListRow({
  label,
  description,
  trailing,
  actions,
  onClick,
  disabled = false,
  className,
}: {
  label: React.ReactNode;
  description?: React.ReactNode;
  /** Always-visible right slot (chevron, value). */
  trailing?: React.ReactNode;
  /** Hover-reveal right slot (menu buttons). */
  actions?: React.ReactNode;
  onClick?: () => void;
  disabled?: boolean;
  className?: string;
}) {
  const content = (
    <>
      <span className="min-w-0 flex-1">
        <span className="block text-[13px] font-medium leading-[1.4] text-[var(--rocko-ink-soft)]">
          {label}
        </span>
        {description && (
          <span className="mt-0.5 block truncate text-[12px] leading-[1.4] text-[var(--rocko-muted)]">
            {description}
          </span>
        )}
      </span>
      {trailing}
      {actions && (
        <span className="flex items-center gap-1 opacity-0 transition-opacity duration-150 group-hover:opacity-100 group-focus-within:opacity-100">
          {actions}
        </span>
      )}
    </>
  );

  if (onClick) {
    return (
      <button
        type="button"
        onClick={onClick}
        disabled={disabled}
        className={cn(
          "group flex w-full cursor-pointer items-center justify-between gap-3 rounded-[10px] px-3 py-2 text-left transition-colors duration-150 hover:bg-[var(--rocko-hover-fill)] disabled:pointer-events-none disabled:opacity-50",
          className,
        )}
      >
        {content}
      </button>
    );
  }

  return (
    <div
      className={cn(
        "group flex w-full items-center justify-between gap-3 rounded-[10px] px-3 py-2 transition-colors duration-150 hover:bg-[var(--rocko-hover-fill)]",
        disabled && "pointer-events-none opacity-50",
        className,
      )}
    >
      {content}
    </div>
  );
}
