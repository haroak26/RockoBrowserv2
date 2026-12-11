import { useId, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useLocation } from "wouter";
import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
  type TooltipProps,
} from "recharts";
import { AlertCircle, Clock, Share2, TrendingUp, Users } from "lucide-react";
import { ReviewPageShell } from "@/components/review/bits";
import { EmptyState, MetricCard, StatCard } from "@/components/ds";
import { PageSpinner } from "@/components/AppSpinner";
import { Button } from "@/components/button";
import { FilterDropdown } from "@/components/filter-dropdown";
import { useProject } from "@/contexts/project-context";
import { publicWaitlistPath } from "@shared/public-urls";
import { cn } from "@/lib/utils";

type RangeKey = "7d" | "30d" | "90d";

type AnalyticsSeriesPoint = { day: string; signups: number; confirmed: number };

type BreakdownRow = {
  id: string;
  name: string;
  slug: string;
  status: string;
  confirmed: number;
  pending: number;
  unsubscribed: number;
  newInRange: number;
  referred: number;
};

type AnalyticsResponse = {
  range: { key: RangeKey; days: number };
  waitlists: { total: number; published: number };
  subscribers: {
    total: number;
    confirmed: number;
    pending: number;
    unsubscribed: number;
    referred: number;
    newInRange: number;
    newConfirmedInRange: number;
    newReferredInRange: number;
    newPrevious: number;
  };
  series: AnalyticsSeriesPoint[];
  breakdown: BreakdownRow[];
};

type WaitlistOption = { id: string; name: string; slug: string; status: string };

const RANGE_OPTIONS: { value: RangeKey; label: string }[] = [
  { value: "7d", label: "Last 7 days" },
  { value: "30d", label: "Last 30 days" },
  { value: "90d", label: "Last 90 days" },
];

const STATUS_META: Record<string, { label: string; chip: string; dot: string }> = {
  published: { label: "Live", chip: "bg-success/10 text-success", dot: "bg-success" },
  paused: { label: "Paused", chip: "bg-warning/12 text-warning", dot: "bg-warning" },
  closed: { label: "Closed", chip: "bg-danger/10 text-danger", dot: "bg-danger" },
  draft: { label: "Draft", chip: "bg-surface-hover text-fg-muted", dot: "bg-fg-faint" },
};

const CONFIRMED_COLOR = "hsl(var(--success))";
const PENDING_COLOR = "hsl(var(--warning))";

/** Same pill language as the members table's status chips. */
function WaitlistStatusPill({ status }: { status: string }) {
  const meta = STATUS_META[status] ?? {
    label: status,
    chip: "bg-surface-hover text-fg-muted",
    dot: "bg-fg-faint",
  };
  return (
    <span
      className={cn(
        "inline-flex h-6 shrink-0 items-center justify-center gap-1.5 rounded-full px-2.5 text-[11.5px] font-medium leading-none",
        meta.chip,
      )}
    >
      <span aria-hidden="true" className={cn("h-1.5 w-1.5 rounded-full", meta.dot)} />
      {meta.label}
    </span>
  );
}

async function readErrorMessage(res: Response, fallback: string): Promise<string> {
  try {
    const json = (await res.json()) as { message?: string };
    if (json?.message) return json.message;
  } catch {
    // no JSON body
  }
  return fallback;
}

