import { useState } from "react";
import { Link } from "wouter";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CircleAlert, Globe, ListChecks, Trash2 } from "lucide-react";
import { ReviewPageShell } from "@/components/review/bits";
import { Button } from "@/components/button";
import { ListSkeleton } from "@/components/ds";
import { DelayedFallback } from "@/components/DelayedFallback";
import { EmptyState, ModalCard } from "@/components/ds";
import { CreateWaitlistPopup } from "@/components/CreateWaitlistPopup";
import { useProject } from "@/contexts/project-context";
import { useToast } from "@/hooks/use-toast";
import { defaultAvatarUrl } from "@shared/avatar";
import { ARC_NAME } from "@shared/arc";
import { cn } from "@/lib/utils";
import { publicWaitlistPath, workspaceSiteWaitlistUrl } from "@shared/public-urls";
import { FEATURE_FLAGS, useFeatureFlag } from "@/lib/feature-flags";

type WaitlistRow = {
  id: string;
  name: string;
  slug: string;
  template: string;
  subheadline: string;
  status: string;
  publishedAt: string | null;
  createdAt: string;
  updatedAt: string;
  subscriberCount: number;
  pendingCount: number;
};

const TEMPLATE_LABELS: Record<string, string> = {
  round: "Classic",
  launch: "Split",
  custom: "Custom",
};

const STATUS_META: Record<string, { label: string; chip: string; dot: string }> = {
  published: { label: "Live", chip: "bg-success text-white", dot: "bg-white" },
  paused: { label: "Paused", chip: "bg-[#1c1c1c] text-white", dot: "bg-white" },
  closed: { label: "Closed", chip: "bg-danger text-white", dot: "bg-white" },
  draft: { label: "Draft", chip: "bg-surface-hover text-fg-muted", dot: "bg-fg-muted" },
};

function WaitlistStatusTag({ status }: { status: string }) {
  const meta = STATUS_META[status] ?? STATUS_META.draft;
  return (
    <span
      className={`inline-flex h-[22px] shrink-0 items-center gap-1.5 rounded-[6px] px-2 text-[10.5px] font-semibold leading-none ${meta.chip}`}
    >
      <span aria-hidden="true" className={`h-1.5 w-1.5 rounded-full ${meta.dot}`} />
      {meta.label}
    </span>
  );
}

