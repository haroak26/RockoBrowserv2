import { useLocation } from "wouter";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronLeft, ChevronRight, Plus } from "lucide-react";
import { ReviewPageShell } from "@/components/review/bits";
import { PageSpinner } from "@/components/AppSpinner";
import { Button, IconButton } from "@/components/button";
import { useToast } from "@/hooks/use-toast";
import { useProject } from "@/contexts/project-context";
import { Kanban } from "@/components/kanban";
import {
  fetchCommunityInsights,
  updateRoadmapItem,
  type CommunityInsights,
} from "@/lib/community-api";
import {
  ROADMAP_STAGES,
  ROADMAP_STAGE_META,
  type RoadmapItem,
  type RoadmapStage,
} from "@/lib/community-insights-store";

export default function CommunityRoadmapPage() {
  const [, setLocation] = useLocation();
  const { activeProjectId } = useProject();
  const { toast } = useToast();
  const queryClient = useQueryClient();

  const insightsQuery = useQuery({
    queryKey: ["community-insights", activeProjectId],
    queryFn: () => fetchCommunityInsights(activeProjectId as string),
    enabled: Boolean(activeProjectId),
    // The board is often opened straight after editing an item, so never
    // render a cached copy whose description may have changed since.
    staleTime: 0,
    refetchOnMount: "always",
  });
  const items: RoadmapItem[] = insightsQuery.data?.roadmap ?? [];
  const insightsKey = ["community-insights", activeProjectId] as const;

  const invalidate = () =>
    queryClient.invalidateQueries({ queryKey: ["community-insights", activeProjectId] });

  /** Optimistically re-stage an item so the board updates the moment it lands. */
  const setItemStageLocally = (itemId: string, stage: RoadmapStage) => {
    queryClient.setQueryData<CommunityInsights>(insightsKey, (current) => {
      if (!current) return current;
      const moved = current.roadmap.filter((row) => row.id === itemId);
      if (moved.length === 0) return current;
      // Append to the target column: keep the array order so the card lands
      // after the items that are already there.
      const roadmap = current.roadmap.filter((row) => row.id !== itemId);
      const insertAt = roadmap.reduce(
        (index, row, position) => (row.stage === stage ? position + 1 : index),
        roadmap.length,
      );
      roadmap.splice(insertAt, 0, ...moved.map((row) => ({ ...row, stage })));
      return { ...current, roadmap };
    });
  };

  const moveItem = useMutation({
    mutationFn: ({ item, stage }: { item: RoadmapItem; stage: RoadmapStage }) =>
      updateRoadmapItem(activeProjectId as string, item.id, {
        title: item.title,
        body: item.body,
        tag: item.tag,
        stage,
      }),
    onMutate: ({ item, stage }) => {
      // Apply locally in the same tick as the drop so the card never flashes
      // back to its old column while the request is in flight.
      const previous = queryClient.getQueryData<CommunityInsights>(insightsKey);
      void queryClient.cancelQueries({ queryKey: insightsKey });
      if (item.stage !== stage) setItemStageLocally(item.id, stage);
      return { previous };
    },
    onError: (err, _variables, context) => {
      if (context?.previous) queryClient.setQueryData(insightsKey, context.previous);
      toast({
        title: "Could not move the item",
        description: err instanceof Error ? err.message : undefined,
        variant: "destructive",
      });
    },
    onSettled: invalidate,
  });

  const move = (item: RoadmapItem, delta: number) => {
    const target = ROADMAP_STAGES[ROADMAP_STAGES.indexOf(item.stage) + delta];
    if (!target) return;
    moveItem.mutate({ item, stage: target });
  };

  if (insightsQuery.isError) {
    return (
      <ReviewPageShell
        title="Roadmap"
        description="What you are building next, this is what members see on the public roadmap."
        maxWidth="max-w-6xl"
        className="bg-background"
      >
        <div className="flex flex-col items-center gap-4 py-20 text-center">
          <p className="text-[14px] font-medium text-foreground">Couldn't load the roadmap</p>
          <p className="max-w-[360px] text-[12.5px] leading-relaxed text-fg-muted">
            Check your connection and try again. Nothing on the public board has changed.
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
      title="Roadmap"
      description="What you are building next, this is what members see on the public roadmap."
      maxWidth="max-w-6xl"
      className="bg-background"
    >
      {insightsQuery.isLoading ? (
        <PageSpinner label="Loading roadmap…" />
      ) : (
        <Kanban
          className="w-full items-start gap-8 overflow-x-auto pb-8"
          cardClassName="flex min-h-[150px] flex-col"
          // Four visible cards per column (4 × 150px min-height + 3 × 12px gap);
          // longer columns scroll inside their own card rail.
          listClassName="max-h-[636px] overflow-y-auto overscroll-contain pr-1 -mr-1"
          onItemClick={(item) => setLocation(`/boards/roadmap/${item.id}`)}
          onItemDrop={(item, stage) => {
            if (item.stage === stage) return;
            moveItem.mutate({ item, stage: stage as RoadmapStage });
          }}
          columns={ROADMAP_STAGES.map((stage) => {
            const meta = ROADMAP_STAGE_META[stage];
            const stageItems = items.filter((item) => item.stage === stage);
            const addHref = `/boards/roadmap/new?stage=${stage}`;
            return {
              id: stage,
              label: meta.label,
              description: meta.description,
              items: stageItems,
              action: (
                <Button
                  design="pill-secondary"
                  size="xs"
                  icon={Plus}
                  className="rounded-full"
                  onClick={() => setLocation(addHref)}
                >
                  New
                </Button>
              ),
              empty: (
                <button
                  type="button"
                  onClick={() => setLocation(addHref)}
                  className="grid min-h-[112px] w-full place-items-center rounded-[12px] border border-[hsl(var(--card-divider))] bg-[hsl(var(--card-fill))] px-3 text-center transition-colors hover:border-[hsl(var(--border-strong))]"
                >
                  <span className="text-[12px] font-medium text-fg-faint">Nothing here yet</span>
                </button>
              ),
            };
          })}
          renderItem={(item) => {
            const index = ROADMAP_STAGES.indexOf(item.stage);
            return (
              <div className="flex flex-1 flex-col">
                <p className="text-[13px] font-medium leading-snug text-foreground">{item.title}</p>
                {item.body.trim() ? (
                  <p className="mt-1 text-[12px] font-[450] leading-[1.6] text-fg-muted">
                    {item.body}
                  </p>
                ) : (
                  <p className="mt-1 text-[12px] font-[450] leading-[1.6] text-fg-faint">
                    No description yet
                  </p>
                )}
                <div className="-mx-3 -mb-3 mt-2.5 flex items-center justify-between gap-2 rounded-b-[11px] border-t border-[hsl(var(--card-divider))] bg-surface-hover/40 px-3 py-2">
                  <span className="rounded-full bg-surface-hover px-2 py-0.5 text-[10.5px] font-semibold text-fg-muted">
                    {item.tag}
                  </span>
                  <span className="flex shrink-0 items-center gap-1">
                    <IconButton
                      icon={ChevronLeft}
                      design="ghost"
                      size="xs"
                      disabled={index === 0 || moveItem.isPending}
                      aria-label="Move back"
                      title="Move back"
                      onClick={(event) => {
                        event.stopPropagation();
                        move(item, -1);
                      }}
                    />
                    <IconButton
                      icon={ChevronRight}
                      design="ghost"
                      size="xs"
                      disabled={index === ROADMAP_STAGES.length - 1 || moveItem.isPending}
                      aria-label="Move forward"
                      title="Move forward"
                      onClick={(event) => {
                        event.stopPropagation();
                        move(item, 1);
                      }}
                    />
                  </span>
                </div>
              </div>
            );
          }}
        />
      )}
    </ReviewPageShell>
  );
}
