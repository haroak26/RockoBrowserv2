import { useId } from "react";
import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { ListChecks, Share2, Users } from "lucide-react";
import { StatCard } from "@/components/ds";
import { FittedScreen } from "../Frame";

const SERIES = [
  { day: "Sep 1", confirmed: 18, pending: 6 },
  { day: "Sep 5", confirmed: 34, pending: 9 },
  { day: "Sep 9", confirmed: 29, pending: 7 },
  { day: "Sep 13", confirmed: 52, pending: 14 },
  { day: "Sep 17", confirmed: 61, pending: 11 },
  { day: "Sep 21", confirmed: 88, pending: 19 },
  { day: "Sep 25", confirmed: 96, pending: 15 },
  { day: "Sep 30", confirmed: 132, pending: 24 },
];

/** Real analytics cards plus the same Recharts area chart the analytics page uses. */
export default function AnalyticsPreview() {
  const gradientId = `feature-analytics-${useId().replace(/:/g, "")}`;

  return (
    <FittedScreen designWidth={1000}>
      <div className="h-full w-full overflow-hidden bg-page px-10 py-8">
        <div className="mx-auto max-w-[820px]">
          <div>
            <p className="text-[15px] font-medium text-foreground">Analytics</p>
            <p className="mt-0.5 text-[12.5px] text-fg-muted">
              Signups, referrals and momentum, in real time.
            </p>
          </div>

          <div className="mt-4 grid grid-cols-3 gap-3">
            <StatCard
              label="Members"
              value="1,248"
              icon={Users}
              tone="brand"
              sparkline={[12, 18, 15, 24, 30, 38, 46]}
            />
            <StatCard
              label="Referrals"
              value="312"
              icon={Share2}
              tone="success"
              sparkline={[4, 6, 9, 8, 13, 17, 21]}
            />
            <StatCard
              label="Pending"
              value="46"
              icon={ListChecks}
              tone="warning"
              sparkline={[8, 7, 9, 6, 10, 8, 11]}
            />
          </div>

          <div className="mt-4 rounded-[12px] border border-border bg-card p-4">
            <p className="text-[12px] font-medium text-fg-muted">Signups over time</p>
            <div className="mt-3 h-[200px] w-full">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={SERIES} margin={{ top: 4, right: 4, bottom: 0, left: -18 }}>
                  <defs>
                    <linearGradient id={`${gradientId}-confirmed`} x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor="hsl(var(--foreground))" stopOpacity={0.2} />
                      <stop offset="100%" stopColor="hsl(var(--foreground))" stopOpacity={0} />
                    </linearGradient>
                    <linearGradient id={`${gradientId}-pending`} x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor="hsl(var(--warning))" stopOpacity={0.24} />
                      <stop offset="100%" stopColor="hsl(var(--warning))" stopOpacity={0} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" vertical={false} />
                  <XAxis
                    dataKey="day"
                    tick={{ fontSize: 11, fill: "hsl(var(--fg-faint))" }}
                    axisLine={false}
                    tickLine={false}
                  />
                  <YAxis
                    tick={{ fontSize: 11, fill: "hsl(var(--fg-faint))" }}
                    axisLine={false}
                    tickLine={false}
                    width={34}
                  />
                  <Tooltip />
                  <Area
                    type="monotone"
                    dataKey="confirmed"
                    stackId="1"
                    stroke="hsl(var(--foreground))"
                    strokeWidth={2}
                    fill={`url(#${gradientId}-confirmed)`}
                  />
                  <Area
                    type="monotone"
                    dataKey="pending"
                    stackId="1"
                    stroke="hsl(var(--warning))"
                    strokeWidth={2}
                    fill={`url(#${gradientId}-pending)`}
                  />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          </div>
        </div>
      </div>
    </FittedScreen>
  );
}
