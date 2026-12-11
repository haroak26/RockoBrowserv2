import React from "react";
import { cn } from "@/lib/utils";

/**
 * Page shells. `narrow` (720px) is the reading/form rhythm (routine detail,
 * project detail, account); `wide` (820px) is the list rhythm (projects,
 * routines, connectors). Padding follows the chat page rhythm:
 * px-4 / md:px-6, pt-6, pb-16.
 */
export function PageShell({
  width = "wide",
  className,
  children,
}: {
  width?: "narrow" | "wide";
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <div
      className={cn(
        "mx-auto w-full px-4 pb-16 pt-6 md:px-6",
        width === "narrow" ? "max-w-[720px]" : "max-w-[820px]",
        className,
      )}
    >
      {children}
    </div>
  );
}

/** Small page heading with an optional trailing slot (count pill, action). */
export function PageTitle({
  title,
  trailing,
  className,
}: {
  title: React.ReactNode;
  trailing?: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("flex items-center gap-2", className)}>
      <h1 className="text-[15px] font-medium leading-tight text-[var(--rocko-fg)]">
        {title}
      </h1>
      {trailing}
    </div>
  );
}

/** Section heading, the settings idiom: 15px medium with an optional action. */
export function SectionHeading({
  title,
  action,
  className,
  align = "end",
}: {
  title: React.ReactNode;
  action?: React.ReactNode;
  className?: string;
  align?: "end" | "center";
}) {
  return (
    <header
      className={cn(
        "flex justify-between gap-3",
        align === "center" ? "items-center" : "items-end",
        className,
      )}
    >
      <h2 className="font-sans text-[15px] font-medium leading-tight text-[var(--rocko-fg)]">
        {title}
      </h2>
      {action && <div className="flex shrink-0 items-center">{action}</div>}
    </header>
  );
}

/** The chat landing hero: balanced 24/27px medium with tight tracking. */
export function HeroHeading({
  children,
  as: Tag = "h1",
  className,
}: {
  children: React.ReactNode;
  as?: "h1" | "h2";
  className?: string;
}) {
  return (
    <Tag
      className={cn(
        "text-balance text-[24px] font-medium leading-[1.2] tracking-[-0.02em] text-[var(--rocko-fg)] md:text-[27px]",
        className,
      )}
    >
      {children}
    </Tag>
  );
}
