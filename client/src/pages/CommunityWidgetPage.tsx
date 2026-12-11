import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Check,
  Clock,
  Code,
  Copy,
  Inbox,
  MousePointerClick,
  Power,
  RefreshCw,
} from "lucide-react";
import { HugeiconsIcon } from "@hugeicons/react";
import { Button } from "@/components/button";
import { ColorPicker } from "@/components/color-picker";
import { MetricCard } from "@/components/ds";
import { PageSpinner } from "@/components/AppSpinner";
import { FeedbackWidgetPreview } from "@/components/community/feedback-widget-preview";
import { OptionDropdown } from "@/components/waitlist/editor/OptionDropdown";
import { OpenDropdown, OpenDropdownBackdrop } from "@/components/open-dropdown";
import { Panel, ReviewPageShell } from "@/components/review/bits";
import {
  GhostButton,
  SettingsSaveBar,
  SettingsRow,
  SettingsSection,
  SettingsSwitchRow,
  SettingsTextRow,
} from "@/components/settings-ui";
import { useProject } from "@/contexts/project-context";
import { useToast } from "@/hooks/use-toast";
import { cn } from "@/lib/utils";
import { WIDGET_LAUNCHER_ICON_COMPONENTS } from "@/lib/widget-launcher-icons";
import { enableMyWidget, fetchMyWidget, saveMyWidget } from "@/lib/widgets-api";
import {
  WIDGET_DEFAULT_ACCENT,
  WIDGET_LAUNCHER_ICON_KEYS,
  WIDGET_LAUNCHER_ICON_LABELS,
  WIDGET_PLACEHOLDER_MAX,
  WIDGET_SUBTITLE_MAX,
  WIDGET_TITLE_MAX,
  widgetConfigsEqual,
  type WidgetConfig,
  type WidgetJoinWaitlist,
  type WidgetLauncherMode,
  type WidgetPosition,
} from "@shared/widget";

/**
 * Widget dashboard. One surface for the whole widget lifecycle:
 * deploy the snippet, watch the connection flip the moment the widget is
 * first opened on the customer's site, then tune the few settings the embed
 * exposes. Once connected, the install details fold away so the live preview
 * and settings take the page. The widget UI itself lives in
 * components/community/feedback-widget.tsx and is shared with the embed.
 */

const POSITION_OPTIONS: { value: WidgetPosition; label: string }[] = [
  { value: "right", label: "Bottom right" },
  { value: "left", label: "Bottom left" },
];

/** What happens after "Enable widget", in order. */
const ENABLE_STEPS = [
  { title: "Turn it on", body: "Enables the widget for this workspace, nothing is public yet." },
  { title: "Paste the snippet", body: "One line before the closing </body> tag on your site." },
  {
    title: "Watch it connect",
    body: "The first visitor open flips it to Connected, metrics start there.",
  },
];

/** Remaining install steps once the widget is enabled but not yet seen. */
const CONNECT_STEPS = [
  { title: "Paste the snippet", body: "Just before the closing </body> tag." },
  { title: "Open your site", body: "Click the launcher once so the embed registers." },
  { title: "Watch it connect", body: "This page flips to Connected automatically." },
];

function timeAgo(iso: string): string {
  const then = Date.parse(iso);
  if (!Number.isFinite(then)) return "-";
  const seconds = Math.max(1, Math.floor((Date.now() - then) / 1000));
  if (seconds < 60) return "Just now";
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 30) return `${days}d ago`;
  return new Date(then).toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

function formatMoment(iso: string): string {
  return new Date(iso).toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

function StatusPill({ connected }: { connected: boolean }) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-semibold",
        connected ? "bg-success/10 text-success" : "bg-warning/10 text-warning",
      )}
    >
      <span
        aria-hidden
        className={cn(
          "h-1.5 w-1.5 rounded-full",
          connected ? "bg-success" : "animate-pulse bg-warning",
        )}
      />
      {connected ? "Connected" : "Waiting for first open"}
    </span>
  );
}

/**
 * Multi-select for the waitlists offered in the widget's Join tab. The menu
 * is portaled so the settings card's overflow clipping never hides it.
 */
