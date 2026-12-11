import { Suspense, useEffect, useMemo, useRef, useState, type MouseEvent, type ReactNode } from "react";
import { useLocation, useParams, useSearchParams } from "wouter";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowUpRight,
  Check,
  CircleAlert,
  ChevronRight,
  ClipboardList,
  Copy,
  Layers,
  Minus,
  Plus,
  LayoutTemplate,
  Share2,
  Type,
} from "lucide-react";
import { Button, IconButton } from "@/components/button";
import { TextInput } from "@/components/text-input";
import { TinyToggle } from "@/components/ui/tiny-toggle";
import { ColorPicker, QuickColorPicker } from "@/components/color-picker";
import { TextButton } from "@/components/text-button";
import { EmptyState, ModalCard } from "@/components/ds";
import { PreviewEditorShell, type PreviewEditorTool } from "@/components/editor/PreviewEditorShell";
import { PreviewEditorSkeleton } from "@/components/editor/PreviewEditorSkeleton";
import { DelayedFallback } from "@/components/DelayedFallback";
import { lazyWithRetry } from "@/lib/lazy-with-retry";
import { fetchDomains } from "@/lib/custom-domains-api";
import {
  SettingsColorRow,
  SettingsDisplayRow,
  SettingsRow,
  SettingsSaveBar,
  SettingsSection,
  SettingsSwitchRow,
} from "@/components/settings-ui";
import { WaitlistRenderer } from "@/components/waitlist/Renderer";
import { TemplateThumb } from "@/components/waitlist/TemplateThumb";
import { FieldLabel, LabeledInput, LabeledTextarea } from "@/components/waitlist/editor/controls";
import { FieldsPanel, normalizeFieldKeys } from "@/components/waitlist/editor/FieldsPanel";
import { OptionDropdown } from "@/components/waitlist/editor/OptionDropdown";
import {
  readWaitlistEditorPanel,
  type WaitlistEditorPanel,
} from "@/components/waitlist/editor/config-nav";
import { useToast } from "@/hooks/use-toast";
import { useEditorSaveStatus } from "@/hooks/use-editor-save-status";
import { useProject } from "@/contexts/project-context";
import {
  publicWaitlistPath,
  workspaceSiteOrigin,
  workspaceSiteWaitlistPath,
} from "@shared/public-urls";
import { usePlan } from "@/hooks/use-user";
import { cn } from "@/lib/utils";
import {
  FEATURE_FLAGS,
  useFeatureFlag,
  useFeatureUsed,
} from "@/lib/feature-flags";
import {
  WAITLIST_CUSTOM_COLOR_LABELS,
  WAITLIST_CUSTOM_COLOR_TARGETS,
  WAITLIST_FLOW_PAGE_META,
  WAITLIST_MAX_SIGNUPS_LIMIT,
  WAITLIST_PICKABLE_TEMPLATES,
  WAITLIST_SECTION_META,
  WAITLIST_TEMPLATE_META,
  contrastTextFor,
  defaultSplitSection,
  normalizeWaitlistConfig,
  normalizeWaitlistTemplate,
  type WaitlistConfig,
  type WaitlistFlowPage,
  type WaitlistTemplate,
} from "@shared/waitlist";

// Secondary editor panels are only needed once their tab is opened. Keeping
// them in separate chunks trims the editor's first load, especially on the
// Pages/Content tabs that pull in large, rarely used UI.
const FlowPanel = lazyWithRetry(() =>
  import("@/components/waitlist/editor/FlowPanel").then((module) => ({
    default: module.FlowPanel,
  })),
);
const PageContentPanel = lazyWithRetry(() =>
  import("@/components/waitlist/editor/PageContentPanel").then((module) => ({
    default: module.PageContentPanel,
  })),
);
const SectionsPanel = lazyWithRetry(() =>
  import("@/components/waitlist/editor/SectionsPanel").then((module) => ({
    default: module.SectionsPanel,
  })),
);

function PanelSkeleton() {
  return (
    <div className="space-y-3 py-1" aria-hidden="true">
      <div className="h-4 w-32 animate-pulse rounded bg-[hsl(var(--surface-hover))]" />
      <div className="h-20 animate-pulse rounded-[10px] bg-[hsl(var(--surface-hover))]" />
      <div className="h-20 animate-pulse rounded-[10px] bg-[hsl(var(--surface-hover))]" />
    </div>
  );
}

function LazyPanel({ children }: { children: ReactNode }) {
  return (
    <Suspense
      fallback={
        <DelayedFallback>
          <PanelSkeleton />
        </DelayedFallback>
      }
    >
      {children}
    </Suspense>
  );
}

type WaitlistDetail = {
  id: string;
  projectId: string;
  name: string;
  slug: string;
  template: string;
  status: string;
  maxSignups: number | null;
  config: unknown;
  publishedAt: string | null;
  createdAt: string;
  updatedAt: string;
  subscriberCount: number;
  counts?: { total: number; confirmed: number; pending: number; unsubscribed: number };
};

const CONTENT_TOKENS = {
  eyebrow: "{{eyebrow}}",
  headline: "{{headline}}",
  subheadline: "{{subheadline}}",
  ctaLabel: "{{cta_label}}",
  note: "{{note}}",
};

function cssColorToHex(value: string): string | null {
  const match = value.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/i);
  if (!match) return null;
  return `#${[1, 2, 3]
    .map((index) => Number(match[index]).toString(16).padStart(2, "0"))
    .join("")}`;
}

type DesignPanel = Extract<WaitlistEditorPanel, "template" | "colors" | "sections">;

const DESIGN_STEPS: { id: DesignPanel; label: string }[] = [
  { id: "template", label: "Design" },
  { id: "colors", label: "Colours" },
  { id: "sections", label: "Sections" },
];

const SECTION_COLOR_PARTS: Record<string, string[]> = {
  text: ["heading", "body"],
  features: ["heading", "divider", "index", "itemTitle", "itemBody"],
  steps: ["heading", "divider", "index", "itemTitle", "itemBody"],
  stats: ["heading", "divider", "statValue", "statLabel"],
  testimonials: ["heading", "quoteText", "name", "role"],
  faq: ["heading", "divider", "question", "answer"],
  image: ["heading", "body"],
  cta: ["heading", "body"],
  footer: ["divider", "link", "copyright"],
  quote: ["quoteMark", "quoteText", "quoteAuthor"],
};

const SECTION_COLOR_PART_LABELS: Record<string, string> = {
  heading: "heading",
  body: "text",
  divider: "divider",
  index: "number",
  itemTitle: "title",
  itemBody: "text",
  statValue: "value",
  statLabel: "label",
  quoteText: "quote",
  quoteMark: "quote mark",
  quoteAuthor: "author",
  name: "name",
  role: "role",
  question: "question",
  answer: "answer",
  link: "link",
  copyright: "copyright",
};

