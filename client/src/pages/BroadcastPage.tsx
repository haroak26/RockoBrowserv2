import { useMemo, useState } from "react";
import { useLocation } from "wouter";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ChevronRight,
  CircleAlert,
  Mail,
  MailOpen,
  MousePointerClick,
  Plus,
  Send,
  Users,
} from "lucide-react";
import { PageSpinner } from "@/components/AppSpinner";
import { ReviewPageShell } from "@/components/review/bits";
import { Button } from "@/components/button";
import { EmptyState, StatCard } from "@/components/ds";
import { Segmented } from "@/components/waitlist/editor/controls";
import { useProject } from "@/contexts/project-context";
import { timeAgo } from "@/lib/community-demo";
import { cn } from "@/lib/utils";
import { useBroadcastAudienceCount } from "@/components/broadcast/AudiencePicker";
import { createBroadcast, fetchBroadcasts } from "@/lib/broadcasts-api";
import { useToast } from "@/hooks/use-toast";
import {
  BROADCAST_STATUS_META,
  broadcastAudienceCount,
  broadcastAudienceLabel,
  formatBroadcastDateTime,
  openRate,
  stripHtml,
  type Broadcast,
} from "@/components/broadcast/types";

type BroadcastFilter = "all" | "draft" | "scheduled" | "sent";

function broadcastMeta(broadcast: Broadcast): string {
  if (broadcast.status === "sent") {
    return `Sent ${broadcast.sentAt ? timeAgo(broadcast.sentAt) : "recently"}`;
  }
  if (broadcast.status === "scheduled" && broadcast.scheduledFor) {
    return `Scheduled for ${formatBroadcastDateTime(broadcast.scheduledFor)}`;
  }
  if (broadcast.status === "sending") return "Sending now";
  return `Edited ${timeAgo(broadcast.updatedAt)}`;
}

function BroadcastRow({
  broadcast,
  onOpen,
  allCount,
}: {
  broadcast: Broadcast;
  onOpen: () => void;
  allCount: number | null | undefined;
}) {
  const meta = BROADCAST_STATUS_META[broadcast.status];
  const preview = stripHtml(broadcast.bodyHtml)
    .replace(/\{\{\s*first_name\s*\}\}/g, "Ada")
    .replace(/\{\{\s*workspace_name\s*\}\}/g, "your workspace")
    .replace(/\{\{\s*email\s*\}\}/g, "ada@example.com")
    .slice(0, 118);
  const audience = broadcastAudienceLabel(broadcast.audience);
  const audienceCount = broadcastAudienceCount(broadcast.audience, allCount);
  const shownCount =
    broadcast.status === "sent" ? broadcast.stats?.recipients ?? 0 : audienceCount;
  const opens = openRate(broadcast.stats);
  const clicks =
    broadcast.stats && broadcast.stats.recipients > 0
      ? (broadcast.stats.clicks / broadcast.stats.recipients) * 100
      : null;

  return (
    <button
      type="button"
      onClick={onOpen}
      className="group flex w-full items-center gap-4 px-4 py-4 text-left transition-colors hover:bg-surface-hover/40"
    >
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <p className="min-w-0 truncate text-[14px] font-medium leading-tight text-fg-strong">
            {broadcast.subject.trim() || "Untitled broadcast"}
          </p>
          <span className="inline-flex h-[22px] shrink-0 items-center gap-1.5 rounded-[6px] bg-surface-hover px-2 text-[10.5px] font-medium leading-none text-fg-muted">
            <span aria-hidden="true" className={cn("h-1.5 w-1.5 rounded-full", meta.dot)} />
            {meta.label}
          </span>
        </div>
        <p className="mt-1 truncate text-[12px] leading-snug text-fg-warm">
          {broadcast.headline.trim() || preview || "No content yet."}
        </p>
        <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11.5px] leading-none text-fg-muted">
          <span className="flex items-center gap-1.5">
            <Users size={11} strokeWidth={2} />
            {audience}
            {shownCount > 0 && (
              <span className="text-fg-faint">· {shownCount.toLocaleString()}</span>
            )}
          </span>
          <span aria-hidden="true" className="h-3 w-px bg-[hsl(var(--fg-faint))] opacity-40" />
          <span className="text-fg-faint">{broadcastMeta(broadcast)}</span>
        </div>
      </div>

      {broadcast.status === "sent" && broadcast.stats && (
        <div className="hidden shrink-0 items-center gap-6 self-center border-l border-[hsl(var(--card-divider))] pl-6 sm:flex">
          <div>
            <p className="text-[11px] text-fg-muted">Opened</p>
            <p className="mt-0.5 text-[14px] font-semibold leading-none tabular-nums text-fg-strong">
              {opens === null ? "—" : `${opens.toFixed(1)}%`}
            </p>
          </div>
          <div>
            <p className="text-[11px] text-fg-muted">Clicked</p>
            <p className="mt-0.5 text-[14px] font-semibold leading-none tabular-nums text-fg-strong">
              {clicks === null ? "—" : `${clicks.toFixed(1)}%`}
            </p>
          </div>
        </div>
      )}

      <ChevronRight
        size={15}
        strokeWidth={1.8}
        className="shrink-0 text-fg-faint transition-transform duration-150 group-hover:translate-x-0.5 group-hover:text-fg-muted"
      />
    </button>
  );
}