function formatDay(day: string): string {
  const date = new Date(`${day}T00:00:00`);
  if (Number.isNaN(date.getTime())) return day;
  return date.toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

function TooltipRow({ color, label, value }: { color: string; label: string; value: number }) {
  return (
    <div className="flex items-center justify-between gap-5">
      <span className="flex items-center gap-1.5 text-[11.5px] text-fg-muted">
        <span className="h-2 w-2 rounded-full" style={{ background: color }} />
        {label}
      </span>
      <span className="text-[11.5px] font-semibold tabular-nums text-foreground">{value}</span>
    </div>
  );
}

function SignupsTooltip({ active, payload, label }: TooltipProps<number, string>) {
  if (!active || !payload || payload.length === 0) return null;
  const confirmed = Number(payload.find((item) => item.dataKey === "confirmed")?.value ?? 0);
  const pending = Number(payload.find((item) => item.dataKey === "pending")?.value ?? 0);
  return (
    <div className="rounded-[10px] border border-border bg-background px-3 py-2 shadow-md">
      <p className="text-[11px] font-medium text-fg-muted">{formatDay(String(label ?? ""))}</p>
      <div className="mt-1.5 space-y-1">
        <TooltipRow color={CONFIRMED_COLOR} label="Verified" value={confirmed} />
        <TooltipRow color={PENDING_COLOR} label="Not verified" value={pending} />
      </div>
      <p className="mt-1.5 border-t border-border pt-1.5 text-[11px] text-fg-muted">
        {confirmed + pending} signups
      </p>
    </div>
  );
}

function LegendDot({ color, label }: { color: string; label: string }) {
  return (
    <span className="flex items-center gap-1.5 text-[11.5px] text-fg-muted">
      <span className="h-2 w-2 rounded-full" style={{ background: color }} />
      {label}
    </span>
  );
}

/** Counts can arrive as strings or be missing entirely, always fall back to 0. */
function count(value: unknown): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

export default function AnalyticsPage() {
  const { activeProjectId, activeProject } = useProject();
  const [, setLocation] = useLocation();
  const gradientId = useId().replace(/[:]/g, "");
  const [range, setRange] = useState<RangeKey>("30d");
  const [waitlistId, setWaitlistId] = useState<string | null>(null);
  const [openFilter, setOpenFilter] = useState<"range" | "waitlist" | null>(null);

  const waitlistsQuery = useQuery<WaitlistOption[]>({
    queryKey: ["/api/waitlists", activeProjectId],
    queryFn: async () => {
      const res = await fetch(`/api/waitlists?projectId=${activeProjectId}`, { credentials: "include" });
      if (!res.ok) throw new Error("Failed to load waitlists");
      return res.json();
    },
    enabled: !!activeProjectId,
    staleTime: 30_000,
  });

  const analyticsQuery = useQuery<AnalyticsResponse>({
    queryKey: ["/api/projects/analytics", activeProjectId, range, waitlistId],
    queryFn: async () => {
      const params = new URLSearchParams();
      if (activeProjectId) params.set("projectId", activeProjectId);
      params.set("range", range);
      if (waitlistId) params.set("waitlistId", waitlistId);
      const res = await fetch(`/api/projects/analytics?${params.toString()}`, { credentials: "include" });
      if (!res.ok) throw new Error(await readErrorMessage(res, "Failed to load metrics"));
      return res.json();
    },
    enabled: !!activeProjectId,
    placeholderData: (previous) => previous,
  });

  const data = analyticsQuery.data;
  const days = data?.range.days ?? 30;
  const subscribers = data?.subscribers;
  const breakdown = data?.breakdown ?? [];

  const waitlistOptions = useMemo(
    () => [
      { value: "all", label: "All waitlists" },
      ...(waitlistsQuery.data ?? []).map((waitlist) => ({ value: waitlist.id, label: waitlist.name })),
    ],
    [waitlistsQuery.data],
  );

  const chartData = useMemo(
    () =>
      (data?.series ?? []).map((point) => {
        const signups = count(point.signups);
        const confirmedToday = count(point.confirmed);
        return {
          day: point.day,
          confirmed: confirmedToday,
          pending: Math.max(signups - confirmedToday, 0),
        };
      }),
    [data?.series],
  );
  const tickInterval = Math.max(0, Math.ceil(chartData.length / 7) - 1);

  const confirmed = count(subscribers?.confirmed);
  const referred = count(subscribers?.referred);
  const newInRange = count(subscribers?.newInRange);
  const pending = count(subscribers?.pending);
  const totalSubscribers = count(subscribers?.total);
  const referralShare = confirmed > 0 ? Math.round((referred / confirmed) * 100) : 0;
  const last7Days = chartData.slice(-7);
  const hasConfirmedSeries = chartData.some((point) => point.confirmed > 0);
  const hasPendingSeries = chartData.some((point) => point.pending > 0);
  const showConfirmedSeries = hasConfirmedSeries || !hasPendingSeries;
  const showPendingSeries = hasPendingSeries || !hasConfirmedSeries;

  const renderContent = () => {
    if (analyticsQuery.isError) {
      return (
        <div className="rounded-[12px] border border-[hsl(var(--surface-hover))] bg-card">
          <EmptyState
            icon={AlertCircle}
            title="Couldn't load metrics"
            description={analyticsQuery.error instanceof Error ? analyticsQuery.error.message : "Something went wrong."}
            actions={
              <Button design="pill-secondary" size="sm" onClick={() => analyticsQuery.refetch()}>
                Try again
              </Button>
            }
          />
        </div>
      );
    }

    if (analyticsQuery.isLoading && !data) {
      return <PageSpinner label="Loading analytics…" />;
    }

    return (
      <div className="space-y-5 pb-8">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <StatCard
            label="Members"
            value={totalSubscribers.toLocaleString()}
            icon={Users}
            tone="success"
            sparkline={last7Days.map((point) => point.confirmed + point.pending)}
          />
          <StatCard
            label="Not verified"
            value={pending.toLocaleString()}
            icon={Clock}
            tone="warning"
            sparkline={last7Days.map((point) => point.pending)}
          />
          <StatCard
            label="Referral share"
            value={`${referralShare}%`}
            icon={Share2}
            tone="info"
          />
        </div>

        <div className="grid grid-cols-1 gap-5 lg:grid-cols-3">
          <MetricCard
            className="lg:col-span-3"
            label="Signups"
            icon={TrendingUp}
            tone="success"
            textPosition="top"
          >
            <div className="flex items-center justify-end gap-3 pb-1">
              {showConfirmedSeries && <LegendDot color={CONFIRMED_COLOR} label="Verified" />}
              {showPendingSeries && <LegendDot color={PENDING_COLOR} label="Not verified" />}
            </div>
            <div className="h-[240px] w-full">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={chartData} margin={{ top: 8, right: 20, bottom: 0, left: 0 }}>
                  <defs>
                    <linearGradient id={`${gradientId}-confirmed`} x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor={CONFIRMED_COLOR} stopOpacity={0.32} />
                      <stop offset="100%" stopColor={CONFIRMED_COLOR} stopOpacity={0.02} />
                    </linearGradient>
                    <linearGradient id={`${gradientId}-pending`} x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor={PENDING_COLOR} stopOpacity={0.3} />
                      <stop offset="100%" stopColor={PENDING_COLOR} stopOpacity={0.02} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid vertical={false} stroke="hsl(var(--border))" strokeDasharray="3 3" />
                  <XAxis
                    dataKey="day"
                    axisLine={false}
                    tickLine={false}
                    tickMargin={8}
                    interval={tickInterval}
                    tick={{ fontSize: 11, fill: "hsl(var(--fg-subtle))" }}
                    tickFormatter={(value) => formatDay(String(value))}
                  />
                  <YAxis
                    allowDecimals={false}
                    axisLine={false}
                    tickLine={false}
                    width={34}
                    tick={{ fontSize: 11, fill: "hsl(var(--fg-subtle))" }}
                  />
                  <Tooltip content={<SignupsTooltip />} cursor={{ stroke: "hsl(var(--border))" }} />
                  {showConfirmedSeries && (
                    <Area
                      type="monotone"
                      dataKey="confirmed"
                      name="Verified"
                      stackId="1"
                      stroke={CONFIRMED_COLOR}
                      strokeWidth={1.5}
                      fill={`url(#${gradientId}-confirmed)`}
                    />
                  )}
                  {showPendingSeries && (
                    <Area
                      type="monotone"
                      dataKey="pending"
                      name="Not verified"
                      stackId="1"
                      stroke={PENDING_COLOR}
                      strokeWidth={1.5}
                      fill={`url(#${gradientId}-pending)`}
                    />
                  )}
                </AreaChart>
              </ResponsiveContainer>
            </div>
          </MetricCard>

        </div>

        <div className="overflow-hidden rounded-[12px] border border-[hsl(var(--card-divider))] bg-[hsl(var(--card-fill))]">
          {breakdown.length === 0 ? (
            <div className="px-5 py-10 text-center text-[12.5px] text-fg-muted">
              No waitlists yet, create one and its numbers will show up here.
            </div>
          ) : (
            <>
              <div className="hidden overflow-x-auto md:block">
                <table className="w-full min-w-[640px] border-collapse">
                  <thead>
                    <tr className="border-b border-[hsl(var(--card-divider))] bg-surface-hover/50 [&>th+th]:border-l [&>th+th]:border-[hsl(var(--card-divider))]">
                      <th className="px-3 py-2 text-left align-middle text-[11.5px] font-medium text-fg-muted">
                        Waitlist
                      </th>
                      <th className="w-[120px] px-3 py-2 text-left align-middle text-[11.5px] font-medium text-fg-muted">
                        Status
                      </th>
                      <th className="w-[100px] px-3 py-2 text-right align-middle text-[11.5px] font-medium text-fg-muted">
                        Verified
                      </th>
                      <th className="w-[110px] px-3 py-2 text-right align-middle text-[11.5px] font-medium text-fg-muted">
                        Not verified
                      </th>
                      <th className="w-[100px] px-3 py-2 text-right align-middle text-[11.5px] font-medium text-fg-muted">
                        New ({days}d)
                      </th>
                      <th className="w-[100px] px-3 py-2 text-right align-middle text-[11.5px] font-medium text-fg-muted">
                        Referrals
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {breakdown.map((row) => (
                      <tr
                        key={row.id}
                        onClick={() => setLocation(`/workspaces/waitlists/${row.id}`)}
                        className="cursor-pointer border-b border-[hsl(var(--card-divider))] transition-colors last:border-b-0 hover:bg-surface-hover/40"
                      >
                        <td className="px-3 py-2 align-middle">
                          <div className="min-w-0">
                            <p className="truncate text-[13px] font-medium leading-tight text-fg-strong">
                              {row.name}
                            </p>
                            <p className="mt-0.5 truncate text-[11.5px] leading-tight text-fg-warm">
                              {row.status === "published" ||
                              row.status === "paused" ||
                              row.status === "closed"
                                ? publicWaitlistPath(row.slug)
                                : "Not published"}
                            </p>
                          </div>
                        </td>
                        <td className="px-3 py-2 align-middle">
                          <WaitlistStatusPill status={row.status} />
                        </td>
                        <td className="px-3 py-2 text-right align-middle text-[12px] tabular-nums text-fg-strong">
                          {count(row.confirmed).toLocaleString()}
                        </td>
                        <td className="px-3 py-2 text-right align-middle text-[12px] tabular-nums text-fg-warm">
                          {count(row.pending).toLocaleString()}
                        </td>
                        <td className="px-3 py-2 text-right align-middle text-[12px] tabular-nums text-fg-strong">
                          {count(row.newInRange).toLocaleString()}
                        </td>
                        <td className="px-3 py-2 text-right align-middle text-[12px] tabular-nums text-fg-warm">
                          {count(row.referred).toLocaleString()}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="divide-y divide-[hsl(var(--card-divider))] md:hidden">
                {breakdown.map((row) => (
                  <div
                    key={row.id}
                    onClick={() => setLocation(`/workspaces/waitlists/${row.id}`)}
                    className="cursor-pointer px-3 py-2.5 transition-colors hover:bg-surface-hover/40"
                  >
                    <div className="min-w-0">
                      <p className="truncate text-[13px] font-medium leading-tight text-fg-strong">
                        {row.name}
                      </p>
                      <p className="mt-0.5 truncate text-[11.5px] leading-tight text-fg-warm">
                        {row.status === "published" ||
                        row.status === "paused" ||
                        row.status === "closed"
                          ? publicWaitlistPath(row.slug)
                          : "Not published"}
                      </p>
                    </div>
                    <div className="my-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-fg-muted">
                      <WaitlistStatusPill status={row.status} />
                      <span>
                        {count(row.confirmed).toLocaleString()} verified ·{" "}
                        {count(row.pending).toLocaleString()} not verified
                      </span>
                      <span>
                        {count(row.newInRange).toLocaleString()} new ({days}d)
                      </span>
                      <span>{count(row.referred).toLocaleString()} referrals</span>
                    </div>
                  </div>
                ))}
              </div>
            </>
          )}
        </div>
      </div>
    );
  };

  return (
    <ReviewPageShell
      title="Metrics"
      description="Signups, referrals, and momentum, across every waitlist."
      maxWidth="max-w-5xl"
      stackActionsOnMobile
      actions={
        <div className="flex flex-wrap items-center gap-2 sm:justify-end">
          <FilterDropdown
            className="w-[140px]"
            value={range}
            options={RANGE_OPTIONS}
            onChange={setRange}
            open={openFilter === "range"}
            onOpenChange={(open) => setOpenFilter(open ? "range" : null)}
          />
          <FilterDropdown
            className="w-[170px]"
            value={waitlistId ?? "all"}
            options={waitlistOptions}
            onChange={(value) => setWaitlistId(value === "all" ? null : value)}
            open={openFilter === "waitlist"}
            onOpenChange={(open) => setOpenFilter(open ? "waitlist" : null)}
          />
        </div>
      }
    >
      {renderContent()}
    </ReviewPageShell>
  );
}