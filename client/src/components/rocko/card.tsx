import React from "react";
import { type LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * The card shell, CollectionCard grammar: border-defined (never shadowed),
 * 16px radius, clipped so footers can sit flush against the bottom edge.
 * Add `stretch-link` on a heading to make the whole card clickable.
 */
export function Card({
  children,
  className,
  style,
}: {
  children: React.ReactNode;
  className?: string;
  style?: React.CSSProperties;
}) {
  return (
    <div
      style={style}
      className={cn(
        "group relative flex flex-col overflow-hidden rounded-[16px] border border-[var(--rocko-border)] bg-[var(--rocko-surface)]",
        className,
      )}
    >
      {children}
    </div>
  );
}

/** Standard card grid: two-up on sm+ with the loved 10px gutter. */
export function CardGrid({ children, className }: { children: React.ReactNode; className?: string }) {
  return <div className={cn("grid gap-2.5 sm:grid-cols-2", className)}>{children}</div>;
}

/**
 * Dashed empty state. `compact` is the inline routines variant (icon tile +
 * one line); the default is the projects hero variant (44px tile, heading,
 * body, optional action).
 */
export function EmptyState({
  icon: Icon,
  title,
  body,
  action,
  compact = false,
  className,
}: {
  icon: LucideIcon;
  title?: React.ReactNode;
  body?: React.ReactNode;
  action?: React.ReactNode;
  compact?: boolean;
  className?: string;
}) {
  if (compact) {
    return (
      <div
        className={cn(
          "mt-4 flex items-center gap-3 rounded-[14px] border border-dashed border-[var(--rocko-line-strong)] px-4 py-5",
          className,
        )}
      >
        <span className="grid size-8 shrink-0 place-items-center rounded-[8px] bg-[var(--rocko-fill)] text-[var(--rocko-faint)]">
          <Icon className="size-[16px]" strokeWidth={1.8} />
        </span>
        <span className="min-w-0 text-[12.5px] leading-relaxed text-[var(--rocko-muted)]">
          {title}
        </span>
      </div>
    );
  }

  return (
    <div
      className={cn(
        "mt-4 flex flex-col items-center rounded-[14px] border border-dashed border-[var(--rocko-line-strong)] px-4 py-10 text-center",
        className,
      )}
    >
      <span className="grid size-11 shrink-0 place-items-center rounded-[12px] bg-[var(--rocko-fill)] text-[var(--rocko-muted)]">
        <Icon className="size-[20px]" strokeWidth={1.8} />
      </span>
      {title && (
        <h3 className="mt-3 text-[15px] font-medium text-[var(--rocko-fg)]">{title}</h3>
      )}
      {body && (
        <p className="mt-1 max-w-[380px] text-[13px] leading-relaxed text-[var(--rocko-muted)]">
          {body}
        </p>
      )}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}