function WaitlistMultiSelect({
  waitlists,
  value,
  onChange,
  disabled,
}: {
  waitlists: WidgetJoinWaitlist[];
  value: string[];
  onChange: (ids: string[]) => void;
  disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [position, setPosition] = useState({ top: 0, left: 0, width: 220 });
  const triggerRef = useRef<HTMLDivElement>(null);
  const selectable = waitlists.filter((waitlist) => waitlist.status !== "draft");
  const selected = selectable.filter((waitlist) => value.includes(waitlist.id));
  const summary =
    selected.length === 0
      ? "Select waitlists"
      : selected.length === 1
        ? selected[0].name
        : `${selected.length} waitlists selected`;

  const updatePosition = () => {
    const rect = triggerRef.current?.getBoundingClientRect();
    if (!rect) return;
    setPosition({
      top: rect.bottom + 6,
      left: Math.max(8, Math.min(rect.left, window.innerWidth - 248)),
      width: Math.max(rect.width, 220),
    });
  };

  useLayoutEffect(() => {
    if (open) updatePosition();
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onReflow = () => updatePosition();
    window.addEventListener("resize", onReflow);
    window.addEventListener("scroll", onReflow, true);
    return () => {
      window.removeEventListener("resize", onReflow);
      window.removeEventListener("scroll", onReflow, true);
    };
  }, [open]);

  const toggle = (id: string) => {
    onChange(
      value.includes(id) ? value.filter((entry) => entry !== id) : [...value, id],
    );
  };

  return (
    <div ref={triggerRef} className="relative w-[220px]">
      <OpenDropdown
        open={open}
        onClick={() => setOpen((current) => !current)}
        value={summary}
        disabled={disabled || selectable.length === 0}
        aria-label="Waitlists in the Join tab"
        aria-haspopup="listbox"
      />
      {open ? (
        <>
          <OpenDropdownBackdrop onClick={() => setOpen(false)} />
          {createPortal(
            <div
              role="listbox"
              aria-multiselectable="true"
              className="fixed z-[100] flex max-h-64 flex-col gap-1 overflow-y-auto rounded-[14px] border border-border bg-background p-1 shadow-md"
              style={{ top: position.top, left: position.left, width: position.width }}
            >
              {selectable.length === 0 ? (
                <p className="px-2 py-3 text-[12px] text-fg-muted">No waitlists yet</p>
              ) : (
                selectable.map((waitlist) => {
                  const checked = value.includes(waitlist.id);
                  return (
                    <button
                      key={waitlist.id}
                      type="button"
                      role="option"
                      aria-selected={checked}
                      onClick={() => toggle(waitlist.id)}
                      className={cn(
                        "flex w-full cursor-pointer items-center gap-2 rounded-[8px] border-none px-2 py-1.5 text-left text-[12.5px] font-medium transition-colors duration-100",
                        checked
                          ? "bg-surface-hover text-foreground"
                          : "text-fg-soft hover:bg-surface-hover",
                      )}
                    >
                      <span
                        className={cn(
                          "grid h-4 w-4 shrink-0 place-items-center rounded-[4px] border",
                          checked
                            ? "border-foreground bg-foreground text-background"
                            : "border-[hsl(var(--border-strong))] bg-background",
                        )}
                      >
                        {checked ? <Check size={11} strokeWidth={3} /> : null}
                      </span>
                      <span className="min-w-0 flex-1 truncate">{waitlist.name}</span>
                      <span className="shrink-0 text-[10.5px] font-[450] text-fg-faint">
                        {waitlist.status === "published"
                          ? `${waitlist.subscriberCount.toLocaleString()} joined`
                          : waitlist.status}
                      </span>
                    </button>
                  );
                })
              )}
            </div>,
            document.body,
          )}
        </>
      ) : null}
    </div>
  );
}

export default function CommunityWidgetPage() {
  const { activeProject, activeProjectId } = useProject();
  const queryClient = useQueryClient();
  const { toast } = useToast();

  const queryKey = ["widget", "mine", activeProjectId] as const;
  const {
    data: widget,
    isLoading,
    isError,
    refetch,
  } = useQuery({
    queryKey,
    queryFn: () => fetchMyWidget(activeProjectId ?? ""),
    enabled: !!activeProjectId,
    /* Counters (opens, submissions, "Last opened") must never render from the
       persisted cache: the global defaults keep data fresh for five minutes
       and skip focus refetches, which left the metrics frozen while testing
       the embed in another window. Always revalidate on mount and focus. */
    staleTime: 0,
    refetchOnMount: "always",
    refetchOnWindowFocus: true,
    // Fast poll until the install is proven, then a calm poll while the page
    // stays visible, so a visitor opening the widget shows up here live.
    // React Query pauses intervals in background tabs; a disabled widget has
    // nothing to watch.
    refetchInterval: (query) => {
      const status = query.state.data?.status;
      if (status === "pending") return 5000;
      return status === "connected" ? 10000 : false;
    },
  });

  const [draft, setDraft] = useState<WidgetConfig | null>(null);
  const [copied, setCopied] = useState(false);
  const [showSnippet, setShowSnippet] = useState(false);

  // A project switch always starts from a clean draft.
  useEffect(() => {
    setDraft(null);
    setShowSnippet(false);
  }, [activeProjectId]);

  useEffect(() => {
    if (widget && draft === null) setDraft(widget.config);
  }, [widget, draft]);

  const enableMutation = useMutation({
    mutationFn: () => {
      if (!activeProjectId) throw new Error("No workspace selected");
      return enableMyWidget(activeProjectId);
    },
    onSuccess: (updated) => {
      queryClient.setQueryData(queryKey, updated);
      setDraft(updated.config);
      toast({
        title: "Widget enabled",
        description: "Copy the snippet and paste it into your site.",
        variant: "success",
      });
    },
    onError: (error) =>
      toast({
        title: "Couldn't enable the widget",
        description: error instanceof Error ? error.message : undefined,
        variant: "destructive",
      }),
  });

  // Branding is a workspace-level setting stamped onto the widget payload; it
  // is not editable here, so it must not keep the save bar permanently dirty.
  const hasChanges = Boolean(
    draft &&
      widget &&
      !widgetConfigsEqual(
        { ...draft, hideBranding: false },
        { ...widget.config, hideBranding: false },
      ),
  );

  const saveMutation = useMutation({
    mutationFn: async () => {
      if (!activeProjectId || !draft) throw new Error("Nothing to save");
      return saveMyWidget(activeProjectId, draft);
    },
    onSuccess: (updated) => {
      queryClient.setQueryData(queryKey, updated);
      setDraft(updated.config);
      toast({ title: "Widget settings saved", variant: "success" });
    },
    onError: (error) => {
      toast({
        title: "Couldn't save settings",
        description: error instanceof Error ? error.message : undefined,
        variant: "destructive",
      });
    },
  });

  const copySnippet = async () => {
    if (!widget) return;
    try {
      await navigator.clipboard.writeText(widget.embedSnippet);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      toast({
        title: "Couldn't copy the snippet",
        description: "Select the code and copy it manually.",
        variant: "destructive",
      });
    }
  };

  const connected = widget?.status === "connected";
  const accentColor = draft?.accentColor ?? activeProject?.brandColor ?? WIDGET_DEFAULT_ACCENT;
  const launcherLogoUrl = widget?.community?.logoUrl ?? activeProject?.logoUrl ?? null;
  const hasLauncherLogo = Boolean(launcherLogoUrl);

  const snippetBlock = widget ? (
    <div className="relative">
      {/* Wraps instead of scrolling on narrow screens, a snippet hidden off
          the right edge reads as broken. */}
      <pre className="overflow-x-auto rounded-[10px] border border-[hsl(var(--card-divider))] bg-[hsl(var(--surface-hover))] p-3 pr-12 text-[12px] leading-relaxed text-foreground">
        <code className="whitespace-pre-wrap [overflow-wrap:anywhere]">{widget.embedSnippet}</code>
      </pre>
      <Button
        design="ghost"
        size="xs"
        onClick={copySnippet}
        aria-label="Copy embed snippet"
        className="absolute right-1.5 top-1.5"
      >
        {copied ? <Check size={12} strokeWidth={2.4} /> : <Copy size={12} strokeWidth={2} />}
        {copied ? "Copied" : "Copy"}
      </Button>
    </div>
  ) : null;

  if (isError) {
    return (
      <ReviewPageShell
        title="Widget"
        description="Embed the feedback widget on your site, then track how visitors use it."
        maxWidth="max-w-5xl"
      >
        <div className="flex flex-col items-center gap-4 py-20 text-center">
          <p className="text-[14px] font-medium text-foreground">Couldn't load the widget</p>
          <p className="max-w-[360px] text-[12.5px] leading-relaxed text-fg-muted">
            Check your connection and try again. Your widget settings are safe.
          </p>
          <Button design="pill" size="sm" onClick={() => void refetch()}>
            Try again
          </Button>
        </div>
      </ReviewPageShell>
    );
  }

  return (
    <ReviewPageShell
      title="Widget"
      description="Embed the feedback widget on your site, then track how visitors use it."
      maxWidth="max-w-5xl"
    >
      {isLoading || !widget || !draft ? (
        <PageSpinner label="Loading widget…" />
      ) : widget.status === "disabled" ? (
        /* ── Off: the widget is opt-in, so the first screen is the switch ── */
        <div className="pb-16">
          <Panel
            title="Turn on the feedback widget"
            description="One line of code adds a feedback panel to any page of your site, no build step, no plugin."
            meta={
              <span className="inline-flex items-center gap-1.5 rounded-full bg-warning/10 px-2.5 py-1 text-[11px] font-semibold text-warning">
                Off
              </span>
            }
          >
            <ol className="grid gap-3 sm:grid-cols-3">
              {ENABLE_STEPS.map((step, index) => (
                <li
                  key={step.title}
                  className="rounded-[10px] border border-[hsl(var(--card-divider))] bg-page p-3.5"
                >
                  <span className="grid h-6 w-6 place-items-center rounded-full bg-surface-hover text-[11px] font-semibold text-fg-muted">
                    {index + 1}
                  </span>
                  <p className="mt-2 text-[13px] font-medium leading-snug text-foreground">
                    {step.title}
                  </p>
                  <p className="mt-0.5 text-[12px] font-[450] leading-[1.6] text-fg-muted">
                    {step.body}
                  </p>
                </li>
              ))}
            </ol>

            <div className="mt-4 flex flex-wrap items-center gap-3">
              <Button
                design="pill"
                size="sm"
                icon={Power}
                isLoading={enableMutation.isPending}
                onClick={() => enableMutation.mutate()}
              >
                Enable widget
              </Button>
              <p className="text-[12px] font-[450] text-fg-warm">
                You&rsquo;ll get the embed snippet right after, nothing goes public until it is
                on your site.
              </p>
            </div>
          </Panel>
        </div>
      ) : (
        <div className="space-y-8 pb-16">
          {/* ── Deploy: prominent until proven, then a slim status strip ── */}
          {connected ? (
            <div className="overflow-hidden rounded-[12px] border border-[hsl(var(--card-divider))] bg-[hsl(var(--card-fill))]">
              <div className="flex flex-wrap items-center gap-3 px-3.5 py-3">
                <span className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-success/10 text-success">
                  <Check size={14} strokeWidth={2.4} />
                </span>
                <div className="min-w-0 flex-1">
                  <p className="text-[13px] font-medium leading-tight text-foreground">
                    Widget is live
                  </p>
                  <p className="mt-0.5 text-[12px] font-[450] leading-snug text-fg-warm">
                    {widget.firstOpenedAt
                      ? `Connected ${formatMoment(widget.firstOpenedAt)}, opens and feedback are counted below.`
                      : "The snippet is installed, opens and feedback are counted below."}
                  </p>
                </div>
                <GhostButton
                  onClick={() => setShowSnippet((value) => !value)}
                  aria-expanded={showSnippet}
                  className="shrink-0"
                >
                  <Code size={12} strokeWidth={2} />
                  {showSnippet ? "Hide snippet" : "Snippet"}
                </GhostButton>
              </div>
              {showSnippet && (
                <div className="border-t border-[hsl(var(--card-divider))] px-3.5 py-3">
                  {snippetBlock}
                  <p className="mt-2 text-[12px] font-[450] leading-snug text-fg-warm">
                    Paste this just before the closing &lt;/body&gt; tag on your site.
                  </p>
                </div>
              )}
            </div>
          ) : (
            <Panel
              title="Deploy your widget"
              description="Paste this snippet just before the closing </body> tag on your site."
              meta={<StatusPill connected={false} />}
            >
              <div className="grid gap-4 md:grid-cols-[minmax(0,1fr)_200px]">
                <div className="min-w-0">
                  {snippetBlock}
                  <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-2">
                    <p className="min-w-0 flex-1 text-[12px] font-[450] leading-snug text-fg-warm">
                      Open your site and click the widget launcher once, this page flips to
                      Connected automatically.
                    </p>
                    <GhostButton onClick={() => void refetch()} className="shrink-0">
                      <RefreshCw size={12} strokeWidth={2} />
                      Check now
                    </GhostButton>
                  </div>
                </div>
                <ol className="space-y-3 self-start rounded-[10px] border border-[hsl(var(--card-divider))] bg-page p-3.5">
                  {CONNECT_STEPS.map((step, index) => (
                    <li key={step.title} className="flex gap-2.5">
                      <span className="grid h-5 w-5 shrink-0 place-items-center rounded-full bg-surface-hover text-[10.5px] font-semibold text-fg-muted">
                        {index + 1}
                      </span>
                      <div className="min-w-0">
                        <p className="text-[12.5px] font-medium leading-tight text-foreground">
                          {step.title}
                        </p>
                        <p className="mt-0.5 text-[11.5px] font-[450] leading-snug text-fg-muted">
                          {step.body}
                        </p>
                      </div>
                    </li>
                  ))}
                </ol>
              </div>
            </Panel>
          )}

          {/* ── Metrics: only once the install is proven ───────────────── */}
          {connected && (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
              <MetricCard
                label="Widget opens"
                value={widget.openCount.toLocaleString()}
                hint="Every time a visitor opens the panel"
                icon={MousePointerClick}
                tone="brand"
              />
              <MetricCard
                label="Feedback received"
                value={widget.submissionCount.toLocaleString()}
                hint="Notes sent through the widget"
                icon={Inbox}
                tone="success"
              />
              <MetricCard
                label="Last opened"
                value={widget.lastOpenedAt ? timeAgo(widget.lastOpenedAt) : "-"}
                hint={widget.lastOpenedAt ? "Most recent visitor session" : "No opens yet"}
                icon={Clock}
                tone="neutral"
              />
            </div>
          )}

          {/* ── Settings + live preview ────────────────────────────────── */}
          <div className="grid items-start gap-8 lg:grid-cols-[minmax(0,1fr)_404px]">
            <div>
              <SettingsSection
                title="Widget settings"
                action={
                  hasChanges ? (
                    <span className="text-[12px] font-[450] text-fg-warm">Unsaved changes</span>
                  ) : undefined
                }
              >
                <SettingsTextRow
                  label="Title"
                  description="Label for the feedback page in the widget menu"
                  value={draft.title}
                  maxLength={WIDGET_TITLE_MAX}
                  onChange={(e) => setDraft({ ...draft, title: e.target.value })}
                />
                <SettingsTextRow
                  label="Subtitle"
                  description="One line under the form heading"
                  value={draft.subtitle}
                  maxLength={WIDGET_SUBTITLE_MAX}
                  onChange={(e) => setDraft({ ...draft, subtitle: e.target.value })}
                />
                <SettingsTextRow
                  label="Placeholder"
                  description="Prompt inside the message box"
                  value={draft.placeholder}
                  maxLength={WIDGET_PLACEHOLDER_MAX}
                  onChange={(e) => setDraft({ ...draft, placeholder: e.target.value })}
                />
                <SettingsRow label="Accent colour" description="Launcher button and send action">
                  <ColorPicker
                    value={accentColor}
                    onChange={(color) => setDraft({ ...draft, accentColor: color })}
                  />
                </SettingsRow>
                <SettingsRow label="Position" description="Corner the launcher sits in">
                  <OptionDropdown
                    value={draft.position}
                    onChange={(position) => setDraft({ ...draft, position })}
                    options={POSITION_OPTIONS}
                    aria-label="Position"
                    className="w-[170px]"
                  />
                </SettingsRow>
                <SettingsRow
                  label="Launcher"
                  description={
                    hasLauncherLogo
                      ? "Show your logo or a preset mark on the button"
                      : "Add a workspace logo to use the logo option"
                  }
                >
                  <div className="inline-flex rounded-[8px] border border-[hsl(var(--card-divider))] bg-surface-hover p-0.5">
                    {(["icon", "logo"] as WidgetLauncherMode[]).map((mode) => {
                      const active = draft.launcherMode === mode;
                      const disabled = mode === "logo" && !hasLauncherLogo;
                      return (
                        <button
                          key={mode}
                          type="button"
                          onClick={() => setDraft({ ...draft, launcherMode: mode })}
                          disabled={disabled}
                          aria-pressed={active}
                          className={cn(
                            "h-7 rounded-[6px] px-3 text-[12px] font-medium transition-colors",
                            active
                              ? "bg-background text-foreground shadow-[0_1px_2px_rgba(16,24,40,0.08)]"
                              : "text-fg-muted hover:text-foreground",
                            disabled && "cursor-not-allowed opacity-40 hover:text-fg-muted",
                          )}
                        >
                          {mode === "icon" ? "Icon" : "Logo"}
                        </button>
                      );
                    })}
                  </div>
                </SettingsRow>
                {draft.launcherMode === "icon" && (
                  <div className="py-[12px]">
                    <p className="text-[13.5px] font-medium leading-tight text-fg-strong">
                      Launcher icon
                    </p>
                    <p className="mt-0.5 text-[12px] font-[450] leading-tight text-fg-warm">
                      Pick the mark shown on the button.
                    </p>
                    <div className="mt-2.5 flex flex-wrap gap-2">
                      {WIDGET_LAUNCHER_ICON_KEYS.map((key) => {
                        const Icon = WIDGET_LAUNCHER_ICON_COMPONENTS[key];
                        const selected = draft.launcherIcon === key;
                        return (
                          <button
                            key={key}
                            type="button"
                            title={WIDGET_LAUNCHER_ICON_LABELS[key]}
                            aria-label={WIDGET_LAUNCHER_ICON_LABELS[key]}
                            aria-pressed={selected}
                            onClick={() => setDraft({ ...draft, launcherIcon: key })}
                            className={cn(
                              "grid h-9 w-9 place-items-center rounded-[8px] border transition-colors",
                              selected
                                ? "border-foreground bg-foreground text-background"
                                : "border-[hsl(var(--card-divider))] bg-background text-fg-muted hover:border-[hsl(var(--border-strong))] hover:text-foreground",
                            )}
                          >
                            <HugeiconsIcon icon={Icon} size={16} strokeWidth={1.9} />
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}
                <SettingsSwitchRow
                  label="Join tab"
                  description="Let visitors subscribe to a waitlist without leaving the widget."
                  checked={draft.joinEnabled}
                  onCheckedChange={(joinEnabled) => setDraft({ ...draft, joinEnabled })}
                />
                {draft.joinEnabled && (
                  <SettingsRow
                    label="Waitlists"
                    description="Pick which waitlists the Join tab offers. Leave empty to offer every published waitlist."
                  >
                    {widget.availableWaitlists.some(
                      (waitlist) => waitlist.status !== "draft",
                    ) ? (
                      <WaitlistMultiSelect
                        waitlists={widget.availableWaitlists}
                        value={draft.joinWaitlistIds}
                        onChange={(joinWaitlistIds) =>
                          setDraft({ ...draft, joinWaitlistIds })
                        }
                      />
                    ) : (
                      <span className="text-[12px] font-[450] text-fg-warm">
                        Publish a waitlist first
                      </span>
                    )}
                  </SettingsRow>
                )}
              </SettingsSection>
              <SettingsSaveBar
                onSave={() => saveMutation.mutate()}
                isSaving={saveMutation.isPending}
                hasChanges={hasChanges}
                saveLabel="Save"
              />
            </div>

            {/* The real widget, fed by the unsaved draft, colour and copy
                edits show up here the moment they change. */}
            <div className="lg:sticky lg:top-6">
              <p className="mb-3 text-[15px] font-medium leading-tight text-foreground">
                Live preview
              </p>
              <FeedbackWidgetPreview
                title={draft.title}
                subtitle={draft.subtitle}
                placeholder={draft.placeholder}
                accentColor={accentColor}
                hideBranding={widget.config.hideBranding}
                logoUrl={launcherLogoUrl}
                launcherMode={draft.launcherMode}
                launcherIcon={draft.launcherIcon}
                projectName={
                  activeProject?.name ??
                  widget.community?.projectName ??
                  widget.community?.name
                }
                content={widget.content}
                joinWaitlists={
                  draft.joinEnabled
                    ? widget.availableWaitlists.filter(
                        (waitlist) =>
                          waitlist.status !== "draft" &&
                          (draft.joinWaitlistIds.length === 0 ||
                            draft.joinWaitlistIds.includes(waitlist.id)),
                      )
                    : []
                }
              />
            </div>
          </div>
        </div>
      )}
    </ReviewPageShell>
  );
}