function FilterBar({
  filter,
  onChange,
  counts,
}: {
  filter: BroadcastFilter;
  onChange: (filter: BroadcastFilter) => void;
  counts: Record<BroadcastFilter, number>;
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <Segmented
        className="bg-[hsl(var(--stone))]"
        options={[
          { value: "all", label: `All ${counts.all}` },
          { value: "draft", label: `Drafts ${counts.draft}` },
          { value: "scheduled", label: `Scheduled ${counts.scheduled}` },
          { value: "sent", label: `Sent ${counts.sent}` },
        ]}
        value={filter}
        onChange={(value) => onChange(value as BroadcastFilter)}
      />
      <p className="text-[11.5px] text-fg-faint">Newest first</p>
    </div>
  );
}

export default function BroadcastPage() {
  const { activeProjectId, isLoading: projectLoading } = useProject();
  const [, navigate] = useLocation();
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const [filter, setFilter] = useState<BroadcastFilter>("all");
  const audienceQuery = useBroadcastAudienceCount(activeProjectId);
  const queryKey = ["broadcasts", activeProjectId];

  const broadcastsQuery = useQuery({
    queryKey,
    enabled: !!activeProjectId,
    staleTime: 0,
    queryFn: () => fetchBroadcasts(activeProjectId as string),
    refetchInterval: (query) => {
      const data = query.state.data as Broadcast[] | undefined;
      return data?.some((row) => row.status === "sending") ? 3000 : false;
    },
  });

  const createMutation = useMutation({
    mutationFn: () => createBroadcast(activeProjectId as string),
    onSuccess: (broadcast) => {
      void queryClient.invalidateQueries({ queryKey });
      navigate(`/workspaces/broadcast/${broadcast.id}`);
    },
    onError: (error) => {
      toast({
        title: "Could not create broadcast",
        description: error instanceof Error ? error.message : undefined,
        variant: "destructive",
      });
    },
  });

  const rows = useMemo(() => {
    const data = broadcastsQuery.data ?? [];
    return [...data].sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
  }, [broadcastsQuery.data]);

  const counts = useMemo<Record<BroadcastFilter, number>>(
    () => ({
      all: rows.length,
      draft: rows.filter((row) => row.status === "draft").length,
      scheduled: rows.filter((row) => row.status === "scheduled").length,
      sent: rows.filter((row) => row.status === "sent").length,
    }),
    [rows],
  );

  const filtered = filter === "all" ? rows : rows.filter((row) => row.status === filter);

  const summary = useMemo(() => {
    const sent = rows.filter((row) => row.status === "sent" && row.stats);
    const emails = sent.reduce((total, row) => total + (row.stats?.recipients ?? 0), 0);
    const openRates = sent
      .map((row) => openRate(row.stats))
      .filter((value): value is number => value !== null);
    return {
      emails,
      averageOpen:
        openRates.length > 0
          ? openRates.reduce((total, value) => total + value, 0) / openRates.length
          : null,
    };
  }, [rows]);

  const startBroadcast = () => {
    if (!activeProjectId || createMutation.isPending) return;
    createMutation.mutate();
  };

  const loading = projectLoading || (!!activeProjectId && broadcastsQuery.isLoading);

  return (
    <ReviewPageShell
      title="Broadcast"
      description="Send a one-off email to everyone, a group, or a few people you choose."
      maxWidth="max-w-5xl"
      stackActionsOnMobile
      actions={
        <Button
          design="pill"
          size="xs"
          icon={Plus}
          onClick={startBroadcast}
          disabled={!activeProjectId}
          isLoading={createMutation.isPending}
        >
          New broadcast
        </Button>
      }
    >
      {loading ? (
        <PageSpinner label="Loading broadcasts…" />
      ) : !activeProjectId ? (
        <EmptyState
          icon={Mail}
          title="Select a workspace"
          description="Broadcasts belong to a workspace. Choose one from the sidebar to continue."
        />
      ) : broadcastsQuery.isError ? (
        <EmptyState
          icon={CircleAlert}
          title="Couldn't load broadcasts"
          description={
            broadcastsQuery.error instanceof Error
              ? broadcastsQuery.error.message
              : "Something went wrong while loading this workspace's broadcasts."
          }
          actions={
            <Button
              design="pill-secondary"
              size="sm"
              onClick={() => void broadcastsQuery.refetch()}
            >
              Try again
            </Button>
          }
        />
      ) : (
        <div className="space-y-5 pb-8">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <StatCard
              label="Verified members"
              value={
                audienceQuery.isLoading
                  ? "…"
                  : audienceQuery.data === undefined
                    ? "—"
                    : audienceQuery.data.toLocaleString()
              }
              icon={Users}
              tone="success"
            />
            <StatCard
              label="Emails sent"
              value={summary.emails.toLocaleString()}
              icon={Send}
              tone="brand"
            />
            <StatCard
              label="Avg. open rate"
              value={
                summary.averageOpen === null ? "—" : `${summary.averageOpen.toFixed(1)}%`
              }
              icon={MailOpen}
              tone="info"
            />
          </div>

          <FilterBar filter={filter} onChange={setFilter} counts={counts} />

          {rows.length === 0 ? (
            <div className="rounded-[12px] border border-[hsl(var(--card-divider))] bg-[hsl(var(--card-fill))]">
              <EmptyState
                icon={MailOpen}
                title="No broadcasts yet"
                description="Write your first update, choose who should get it, and preview the email before anything sends."
                actions={
                  <Button
                    design="pill"
                    size="sm"
                    icon={Plus}
                    onClick={startBroadcast}
                    isLoading={createMutation.isPending}
                  >
                    New broadcast
                  </Button>
                }
              />
            </div>
          ) : filtered.length === 0 ? (
            <div className="rounded-[12px] border border-[hsl(var(--card-divider))] bg-[hsl(var(--card-fill))]">
              <EmptyState
                icon={MousePointerClick}
                title={`No ${filter === "all" ? "" : filter} broadcasts`}
                description="Nothing in this view yet. Switch filters or start a new broadcast."
                actions={
                  <Button
                    design="pill"
                    size="sm"
                    icon={Plus}
                    onClick={startBroadcast}
                    isLoading={createMutation.isPending}
                  >
                    New broadcast
                  </Button>
                }
              />
            </div>
          ) : (
            <div className="divide-y divide-[hsl(var(--card-divider))] border-y border-[hsl(var(--card-divider))]">
              {filtered.map((broadcast) => (
                <BroadcastRow
                  key={broadcast.id}
                  broadcast={broadcast}
                  allCount={audienceQuery.data}
                  onOpen={() =>
                    navigate(`/workspaces/broadcast/${broadcast.id}`)
                  }
                />
              ))}
            </div>
          )}
        </div>
      )}
    </ReviewPageShell>
  );
}
