import React from "react";
import type { LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";
import type { MetricTone } from "./metric-card";

const TONE_COLOR: Record<MetricTone, string> = {
  brand: "hsl(var(--foreground))",
  success: "hsl(var(--success))",
  warning: "hsl(var(--warning))",
  danger: "hsl(var(--danger))",
  info: "hsl(var(--info))",
  neutral: "hsl(var(--fg-faint))",
};

function StatSparkline({ data, color }: { data?: number[]; color: string }) {
  const gradientId = `spark-${React.useId().replace(/[:]/g, "")}`;
  const hasData = Array.isArray(data) && data.length >= 2 && data.some((value) => value > 0);

  if (!hasData) {
    return (
      <svg
        viewBox="0 0 100 32"
        preserveAspectRatio="none"
        className="block h-[38px] w-full"
        aria-hidden="true"
      >
        <line
          x1="0"
          y1="24"
          x2="100"
          y2="24"
          stroke={color}
          strokeWidth="1.5"
          vectorEffect="non-scaling-stroke"
          className="opacity-35"
        />
      </svg>
    );
  }

  const series = data as number[];
  const min = Math.min(...series);
  const max = Math.max(...series);
  const span = max - min;
  const step = 100 / (series.length - 1);
  const points = series.map((value, index) => {
    const ratio = span === 0 ? 0.5 : (value - min) / span;
    const x = index * step;
    const y = 29 - ratio * 25;
    return `${x.toFixed(2)},${y.toFixed(2)}`;
  });
  const line = `M${points.join(" L")}`;

  return (
    <svg
      viewBox="0 0 100 32"
      preserveAspectRatio="none"
      className="block h-[38px] w-full"
      aria-hidden="true"
    >
      <defs>
        <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={color} stopOpacity="0.16" />
          <stop offset="100%" stopColor={color} stopOpacity="0" />
        </linearGradient>
      </defs>
      <path d={`${line} L100,32 L0,32 Z`} fill={`url(#${gradientId})`} />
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

export interface StatCardProps {
  label: React.ReactNode;
  value: React.ReactNode;
  icon?: LucideIcon;
  tone?: MetricTone;
  /** Daily series for the bottom chart, pass the last 7 days. Renders a flat line when empty. */
  sparkline?: number[];
  className?: string;
}

export function StatCard({
  label,
  value,
  icon: Icon,
  tone = "brand",
  sparkline,
  className,
}: StatCardProps) {
  return (
    <div
      className={cn(
        "flex h-full flex-col overflow-hidden rounded-[12px] border border-[hsl(var(--card-divider))] bg-[hsl(var(--card-fill))] transition-colors duration-200 hover:border-border-strong",
        className,
      )}
    >
      <div className="flex min-w-0 flex-col px-3 pb-3 pt-3">
        <div className="flex items-start justify-between gap-3">
          <p className="min-w-0 truncate text-[12px] font-medium leading-tight text-fg-muted">
            {label}
          </p>
          {Icon && (
            <Icon
              size={14}
              strokeWidth={1.75}
              className="mt-px shrink-0 text-fg-faint"
              aria-hidden="true"
            />
          )}
        </div>

        <p className="mt-1.5 text-[28px] font-semibold leading-none tracking-[-0.02em] tabular-nums text-foreground">
          {value}
        </p>
      </div>

      <div className="mt-auto border-t border-[hsl(var(--card-divider))]">
        <StatSparkline data={sparkline} color={TONE_COLOR[tone]} />
      </div>
    </div>
  );
}
