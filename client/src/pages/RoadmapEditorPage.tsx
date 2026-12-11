import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useLocation, useParams, useSearchParams } from "wouter";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { CircleCheck } from "lucide-react";
import {
  EditorCanvas,
  EditorHeader,
  EditorPage,
  EditorScroll,
  EditorTextarea,
} from "@/components/community/insight-editor";
import { ArticleEditorSkeleton } from "@/components/PageSkeleton";
import { OpenDropdownBackdrop, OpenDropdownItem, OpenDropdownMenu } from "@/components/open-dropdown";
import { useToast } from "@/hooks/use-toast";
import { useProject } from "@/contexts/project-context";
import {
  createRoadmapItem,
  fetchCommunityInsights,
  fetchMyCommunity,
  updateRoadmapItem,
  type RoadmapItemInput,
} from "@/lib/community-api";
import { buildTagColors } from "@/lib/community-demo";
import {
  ROADMAP_STAGES,
  ROADMAP_STAGE_META,
  softChipStyle,
  type RoadmapStage,
} from "@/lib/community-insights-store";
import { Button } from "@/components/button";

function stageFromParam(value: string | null): RoadmapStage {
  return (ROADMAP_STAGES as readonly string[]).includes(value ?? "")
    ? (value as RoadmapStage)
    : "planned";
}

function emptyItem(stage: RoadmapStage): RoadmapItemInput {
  return { title: "", body: "", tag: "General", stage };
}

function stageDot(stage: RoadmapStage): string {
  if (stage === "in_progress") return "#f97316";
  if (stage === "complete") return "#22c55e";
  return "#3b82f6";
}

/**
 * Full-page roadmap item editor at /boards/roadmap/new and
 * /boards/roadmap/:id. Same writing surface and autosave behaviour as the
 * changelog writer: every change saves itself, with stage controls on the
 * canvas and the save state in the header.
 */
