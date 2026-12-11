import { useState } from "react";
import { useLocation } from "wouter";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, MoreHorizontal, Plus } from "lucide-react";
import { ReviewPageShell } from "@/components/review/bits";
import { PageSpinner } from "@/components/AppSpinner";
import { Button } from "@/components/button";
import { OpenDropdownBackdrop, OpenDropdownItem, OpenDropdownMenu } from "@/components/open-dropdown";
import { useToast } from "@/hooks/use-toast";
import { useProject } from "@/contexts/project-context";
import {
  deleteChangelogEntry,
  fetchCommunityInsights,
} from "@/lib/community-api";
import type { ChangelogEntry } from "@/lib/community-insights-store";
import {
  changelogEntryStatus,
  changelogTagChipStyle,
  formatScheduleLabel,
} from "@/lib/community-insights-store";
import { cn } from "@/lib/utils";

function formatDate(value: string): string {
  const date = new Date(`${value}T12:00:00`);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
}

export default function CommunityChangelogPage() {
  const [, setLocation] = useLocation();
  const { activeProjectId } = useProject();
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const [menuId, setMenuId] = useState<string | null>(null);

  const insightsQuery = useQuery({
    queryKey: ["community-insights", activeProjectId],
    queryFn: () => fetchCommunityInsights(activeProjectId as string),
    enabled: Boolean(activeProjectId),
  });
  const entries: ChangelogEntry[] = insightsQuery.data?.changelog ?? [];
  const tagColors = insightsQuery.data?.tagColors ?? {};

  const removeEntry = useMutation({
    mutationFn: (id: string) => deleteChangelogEntry(activeProjectId as string, id),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["community-insights", activeProjectId] });
      toast({ title: "Entry deleted", variant: "success" });
    },
    onError: (err) =>
      toast({
        title: "Could not delete the entry",
        description: err instanceof Error ? err.message : undefined,
        variant: "destructive",
      }),
  });

  const confirmDelete = (entry: ChangelogEntry) => {
    if (window.confirm(`Delete “${entry.title}”? This cannot be undone.`)) {
      removeEntry.mutate(entry.id);
    }
  };

  if (insightsQuery.isError) {
    return (
      <ReviewPageShell
        title="Changelog"
        description="Write the updates your members see on the public changelog."
        maxWidth="max-w-3xl"
        className="bg-background"
      >
        <div className="flex flex-col items-center gap-4 py-20 text-center">
          <p className="text-[14px] font-medium text-foreground">Couldn't load the changelog</p>
          <p className="max-w-[360px] text-[12.5px] leading-relaxed text-fg-muted">
            Check your connection and try again. Published entries are still live.
          </p>
          <Button design="pill" size="sm" onClick={() => void insightsQuery.refetch()}>
            Try again
          </Button>
        </div>
      </ReviewPageShell>
    );
  }

  return (
    <ReviewPageShell
      title="Changelog"
      description="Write the updates your members see on the public changelog."
      maxWidth="max-w-3xl"
      className="bg-background"
      actions={
        <Button
          design="pill-secondary"
          size="xs"
          icon={Plus}
          className="rounded-full"
          onClick={() => setLocation("/boards/changelog/new")}
        >
          New entry
        </Button>
      }
    >
      <div className="pb-8">
        {insightsQuery.isLoading ? (
          <PageSpinner label="Loading changelog…" />
        ) : entries.length === 0 ? (
          <div className="rounded-[12px] border border-[hsl(var(--card-divider))] bg-[hsl(var(--card-fill))]">
            <div className="flex flex-col items-center gap-2 px-[12px] py-14 text-center">
              <span className="flex h-10 w-10 items-center justify-center rounded-full bg-surface-hover text-fg-subtle">
                <Check size={17} strokeWidth={1.75} />
              </span>
              <p className="text-[13.5px] font-medium text-foreground">No entries yet</p>
              <p className="max-w-[40ch] text-[12.5px] leading-relaxed text-fg-muted">
                Add your first release note and it will appear on the public changelog.
              </p>
            </div>
          </div>
        ) : (
          <div className="border-t border-[hsl(var(--card-divider))]">
            {entries.map((entry) => {
              const status = changelogEntryStatus(entry);
              return (
                <article
                  key={entry.id}
                  className="group flex items-start gap-4 border-b border-[hsl(var(--card-divider))] px-1 py-4"
                >
                  <div className="w-[92px] shrink-0 pt-0.5">
                    <time className="block text-[12px] font-medium tabular-nums text-fg-muted">
                      {formatDate(entry.date)}
                    </time>
                    <span
                      className="mt-1.5 inline-block rounded-full px-2 py-0.5 text-[11px] font-semibold"
                      style={changelogTagChipStyle(entry.tag, tagColors)}
                    >
                      {entry.tag}
                    </span>
                  </div>
                  <div className="min-w-0 flex-1">
                    <button
                      type="button"
                      onClick={() => setLocation(`/boards/changelog/${entry.id}`)}
                      className="block w-full text-left"
                    >
                      <span className="flex flex-wrap items-center gap-2">
                        <h2 className="text-[14.5px] font-medium leading-snug text-foreground">
                          {entry.title}
                        </h2>
                        {status === "scheduled" && entry.scheduledAt && (
                          <span className="text-[11.5px] font-medium text-fg-muted">
                            Scheduled · {formatScheduleLabel(entry.scheduledAt)}
                          </span>
                        )}
                        {status === "draft" && (
                          <span className="text-[11.5px] font-medium text-fg-faint">Draft</span>
                        )}
                      </span>
                      {entry.body && (
                        <p className="mt-1 line-clamp-2 text-[12.5px] font-[450] leading-[1.6] text-fg-muted">
                          {entry.body}
                        </p>
                      )}
                    </button>
                  </div>
                  <span className="relative flex shrink-0 items-center pt-0.5">
                    <button
                      type="button"
                      aria-label={`Options for ${entry.title}`}
                      aria-haspopup="menu"
                      aria-expanded={menuId === entry.id}
                      onClick={() => setMenuId(menuId === entry.id ? null : entry.id)}
                      className={cn(
                        "grid h-7 w-7 place-items-center rounded-full text-fg-faint transition-colors hover:bg-surface-hover hover:text-foreground",
                        menuId === entry.id
                          ? "opacity-100"
                          : "opacity-0 group-hover:opacity-100 focus-visible:opacity-100",
                      )}
                    >
                      <MoreHorizontal size={16} strokeWidth={2} />
                    </button>
                    {menuId === entry.id && (
                      <>
                        <OpenDropdownBackdrop onClick={() => setMenuId(null)} />
                        <OpenDropdownMenu align="right" className="min-w-[150px]">
                          <OpenDropdownItem
                            onClick={() => setLocation(`/boards/changelog/${entry.id}`)}
                          >
                            Edit
                          </OpenDropdownItem>
                          <button
                            type="button"
                            onClick={() => {
                              setMenuId(null);
                              confirmDelete(entry);
                            }}
                            className="flex w-full items-center rounded-[8px] px-2 py-1.5 text-left text-[12.5px] font-medium text-danger transition-colors hover:bg-danger/10"
                          >
                            Delete
                          </button>
                        </OpenDropdownMenu>
                      </>
                    )}
                  </span>
                </article>
              );
            })}
          </div>
        )}
      </div>
    </ReviewPageShell>
  );
}
