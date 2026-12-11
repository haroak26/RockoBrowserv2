import React from "react";
import type { LucideIcon } from "lucide-react";
import { ArrowUpRight, ArrowDownRight } from "lucide-react";
import { cn } from "@/lib/utils";
import { DotMatrixValue, dotMatrixText } from "./dot-matrix";

export type MetricTone = "brand" | "success" | "warning" | "danger" | "info" | "neutral";

const TONE_COLOR: Record<MetricTone, string> = {
  brand: "hsl(var(--foreground))",
  success: "hsl(var(--success))",
  warning: "hsl(var(--warning))",
  danger: "hsl(var(--danger))",
  info: "hsl(var(--info))",
  neutral: "hsl(var(--fg-muted))",
};

const DELTA_RE = /^([+-]\d+)\s+(.+)$/;

export interface MetricCardProps {
  label?: React.ReactNode;
  value?: React.ReactNode;
  /** Subtext under the value. Strings like "+14 in the last 7 days" render as a delta. */
  hint?: React.ReactNode;
  icon?: LucideIcon;
  tone?: MetricTone;
  /** Where the label and hint sit relative to the value. Default "top". */
  textPosition?: "bottom" | "top";
  /** Render the value as a dot matrix instead of the standard figure. Default false. */
  dotMatrix?: boolean;
  /** Optional series rendered as a sparkline under the value. */
  sparkline?: number[];
  className?: string;
  children?: React.ReactNode;
}

function Sparkline({ data, color }: { data: number[]; color: string }) {
  const gradientId = `metric-${React.useId().replace(/[:]/g, "")}`;
  if (data.length < 2) return null;
  const min = Math.min(...data);
  const max = Math.max(...data);
  const span = max - min;
  const step = 100 / (data.length - 1);
  const points = data.map((value, index) => {
    const ratio = span === 0 ? 0.5 : (value - min) / span;
    const x = index * step;
    const y = 27 - ratio * 24;
    return `${x.toFixed(2)},${y.toFixed(2)}`;
  });
  const line = `M${points.join(" L")}`;
  return (
    <svg viewBox="0 0 100 30" preserveAspectRatio="none" className="h-8 w-full" aria-hidden="true">
      <defs>
        <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={color} stopOpacity="0.14" />
          <stop offset="100%" stopColor={color} stopOpacity="0" />
        </linearGradient>
      </defs>
      <path d={`${line} L100,30 L0,30 Z`} fill={`url(#${gradientId})`} />
      <path
        d={line}
        fill="none"
        stroke={color}
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
        vectorEffect="non-scaling-stroke"
      />
    </svg>
  );
}

export function MetricCard({
  label,
  value,
  hint,
  icon: Icon,
  tone = "brand",
  textPosition = "top",
  dotMatrix = false,
  sparkline,
  className,
  children,
}: MetricCardProps) {
  const delta = typeof hint === "string" ? DELTA_RE.exec(hint) : null;
  const positive = delta?.[1].startsWith("+") ?? true;
  const dots = dotMatrix ? dotMatrixText(value) : null;
  const showSparkline = Boolean(sparkline && sparkline.length > 1);

  const valueNode =
    dots !== null ? (
      <DotMatrixValue value={dots} />
    ) : value !== undefined && value !== null ? (
      <p className="text-[28px] font-semibold leading-none tracking-[-0.02em] tabular-nums text-foreground">
        {value}
      </p>
    ) : null;

  const labelNode =
    label !== undefined && label !== null ? (
      <p className="truncate text-[13px] font-medium leading-snug text-fg-muted">{label}</p>
    ) : null;

  const hintNode =
    hint !== undefined && hint !== null ? (
      <div className="flex min-w-0 items-center gap-1.5 text-[12px] leading-snug">
        {delta ? (
          <>
            <span
              className={cn(
                "inline-flex shrink-0 items-center gap-0.5 font-medium tabular-nums",
                positive ? "text-success" : "text-danger",
              )}
            >
              {positive ? (
                <ArrowUpRight size={13} strokeWidth={2.25} />
              ) : (
                <ArrowDownRight size={13} strokeWidth={2.25} />
              )}
              {delta[1].replace(/^[+-]/, "")}
            </span>
            <span className="truncate text-fg-muted">{delta[2]}</span>
          </>
        ) : (
          <span className="truncate text-fg-warm">{hint}</span>
        )}
      </div>
    ) : null;

  const iconNode = Icon ? (
    <Icon
      size={15}
      strokeWidth={1.75}
      className="mt-0.5 shrink-0 text-fg-faint transition-colors group-hover:text-fg-muted"
      aria-hidden="true"
    />
  ) : null;

  const headerNode =
    labelNode || iconNode ? (
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">{labelNode}</div>
        {iconNode}
      </div>
    ) : null;

  const sparklineNode = showSparkline ? (
    <div className="mt-3">
      <Sparkline data={sparkline as number[]} color={TONE_COLOR[tone]} />
    </div>
  ) : null;

  return (
    <div
      className={cn(
        "group flex h-full flex-col rounded-[12px] border border-[hsl(var(--card-divider))] bg-[hsl(var(--card-fill))] p-3 transition-shadow duration-200 hover:shadow-[0_1px_3px_hsl(220_43%_11%/0.06)]",
        className,
      )}
    >
      {textPosition === "top" ? (
        <>
          {headerNode}
          {valueNode && <div className="mt-3">{valueNode}</div>}
          {hintNode && <div className="mt-1.5">{hintNode}</div>}
          {sparklineNode}
          {children && <div className="mt-3 flex min-h-0 flex-1 flex-col">{children}</div>}
        </>
      ) : (
        <>
          <div className="flex items-start justify-between gap-3">
            {valueNode}
            {iconNode}
          </div>
          {children && <div className="mt-3 flex min-h-0 flex-1 flex-col">{children}</div>}
          {sparklineNode}
          {(labelNode || hintNode) && (
            <div className="mt-auto min-w-0 pt-3">
              {labelNode}
              {hintNode}
            </div>
          )}
        </>
      )}
    </div>
  );
}
