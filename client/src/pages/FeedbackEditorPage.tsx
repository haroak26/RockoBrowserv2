import { useCallback, useEffect, useRef, useState } from "react";
import { useLocation, useParams, useSearchParams } from "wouter";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, ChevronDown, CircleCheck } from "lucide-react";
import {
  EditorCanvas,
  EditorHeader,
  EditorPage,
  EditorScroll,
  EditorTextarea,
} from "@/components/community/insight-editor";
import { ArticleEditorSkeleton } from "@/components/PageSkeleton";
import { OpenDropdownBackdrop, OpenDropdownMenu } from "@/components/open-dropdown";
import { useToast } from "@/hooks/use-toast";
import { useProject } from "@/contexts/project-context";
import {
  createCommunityFeedback,
  fetchCommunityFeedback,
  updateCommunityFeedback,
  type CommunityFeedbackInput,
  type CommunityFeedbackItem,
  type CommunityFeedbackKind,
} from "@/lib/community-api";
import {
  FEEDBACK_STATUSES,
  FEEDBACK_STATUS_META,
  softChipStyle,
  type FeedbackStatus,
} from "@/lib/community-insights-store";
import { cn } from "@/lib/utils";
import { Button } from "@/components/button";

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

const STATUS_OPTIONS: { value: FeedbackStatus; label: string }[] = FEEDBACK_STATUSES.map(
  (status) => ({ value: status, label: FEEDBACK_STATUS_META[status].label }),
);

function readKind(value: string | null | undefined): CommunityFeedbackKind {
  return value === "bug" || value === "feature_request" ? value : "feedback";
}

function readStatus(value: string | null | undefined): FeedbackStatus {
  return (FEEDBACK_STATUSES as readonly string[]).includes(value ?? "")
    ? (value as FeedbackStatus)
    : "pending";
}

type FeedbackForm = {
  title: string;
  body: string;
  kind: CommunityFeedbackKind;
  status: FeedbackStatus;
};

function emptyForm(kind: CommunityFeedbackKind, status: FeedbackStatus): FeedbackForm {
  return { title: "", body: "", kind, status };
}

/**
 * Full-page feedback writer at /boards/feedback/new and
 * /boards/feedback/:id. Mirrors the changelog writer: the article canvas
 * autosaves, and the type and stage controls sit in the top-right header.
 */