function WaitlistCard({
  waitlist,
  workspaceSlug,
  onDelete,
  onTogglePublish,
  toggling,
}: {
  waitlist: WaitlistRow;
  workspaceSlug?: string | null;
  onDelete: () => void;
  onTogglePublish: () => void;
  toggling: boolean;
}) {
  const canPublishWaitlist = useFeatureFlag(FEATURE_FLAGS.publishWaitlist);
  const canDeleteWaitlist = useFeatureFlag(FEATURE_FLAGS.deleteWaitlist);
  const pageVisible = waitlist.status !== "draft";
  const publicUrl = workspaceSlug
    ? workspaceSiteWaitlistUrl(workspaceSlug, waitlist.slug)
    : publicWaitlistPath(waitlist.slug);
  const statusLabel = (STATUS_META[waitlist.status] ?? STATUS_META.draft).label;
  const templateLabel = TEMPLATE_LABELS[waitlist.template] ?? "Classic";

  return (
    <article className="group relative flex flex-col overflow-hidden rounded-[16px] border border-border bg-card">
      <div className="flex flex-1 flex-col p-3.5">
        <div className="flex items-start gap-2.5">
          <img
            src={defaultAvatarUrl(waitlist.slug || waitlist.name)}
            alt=""
            className="h-10 w-10 shrink-0 rounded-[6px] object-cover"
          />
          <div className="min-w-0 flex-1">
            <Link href={`/workspaces/waitlists/${waitlist.id}`} className="block">
              <h3 className="line-clamp-2 text-[14.5px] font-semibold leading-5 tracking-[-0.01em] after:absolute after:inset-0 group-hover:text-brand">
                {waitlist.name}
              </h3>
              <p className="mt-0.5 flex min-w-0 items-center gap-1.5 text-[12px] text-fg-soft">
                <span className="shrink-0">{statusLabel}</span>
                <span aria-hidden="true" className="h-2.5 w-px shrink-0 bg-current" />
                <span className="truncate">{templateLabel}</span>
              </p>
            </Link>
          </div>
          <div className="relative z-10 -mr-1 -mt-1 flex shrink-0 items-center gap-0.5">
            {canPublishWaitlist && (
              <button
                type="button"
                onClick={onTogglePublish}
                disabled={waitlist.status === "closed" || toggling}
                aria-label={
                  waitlist.status === "published"
                    ? `Unpublish ${waitlist.name}`
                    : `Publish ${waitlist.name}`
                }
                title={
                  waitlist.status === "closed"
                    ? "Closed waitlists cannot be republished"
                    : waitlist.status === "published"
                      ? "Unpublish"
                      : "Publish"
                }
                className={cn(
                  "grid h-7 w-7 cursor-pointer place-items-center rounded-[8px] transition-colors disabled:pointer-events-none disabled:opacity-40",
                  waitlist.status === "published"
                    ? "text-brand hover:bg-brand/10 hover:text-brand"
                    : "text-fg-muted hover:bg-surface-hover hover:text-foreground",
                )}
              >
                <Globe className="h-3.5 w-3.5" />
              </button>
            )}
            {canDeleteWaitlist && (
              <button
                type="button"
                onClick={onDelete}
                aria-label={`Delete ${waitlist.name}`}
                title="Delete waitlist"
                className="grid h-7 w-7 cursor-pointer place-items-center rounded-[8px] text-fg-muted transition-colors hover:bg-danger/10 hover:text-danger"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        </div>

        <p className="mt-2.5 line-clamp-2 text-[12.5px] leading-[1.55] text-fg-soft">
          {waitlist.subheadline}
        </p>

        {pageVisible ? (
          <a
            href={publicUrl}
            target="_blank"
            rel="noreferrer"
            className="relative z-10 mt-auto flex items-center pt-3 text-[11.5px] text-fg-faint no-underline transition-colors hover:text-foreground"
          >
            <span className="truncate">{publicWaitlistPath(waitlist.slug)}</span>
          </a>
        ) : (
          <p className="mt-auto flex items-center pt-3 text-[11.5px] text-fg-faint">
            <span className="truncate">Not published yet</span>
          </p>
        )}
      </div>

      <div className="flex items-center justify-between gap-3 border-t border-border py-2.5 pl-3.5 pr-2.5">
        <span className="truncate text-[12.5px] font-medium tabular-nums text-foreground">
          {waitlist.subscriberCount.toLocaleString()} members
        </span>
        <WaitlistStatusTag status={waitlist.status} />
      </div>
    </article>
  );
}

export default function WaitlistsPage() {
  const { activeProjectId, activeProject } = useProject();
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const [createOpen, setCreateOpen] = useState(false);
  const canCreateWaitlist = useFeatureFlag(FEATURE_FLAGS.createWaitlist);
  const [deleteTarget, setDeleteTarget] = useState<WaitlistRow | null>(null);
  const [deleting, setDeleting] = useState(false);

  const { data, isLoading, isError, refetch } = useQuery<WaitlistRow[]>({
    queryKey: [`/api/waitlists?projectId=${activeProjectId}`],
    queryFn: async () => {
      const res = await fetch(`/api/waitlists?projectId=${activeProjectId}`, { credentials: "include" });
      if (!res.ok) throw new Error("Failed to load waitlists");
      return res.json();
    },
    enabled: !!activeProjectId,
  });

  const waitlists = data ?? [];
  const activeWaitlists = waitlists.filter((waitlist) => waitlist.status !== "closed");
  const closedWaitlists = waitlists.filter((waitlist) => waitlist.status === "closed");

  const removeWaitlist = async () => {
    if (!deleteTarget || deleting) return;
    setDeleting(true);
    const queryKey = [`/api/waitlists?projectId=${activeProjectId}`];
    const previous = queryClient.getQueryData<WaitlistRow[]>(queryKey);
    // Remove the card immediately; restore it only if the server rejects.
    queryClient.setQueryData<WaitlistRow[]>(queryKey, (current) =>
      current?.filter((row) => row.id !== deleteTarget.id),
    );
    try {
      const res = await fetch(`/api/waitlists/${deleteTarget.id}`, {
        method: "DELETE",
        credentials: "include",
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.message ?? "Failed to delete waitlist");
      setDeleteTarget(null);
      await Promise.all([
        queryClient.invalidateQueries({
          queryKey,
        }),
        queryClient.invalidateQueries({ queryKey: ["/api/waitlists", activeProjectId] }),
        queryClient.invalidateQueries({
          queryKey: ["/api/projects/waitlist-stats", activeProjectId],
        }),
        queryClient.invalidateQueries({ queryKey: ["/api/projects/analytics"] }),
        queryClient.invalidateQueries({ queryKey: ["widget", "mine", activeProjectId] }),
      ]);
      toast({ title: "Waitlist deleted", variant: "success" });
    } catch (err) {
      if (previous) queryClient.setQueryData(queryKey, previous);
      toast({
        title: "Could not delete waitlist",
        description: err instanceof Error ? err.message : undefined,
        variant: "destructive",
      });
    } finally {
      setDeleting(false);
    }
  };

  const togglePublish = useMutation({
    mutationFn: async (waitlist: WaitlistRow) => {
      const nextStatus = waitlist.status === "published" ? "draft" : "published";
      const res = await fetch(`/api/waitlists/${waitlist.id}/status`, {
        method: "PATCH",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: nextStatus }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.message ?? "Failed to update waitlist");
      return { id: waitlist.id, status: String(body.status ?? nextStatus) };
    },
    onMutate: async (waitlist) => {
      const key = [`/api/waitlists?projectId=${activeProjectId}`];
      const previous = queryClient.getQueryData<WaitlistRow[]>(key);
      queryClient.setQueryData<WaitlistRow[]>(key, (current) =>
        current?.map((row) =>
          row.id === waitlist.id
            ? { ...row, status: waitlist.status === "published" ? "draft" : "published" }
            : row,
        ),
      );
      return { previous };
    },
    onError: (err, _waitlist, context) => {
      if (context?.previous) {
        queryClient.setQueryData([`/api/waitlists?projectId=${activeProjectId}`], context.previous);
      }
      toast({
        title: "Could not update the waitlist",
        description: err instanceof Error ? err.message : undefined,
        variant: "destructive",
      });
    },
    onSuccess: (result) => {
      queryClient.setQueryData<WaitlistRow[]>(
        [`/api/waitlists?projectId=${activeProjectId}`],
        (current) => current?.map((row) => (row.id === result.id ? { ...row, status: result.status } : row)),
      );
      void Promise.all([
        queryClient.invalidateQueries({ queryKey: [`/api/waitlists?projectId=${activeProjectId}`] }),
        queryClient.invalidateQueries({ queryKey: ["/api/waitlists", activeProjectId] }),
        queryClient.invalidateQueries({ queryKey: ["/api/projects/waitlist-stats", activeProjectId] }),
        queryClient.invalidateQueries({ queryKey: ["widget", "mine", activeProjectId] }),
      ]);
    },
  });

  return (
    <ReviewPageShell
      title="Waitlists"
      description="Create a signup page, share one link, and let referrals do the rest."
      maxWidth="max-w-4xl"
      actions={
        canCreateWaitlist ? (
          <Button
            design="pill-secondary"
            size="xs"
            className="rounded-full"
            onClick={() => setCreateOpen(true)}
          >
            Create Waitlist
          </Button>
        ) : undefined
      }
    >
      <div className="pb-8">
        {isLoading ? (
          <DelayedFallback>
            <ListSkeleton rows={3} />
          </DelayedFallback>
        ) : isError ? (
          <EmptyState
            icon={CircleAlert}
            title="Couldn't load your waitlists"
            description="Something went wrong while fetching this workspace's waitlists."
            actions={
              <Button design="pill-secondary" size="sm" onClick={() => void refetch()}>
                Try again
              </Button>
            }
          />
        ) : waitlists.length === 0 ? (
          <EmptyState
            icon={ListChecks}
            title="No waitlists yet"
            description={`Describe your launch and ${ARC_NAME} builds the page, copy and form. Or start from a blank page.`}
            actions={
              canCreateWaitlist ? (
                <Button design="pill" size="sm" onClick={() => setCreateOpen(true)}>
                  Create Waitlist
                </Button>
              ) : undefined
            }
          />
        ) : (
          <>
            {activeWaitlists.length > 0 && (
              <div className="grid gap-3 sm:grid-cols-2">
                {activeWaitlists.map((waitlist) => (
                  <WaitlistCard
                    key={waitlist.id}
                    waitlist={waitlist}
                    workspaceSlug={activeProject?.slug}
                    onDelete={() => setDeleteTarget(waitlist)}
                    onTogglePublish={() => togglePublish.mutate(waitlist)}
                    toggling={togglePublish.isPending}
                  />
                ))}
              </div>
            )}

            {closedWaitlists.length > 0 && (
              <section className={activeWaitlists.length > 0 ? "mt-10" : ""}>
                <h2 className="font-sans text-[15px] font-medium leading-tight text-foreground">
                  Closed
                </h2>
                <div className="mt-1.5 h-px w-full bg-[hsl(var(--card-divider))]" />
                <div className="mt-4 grid gap-3 sm:grid-cols-2">
                  {closedWaitlists.map((waitlist) => (
                    <WaitlistCard
                      key={waitlist.id}
                      waitlist={waitlist}
                      workspaceSlug={activeProject?.slug}
                      onDelete={() => setDeleteTarget(waitlist)}
                      onTogglePublish={() => togglePublish.mutate(waitlist)}
                      toggling={togglePublish.isPending}
                    />
                  ))}
                </div>
              </section>
            )}
          </>
        )}
      </div>
      <CreateWaitlistPopup
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        currentCount={waitlists.length}
      />
      <ModalCard
        open={deleteTarget !== null}
        onClose={() => {
          if (!deleting) setDeleteTarget(null);
        }}
        size="sm"
        title="Delete this waitlist?"
        description={
          deleteTarget
            ? `This permanently removes ${deleteTarget.name}, its page and every member on it.`
            : undefined
        }
        footer={
          <>
            <Button
              design="pill-ghost"
              size="sm"
              type="button"
              disabled={deleting}
              onClick={() => setDeleteTarget(null)}
            >
              Cancel
            </Button>
            <Button
              design="pill-destructive"
              size="sm"
              type="button"
              isLoading={deleting}
              onClick={() => void removeWaitlist()}
            >
              Delete forever
            </Button>
          </>
        }
      >
        <p className="text-[12.5px] leading-relaxed text-fg-muted">
          Subscribers, referrals and analytics for this waitlist are removed. This cannot be undone.
        </p>
      </ModalCard>
    </ReviewPageShell>
  );
}
