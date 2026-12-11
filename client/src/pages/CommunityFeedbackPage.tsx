import { useState } from "react";
import { useLocation, useSearchParams } from "wouter";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CircleAlert, Plus, Trash2 } from "lucide-react";
import { ArrowUpBigIcon, Message01Icon, UserIcon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { ReviewPageShell } from "@/components/review/bits";
import { Button } from "@/components/button";
import { EmptyState } from "@/components/ds";
import { KanbanSkeleton } from "@/components/PageSkeleton";
import { InsightsDialog } from "@/components/community/InsightsDialog";
import { Kanban } from "@/components/kanban";
import { OptionDropdown } from "@/components/waitlist/editor/OptionDropdown";
import { useToast } from "@/hooks/use-toast";
import { useProject } from "@/contexts/project-context";
import { workspaceSiteCommunityUrl } from "@shared/public-urls";
import { cn } from "@/lib/utils";
import {
  deleteCommunityFeedback,
  fetchCommunityFeedback,
  fetchMyCommunity,
  type CommunityFeedbackItem,
  type CommunityFeedbackKind,
} from "@/lib/community-api";
import {
  FEEDBACK_STATUSES,
  FEEDBACK_STATUS_META,
  softChipStyle,
  type FeedbackStatus,
} from "@/lib/community-insights-store";

const KIND_META: Record<CommunityFeedbackKind, { label: string; color: string }> = {
  feedback: { label: "Feedback", color: "#71717a" },
  bug: { label: "Bug", color: "#dc2626" },
  feature_request: { label: "Feature request", color: "#2563eb" },
};

const KIND_OPTIONS: { value: CommunityFeedbackKind; label: string }[] = [
  { value: "feedback", label: "Feedback" },
  { value: "bug", label: "Bug" },
  { value: "feature_request", label: "Feature request" },
];

type KindFilter = "all" | CommunityFeedbackKind;

const FILTER_OPTIONS: { value: KindFilter; label: string }[] = [
  { value: "all", label: "All" },
  ...KIND_OPTIONS,
];

/** Meta lookup that tolerates unexpected kinds coming from cached data. */
function kindMeta(kind: CommunityFeedbackKind) {
  return KIND_META[kind] ?? KIND_META.feedback;
}

function KindChip({ kind, onClick }: { kind: CommunityFeedbackKind; onClick?: () => void }) {
  const meta = kindMeta(kind);
  const className =
    "inline-flex h-6 shrink-0 items-center rounded-full px-2 text-[10.5px] font-semibold transition-[filter] " +
    (onClick
      ? "cursor-pointer hover:brightness-95 active:brightness-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40"
      : "");
  if (onClick) {
    return (
      <button
        type="button"
        onClick={onClick}
        title={`Show ${meta.label} only`}
        aria-label={`Filter by ${meta.label}`}
        className={className}
        style={softChipStyle(meta.color)}
      >
        {meta.label}
      </button>
    );
  }
  return (
    <span className={className} style={softChipStyle(meta.color)}>
      {meta.label}
    </span>
  );
}

function VotePill({
  votes,
  comments,
  onOpen,
}: {
  votes: number;
  comments: number;
  onOpen?: () => void;
}) {
  const content = (
    <>
      <span className="flex items-center gap-1 pl-2 pr-1.5">
        <HugeiconsIcon icon={ArrowUpBigIcon} size={12} strokeWidth={2} />
        {votes}
      </span>
      <span aria-hidden className="w-px bg-border" />
      <span className="flex items-center gap-1 pl-1.5 pr-2">
        <HugeiconsIcon icon={Message01Icon} size={12} strokeWidth={2} />
        {comments}
      </span>
    </>
  );
  const className =
    "flex h-6 items-stretch overflow-hidden rounded-[4px] border border-border bg-background text-[11.5px] font-semibold tabular-nums text-fg-muted";
  if (onOpen) {
    return (
      <button
        type="button"
        onClick={onOpen}
        title="View the original post"
        aria-label="View the original post"
        className={cn(
          className,
          "cursor-pointer transition-colors hover:bg-surface-hover hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40",
        )}
      >
        {content}
      </button>
    );
  }
  return <span className={className}>{content}</span>;
}

/** The source post author's picture, falls back to a neutral avatar mark. */
function AuthorAvatar({
  item,
  onClick,
}: {
  item: CommunityFeedbackItem;
  onClick?: () => void;
}) {
  const content = item.authorAvatarUrl ? (
    <img
      src={item.authorAvatarUrl}
      alt=""
      loading="lazy"
      className="h-full w-full object-cover"
    />
  ) : (
    <HugeiconsIcon icon={UserIcon} size={13} strokeWidth={2} />
  );
  const className =
    "flex h-6 w-6 shrink-0 items-center justify-center overflow-hidden rounded-full bg-surface-hover text-fg-faint";
  if (onClick) {
    return (
      <button
        type="button"
        onClick={onClick}
        title="View member"
        aria-label={`View ${item.authorName || "author"}'s member details`}
        className={cn(
          className,
          "cursor-pointer transition-opacity hover:opacity-85 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40",
        )}
      >
        {content}
      </button>
    );
  }
  return <span className={className}>{content}</span>;
}

/** Hairline row for the per-status pages, one list, not a card per entry. */
function FeedbackRow({
  item,
  onOpen,
  onKindClick,
  onOpenSource,
  onOpenSubscriber,
}: {
  item: CommunityFeedbackItem;
  onOpen: () => void;
  onKindClick?: () => void;
  onOpenSource?: () => void;
  onOpenSubscriber?: () => void;
}) {
  return (
    <div className="flex items-center gap-3 px-3.5 py-3 transition-colors hover:bg-surface-hover/50">
      <button type="button" onClick={onOpen} className="min-w-0 flex-1 text-left">
        <span className="block truncate text-[13.5px] font-medium leading-snug text-foreground">
          {item.title}
        </span>
        {item.body && (
          <span className="mt-0.5 line-clamp-2 block text-[12.5px] font-[450] leading-[1.6] text-fg-muted">
            {item.body}
          </span>
        )}
      </button>
      <span className="flex shrink-0 items-center gap-2.5">
        <KindChip kind={item.kind} onClick={onKindClick} />
        <VotePill votes={item.votes} comments={item.comments} onOpen={onOpenSource} />
        <span aria-hidden className="h-6 w-px bg-[hsl(var(--card-divider))]" />
        <AuthorAvatar item={item} onClick={onOpenSubscriber} />
      </span>
    </div>
  );
}

export default function CommunityFeedbackPage() {
  const { activeProjectId, activeProject } = useProject();
  const [, setLocation] = useLocation();
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const [filter, setFilter] = useState<KindFilter>("all");
  const [detailId, setDetailId] = useState<string | null>(null);
  const [searchParams] = useSearchParams();
  const statusParam = searchParams.get("status");
  const statusFilter = (FEEDBACK_STATUSES as readonly string[]).includes(statusParam ?? "")
    ? (statusParam as FeedbackStatus)
    : null;

  const feedbackKey = ["community-feedback", activeProjectId];
  const {
    data: items = [],
    isLoading,
    isError,
    refetch,
  } = useQuery({
    queryKey: feedbackKey,
    enabled: !!activeProjectId,
    queryFn: () => fetchCommunityFeedback(activeProjectId as string),
    // Auto-tagged items appear asynchronously after a member posts, so always
    // refetch when the board is opened instead of serving a stale cache.
    staleTime: 0,
  });

  const communityQuery = useQuery({
    queryKey: ["my-community", activeProjectId],
    enabled: !!activeProjectId,
    queryFn: () => fetchMyCommunity(activeProjectId as string),
    staleTime: 60_000,
  });
  const communitySlug = communityQuery.data?.slug ?? null;

  const invalidate = () => queryClient.invalidateQueries({ queryKey: feedbackKey });

  const emptyProject = () => {
    toast({
      title: "Select a workspace first",
      description: "Feedback is stored inside your workspace's community.",
      variant: "destructive",
    });
  };

  const removeMutation = useMutation({
    mutationFn: async (id: string) => {
      if (!activeProjectId) throw new Error("Select a workspace first");
      await deleteCommunityFeedback(activeProjectId, id);
    },
    onSuccess: invalidate,
    onError: (err) =>
      toast({
        title: "Could not delete the item",
        description: err instanceof Error ? err.message : undefined,
        variant: "destructive",
      }),
  });

  const openNew = (status: FeedbackStatus = "pending") => {
    if (!activeProjectId) {
      emptyProject();
      return;
    }
    const params = new URLSearchParams({ status });
    if (filter !== "all") params.set("kind", filter);
    setLocation(`/boards/feedback/new?${params.toString()}`);
  };

  const openEdit = (item: CommunityFeedbackItem) => {
    setDetailId(null);
    setLocation(`/boards/feedback/${item.id}`);
  };

  /** Open the community feed post an auto item came from. */
  const openSourcePost = (item: CommunityFeedbackItem) => {
    if (!item.sourcePostId || !communitySlug) return;
    setLocation(
      `${workspaceSiteCommunityUrl(activeProject?.slug ?? "", communitySlug)}?post=${encodeURIComponent(item.sourcePostId)}`,
    );
  };

  /** Open the subscriber behind the source post's author, when one exists. */
  const openSubscriber = (item: CommunityFeedbackItem) => {
    if (!item.sourceWaitlistId || !item.sourceSubscriberId) return;
    setLocation(
      `/workspaces/members?waitlist=${encodeURIComponent(item.sourceWaitlistId)}&subscriber=${encodeURIComponent(item.sourceSubscriberId)}`,
    );
  };
  const canOpenSubscriber = (item: CommunityFeedbackItem) =>
    Boolean(item.sourceWaitlistId && item.sourceSubscriberId);

  const sorted = [...items].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const filtered = filter === "all" ? sorted : sorted.filter((item) => item.kind === filter);
  const detail = detailId ? items.find((item) => item.id === detailId) ?? null : null;

  return (
    <ReviewPageShell
      title={statusFilter ? FEEDBACK_STATUS_META[statusFilter].label : "Feedback"}
      description={
        statusFilter
          ? FEEDBACK_STATUS_META[statusFilter].description
          : "Bugs, feature requests and ideas from your members, tagged by Arc Triage and sorted across the board."
      }
      maxWidth="max-w-6xl"
      stackActionsOnMobile
      actions={
        <div className="flex items-center gap-2">
          <Button
            design="pill"
            size="xs"
            icon={Plus}
            onClick={() => openNew(statusFilter ?? "pending")}
          >
            New
          </Button>
          <OptionDropdown
            value={filter}
            options={FILTER_OPTIONS}
            onChange={setFilter}
            aria-label="Filter feedback by kind"
            className="w-[170px]"
            triggerClassName="max-md:h-[32px] h-[28px] px-3"
          />
        </div>
      }
    >
      {isLoading ? (
        <KanbanSkeleton />
      ) : isError ? (
        <EmptyState
          icon={CircleAlert}
          title="Couldn't load feedback"
          description="Something went wrong while fetching this workspace's feedback board."
          actions={
            <Button design="pill-secondary" size="sm" onClick={() => void refetch()}>
              Try again
            </Button>
          }
        />
      ) : statusFilter ? (
        <div className="pb-8">
          <div className="overflow-hidden rounded-[12px] border border-[hsl(var(--card-divider))] bg-[hsl(var(--card-fill))]">
            {filtered.length === 0 ? (
              <button
                type="button"
                onClick={() => openNew(statusFilter)}
                className="grid min-h-[112px] w-full place-items-center px-3 text-center transition-colors hover:bg-surface-hover/50"
              >
                <span className="text-[12px] font-medium text-fg-faint">Nothing here yet</span>
              </button>
            ) : (
              <div className="divide-y divide-[hsl(var(--card-divider))]">
                {filtered.map((item) => (
                  <FeedbackRow
                    key={item.id}
                    item={item}
                    onOpen={() => setDetailId(item.id)}
                    onKindClick={() => setFilter(item.kind)}
                    onOpenSource={item.sourcePostId ? () => openSourcePost(item) : undefined}
                    onOpenSubscriber={
                      canOpenSubscriber(item) ? () => openSubscriber(item) : undefined
                    }
                  />
                ))}
              </div>
            )}
          </div>
        </div>
      ) : (
        <Kanban
          className="w-full items-start gap-8 overflow-x-auto pb-8"
          columns={FEEDBACK_STATUSES.map((status: FeedbackStatus) => {
            const meta = FEEDBACK_STATUS_META[status];
            return {
              id: status,
              label: meta.label,
              description: meta.description,
              items: filtered.filter((item) => item.status === status),
              empty: (
                <button
                  type="button"
                  onClick={() => openNew(status)}
                  className="grid min-h-[112px] w-full place-items-center rounded-[12px] border border-[hsl(var(--card-divider))] bg-[hsl(var(--card-fill))] px-3 text-center transition-colors hover:border-[hsl(var(--border-strong))]"
                >
                  <span className="text-[12px] font-medium text-fg-faint">Nothing here yet</span>
                </button>
              ),
            };
          })}
          renderItem={(item) => (
            <div className="flex flex-1 flex-col">
              <button
                type="button"
                onClick={() => setDetailId(item.id)}
                className="flex w-full flex-1 flex-col items-stretch text-left"
              >
                <p className="text-[13px] font-medium leading-snug text-foreground">
                  {item.title}
                </p>
                {item.body && (
                  <p className="mt-1 line-clamp-3 text-[12px] font-[450] leading-[1.6] text-fg-muted">
                    {item.body}
                  </p>
                )}
              </button>
              <div className="-mx-3 -mb-3 mt-2.5 flex items-center justify-between gap-2 rounded-b-[11px] border-t border-[hsl(var(--card-divider))] bg-surface-hover/40 px-3 py-1.5">
                <KindChip kind={item.kind} onClick={() => setFilter(item.kind)} />
                <VotePill
                  votes={item.votes}
                  comments={item.comments}
                  onOpen={item.sourcePostId ? () => openSourcePost(item) : undefined}
                />
              </div>
            </div>
          )}
        />
      )}

      {/* Feedback details, the auto-created summary and its source post. */}
      <InsightsDialog
        open={!!detail}
        onClose={() => setDetailId(null)}
        title={detail?.title ?? ""}
        description={detail ? `${kindMeta(detail.kind).label} · ${(FEEDBACK_STATUS_META[detail.status] ?? FEEDBACK_STATUS_META.pending).label}` : undefined}
        footer={
          <>
            {detail && (
              <Button
                design="pill-destructive"
                size="sm"
                icon={Trash2}
                className="mr-auto"
                disabled={removeMutation.isPending}
                onClick={() => {
                  removeMutation.mutate(detail.id);
                  setDetailId(null);
                }}
              >
                Delete
              </Button>
            )}
            <Button design="pill-ghost" size="sm" onClick={() => setDetailId(null)}>
              Close
            </Button>
            {detail && (
              <Button design="pill-secondary" size="sm" onClick={() => openEdit(detail)}>
                Edit
              </Button>
            )}
          </>
        }
      >
        {detail && (
          <div className="space-y-3.5">
            {detail.body && (
              <p className="whitespace-pre-wrap text-[13px] leading-[1.7] text-foreground">
                {detail.body}
              </p>
            )}
            <div className="flex items-center gap-2">
              <AuthorAvatar item={detail} />
              <KindChip kind={detail.kind} />
            </div>
            {detail.sourcePostId && (
              <button
                type="button"
                onClick={() => openSourcePost(detail)}
                disabled={!communitySlug}
                className="block w-full rounded-[10px] border border-[hsl(var(--card-divider))] bg-[hsl(var(--card-fill))] px-3 py-2.5 text-left transition-colors hover:border-[hsl(var(--border-strong))] disabled:cursor-default disabled:opacity-60"
              >
                <span className="block text-[11px] font-medium text-fg-faint">Original post</span>
                <span className="mt-0.5 block truncate text-[12.5px] font-medium text-foreground">
                  {detail.sourcePostTitle || "View the original post"}
                </span>
              </button>
            )}
          </div>
        )}
      </InsightsDialog>
    </ReviewPageShell>
  );
}