function DesignStepNav({
  current,
  onSelect,
}: {
  current: DesignPanel;
  onSelect: (panel: DesignPanel) => void;
}) {
  return (
    <div className="mb-4 flex items-center gap-2 border-b border-[hsl(var(--card-divider))] pb-2.5">
      {DESIGN_STEPS.map((step, index) => (
        <span key={step.id} className="flex items-center gap-2">
          {index > 0 && <ChevronRight size={11} className="text-fg-faint" />}
          <button
            type="button"
            onClick={() => onSelect(step.id)}
            className={cn(
              "text-[11.5px] font-medium transition-colors",
              current === step.id
                ? "text-foreground"
                : "text-fg-faint hover:text-foreground",
            )}
          >
            {step.label}
          </button>
        </span>
      ))}
    </div>
  );
}

export default function WaitlistEditorPage() {
  const params = useParams<{ id: string }>();
  const id = params.id;
  const { activeProject, activeProjectId } = useProject();
  const { data: planInfo } = usePlan(activeProjectId);
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const [, navigate] = useLocation();
  const canSetCustomColour = useFeatureFlag(FEATURE_FLAGS.setCustomColourWaitlist);
  const canRenameWaitlist = useFeatureFlag(FEATURE_FLAGS.renameWaitlist);
  const canPublishWaitlist = useFeatureFlag(FEATURE_FLAGS.publishWaitlist);
  const canDeleteWaitlist = useFeatureFlag(FEATURE_FLAGS.deleteWaitlist);
  const captureFeatureUse = useFeatureUsed();

  const queryKey = [`/api/waitlists/${id}`];
  const {
    data,
    isLoading,
    isError: loadFailed,
    refetch,
  } = useQuery<WaitlistDetail>({
    queryKey,
    queryFn: async () => {
      const res = await fetch(`/api/waitlists/${id}`, { credentials: "include" });
      if (!res.ok) throw new Error("Failed to load waitlist");
      return res.json();
    },
    enabled: !!id,
  });

  const [name, setName] = useState("");
  const [slug, setSlug] = useState("");
  const [maxSignups, setMaxSignups] = useState("");
  const [template, setTemplate] = useState<WaitlistTemplate>("round");
  const [config, setConfig] = useState<WaitlistConfig | null>(null);
  const [selectedFlowPageId, setSelectedFlowPageId] = useState<string | null>(null);
  const [snapshot, setSnapshot] = useState<string>("");
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const saveErrorToast = useRef<{ dismiss: () => void } | null>(null);
  const savingRef = useRef(false);
  const pendingSaveRef = useRef(false);
  const mountedRef = useRef(true);
  const [searchParams, setSearchParams] = useSearchParams();
  const panel = readWaitlistEditorPanel(searchParams.get("tab"));
  const openPanel = (next: WaitlistEditorPanel | null) => {
    const params = new URLSearchParams(searchParams);
    if (next) params.set("tab", next);
    else params.delete("tab");
    setSearchParams(params, { replace: true });
  };
  const [colorTarget, setColorTarget] = useState<string | null>(null);
  const [colorTargetInitial, setColorTargetInitial] = useState<string | null>(null);
  const [quickPicker, setQuickPicker] = useState<{
    x: number;
    y: number;
    target: string;
    value: string;
  } | null>(null);
  const handlePreviewColorClick = (event: MouseEvent<HTMLDivElement>) => {
    if (panel !== "colors") return;
    if (!canSetCustomColour) return;
    const element = (event.target as HTMLElement).closest<HTMLElement>("[data-wl-color]");
    const target = element?.getAttribute("data-wl-color");
    if (!element ||
      !target ||
      (!(WAITLIST_CUSTOM_COLOR_TARGETS as readonly string[]).includes(target) &&
        !/^section:[a-z0-9-]+:[a-z-]+$/i.test(target))
    ) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    const nextTarget = target;
    setColorTarget(nextTarget);
    const computed = getComputedStyle(element);
    const initial =
      cssColorToHex(target === "button" ? computed.backgroundColor : computed.color) ??
      "#74767f";
    setColorTargetInitial(initial);
    setQuickPicker({
      x: event.clientX,
      y: event.clientY,
      target: nextTarget,
      value: initial,
    });
  };
  const [statusUpdating, setStatusUpdating] = useState(false);
  const [closeOpen, setCloseOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [deleteConfirm, setDeleteConfirm] = useState("");

  // The editor owns the config once loaded: background refetches must never
  // clobber edits that auto-save has not flushed yet.
  const loadedIdRef = useRef<string | null>(null);
  useEffect(() => {
    if (!data || loadedIdRef.current === data.id) return;
    loadedIdRef.current = data.id;
    const normalized = normalizeWaitlistConfig(
      data.config,
      normalizeWaitlistTemplate(data.template),
      data.name,
    );
    setName(data.name);
    setSlug(data.slug);
    setMaxSignups(data.maxSignups ? String(data.maxSignups) : "");
    setTemplate(normalized.template);
    setConfig(normalized);
    setSnapshot(
      JSON.stringify({
        name: data.name,
        slug: data.slug,
        maxSignups: data.maxSignups ? String(data.maxSignups) : "",
        template: normalized.template,
        config: normalized,
      }),
    );
  }, [data]);

  useEffect(() => {
    if (!data || !activeProjectId) return;
    if (data.projectId !== activeProjectId) {
      navigate("/workspaces/waitlists", { replace: true });
    }
  }, [data?.projectId, activeProjectId, navigate]);

  const current = useMemo(
    () => (config ? { name, slug, maxSignups, template, config } : null),
    [config, maxSignups, name, slug, template],
  );

  // Prefer the connected custom domain in the publish tab once it is live.
  const domainsQuery = useQuery({
    queryKey: ["custom-domains", activeProjectId],
    queryFn: () => fetchDomains(activeProjectId as string),
    enabled: !!activeProjectId,
  });
  const customDomain = useMemo(() => {
    if (!id) return null;
    return (
      (domainsQuery.data?.domains ?? []).find(
        (domain) =>
          domain.targetType === "waitlist" && domain.targetId === id && domain.status === "active",
      ) ?? null
    );
  }, [domainsQuery.data, id]);

  const serialized = useMemo(() => (current ? JSON.stringify(current) : ""), [current]);
  const dirty = !!current && serialized !== snapshot;

  const savedState = useMemo(() => {
    try {
      return JSON.parse(snapshot) as {
        name: string;
        slug: string;
        maxSignups: string;
        template: WaitlistTemplate;
        config: WaitlistConfig;
      };
    } catch {
      return null;
    }
  }, [snapshot]);

  // Cancel reverts the whole draft to the last saved snapshot, the waitlist
  // saves as one document, so a single cancel must undo every edit.
  const resetDraft = () => {
    if (!savedState) return;
    setName(savedState.name);
    setSlug(savedState.slug);
    setMaxSignups(savedState.maxSignups ?? "");
    setTemplate(savedState.template);
    setConfig(savedState.config);
  };

  const updateConfig = (patch: Partial<WaitlistConfig>) => {
    setConfig((prev) => (prev ? { ...prev, ...patch } : prev));
  };

  const updateFlowPage = (id: string, patch: Partial<WaitlistFlowPage>) => {
    if (!config) return;
    updateConfig({
      flow: {
        ...config.flow,
        pages: config.flow.pages.map((page) =>
          page.id === id ? { ...page, ...patch } : page,
        ),
      },
    });
  };

  const flowPages = config?.flow.pages ?? [];
  const selectedFlowPageIndex = flowPages.findIndex((page) => page.id === selectedFlowPageId);
  const selectedFlowPage =
    selectedFlowPageIndex >= 0 ? flowPages[selectedFlowPageIndex] : null;

  useEffect(() => {
    if (!config?.flow.enabled || config.flow.pages.length === 0) {
      setSelectedFlowPageId(null);
      return;
    }
    setSelectedFlowPageId((current) =>
      current && config.flow.pages.some((page) => page.id === current)
        ? current
        : config.flow.pages[0].id,
    );
  }, [config?.flow.enabled, config?.flow.pages]);

  const selectTemplate = (option: WaitlistTemplate) => {
    if (!config) return;
    setTemplate(option);
    // Split always keeps a section below the hero, seed the waitlist flow
    // when switching to it.
    const needsSplitSection =
      option === "launch" && !config.sections.some((section) => section.type !== "footer");
    updateConfig(
      needsSplitSection
        ? { template: option, sections: [defaultSplitSection(), ...config.sections] }
        : { template: option },
    );
  };

  const previewCount = data?.subscriberCount ?? 0;
  const origin = typeof window !== "undefined" ? window.location.origin : "";
  const [copied, setCopied] = useState(false);
  const publicPath = publicWaitlistPath(slug);
  const sitePath = activeProject?.slug
    ? `${workspaceSiteOrigin(activeProject.slug)}${workspaceSiteWaitlistPath(slug)}`
    : `${origin}${publicPath}`;
  const publicHref = customDomain ? `https://${customDomain.hostname}/` : sitePath;
  const publicLabel = publicHref.replace(/^https?:\/\//, "").replace(/\/$/, "");
  const copyLink = () => {
    const url = customDomain ? `https://${customDomain.hostname}` : sitePath;
    navigator.clipboard?.writeText(url).catch(() => {});
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1400);
  };

  const save = async (announce = true): Promise<boolean> => {
    if (!config || !id) return false;
    if (savingRef.current) {
      pendingSaveRef.current = true;
      return false;
    }
    savingRef.current = true;
    setSaving(true);
    try {
      const parsedMaxSignups = maxSignups.trim() ? Number.parseInt(maxSignups, 10) : null;
      if (
        parsedMaxSignups !== null &&
        (!Number.isFinite(parsedMaxSignups) ||
          parsedMaxSignups < 1 ||
          parsedMaxSignups > WAITLIST_MAX_SIGNUPS_LIMIT)
      ) {
        throw new Error(
          `Maximum signups must be between 1 and ${WAITLIST_MAX_SIGNUPS_LIMIT.toLocaleString()}, or blank for no cap.`,
        );
      }
      const healedFields = normalizeFieldKeys(config.form.fields);
      // Field keys can be healed on save (blank or duplicate variables). Keep
      // flow pages pointing at the healed keys and drop deleted questions.
      const keyMap = new Map<string, string>();
      config.form.fields.forEach((field, index) => {
        const healed = healedFields[index];
        if (healed && healed.key !== field.key) keyMap.set(field.key, healed.key);
      });
      const validKeys = new Set(healedFields.map((field) => field.key));
      const hasStaleFlowKey = config.flow.pages.some((page) =>
        page.fieldKeys.some((key) => !validKeys.has(key) && !keyMap.has(key)),
      );
      const healedFlow =
        keyMap.size > 0 || hasStaleFlowKey
          ? {
              ...config.flow,
              pages: config.flow.pages.map((page) => ({
                ...page,
                fieldKeys: page.fieldKeys.flatMap((key) => {
                  const next = keyMap.get(key) ?? key;
                  return validKeys.has(next) ? [next] : [];
                }),
              })),
            }
          : config.flow;
      // Normalising keeps the stored flow complete: fields added in the Form
      // panel join the last page, deleted questions are dropped, and an
      // enabled flow always has at least one page.
      const normalizedFlow = normalizeWaitlistConfig(
        { ...config, form: { ...config.form, fields: healedFields }, flow: healedFlow },
        template,
        name,
      ).flow;
      const payload = {
        ...config,
        form: { ...config.form, fields: healedFields },
        flow: normalizedFlow,
      };
      const res = await fetch(`/api/waitlists/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({
          name: name.trim(),
          slug: slug.trim(),
          maxSignups: parsedMaxSignups,
          template,
          config: payload,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.message ?? "Failed to save");
      if (json.slug) setSlug(json.slug);
      const savedMaxSignups =
        typeof json.maxSignups === "number" ? String(json.maxSignups) : "";
      setMaxSignups(savedMaxSignups);
      const nextTemplate = (json.template as WaitlistTemplate) ?? template;
      setConfig(payload);
      setSnapshot(
        JSON.stringify({
          name: json.name ?? name.trim(),
          slug: json.slug ?? slug.trim(),
          maxSignups: savedMaxSignups,
          template: nextTemplate,
          config: payload,
        }),
      );
      setSaveError(null);
      saveErrorToast.current?.dismiss();
      saveErrorToast.current = null;
      // Keep the detail cache in step with the saved document. Without this,
      // re-entering the editor within the 5-minute stale window resurrects
      // the old name/slug/config and the next save writes it back.
      queryClient.setQueryData(queryKey, json);
      if (parsedMaxSignups !== (data?.maxSignups ?? null)) {
        void queryClient.invalidateQueries({
          queryKey: ["/api/featured/mine", activeProjectId],
        });
        void queryClient.invalidateQueries({ queryKey: ["/api/featured/choices"] });
      }
      void queryClient.invalidateQueries({ queryKey: [`/api/waitlists?projectId=${activeProjectId}`] });
      void queryClient.invalidateQueries({ queryKey: ["/api/waitlists", activeProjectId] });
      if (announce) toast({ title: "Waitlist saved", variant: "success" });
      return true;
    } catch (error) {
      const message = error instanceof Error ? error.message : "Failed to save";
      setSaveError(message);
      // Replace the previous failure toast so retries never stack duplicates,
      // and keep it visible even for background auto-saves, a failed save is
      // never silent.
      saveErrorToast.current?.dismiss();
      saveErrorToast.current = toast({
        title: "Could not save",
        description: message,
        variant: "destructive",
      });
      return false;
    } finally {
      savingRef.current = false;
      setSaving(false);
      if (pendingSaveRef.current) {
        pendingSaveRef.current = false;
        window.setTimeout(() => void saveRef.current?.(false), 0);
      }
    }
  };

  const saveRef = useRef(save);
  useEffect(() => {
    saveRef.current = save;
  });

  // Auto-save: persist shortly after every edit and keep retrying the same
  // payload until the server accepts it, so a dropped connection can't leave
  // edits stranded while the UI claims they were saved.
  const autoSaveAttempt = useRef("");
  useEffect(() => {
    if (!dirty) {
      autoSaveAttempt.current = "";
      return;
    }
    if (saving || !id) return;
    if (autoSaveAttempt.current === serialized) return;
    const timer = window.setTimeout(async () => {
      autoSaveAttempt.current = serialized;
      const ok = await save(false);
      // Failed saves re-arm the effect (via the saving → false transition) so
      // the next timer retries; successful ones clear dirty and stop it.
      if (!ok) autoSaveAttempt.current = "";
    }, 5000);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dirty, saving, serialized, id]);

  const dirtyRef = useRef(dirty);
  dirtyRef.current = dirty;
  const flushSave = useRef<() => void>(() => {});
  flushSave.current = () => {
    if (dirtyRef.current) void saveRef.current?.(false);
  };

  useEffect(() => {
    mountedRef.current = true;
    const flush = () => flushSave.current();
    const onVisibility = () => {
      if (document.visibilityState === "hidden") flush();
    };
    window.addEventListener("pagehide", flush);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      mountedRef.current = false;
      window.removeEventListener("pagehide", flush);
      document.removeEventListener("visibilitychange", onVisibility);
      flushSave.current();
    };
  }, []);

  useEditorSaveStatus(dirty, saving, () => flushSave.current(), saveError);

  const changeStatus = async (
    status: "draft" | "published" | "paused" | "closed",
  ): Promise<boolean> => {
    if (!id || statusUpdating || !canPublishWaitlist) return false;
    if (data?.status === "closed" && status !== "closed") return false;

    const previous = queryClient.getQueryData<WaitlistDetail>(queryKey);
    const revert = () => {
      queryClient.setQueryData<WaitlistDetail | undefined>(queryKey, (prev) =>
        prev
          ? {
              ...prev,
              status: previous?.status ?? prev.status,
              publishedAt: previous ? previous.publishedAt : prev.publishedAt,
            }
          : prev,
      );
    };

    // Flip immediately; the network confirms in the background.
    queryClient.setQueryData<WaitlistDetail | undefined>(queryKey, (prev) =>
      prev
        ? {
            ...prev,
            status,
            publishedAt:
              status === "published" || status === "closed"
                ? prev.publishedAt ?? new Date().toISOString()
                : prev.publishedAt,
          }
        : prev,
    );

    setStatusUpdating(true);
    try {
      // Publishing is independent of the draft save: the status patch only
      // touches `status`, so an unsaved or invalid draft must never swallow
      // the toggle. Flush the draft in the background afterwards instead.
      if (dirty) void save(false);
      const res = await fetch(`/api/waitlists/${id}/status`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ status }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.message ?? "Failed to update status");
      queryClient.setQueryData(queryKey, (prev: WaitlistDetail | undefined) =>
        prev ? { ...prev, status: json.status, publishedAt: json.publishedAt } : prev,
      );
      // Publishing changes what every other surface shows: the waitlist
      // lists on Home and Waitlists, the widget's Join tab, stats and
      // analytics. Mark them stale so a page opened right after the toggle
      // never renders the cached "Draft" state.
      const nextPublishedAt = json.publishedAt ?? null;
      for (const listKey of [
        [`/api/waitlists?projectId=${activeProjectId}`],
        ["/api/waitlists", activeProjectId],
      ]) {
        queryClient.setQueryData<Array<{ id: string; status: string; publishedAt?: string | null }>>(
          listKey,
          (prev) =>
            prev?.map((row) =>
              row.id === id
                ? { ...row, status: json.status, publishedAt: nextPublishedAt }
                : row,
            ),
        );
      }
      void queryClient.invalidateQueries({
        queryKey: [`/api/waitlists?projectId=${activeProjectId}`],
      });
      void queryClient.invalidateQueries({ queryKey: ["/api/waitlists", activeProjectId] });
      void queryClient.invalidateQueries({
        queryKey: ["/api/projects/waitlist-stats", activeProjectId],
      });
      void queryClient.invalidateQueries({ queryKey: ["/api/projects/analytics"] });
      void queryClient.invalidateQueries({ queryKey: ["widget", "mine", activeProjectId] });
      toast({
        title:
          status === "published"
            ? "Waitlist published"
            : status === "paused"
              ? "Signups paused"
              : status === "closed"
                ? "Waitlist closed permanently"
                : "Waitlist unpublished",
        variant: "success",
      });
      return true;
    } catch (error) {
      revert();
      toast({
        title: "Could not update status",
        description: error instanceof Error ? error.message : undefined,
        variant: "destructive",
      });
      return false;
    } finally {
      setStatusUpdating(false);
    }
  };

  const closeWaitlist = async () => {
    const ok = await changeStatus("closed");
    if (ok) setCloseOpen(false);
  };

  const remove = async () => {
    if (!id || !data || deleteConfirm !== data.name || !canDeleteWaitlist) return;
    setDeleting(true);
    try {
      const res = await fetch(`/api/waitlists/${id}`, { method: "DELETE", credentials: "include" });
      if (!res.ok) throw new Error("Failed to delete waitlist");
      await queryClient.invalidateQueries({ queryKey: [`/api/waitlists?projectId=${activeProjectId}`] });
      toast({ title: "Waitlist deleted", variant: "success" });
      navigate("/workspaces/waitlists");
    } catch (error) {
      toast({
        title: "Could not delete waitlist",
        description: error instanceof Error ? error.message : undefined,
        variant: "destructive",
      });
      setDeleting(false);
    }
  };

  if (loadFailed && !config) {
    return (
      <div className="flex-1 min-h-0 overflow-y-auto">
        <div className="mx-auto w-full max-w-3xl px-4 pb-10 pt-10 sm:px-6">
          <EmptyState
            icon={CircleAlert}
            title="Couldn't load this waitlist"
            description="Something went wrong while opening the editor. Your published page keeps working for visitors."
            actions={
              <>
                <Button design="pill" size="sm" onClick={() => void refetch()}>
                  Try again
                </Button>
                <Button
                  design="pill-ghost"
                  size="sm"
                  onClick={() => navigate("/workspaces/waitlists")}
                >
                  Back to waitlists
                </Button>
              </>
            }
          />
        </div>
      </div>
    );
  }

  if (isLoading || !config) {
    return (
      <DelayedFallback>
        <PreviewEditorSkeleton />
      </DelayedFallback>
    );
  }

  const published = data?.status === "published";
  const paused = data?.status === "paused";
  const closed = data?.status === "closed";
  // A paused or closed page is still live; only the signup form is disabled.
  const live = published || paused || closed;
  const capEnabled = maxSignups.trim() !== "";
  const capValue = Number(maxSignups) || 100;

  const setCapValue = (next: number) => {
    const bounded = Math.max(1, Math.min(WAITLIST_MAX_SIGNUPS_LIMIT, next));
    setMaxSignups(String(bounded));
  };

  const customColors = config.brand.colors ?? {};
  const colorTargetOptions: { key: string; label: string }[] = [
    ...WAITLIST_CUSTOM_COLOR_TARGETS.map((target) => ({
      key: target,
      label: `${WAITLIST_CUSTOM_COLOR_LABELS[target]} custom`,
    })),
    ...config.sections.flatMap((section) => {
      const parts = SECTION_COLOR_PARTS[section.type] ?? ["quoteText", "quoteAuthor"];
      const sectionLabel =
        section.heading.trim() || WAITLIST_SECTION_META[section.type].label;
      return parts.map((part) => ({
        key: `section:${section.id}:${part}`,
        label: `${sectionLabel} ${SECTION_COLOR_PART_LABELS[part] ?? part} custom`,
      }));
    }),
  ];
  const visibleCustomTargets = colorTargetOptions.filter(
    ({ key }) => customColors[key] || colorTarget === key,
  );
  const colorTargetLabel = (key: string) =>
    colorTargetOptions.find((option) => option.key === key)?.label ?? "Custom colour";
  const backgroundsForTarget = (target: string): string[] => {
    const dark = config.brand.theme === "dark";
    const page = dark ? "#0c0d10" : "#ffffff";
    const surface = dark ? "#141519" : "#ffffff";
    const subtle = dark ? "#191a1f" : "#f7f8fa";
    const hero = config.brand.background ?? config.brand.accent;
    if (target === "headline" || target === "subheadline" || target === "count") {
      if (config.template === "launch") return [hero];
      return [surface];
    }
    if (target === "note") {
      return config.template === "launch" ? [hero] : [surface];
    }
    if (target === "button") return [surface];
    if (target.startsWith("section:")) {
      const [, sectionId] = target.split(":");
      const section = config.sections.find((entry) => entry.id === sectionId);
      if (section?.type === "cta") return [hero];
      if (section?.type === "testimonials") return [subtle];
      return [page];
    }
    return [page];
  };
  const adaptHeroTextColors = (
    nextHero: string,
    colors: Record<string, string>,
  ): Record<string, string> => {
    const contrast = contrastTextFor(nextHero);
    const next = { ...colors };
    for (const [target, color] of Object.entries(next)) {
      const heroPart = (() => {
        if (target === "headline" || target === "subheadline" || target === "count") {
          return true;
        }
        if (!target.startsWith("section:")) return false;
        const [, sectionId, part] = target.split(":");
        const section = config.sections.find((entry) => entry.id === sectionId);
        return section?.type === "cta" && (part === "heading" || part === "body");
      })();
      if (heroPart && color.toLowerCase() === nextHero.toLowerCase()) {
        next[target] = contrast;
      }
    }
    return next;
  };
  const updateHeroBackground = (background: string | null) => {
    const nextHero = background ?? config.brand.accent;
    updateConfig({
      brand: {
        ...config.brand,
        background,
        colors: adaptHeroTextColors(nextHero, customColors),
      },
    });
  };
  const updateAccent = (accent: string) => {
    const nextHero = config.brand.background ?? accent;
    updateConfig({
      brand: {
        ...config.brand,
        accent,
        colors: adaptHeroTextColors(nextHero, customColors),
      },
    });
  };
  const setCustomColor = (target: string, color: string) => {
    updateConfig({
      brand: { ...config.brand, colors: { ...customColors, [target]: color } },
    });
    captureFeatureUse(FEATURE_FLAGS.setCustomColourWaitlist, { target });
  };
  const resetCustomColor = (target: string) => {
    const next = { ...customColors };
    delete next[target];
    updateConfig({ brand: { ...config.brand, colors: next } });
    if (colorTarget === target) {
      setColorTarget(null);
      setColorTargetInitial(null);
    }
  };

  // The published page takes the current workspace logo; the preview matches it.
  const previewConfig: WaitlistConfig = activeProject?.logoUrl
    ? { ...config, brand: { ...config.brand, logoUrl: activeProject.logoUrl } }
    : config;
  const preview = (
    <div
      className={cn("contents", panel === "colors" && "wl-color-pick")}
      onClickCapture={handlePreviewColorClick}
    >
      <WaitlistRenderer
        config={previewConfig}
        slug={slug || "preview"}
        count={previewCount}
        preview
        signupState={closed ? "closed" : paused ? "paused" : "open"}
        hideBranding={Boolean(activeProject?.hideBranding && (planInfo?.limits.hideBranding ?? true))}
        previewPageId={config.flow.enabled ? selectedFlowPage?.id : undefined}
      />
      {canSetCustomColour && quickPicker && (
        <QuickColorPicker
          x={quickPicker.x}
          y={quickPicker.y}
          value={customColors[quickPicker.target] ?? quickPicker.value}
          onChange={(color) => setCustomColor(quickPicker.target, color)}
          onClose={() => setQuickPicker(null)}
          disabledColors={backgroundsForTarget(quickPicker.target)}
        />
      )}
    </div>
  );

  const tools: PreviewEditorTool[] = [
    { id: "template", label: "Design", icon: LayoutTemplate },
    { id: "content", label: "Content", icon: Type },
    { id: "flow", label: "Pages", icon: Layers },
    { id: "form", label: "Form", icon: ClipboardList },
    { id: "publish", label: "Publish", icon: Share2, divider: true },
  ];

  return (
    <PreviewEditorShell
      preview={preview}
      tools={tools}
      activeTool={panel}
      activeToolId={
        panel === null ? undefined : panel === "colors" || panel === "sections" ? "template" : panel
      }
      onSelectTool={(tool) => openPanel(tool as WaitlistEditorPanel)}
      onCloseTool={() => openPanel(null)}
      closeOnPreviewClick={!dirty && panel !== "colors"}
      fullPageTool="publish"
      footer={
        dirty || saving ? (
          <SettingsSaveBar
            className="mt-0"
            hasChanges={dirty}
            isSaving={saving}
            onSave={() => void save(true)}
            onCancel={resetDraft}
          />
        ) : null
      }
      panel={
        <>
          {(panel === "content" || panel === "form") &&
            config.flow.enabled &&
            selectedFlowPage &&
            flowPages.length > 0 && (
              <div className="mb-5 rounded-[10px] border border-[hsl(var(--card-divider))] bg-[hsl(var(--card-fill))] p-3">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-[12px] font-medium text-fg-strong">Editing page</p>
                  <span className="text-[11px] tabular-nums text-fg-faint">
                    {selectedFlowPageIndex + 1} of {flowPages.length}
                  </span>
                </div>
                <div className="mt-2 flex items-center gap-2">
                  <TextButton
                    disabled={selectedFlowPageIndex <= 0}
                    onClick={() =>
                      setSelectedFlowPageId(flowPages[selectedFlowPageIndex - 1]?.id ?? null)
                    }
                  >
                    Previous
                  </TextButton>
                  <OptionDropdown
                    className="min-w-0 flex-1"
                    value={selectedFlowPage.id}
                    options={flowPages.map((page, index) => ({
                      value: page.id,
                      label: `${index + 1}. ${
                        page.title ||
                        page.eyebrow ||
                        WAITLIST_FLOW_PAGE_META[page.kind].label
                      }`,
                    }))}
                    onChange={(next) => setSelectedFlowPageId(next)}
                    aria-label="Editing page"
                  />
                  <TextButton
                    disabled={selectedFlowPageIndex >= flowPages.length - 1}
                    onClick={() =>
                      setSelectedFlowPageId(flowPages[selectedFlowPageIndex + 1]?.id ?? null)
                    }
                  >
                    Next
                  </TextButton>
                </div>
                <p className="mt-2 text-[11px] leading-snug text-fg-faint">
                  Copy applies to this page. Questions are assigned per page in Pages.
                </p>
              </div>
            )}
          {panel === "template" && (
            <div className="space-y-4">
              <DesignStepNav
                current="template"
                onSelect={(next) => openPanel(next)}
              />
              <div className="divide-y divide-[hsl(var(--card-divider))] border-y border-[hsl(var(--card-divider))]">
                {WAITLIST_PICKABLE_TEMPLATES.map((option) => {
                  const meta = WAITLIST_TEMPLATE_META[option];
                  const selected = template === option;
                  return (
                    <button
                      key={option}
                      type="button"
                      aria-pressed={selected}
                      onClick={() => selectTemplate(option)}
                      className={cn(
                        "flex w-full items-center gap-3 py-3 pr-2 text-left transition-colors",
                        selected ? "text-foreground" : "hover:bg-surface-hover/40",
                      )}
                    >
                      <TemplateThumb
                        template={option}
                        accent={config.brand.accent}
                        className="h-[54px] w-[84px] shrink-0"
                      />
                      <span className="min-w-0 flex-1">
                        <span className="block text-[13px] font-medium leading-tight text-fg-strong">
                          {meta.label}
                        </span>
                        <span className="mt-0.5 block text-[11.5px] leading-snug text-fg-warm">
                          {meta.blurb}
                        </span>
                      </span>
                      <span
                        className={cn(
                          "flex h-4 w-4 shrink-0 items-center justify-center rounded-full border transition-colors",
                          selected
                            ? "border-brand bg-brand text-brand-foreground"
                            : "border-border-strong",
                        )}
                      >
                        {selected ? <Check size={10} strokeWidth={3} /> : null}
                      </span>
                    </button>
                  );
                })}
              </div>
              <div className="flex items-center justify-between gap-3 pt-1">
                <p className="text-[11.5px] text-fg-faint">
                  Pick a design, then set colours and sections.
                </p>
                <TextButton onClick={() => openPanel("colors")}>
                  Next: Colours
                </TextButton>
              </div>
            </div>
          )}

          {panel === "content" && (
            <div className="space-y-8">
              {config.flow.enabled && selectedFlowPage ? (
                <LazyPanel>
                  <PageContentPanel
                    page={selectedFlowPage}
                    isLast={selectedFlowPageIndex === flowPages.length - 1}
                    fallbackCta={config.content.ctaLabel}
                    onChange={(patch) => updateFlowPage(selectedFlowPage.id, patch)}
                  />
                </LazyPanel>
              ) : (
                <SettingsSection cardless title="Page copy">
                  {template === "custom" && (
                    <div className="py-[14px]">
                      <LabeledInput
                        label="Eyebrow"
                        hint="A small line above the headline."
                        token={CONTENT_TOKENS.eyebrow}
                        value={config.content.eyebrow}
                        placeholder="Private early access"
                        onChange={(event) =>
                          updateConfig({
                            content: { ...config.content, eyebrow: event.target.value },
                          })
                        }
                      />
                    </div>
                  )}
                  <div className="py-[14px]">
                    <LabeledInput
                      label="Headline"
                      token={CONTENT_TOKENS.headline}
                      value={config.content.headline}
                      placeholder="Get early access"
                      onChange={(event) =>
                        updateConfig({
                          content: { ...config.content, headline: event.target.value },
                        })
                      }
                    />
                  </div>
                  <div className="py-[14px]">
                    <LabeledTextarea
                      label="Subheadline"
                      hint="One or two sentences. Plain language beats hype."
                      token={CONTENT_TOKENS.subheadline}
                      rows={3}
                      value={config.content.subheadline}
                      onChange={(event) =>
                        updateConfig({
                          content: { ...config.content, subheadline: event.target.value },
                        })
                      }
                    />
                  </div>
                  <div className="py-[14px]">
                    <LabeledInput
                      label="Button label"
                      token={CONTENT_TOKENS.ctaLabel}
                      value={config.content.ctaLabel}
                      placeholder="Request access"
                      onChange={(event) =>
                        updateConfig({
                          content: { ...config.content, ctaLabel: event.target.value },
                        })
                      }
                    />
                  </div>
                  <div className="py-[14px]">
                    <LabeledInput
                      label="Small print"
                      hint="Shown under the form."
                      token={CONTENT_TOKENS.note}
                      value={config.content.note}
                      placeholder="No spam. One email when your invite is ready."
                      onChange={(event) =>
                        updateConfig({ content: { ...config.content, note: event.target.value } })
                      }
                    />
                  </div>
                </SettingsSection>
              )}

              <SettingsSection cardless title="Signup form">
                <SettingsSwitchRow
                  label="Show member count"
                  description="Displays how many people have already joined."
                  checked={config.form.showCount}
                  onCheckedChange={(checked) =>
                    updateConfig({ form: { ...config.form, showCount: checked } })
                  }
                />
              </SettingsSection>

                  <SettingsSection cardless title="After signup">
                    <div className="py-[14px]">
                      <LabeledInput
                        label="Success headline"
                        value={config.success.headline}
                        onChange={(event) =>
                          updateConfig({ success: { ...config.success, headline: event.target.value } })
                        }
                      />
                    </div>
                    <div className="py-[14px]">
                      <LabeledTextarea
                        label="Success message"
                        rows={2}
                        value={config.success.body}
                        onChange={(event) =>
                          updateConfig({ success: { ...config.success, body: event.target.value } })
                        }
                      />
                    </div>
                    <SettingsSwitchRow
                      label="Offer a referral link"
                      description="After signup, members get a link to move up the list."
                      checked={config.success.showReferral}
                      onCheckedChange={(checked) =>
                        updateConfig({ success: { ...config.success, showReferral: checked } })
                      }
                    />
                  </SettingsSection>
                </div>
              )}

              {panel === "sections" && (
                <div className="space-y-8">
                  <DesignStepNav
                    current="sections"
                    onSelect={(next) => openPanel(next)}
                  />
                  <LazyPanel>
                    <SectionsPanel
                      config={config}
                      onChange={(sections) => updateConfig({ sections })}
                    />
                  </LazyPanel>
                </div>
              )}

              {panel === "flow" && (
                <div className="space-y-8">
                  <LazyPanel>
                    <FlowPanel
                      config={config}
                      onChange={(patch) => updateConfig(patch)}
                      onOpenForm={() => openPanel("form")}
                      onOpenContent={() => openPanel("content")}
                      selectedPageId={selectedFlowPage?.id ?? null}
                      onSelectPage={(next) => setSelectedFlowPageId(next)}
                    />
                  </LazyPanel>
                </div>
              )}

              {panel === "form" && (
                <div className="space-y-8">
                  {config.flow.enabled && (
                    <p className="rounded-[10px] border border-[hsl(var(--card-divider))] bg-[hsl(var(--card-fill))] px-3.5 py-3 text-[12px] leading-relaxed text-fg-warm">
                      {selectedFlowPage
                        ? `Page ${selectedFlowPageIndex + 1} has ${selectedFlowPage.fieldKeys.length} ${
                            selectedFlowPage.fieldKeys.length === 1 ? "question" : "questions"
                          }. `
                        : ""}
                      Add and edit fields here, then assign them per page in{" "}
                      <TextButton onClick={() => openPanel("flow")}>Pages</TextButton>. Fields
                      added here join the last page on save.
                    </p>
                  )}
                  <FieldsPanel
                    config={config}
                    onChange={(fields) => updateConfig({ form: { ...config.form, fields } })}
                  />
                </div>
              )}

              {panel === "colors" && (
                <div className="space-y-4">
                  <DesignStepNav
                    current="colors"
                    onSelect={(next) => openPanel(next)}
                  />
                  <SettingsSection cardless title="Colours">
                  {template !== "custom" && template !== "studio" && (
                    <SettingsColorRow
                      label="Hero background"
                      description={
                        template === "launch"
                          ? "The colour of the Split hero card."
                          : "The band behind the Classic signup card."
                      }
                      value={config.brand.background ?? config.brand.accent}
                      onChange={updateHeroBackground}
                    />
                  )}
                  <SettingsColorRow
                    label="Accent"
                    description="Used for links, marks and highlights."
                    value={config.brand.accent}
                    onChange={updateAccent}
                  />
                  <SettingsColorRow
                    label="Button"
                    description="The primary signup button."
                    value={config.brand.button ?? config.brand.accent}
                    onChange={(button) => updateConfig({ brand: { ...config.brand, button } })}
                  />
                  {template !== "studio" && (
                    <SettingsRow label="Theme" description="Applies to the published page and this preview.">
                      <OptionDropdown
                        className="w-[140px]"
                        aria-label="Theme"
                        value={config.brand.theme}
                        options={[
                          { value: "light", label: "Light" },
                          { value: "dark", label: "Dark" },
                        ]}
                        onChange={(theme) => updateConfig({ brand: { ...config.brand, theme } })}
                      />
                    </SettingsRow>
                  )}
                  </SettingsSection>

                  {canSetCustomColour && (
                  <SettingsSection cardless title="Custom colours">
                    <div className="py-[12px]">
                      <p className="text-[12px] leading-relaxed text-fg-muted">
                        Click any outlined text or the button in the preview, then choose its
                        colour. Each element is saved as a named custom colour.
                      </p>
                    </div>
                    {visibleCustomTargets.map(({ key }) => (
                      <SettingsRow
                        key={key}
                        label={colorTargetLabel(key)}
                        description={
                          customColors[key]
                            ? "Applied to the published page."
                            : "Pick a colour for this element."
                        }
                      >
                        <div className="flex items-center gap-3">
                          <ColorPicker
                            value={
                              customColors[key] ??
                              (colorTarget === key ? colorTargetInitial : null) ??
                              "#74767f"
                            }
                            onChange={(color) => setCustomColor(key, color)}
                            disabledColors={backgroundsForTarget(key)}
                          />
                          <TextButton
                            onClick={() => resetCustomColor(key)}
                            className="text-[11.5px] text-fg-muted hover:text-foreground"
                          >
                            Reset
                          </TextButton>
                        </div>
                      </SettingsRow>
                    ))}
                    {visibleCustomTargets.length === 0 && (
                      <div className="py-[12px]">
                        <p className="text-[12px] text-fg-muted">
                          No custom element colours yet.
                        </p>
                      </div>
                    )}
                  </SettingsSection>
                  )}

                  <div className="flex justify-end pt-1">
                    <TextButton onClick={() => openPanel("sections")}>
                      Next: Sections
                    </TextButton>
                  </div>
                </div>
              )}

              {panel === "publish" && (
                <div className="space-y-8">
                  <SettingsSection cardless title="Publishing">
                    <div className="py-[12px]">
                      <label
                        htmlFor="waitlist-name"
                        className="block text-[13.5px] font-medium leading-tight text-fg-strong"
                      >
                        Waitlist name
                      </label>
                      <TextInput
                        id="waitlist-name"
                        value={name}
                        placeholder="Acme private early access"
                        size="sm"
                        className="mt-2 w-full"
                        disabled={!canRenameWaitlist}
                        onChange={(event) => setName(event.target.value)}
                      />
                    </div>
                    <div className="py-[12px]">
                      <span className="block text-[13.5px] font-medium leading-tight text-fg-strong">
                        Public URL
                      </span>
                      <div className="mt-2 flex items-center gap-2 rounded-[10px] border border-border bg-background px-3 py-2">
                        <span className="min-w-0 flex-1 truncate font-mono text-[12px] text-foreground">
                          {publicLabel}
                        </span>
                        <IconButton
                          design="ghost"
                          size="xs"
                          icon={copied ? Check : Copy}
                          aria-label="Copy public URL"
                          title="Copy public URL"
                          onClick={copyLink}
                        />
                      </div>
                      <p className="mt-1.5 text-[11.5px] leading-relaxed text-fg-muted">
                        The public URL is fixed after publishing so shared links keep working.
                      </p>
                    </div>
                    <SettingsSwitchRow
                      label="Limit signups"
                      description="Pause the waitlist automatically when the cap is reached."
                      checked={capEnabled}
                      onCheckedChange={(checked) => setMaxSignups(checked ? "100" : "")}
                    />
                    {capEnabled && (
                      <SettingsRow
                        label="Signup cap"
                        description="The waitlist pauses at this many signups and the owner gets an email."
                      >
                        <div className="flex items-center gap-1.5">
                          <IconButton
                            design="outline"
                            size="xs"
                            icon={Minus}
                            aria-label="Decrease signup cap"
                            disabled={capValue <= 1}
                            onClick={() => setCapValue(capValue - 10)}
                          />
                          <span className="min-w-[56px] text-center text-[13px] font-medium tabular-nums text-foreground">
                            {capValue.toLocaleString()}
                          </span>
                          <IconButton
                            design="outline"
                            size="xs"
                            icon={Plus}
                            aria-label="Increase signup cap"
                            disabled={capValue >= WAITLIST_MAX_SIGNUPS_LIMIT}
                            onClick={() => setCapValue(capValue + 10)}
                          />
                        </div>
                      </SettingsRow>
                    )}
                    <SettingsRow
                      label="Publish"
                      description={
                        closed
                          ? "Permanently closed. The page stays visible, but signups are finished."
                          : live
                            ? `${paused ? "Signups paused" : "Accepting signups"}${
                                data?.publishedAt
                                  ? ` · since ${new Date(data.publishedAt).toLocaleDateString(
                                      undefined,
                                      { month: "short", day: "numeric" },
                                    )}`
                                  : ""
                              }.`
                            : "The page is still a draft. Publish it when it reads right."
                      }
                    >
                      {!closed && (
                        <TinyToggle
                          checked={live}
                          disabled={statusUpdating || !canPublishWaitlist}
                          onCheckedChange={(next) => changeStatus(next ? "published" : "draft")}
                          aria-label="Publish or unpublish the page"
                        />
                      )}
                    </SettingsRow>
                    {live && !closed && (
                      <SettingsRow
                        label="Pause signups"
                        description="Stop accepting new signups without unpublishing the page."
                      >
                        <TinyToggle
                          checked={paused}
                          disabled={statusUpdating || !canPublishWaitlist}
                          onCheckedChange={(next) =>
                            changeStatus(next ? "paused" : "published")
                          }
                          aria-label="Pause signups"
                        />
                      </SettingsRow>
                    )}
                    <SettingsRow
                      label="Close waitlist"
                      description={
                        closed
                          ? "This waitlist is permanently closed and cannot be reopened."
                          : "Permanently stops signups and closes the form. This cannot be undone."
                      }
                    >
                      <TinyToggle
                        checked={closed}
                        disabled={closed || statusUpdating}
                        onCheckedChange={(next) => {
                          if (next) setCloseOpen(true);
                        }}
                        aria-label="Permanently close the waitlist"
                      />
                    </SettingsRow>
                  </SettingsSection>

                  <SettingsSection cardless title="Links">
                    <SettingsDisplayRow
                      label="Rocko address"
                      description="Your free workspace address, included on every plan."
                    >
                      <span className="max-w-[220px] truncate font-mono text-[12px] text-fg-muted">
                        {publicLabel}
                      </span>
                    </SettingsDisplayRow>
                    <SettingsRow
                      label="Deployed URL"
                      description="Where people find your waitlist once it is live."
                    >
                      <div className="flex items-center gap-2">
                        <Button
                          design="pill-secondary"
                          size="xs"
                          icon={copied ? Check : Copy}
                          disabled={!live}
                          title={!live ? "Publish the waitlist before sharing its link" : undefined}
                          onClick={copyLink}
                        >
                          {copied ? "Copied" : "Copy link"}
                        </Button>
                        <Button
                          design="pill"
                          size="xs"
                          icon={ArrowUpRight}
                          disabled={!live}
                          title={!live ? "Publish your waitlist to view it live" : undefined}
                          onClick={() => window.open(publicHref, "_blank", "noopener,noreferrer")}
                        >
                          View deployed
                        </Button>
                      </div>
                    </SettingsRow>
                  </SettingsSection>

                  {canDeleteWaitlist && (
                  <SettingsSection cardless title="Danger zone">
                    {!deleting ? (
                      <>
                        <SettingsRow
                          label="Delete waitlist"
                          description="Permanently removes the page and every member on it."
                        >
                          <Button design="pill-destructive" size="xs" onClick={() => setDeleting(true)}>
                            Delete
                          </Button>
                        </SettingsRow>
                      </>
                    ) : (
                      <SettingsRow
                        label="Delete waitlist"
                        description={`Type "${data?.name}" to confirm.`}
                        align="start"
                      >
                        <div className="flex w-full flex-col gap-2.5 sm:w-48">
                          <TextInput
                            value={deleteConfirm}
                            size="sm"
                            onChange={(event) => setDeleteConfirm(event.target.value)}
                          />
                          <div className="flex gap-2">
                            <Button
                              design="pill-destructive"
                              size="xs"
                              disabled={deleteConfirm !== data?.name}
                              onClick={remove}
                            >
                              Delete forever
                            </Button>
                            <Button
                              design="pill-ghost"
                              size="xs"
                              onClick={() => {
                                setDeleting(false);
                                setDeleteConfirm("");
                              }}
                            >
                              Cancel
                            </Button>
                          </div>
                        </div>
                      </SettingsRow>
                    )}
                  </SettingsSection>
                  )}
                </div>
              )}

          <ModalCard
            open={closeOpen}
            onClose={() => {
              if (!statusUpdating) setCloseOpen(false);
            }}
            size="sm"
            title="Close this waitlist?"
            description="Closing is permanent. The page stays visible with a closed notice, but signups stop and the waitlist cannot be reopened."
            footer={
              <>
                <Button
                  design="pill-ghost"
                  size="sm"
                  type="button"
                  disabled={statusUpdating}
                  onClick={() => setCloseOpen(false)}
                >
                  Cancel
                </Button>
                <Button
                  design="pill-destructive"
                  size="sm"
                  type="button"
                  isLoading={statusUpdating}
                  onClick={() => void closeWaitlist()}
                >
                  Close permanently
                </Button>
              </>
            }
          >
            <p className="text-[12.5px] leading-relaxed text-fg-muted">
              Members and their data are kept. You can still delete the waitlist later.
            </p>
          </ModalCard>
        </>
      }
    />
  );
}
