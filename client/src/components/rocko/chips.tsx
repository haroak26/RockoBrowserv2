import React from "react";
import { HugeiconsIcon } from "@hugeicons/react";
import { Cancel01Icon } from "@hugeicons/core-free-icons";
import { cn } from "@/lib/utils";
import { MICRO_LABEL, GHOST_HOVER, DANGER_HOVER } from "./tokens";

/** The tiny ghost remove button shared by every chip and file row. */
export function ChipRemoveButton({
  onClick,
  label,
  className,
}: {
  onClick: () => void;
  label: string;
  className?: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      className={cn(
        "grid size-5 shrink-0 cursor-pointer place-items-center rounded-[5px] text-[var(--rocko-faint)] transition-colors",
        GHOST_HOVER,
        className,
      )}
    >
      <HugeiconsIcon icon={Cancel01Icon} size={11} strokeWidth={1.8} />
    </button>
  );
}

/** Outlined value chip with a leading icon and remove button (site/source chips). */
export function Chip({
  icon,
  onRemove,
  removeLabel = "Remove",
  children,
  className,
}: {
  icon?: React.ReactNode;
  onRemove: () => void;
  removeLabel?: string;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <span
      className={cn(
        "flex h-8 max-w-[220px] items-center gap-2 rounded-[8px] border border-[var(--rocko-line-strong)] bg-[var(--rocko-hover-fill)] pl-2.5 pr-1.5 text-[12px] text-[var(--rocko-ink-soft)]",
        className,
      )}
    >
      {icon}
      <span className="min-w-0 flex-1 truncate">{children}</span>
      <ChipRemoveButton onClick={onRemove} label={removeLabel} />
    </span>
  );
}

/** Filled file chip: name over a micro type label, with remove button. */
export function FileChip({
  name,
  meta,
  onRemove,
  removeLabel = "Remove",
  className,
}: {
  name: string;
  meta: string;
  onRemove: () => void;
  removeLabel?: string;
  className?: string;
}) {
  return (
    <span
      className={cn(
        "flex min-w-0 max-w-[210px] items-center gap-2 rounded-[8px] bg-[var(--rocko-fill)] py-1.5 pl-2.5 pr-1.5",
        className,
      )}
    >
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[12px] font-medium leading-[1.25] text-[var(--rocko-ink-soft)]">
          {name}
        </span>
        <span className={cn("mt-0.5 block", MICRO_LABEL)}>{meta}</span>
      </span>
      <ChipRemoveButton onClick={onRemove} label={removeLabel} />
    </span>
  );
}

/** Small round count/status pill, e.g. "12 routines". */
export function CountPill({ children, className }: { children: React.ReactNode; className?: string }) {
  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center rounded-full bg-[var(--rocko-fill)] px-2.5 py-1 text-[11px] font-medium text-[var(--rocko-mid-soft)]",
        className,
      )}
    >
      {children}
    </span>
  );
}

/** Compact uppercase tag pinned into card footers (h-[22px] grammar). */
export function TagChip({ children, className }: { children: React.ReactNode; className?: string }) {
  return (
    <span
      className={cn(
        "inline-flex h-[22px] shrink-0 items-center rounded-[6px] bg-[var(--rocko-fill)] px-2 text-[10.5px] font-semibold leading-none text-[var(--rocko-mid-soft)]",
        className,
      )}
    >
      {children}
    </span>
  );
}

/**
 * Status pill: soft tinted body with a coloured dot. Tones map to the
 * --rocko-{tone} token triples, which adapt to light and dark themes.
 */
const TONE_SURFACE: Record<"success" | "warning" | "danger" | "info", string> = {
  success: "bg-[var(--rocko-success-tint)] text-[var(--rocko-success-text)]",
  warning: "bg-[var(--rocko-warning-tint)] text-[var(--rocko-warning-text)]",
  danger: "bg-[var(--rocko-danger-tint)] text-[var(--rocko-danger-text)]",
  info: "bg-[var(--rocko-info-tint)] text-[var(--rocko-info-text)]",
};

const TONE_DOT: Record<"success" | "warning" | "danger" | "info", string> = {
  success: "bg-[var(--rocko-success)]",
  warning: "bg-[var(--rocko-warning)]",
  danger: "bg-[var(--rocko-danger)]",
  info: "bg-[var(--rocko-info)]",
};

export function StatusPill({
  tone = "success",
  children,
  className,
}: {
  tone?: "success" | "warning" | "danger" | "info";
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-medium",
        TONE_SURFACE[tone],
        className,
      )}
    >
      <span className={cn("size-1.5 rounded-full", TONE_DOT[tone])} />
      {children}
    </span>
  );
}

/** Hover-reveal destructive action for rows and cards. */
export function DangerRowAction({
  onClick,
  label,
  className,
}: {
  onClick: () => void;
  label: string;
  className?: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      className={cn(
        "grid h-7 w-7 cursor-pointer place-items-center rounded-[8px] text-[var(--rocko-faint)] transition-all",
        DANGER_HOVER,
        className,
      )}
    >
      <HugeiconsIcon icon={Cancel01Icon} size={13} strokeWidth={1.8} />
    </button>
  );
}