export default function FeedbackEditorPage() {
  const params = useParams<{ id?: string }>();
  const itemId = params.id && params.id !== "new" ? params.id : null;
  const isNew = !itemId;
  const [, setLocation] = useLocation();
  const [searchParams] = useSearchParams();
  const { activeProjectId } = useProject();
  const { toast } = useToast();
  const queryClient = useQueryClient();

  const [form, setForm] = useState<FeedbackForm>(() =>
    emptyForm(readKind(searchParams.get("kind")), readStatus(searchParams.get("status"))),
  );
  const [loading, setLoading] = useState(!isNew);
  const [dirty, setDirty] = useState(isNew);
  const [saving, setSaving] = useState(false);
  const [kindMenuOpen, setKindMenuOpen] = useState(false);
  const [statusMenuOpen, setStatusMenuOpen] = useState(false);
  const [saveTick, setSaveTick] = useState(0);
  const initializedForRef = useRef<string | null>(null);
  const itemIdRef = useRef<string | null>(itemId);
  const savingRef = useRef(false);
  const mountedRef = useRef(true);
  const autosaveRef = useRef<number | undefined>(undefined);
  const formRef = useRef(form);
  const pendingSaveRef = useRef<{ overrides?: Partial<FeedbackForm> } | null>(null);

  useEffect(() => {
    formRef.current = form;
  }, [form]);
  useEffect(() => {
    itemIdRef.current = itemId;
  }, [itemId]);

  const feedbackQuery = useQuery({
    queryKey: ["community-feedback", activeProjectId],
    queryFn: () => fetchCommunityFeedback(activeProjectId as string),
    enabled: Boolean(activeProjectId),
  });

  useEffect(() => {
    if (isNew) {
      setLoading(false);
      return;
    }
    if (initializedForRef.current === itemId) {
      setLoading(false);
      return;
    }
    if (!feedbackQuery.data) return;
    if (feedbackQuery.isFetching) return;
    const item = feedbackQuery.data.find((candidate) => candidate.id === itemId);
    if (!item) {
      toast({ title: "Feedback not found", variant: "destructive" });
      setLocation("/boards/feedback");
      return;
    }
    initializedForRef.current = itemId;
    setForm({ title: item.title, body: item.body, kind: item.kind, status: item.status });
    setDirty(false);
    setLoading(false);
  }, [isNew, itemId, feedbackQuery.data, feedbackQuery.isFetching, setLocation, toast]);

  const update = (patch: Partial<FeedbackForm>) => {
    setForm((prev) => ({ ...prev, ...patch }));
    setDirty(true);
  };

  const invalidate = useCallback(
    () => queryClient.invalidateQueries({ queryKey: ["community-feedback", activeProjectId] }),
    [queryClient, activeProjectId],
  );

  const save = useCallback(
    async (overrides?: Partial<FeedbackForm>) => {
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
      const payload: CommunityFeedbackInput = {
        title,
        body: merged.body.trim(),
        kind: merged.kind,
        status: merged.status,
      };
      savingRef.current = true;
      setSaving(true);
      const snapshot = form;
      const targetId = itemIdRef.current;
      try {
        if (!targetId) {
          const created = await createCommunityFeedback(activeProjectId, payload);
          itemIdRef.current = created.id;
          initializedForRef.current = created.id;
          if (formRef.current === snapshot) setDirty(false);
          await invalidate();
          setLocation(`/boards/feedback/${created.id}`);
        } else {
          await updateCommunityFeedback(activeProjectId, targetId, payload);
          await invalidate();
          if (formRef.current === snapshot) setDirty(false);
        }
      } catch (err) {
        toast({
          title: "Could not save the feedback",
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
            window.setTimeout(runQueued, 0);
          } else if (queued) {
            runQueued();
          } else {
            setSaveTick((tick) => tick + 1);
          }
        }
      }
    },
    [activeProjectId, form, invalidate, setLocation, toast],
  );

  const saveRef = useRef(save);
  const dirtyRef = useRef(dirty);
  useEffect(() => {
    saveRef.current = save;
  }, [save]);
  useEffect(() => {
    dirtyRef.current = dirty;
  }, [dirty]);

  useEffect(() => {
    mountedRef.current = true;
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
      mountedRef.current = false;
      window.removeEventListener("pagehide", flush);
      document.removeEventListener("visibilitychange", onVisibility);
      flush();
    };
  }, []);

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

  const applyKind = (kind: CommunityFeedbackKind) => {
    setKindMenuOpen(false);
    update({ kind });
    void save({ kind });
  };

  const applyStatus = (status: FeedbackStatus) => {
    setStatusMenuOpen(false);
    update({ status });
    void save({ status });
  };

  if (!isNew && feedbackQuery.isError) {
    return (
      <div className="flex min-h-[60vh] flex-col items-center justify-center gap-3 px-6 text-center">
        <p className="text-[15px] font-medium text-foreground">Couldn't load this feedback</p>
        <p className="max-w-[360px] text-[12.5px] leading-relaxed text-fg-muted">
          Check your connection and try again. Nothing has been changed.
        </p>
        <Button design="pill" size="sm" onClick={() => void feedbackQuery.refetch()}>
          Try again
        </Button>
      </div>
    );
  }

  if (loading) {
    return <ArticleEditorSkeleton />;
  }

  const kind = KIND_META[form.kind];
  const statusMeta = FEEDBACK_STATUS_META[form.status];

  return (
    <EditorPage>
      <EditorScroll>
        <EditorHeader title={form.title.trim() || "Feedback"}>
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
              aria-expanded={kindMenuOpen}
              aria-label="Feedback type"
              onClick={() => {
                setKindMenuOpen((open) => !open);
                setStatusMenuOpen(false);
              }}
              className="inline-flex h-7 items-center gap-1.5 rounded-full px-3 text-[12px] font-semibold transition-opacity hover:opacity-85"
              style={softChipStyle(kind.color)}
            >
              {kind.label}
              <ChevronDown
                size={12}
                strokeWidth={2.25}
                className={cn("transition-transform", kindMenuOpen && "rotate-180")}
              />
            </button>
            {kindMenuOpen && (
              <>
                <OpenDropdownBackdrop onClick={() => setKindMenuOpen(false)} />
                <OpenDropdownMenu align="right" className="min-w-[184px]">
                  {KIND_OPTIONS.map((option) => {
                    const isSelected = form.kind === option.value;
                    return (
                      <button
                        key={option.value}
                        type="button"
                        role="menuitemradio"
                        aria-checked={isSelected}
                        onClick={() => applyKind(option.value)}
                        className={cn(
                          "flex w-full items-center gap-2 rounded-[8px] px-2 py-1.5 text-left transition-colors",
                          isSelected ? "bg-surface-hover" : "hover:bg-surface-hover",
                        )}
                      >
                        <span
                          className="min-w-0 flex-1 truncate rounded-full px-2 py-0.5 text-[11.5px] font-semibold"
                          style={softChipStyle(KIND_META[option.value].color)}
                        >
                          {option.label}
                        </span>
                        {isSelected && <Check size={13} className="shrink-0 text-fg-muted" />}
                      </button>
                    );
                  })}
                </OpenDropdownMenu>
              </>
            )}
          </div>

          <div className="relative">
            <button
              type="button"
              aria-haspopup="menu"
              aria-expanded={statusMenuOpen}
              aria-label="Feedback stage"
              onClick={() => {
                setStatusMenuOpen((open) => !open);
                setKindMenuOpen(false);
              }}
              className="inline-flex h-7 items-center gap-1.5 rounded-full border border-border bg-card px-3 text-[12px] font-medium text-fg-muted transition-colors hover:border-border-strong hover:text-foreground"
            >
              <span aria-hidden className={cn("h-1.5 w-1.5 rounded-full", statusMeta.dot)} />
              {statusMeta.label}
              <ChevronDown
                size={12}
                strokeWidth={2.25}
                className={cn("transition-transform", statusMenuOpen && "rotate-180")}
              />
            </button>
            {statusMenuOpen && (
              <>
                <OpenDropdownBackdrop onClick={() => setStatusMenuOpen(false)} />
                <OpenDropdownMenu align="right" className="min-w-[184px]">
                  {STATUS_OPTIONS.map((option) => {
                    const isSelected = form.status === option.value;
                    const meta = FEEDBACK_STATUS_META[option.value];
                    return (
                      <button
                        key={option.value}
                        type="button"
                        role="menuitemradio"
                        aria-checked={isSelected}
                        onClick={() => applyStatus(option.value)}
                        className={cn(
                          "flex w-full items-center gap-2 rounded-[8px] px-2 py-1.5 text-left text-[12.5px] font-medium transition-colors",
                          isSelected
                            ? "bg-surface-hover text-foreground"
                            : "text-fg-soft hover:bg-surface-hover",
                        )}
                      >
                        <span aria-hidden className={cn("h-1.5 w-1.5 rounded-full", meta.dot)} />
                        <span className="min-w-0 flex-1 truncate">{option.label}</span>
                        {isSelected && <Check size={13} className="shrink-0 text-fg-muted" />}
                      </button>
                    );
                  })}
                </OpenDropdownMenu>
              </>
            )}
          </div>
        </EditorHeader>

        <EditorCanvas>
          <EditorTextarea
            variant="title"
            autoFocus
            ariaLabel="Feedback title"
            value={form.title}
            maxLength={140}
            placeholder="Feedback title"
            onChange={(title) => update({ title })}
          />

          <div className="mt-5">
            <EditorTextarea
              variant="body"
              ariaLabel="Feedback details"
              value={form.body}
              maxLength={2000}
              placeholder="Describe what the member asked for, and why it matters…"
              onChange={(body) => update({ body })}
            />
          </div>

          {!isNew && itemId && (
            <p className="mt-10 border-t border-border pt-5 text-[11.5px] font-medium text-fg-faint">
              Changes save automatically. Members see the title and details on the public board.
            </p>
          )}
        </EditorCanvas>
      </EditorScroll>
    </EditorPage>
  );
}