export default function RoadmapEditorPage() {
  const params = useParams<{ id?: string }>();
  // The writer lives on one optional-param route, so "new" arrives as the id.
  const itemId = params.id && params.id !== "new" ? params.id : null;
  const isNew = !itemId;
  const [searchParams] = useSearchParams();
  const [, setLocation] = useLocation();
  const { activeProjectId } = useProject();
  const { toast } = useToast();
  const queryClient = useQueryClient();

  const [form, setForm] = useState<RoadmapItemInput>(() => emptyItem(stageFromParam(searchParams.get("stage"))));
  const [loading, setLoading] = useState(!isNew);
  const [dirty, setDirty] = useState(isNew);
  const [saving, setSaving] = useState(false);
  const [stageMenuOpen, setStageMenuOpen] = useState(false);
  const [stackMenuOpen, setStackMenuOpen] = useState(false);
  const [saveTick, setSaveTick] = useState(0);
  const initializedForRef = useRef<string | null>(null);
  // Mirrors the current item id so a save queued mid-create updates the new
  // item instead of creating a duplicate.
  const itemIdRef = useRef<string | null>(itemId);
  const savingRef = useRef(false);
  const autosaveRef = useRef<number | undefined>(undefined);
  const formRef = useRef(form);
  const pendingSaveRef = useRef<{ overrides?: Partial<RoadmapItemInput> } | null>(null);
  const mountedRef = useRef(true);
  useEffect(() => {
    formRef.current = form;
  }, [form]);
  useEffect(() => {
    itemIdRef.current = itemId;
  }, [itemId]);

  const insightsQuery = useQuery({
    queryKey: ["community-insights", activeProjectId],
    queryFn: () => fetchCommunityInsights(activeProjectId as string),
    enabled: Boolean(activeProjectId) && !isNew,
  });

  // Stacks live on the community config, so the header dropdown lists exactly
  // what the community editor defines.
  const communityQuery = useQuery({
    queryKey: ["community", "mine", activeProjectId],
    queryFn: () => fetchMyCommunity(activeProjectId as string),
    enabled: Boolean(activeProjectId),
  });

  const stacks = useMemo(() => {
    const list = communityQuery.data?.config.tags ?? [];
    const seen = new Set(list);
    if (form.tag) seen.add(form.tag);
    return [...seen];
  }, [communityQuery.data, form.tag]);

  const stackColors = useMemo(
    () => ({
      ...buildTagColors(communityQuery.data?.config.tags ?? []),
      ...(communityQuery.data?.config.tagColors ?? {}),
    }),
    [communityQuery.data],
  );

  useEffect(() => {
    if (isNew) {
      setLoading(false);
      return;
    }
    if (initializedForRef.current === itemId) {
      setLoading(false);
      return;
    }
    if (!insightsQuery.data) return;
    // A stale cache never counts as "deleted" while a refetch is in flight.
    if (insightsQuery.isFetching) return;
    const item = insightsQuery.data.roadmap.find((candidate) => candidate.id === itemId);
    if (!item) {
      toast({ title: "Item not found", variant: "destructive" });
      setLocation("/boards/roadmap");
      return;
    }
    initializedForRef.current = itemId;
    setForm({ title: item.title, body: item.body, tag: item.tag, stage: item.stage });
    setDirty(false);
    setLoading(false);
  }, [isNew, itemId, insightsQuery.data, insightsQuery.isFetching, setLocation, toast]);

  const update = (patch: Partial<RoadmapItemInput>) => {
    setForm((prev) => ({ ...prev, ...patch }));
    setDirty(true);
  };

  const save = useCallback(
    async (overrides?: Partial<RoadmapItemInput>) => {
      // A synchronous guard stops the autosave, the save icon and Cmd+S from
      // ever creating two items or overlapping writes. A call that lands
      // mid-flight is queued and run the moment the current save finishes.
      if (savingRef.current) {
        pendingSaveRef.current = { overrides };
        return;
      }
      if (!activeProjectId) {
        toast({ title: "Select a workspace first", variant: "destructive" });
        return;
      }
      const merged = { ...form, ...overrides };
      const title = merged.title.trim();
      if (!title) return;
      const payload: RoadmapItemInput = {
        title,
        body: merged.body.trim(),
        tag: merged.tag.trim() || "General",
        stage: merged.stage,
      };
      savingRef.current = true;
      setSaving(true);
      const snapshot = form;
      const targetId = itemIdRef.current;
      try {
        if (!targetId) {
          const created = await createRoadmapItem(activeProjectId, payload);
          // Record the id synchronously so a save queued mid-create updates
          // the item instead of creating a duplicate. The editor stays mounted
          // while setLocation swaps /new for /:id.
          itemIdRef.current = created.id;
          // Mark this item as loaded before the URL change so the edit view
          // never mistakes a stale cache for a missing item.
          initializedForRef.current = created.id;
          if (formRef.current === snapshot) setDirty(false);
          await queryClient.invalidateQueries({ queryKey: ["community-insights", activeProjectId] });
          // A save that finishes after the writer was left must not drag the
          // owner back into the editor; the item is already in the board.
          if (mountedRef.current) setLocation(`/boards/roadmap/${created.id}`);
        } else {
          await updateRoadmapItem(activeProjectId, targetId, payload);
          await queryClient.invalidateQueries({ queryKey: ["community-insights", activeProjectId] });
          // Only adopt the saved snapshot when nothing changed mid-request, so
          // in-flight typing is never clobbered.
          if (formRef.current === snapshot && overrides) setForm(merged);
          if (formRef.current === snapshot) setDirty(false);
        }
      } catch (err) {
        toast({
          title: "Could not save the item",
          description: err instanceof Error ? err.message : undefined,
          variant: "destructive",
        });
      } finally {
        savingRef.current = false;
        setSaving(false);
        const queued = pendingSaveRef.current;
        pendingSaveRef.current = null;
        const changed = formRef.current !== snapshot;
        if (queued || changed) {
          const runQueued = () => void saveRef.current?.(queued?.overrides);
          if (!mountedRef.current) {
            // The component is gone; write the last change directly.
            window.setTimeout(runQueued, 0);
          } else if (queued) {
            // An explicit action is waiting, save it immediately.
            runQueued();
          } else {
            // Typing landed mid-request; keep the gentle debounce.
            setSaveTick((tick) => tick + 1);
          }
        }
      }
    },
    [activeProjectId, form, queryClient, setLocation, toast],
  );

  const saveRef = useRef(save);
  const dirtyRef = useRef(dirty);
  useEffect(() => {
    saveRef.current = save;
  }, [save]);
  useEffect(() => {
    dirtyRef.current = dirty;
  }, [dirty]);

  // Leaving the page must never drop a pending debounce.
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      window.clearTimeout(autosaveRef.current);
      if (dirtyRef.current) void saveRef.current?.();
    };
  }, []);

  // Mobile browsers can background or kill the tab without unmounting React.
  // Flush the pending write when that happens so typed copy is not lost.
  useEffect(() => {
    const flush = () => {
      if (!dirtyRef.current) return;
      window.clearTimeout(autosaveRef.current);
      void saveRef.current?.();
    };
    const onVisibility = () => {
      if (document.visibilityState === "hidden") flush();
    };
    window.addEventListener("pagehide", flush);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.removeEventListener("pagehide", flush);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, []);

  // Autosave after every change: a short debounce keeps typing smooth.
  useEffect(() => {
    if (loading || !dirty || !activeProjectId || !form.title.trim()) return;
    window.clearTimeout(autosaveRef.current);
    autosaveRef.current = window.setTimeout(() => void save(), 1100);
    return () => window.clearTimeout(autosaveRef.current);
  }, [form, dirty, loading, activeProjectId, save, saveTick]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "s") {
        event.preventDefault();
        if (dirty || isNew) void save();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [dirty, isNew, save]);

  const meta = ROADMAP_STAGE_META[form.stage];

  if (!isNew && insightsQuery.isError) {
    return (
      <div className="flex min-h-[60vh] flex-col items-center justify-center gap-3 px-6 text-center">
        <p className="text-[15px] font-medium text-foreground">Couldn't load this item</p>
        <p className="max-w-[360px] text-[12.5px] leading-relaxed text-fg-muted">
          Check your connection and try again. Nothing has been changed.
        </p>
        <Button design="pill" size="sm" onClick={() => void insightsQuery.refetch()}>
          Try again
        </Button>
      </div>
    );
  }

  if (loading) {
    return <ArticleEditorSkeleton />;
  }

  return (
    <EditorPage>
      <EditorScroll>
        <EditorHeader title={form.title.trim() || "Roadmap"}>
          <button
            type="button"
            aria-label={dirty ? "Unsaved changes, save now" : "All changes saved"}
            title={dirty ? "Unsaved changes, click to save" : "All changes saved"}
            disabled={saving}
            onClick={() => {
              if (dirty || isNew) void save();
            }}
            className="grid h-7 w-7 shrink-0 place-items-center rounded-full transition-opacity hover:opacity-80 disabled:opacity-60"
          >
            <CircleCheck
              size={18}
              strokeWidth={2}
              fill={dirty ? "none" : "#16a34a"}
              color={dirty ? "#f97316" : "#ffffff"}
            />
          </button>

          <div className="relative">
            <button
              type="button"
              aria-haspopup="menu"
              aria-expanded={stackMenuOpen}
              aria-label="Item tag"
              onClick={() => setStackMenuOpen((open) => !open)}
              className="inline-flex h-7 items-center rounded-full px-3 text-[12px] font-semibold transition-opacity hover:opacity-85"
              style={softChipStyle(stackColors[form.tag] ?? "#71717a")}
            >
              {form.tag}
            </button>
            {stackMenuOpen && (
              <>
                <OpenDropdownBackdrop onClick={() => setStackMenuOpen(false)} />
                <OpenDropdownMenu align="right" className="min-w-[180px]">
                  {stacks.map((stack) => (
                    <OpenDropdownItem
                      key={stack}
                      selected={form.tag === stack}
                      onClick={() => {
                        setStackMenuOpen(false);
                        update({ tag: stack });
                      }}
                    >
                      <span className="flex items-center gap-2">
                        <span
                          className="h-1.5 w-1.5 shrink-0 rounded-full"
                          style={{ background: stackColors[stack] ?? "#71717a" }}
                          aria-hidden="true"
                        />
                        {stack}
                      </span>
                    </OpenDropdownItem>
                  ))}
                </OpenDropdownMenu>
              </>
            )}
          </div>

          <div className="relative">
            <button
              type="button"
              aria-haspopup="menu"
              aria-expanded={stageMenuOpen}
              aria-label="Item stage"
              onClick={() => setStageMenuOpen((open) => !open)}
              className="inline-flex h-7 items-center rounded-full px-3 text-[12px] font-semibold transition-opacity hover:opacity-85"
              style={softChipStyle(stageDot(form.stage))}
            >
              {meta.label}
            </button>
            {stageMenuOpen && (
              <>
                <OpenDropdownBackdrop onClick={() => setStageMenuOpen(false)} />
                <OpenDropdownMenu align="right" className="min-w-[180px]">
                  {ROADMAP_STAGES.map((stage) => (
                    <OpenDropdownItem
                      key={stage}
                      selected={form.stage === stage}
                      onClick={() => {
                        setStageMenuOpen(false);
                        update({ stage });
                      }}
                    >
                      <span className="flex items-center gap-2">
                        <span
                          className="h-1.5 w-1.5 shrink-0 rounded-full"
                          style={{ background: stageDot(stage) }}
                          aria-hidden="true"
                        />
                        {ROADMAP_STAGE_META[stage].label}
                      </span>
                    </OpenDropdownItem>
                  ))}
                </OpenDropdownMenu>
              </>
            )}
          </div>
        </EditorHeader>

        <EditorCanvas>
          <EditorTextarea
            variant="title"
            autoFocus
            ariaLabel="Item title"
            value={form.title}
            placeholder="What are you building?"
            onChange={(title) => update({ title })}
          />

          <div className="mt-5">
            <EditorTextarea
              variant="body"
              ariaLabel="Item description"
              value={form.body}
              placeholder="One or two lines on what it does…"
              onChange={(body) => update({ body })}
              onBlur={() => {
                if (dirty) void save();
              }}
            />
          </div>
        </EditorCanvas>
      </EditorScroll>
    </EditorPage>
  );
}
