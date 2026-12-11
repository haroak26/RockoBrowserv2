import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useParams, useSearchParams } from "wouter";
import {
  ArrowUpRight,
  Check,
  CircleAlert,
  Copy,
  Link2,
  Rocket,
} from "lucide-react";
import { Button } from "@/components/button";
import { TextInput } from "@/components/text-input";
import { EmptyState, ModalCard } from "@/components/ds";
import { PreviewEditorShell, type PreviewEditorTool } from "@/components/editor/PreviewEditorShell";
import { PreviewEditorSkeleton } from "@/components/editor/PreviewEditorSkeleton";
import { DelayedFallback } from "@/components/DelayedFallback";
import { fetchDomains } from "@/lib/custom-domains-api";
import { OpenDropdownBackdrop, OpenDropdownMenu } from "@/components/open-dropdown";
import {
  SettingsDisplayRow,
  SettingsRow,
  SettingsSaveBar,
  SettingsSection,
  SettingsSwitchRow,
} from "@/components/settings-ui";
import { CommunityPage } from "@/components/community/CommunityPage";
import { resolveStage } from "@/components/stage/StageGrid";
import {
  readCommunityEditorPanel,
  type CommunityEditorPanel,
} from "@/components/community/config-nav";
import {
  COMMUNITY_MAX_NAME,
  normalizeCommunityConfig,
  type CommunityConfig,
} from "@shared/community";
import {
  fetchCommunityInsights,
  type CommunityDraft,
  type CommunityMemberStats,
} from "@/lib/community-api";
import {
  fetchBoard,
  fetchBoardEditor,
  publishBoard as publishBoardApi,
  setBoardWaitlists,
  updateBoard,
  type BoardDto,
  type BoardEditorBoot,
  type BoardWaitlistDto,
} from "@/lib/boards-api";
import { useToast } from "@/hooks/use-toast";
import { useEditorSaveStatus } from "@/hooks/use-editor-save-status";
import { usePlan } from "@/hooks/use-user";
import { useProject } from "@/contexts/project-context";
import {
  publicBoardPath,
  publicWaitlistPath,
  workspaceSiteBoardUrl,
} from "@shared/public-urls";
import { cn } from "@/lib/utils";
import {
  FEATURE_FLAGS,
  useFeatureFlag,
} from "@/lib/feature-flags";

function BoardToolHeader({
  title,
  description,
  action,
}: {
  title: string;
  description: string;
  action?: ReactNode;
}) {
  return (
    <div className="flex items-start justify-between gap-4">
      <div className="min-w-0 flex-1">
        <h1 className="truncate font-sans text-[15px] font-medium leading-tight text-foreground">
          {title}
        </h1>
        <p className="mt-0.5 min-w-0 text-[12px] font-[450] leading-snug text-fg-warm">
          {description}
        </p>
      </div>
      {action && <div className="flex shrink-0 items-center gap-2">{action}</div>}
    </div>
  );
}


export default function CommunityEditorPage() {
  const { activeProject, activeProjectId, isLoading: projectLoading } = useProject();
  const { toast } = useToast();
  const { data: planInfo } = usePlan(activeProjectId);
  const queryClient = useQueryClient();
  const canRenameBoard = useFeatureFlag(FEATURE_FLAGS.renameBoard);
  const canPublishBoard = useFeatureFlag(FEATURE_FLAGS.publishBoard);
  const { id: routeBoardId } = useParams<{ id?: string }>();
  const [searchParams, setSearchParams] = useSearchParams();
  const panel = readCommunityEditorPanel(searchParams.get("tab"));
  const openPanel = (next: CommunityEditorPanel | null) => {
    const params = new URLSearchParams(searchParams);
    if (next) params.set("tab", next);
    else params.delete("tab");
    setSearchParams(params, { replace: true });
  };

  const insightsQuery = useQuery({
    queryKey: ["community-insights", activeProjectId],
    queryFn: () => fetchCommunityInsights(activeProjectId as string),
    enabled: Boolean(activeProjectId),
  });

  // Prefer the connected custom domain in the publish tab once it is live.
  const domainsQuery = useQuery({
    queryKey: ["custom-domains", activeProjectId],
    queryFn: () => fetchDomains(activeProjectId as string),
    enabled: Boolean(activeProjectId),
  });

  /**
   * One request for the whole editor boot (board list, target board, stacks,
   * waitlist links). Cached by project + requested board, so returning to the
   * editor renders instantly instead of replaying a list → detail waterfall.
   */
  const editorQuery = useQuery({
    queryKey: ["board-editor", activeProjectId, routeBoardId ?? "default"],
    queryFn: () => fetchBoardEditor(activeProjectId as string, routeBoardId),
    enabled: Boolean(activeProjectId),
    staleTime: 5 * 60 * 1000,
    // The editor owns its draft after boot; a background refetch must never
    // clobber edits that the auto-save has not flushed yet.
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });
  const customDomain = useMemo(
    () =>
      (domainsQuery.data?.domains ?? []).find(
        (domain) => domain.targetType === "community" && domain.status === "active",
      ) ?? null,
    [domainsQuery.data],
  );

  const [draft, setDraft] = useState<CommunityDraft | null>(null);
  const [snapshot, setSnapshot] = useState("");
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const saveErrorToast = useRef<{ dismiss: () => void } | null>(null);
  /** The load must succeed before edits are allowed, a failed fetch must
      never fall back to a blank draft that the next auto-save would write
      over the live community. */
  const [loadState, setLoadState] = useState<"loading" | "ready" | "error">("loading");
  const [loadError, setLoadError] = useState<string | null>(null);
  const loadedProjectRef = useRef<string | null>(null);
  const loadedBoardIdRef = useRef<string | null>(null);
  const savingRef = useRef(false);
  const pendingSaveRef = useRef<CommunityDraft | null>(null);
  const persistRef = useRef<((next: CommunityDraft, announce?: boolean) => Promise<CommunityDraft | null>) | null>(null);
  const draftRef = useRef<CommunityDraft | null>(null);
  const loadedSaveRef = useRef<(() => void) | null>(null);
  const [tagMenu, setTagMenu] = useState<string | null>(null);

  const [copied, setCopied] = useState(false);
  const [board, setBoard] = useState<BoardDto | null>(null);
  const boardIdRef = useRef<string | null>(null);
  const [waitlistLinks, setWaitlistLinks] = useState<BoardWaitlistDto[]>([]);
  const [memberStats, setMemberStats] = useState<CommunityMemberStats>({
    memberCount: 0,
    pendingCount: 0,
    referrals: 0,
  });
  const [linkingWaitlists, setLinkingWaitlists] = useState(false);
  const [launching, setLaunching] = useState(false);
  const [communitySaved, setCommunitySaved] = useState(false);

  useEffect(() => {
    const projectChanged =
      loadedProjectRef.current !== null && loadedProjectRef.current !== activeProjectId;
    loadedProjectRef.current = activeProjectId ?? null;
    if (projectChanged) {
      loadedBoardIdRef.current = null;
      setDraft(null);
      setSnapshot("");
    }

    if (!activeProjectId) {
      if (!projectLoading) {
        setLoadState("error");
        setLoadError("Select a workspace before editing its board.");
      }
      return;
    }

    if (editorQuery.isError) {
      setLoadState("error");
      setLoadError(
        editorQuery.error instanceof Error && editorQuery.error.message
          ? editorQuery.error.message
          : "Something went wrong while loading this board.",
      );
      return;
    }

    const boot = editorQuery.data;
    if (!boot) {
      setLoadState("loading");
      setLoadError(null);
      return;
    }

    // Once a board is open the local draft is authoritative; only re-apply
    // boot data when switching boards or after a failed load is retried.
    if (loadedBoardIdRef.current === boot.board.id && draftRef.current) return;
    loadedBoardIdRef.current = boot.board.id;

    const config = normalizeCommunityConfig(boot.board.config, boot.board.name);
    const activeStacks = boot.stacks.filter((stack) => !stack.archivedAt);
    if (activeStacks.length > 0) {
      config.tags = activeStacks.map((stack) => stack.name);
      config.tagColors = Object.fromEntries(
        activeStacks
          .filter((stack) => Boolean(stack.color))
          .map((stack) => [stack.name, stack.color as string]),
      );
    }
    config.visibility = boot.board.visibility;
    config.membersCanPost = boot.board.posting === "members";
    const nextDraft: CommunityDraft = {
      name: boot.board.name,
      slug: boot.board.slug,
      slugChanges: [],
      status:
        boot.board.status === "active" || boot.board.status === "quiet" ? "published" : "draft",
      publishedAt:
        boot.board.status === "active" || boot.board.status === "quiet"
          ? boot.board.createdAt
          : null,
      launchedAt:
        boot.board.status === "active" || boot.board.status === "quiet"
          ? boot.board.updatedAt
          : null,
      config,
    };
    boardIdRef.current = boot.board.id;
    setBoard(boot.board);
    setWaitlistLinks(boot.waitlists);
    setMemberStats({ memberCount: boot.board.memberCount, pendingCount: 0, referrals: 0 });
    setCommunitySaved(true);
    setDraft(nextDraft);
    setSnapshot(JSON.stringify(nextDraft));
    setLoadState("ready");
    setLoadError(null);
  }, [
    activeProjectId,
    projectLoading,
    editorQuery.data,
    editorQuery.isError,
    editorQuery.error,
  ]);

  const serialized = useMemo(() => (draft ? JSON.stringify(draft) : ""), [draft]);
  const dirty = !!draft && serialized !== snapshot;

  /** Keep the cached editor boot in step with saves so returning to the tab
      never shows an older board name/status for up to the query's staleTime. */
  const syncEditorCache = (updated: BoardDto) => {
    queryClient.setQueriesData<BoardEditorBoot>(
      { queryKey: ["board-editor", activeProjectId] },
      (current) =>
        current
          ? {
              ...current,
              board: current.board.id === updated.id ? updated : current.board,
              boards: current.boards.map((entry) =>
                entry.id === updated.id ? updated : entry,
              ),
            }
          : current,
    );
  };

  const update = (patch: Partial<CommunityDraft>) => {
    setDraft((prev) => (prev ? { ...prev, ...patch } : prev));
  };

  const updateConfig = (patch: Partial<CommunityConfig>) => {
    setDraft((prev) => (prev ? { ...prev, config: { ...prev.config, ...patch } } : prev));
  };

  const persist = async (next: CommunityDraft, announce = true): Promise<CommunityDraft | null> => {
    if (loadState !== "ready") return null;
    if (savingRef.current) {
      pendingSaveRef.current = next;
      return null;
    }
    savingRef.current = true;
    const requestKey = JSON.stringify(next);
    setSaving(true);
    try {
      const boardId = boardIdRef.current;
      if (!boardId) throw new Error("Board not loaded");
      const updated = await updateBoard(boardId, {
        name: next.name,
        description: next.config.tagline,
        visibility: next.config.visibility,
        posting: next.config.membersCanPost ? "members" : "team",
      });
      const saved: CommunityDraft = {
        ...next,
        name: updated.name,
        slug: updated.slug,
        config: normalizeCommunityConfig(next.config, updated.name),
      };
      boardIdRef.current = updated.id;
      setBoard(updated);
      syncEditorCache(updated);
      // Never clobber edits made while the request was in flight.
      setDraft((prev) => (prev && JSON.stringify(prev) !== requestKey ? prev : saved));
      setSnapshot(JSON.stringify(saved));
      if (activeProjectId) {
        setCommunitySaved(true);
        void queryClient.invalidateQueries({ queryKey: ["boards", activeProjectId] });
      }
      setSaveError(null);
      saveErrorToast.current?.dismiss();
      saveErrorToast.current = null;
      if (announce) toast({ title: "Board saved", variant: "success" });
      return saved;
    } catch (err) {
      const message = err instanceof Error ? err.message : "Failed to save board";
      setSaveError(message);
      // Replace the previous failure toast so retries never stack duplicates,
      // and keep it visible even for background auto-saves, a failed save is
      // never silent.
      saveErrorToast.current?.dismiss();
      saveErrorToast.current = toast({
        title: "Could not save board",
        description: message,
        variant: "destructive",
      });
      return null;
    } finally {
      savingRef.current = false;
      setSaving(false);
      const queued = pendingSaveRef.current;
      pendingSaveRef.current = null;
      if (queued) {
        window.setTimeout(() => void persistRef.current?.(queued, false), 0);
      }
    }
  };

  persistRef.current = persist;

  // Auto-save: persist shortly after every edit and keep retrying the same
  // payload until the server accepts it, so a dropped connection can't leave
  // edits stranded while the UI claims they were saved. Never runs before the
  // community has loaded for real.
  const autoSaveAttempt = useRef("");
  useEffect(() => {
    if (!dirty) {
      autoSaveAttempt.current = "";
      return;
    }
    if (saving || !draft || loadState !== "ready") return;
    if (autoSaveAttempt.current === serialized) return;
    const timer = window.setTimeout(async () => {
      autoSaveAttempt.current = serialized;
      const saved = await persist(draft, false);
      // Failed saves re-arm the effect (via the saving → false transition) so
      // the next timer retries; successful ones clear dirty and stop it.
      if (!saved) autoSaveAttempt.current = "";
    }, 5000);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dirty, saving, serialized, draft, loadState]);

  const dirtyRef = useRef(dirty);
  dirtyRef.current = dirty;
  draftRef.current = draft;
  loadedSaveRef.current = () => {
    const latest = draftRef.current;
    if (dirtyRef.current && latest) void persistRef.current?.(latest, false);
  };
  useEffect(() => {
    const flush = () => loadedSaveRef.current?.();
    const onVisibility = () => {
      if (document.visibilityState === "hidden") flush();
    };
    window.addEventListener("pagehide", flush);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.removeEventListener("pagehide", flush);
      document.removeEventListener("visibilitychange", onVisibility);
      flush();
    };
  }, []);

  useEditorSaveStatus(dirty && loadState === "ready", saving, () => loadedSaveRef.current?.(), saveError);

  const toggleWaitlist = async (waitlistId: string) => {
    const boardId = boardIdRef.current;
    if (!activeProjectId || !boardId || !communitySaved || linkingWaitlists) return;
    const previous = waitlistLinks;
    const next = waitlistLinks.map((link) =>
      link.id === waitlistId ? { ...link, linked: !link.linked } : link,
    );
    setWaitlistLinks(next);
    setLinkingWaitlists(true);
    try {
      await setBoardWaitlists(
        boardId,
        next.filter((link) => link.linked).map((link) => link.id),
      );
      const detail = await fetchBoard(boardId);
      setBoard(detail.board);
      setWaitlistLinks(detail.waitlists);
      setMemberStats((prev) => ({ ...prev, memberCount: detail.board.memberCount }));
    } catch (err) {
      setWaitlistLinks(previous);
      toast({
        title: "Could not update waitlists",
        description: err instanceof Error ? err.message : undefined,
        variant: "destructive",
      });
    } finally {
      setLinkingWaitlists(false);
    }
  };

  const currentStage = resolveStage(activeProject?.stage);

  /** Publishing opens the board to the current visibility. */
  const publishBoard = async (): Promise<boolean> => {
    if (!activeProjectId || launching || !canPublishBoard) return false;
    setLaunching(true);
    try {
      const boardId = boardIdRef.current;
      if (!boardId) throw new Error("Board not loaded");
      // Publish reads the stored row, so flush a pending edit first.
      let current = draft;
      if (dirty && current) {
        const saved = await persist(current, false);
        if (!saved) throw new Error("Could not save your board before publishing.");
        current = saved;
      }
      const updated = await publishBoardApi(boardId);
      setBoard(updated);
      syncEditorCache(updated);
      if (current) {
        const next = {
          ...current,
          status: "published" as const,
          launchedAt: updated.updatedAt,
        };
        setDraft(next);
        setSnapshot(JSON.stringify(next));
      }
      void queryClient.invalidateQueries({ queryKey: ["boards", activeProjectId] });
      toast({
        title: "Board published",
        description:
          current?.config.visibility === "private"
            ? "Approved members can now open the board."
            : "Anyone with the link can now open the board.",
        variant: "success",
      });
      return true;
    } catch (err) {
      toast({
        title: "Could not publish board",
        description: err instanceof Error ? err.message : undefined,
        variant: "destructive",
      });
      return false;
    } finally {
      setLaunching(false);
    }
  };

  const origin = typeof window !== "undefined" ? window.location.origin : "";
  const boardSlug = board?.slug ?? draft?.slug ?? "";
  const publicPath = publicBoardPath(boardSlug);
  const siteUrl =
    activeProject?.slug && boardSlug
      ? workspaceSiteBoardUrl(activeProject.slug, boardSlug)
      : `${origin}${publicPath}`;
  const publicHref = customDomain
    ? `https://${customDomain.hostname}${board?.isDefault ? "" : publicPath}`
    : siteUrl;
  const publicLabel = publicHref.replace(/^https?:\/\//, "").replace(/\/$/, "");

  const copyLink = () => {
    navigator.clipboard?.writeText(publicHref).catch(() => {});
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1400);
  };

  if (loadState === "error" && !draft) {
    return (
      <div className="flex-1 min-h-0 overflow-y-auto">
        <div className="mx-auto w-full max-w-3xl px-4 pb-10 pt-10 sm:px-6">
          <EmptyState
            icon={CircleAlert}
            title="Couldn't load this board"
            description={loadError ?? "Something went wrong while opening the editor."}
            actions={
              <Button design="pill" size="sm" onClick={() => void editorQuery.refetch()}>
                Try again
              </Button>
            }
          />
        </div>
      </div>
    );
  }

  if (!draft) {
    return (
      <DelayedFallback>
        <PreviewEditorSkeleton />
      </DelayedFallback>
    );
  }

  const { config } = draft;
  // Draft boards stay private until the publish gate passes.
  const published = Boolean(board && (board.status === "active" || board.status === "quiet"));

  // The published page takes the current workspace logo; the preview matches it.
  const previewConfig = activeProject?.logoUrl
    ? { ...config, logoUrl: activeProject.logoUrl }
    : config;
  const preview = (
    <CommunityPage
      config={previewConfig}
      slug={draft.slug || "preview"}
      launchedAt={draft.launchedAt}
      audience={
        !draft.launchedAt
          ? "closed"
          : config.visibility === "private"
            ? "private"
            : currentStage === "live"
              ? "public"
              : "waitlist"
      }
      preview
      changelogData={insightsQuery.data?.changelog}
      roadmapData={insightsQuery.data?.roadmap}
      changelogTagColors={insightsQuery.data?.tagColors}
      hideBranding={Boolean(activeProject?.hideBranding && (planInfo?.limits.hideBranding ?? true))}
    />
  );

  const tools: PreviewEditorTool[] = [
    { id: "connect", label: "Connect", icon: Link2, divider: true },
    { id: "publish", label: "Publish", icon: Rocket },
  ];

  return (
    <>
    <PreviewEditorShell
      preview={preview}
      tools={tools}
      activeTool={panel}
      onSelectTool={(tool) => openPanel(tool as CommunityEditorPanel)}
      onCloseTool={() => openPanel(null)}
      closeOnPreviewClick={!dirty}
      footer={
        dirty || saving ? (
          <SettingsSaveBar
            className="mt-0"
            hasChanges={dirty}
            isSaving={saving}
            onSave={() => {
              if (draft) void persist(draft);
            }}
            onCancel={() => {
              try {
                if (snapshot) setDraft(JSON.parse(snapshot) as CommunityDraft);
              } catch {
                /* snapshot is always valid JSON written by this page */
              }
            }}
          />
        ) : null
      }
      panel={
        <>
            {panel === "connect" && (
              <div className="space-y-6">
                <BoardToolHeader
                  title="Connect"
                  description="Choose which waitlists feed members into this board automatically."
                />
                <SettingsSection cardless title="Connected waitlists">
                  {!communitySaved ? (
                    <SettingsDisplayRow
                      label="Save your board first"
                      description="Once saved, connect the waitlists whose members should join."
                    >
                      <span className="text-[12px] text-fg-faint">Not saved yet</span>
                    </SettingsDisplayRow>
                  ) : waitlistLinks.length === 0 ? (
                    <SettingsDisplayRow
                      label="No waitlists yet"
                      description="Link a waitlist to give its confirmed subscribers access."
                    />
                  ) : (
                    waitlistLinks.map((link) => (
                      <SettingsSwitchRow
                        key={link.id}
                        label={link.name}
                        description={`Confirmed subscribers get access · ${publicWaitlistPath(link.slug)}`}
                        checked={link.linked}
                        disabled={linkingWaitlists}
                        onCheckedChange={() => void toggleWaitlist(link.id)}
                      />
                    ))
                  )}
                </SettingsSection>
              </div>
            )}

            {panel === "publish" && (
              <div className="space-y-8">
                <BoardToolHeader
                  title="Publish"
                  description="Publish this board, choose who can open it, and share the link."
                />
                <SettingsSection cardless title="Publishing">
                  <SettingsDisplayRow
                    label="Status"
                    description={
                      draft.launchedAt
                        ? "This board is live."
                        : "Publish when your tags and content are ready."
                    }
                  >
                    <span className="inline-flex items-center gap-1.5 text-[12px] font-medium text-fg-soft">
                      <span
                        aria-hidden="true"
                        className={cn(
                          "h-1.5 w-1.5 rounded-full",
                          draft.launchedAt ? "bg-success" : "bg-fg-faint",
                        )}
                      />
                      {draft.launchedAt ? "Live" : "Not published"}
                    </span>
                  </SettingsDisplayRow>

                  <SettingsSwitchRow
                    label="Private board"
                    description={
                      board?.isDefault
                        ? "The Main board stays public so its link keeps working."
                        : config.visibility === "private"
                          ? "Only approved members and your team can open this board."
                          : "Anyone with the link can open this board."
                    }
                    checked={config.visibility === "private"}
                    disabled={saving || Boolean(board?.isDefault)}
                    onCheckedChange={(checked) =>
                      updateConfig({ visibility: checked ? "private" : "public" })
                    }
                  />

                  {!draft.launchedAt && (
                    <SettingsRow
                      stack
                      label="Ready to publish?"
                      description={
                        config.visibility === "private"
                          ? "Approved members will be able to open the board."
                          : "Anyone with the link will be able to open the board."
                      }
                    >
                      {canPublishBoard && (
                        <Button
                          design="pill"
                          size="xs"
                          disabled={!communitySaved || saving}
                          isLoading={launching}
                          onClick={() => void publishBoard()}
                        >
                          Publish board
                        </Button>
                      )}
                    </SettingsRow>
                  )}

                  <SettingsRow label="Board link" description="Share this link with your members.">
                    <div className="flex items-center gap-2">
                      <Button
                        design="pill-secondary"
                        size="xs"
                        icon={copied ? Check : Copy}
                        onClick={copyLink}
                      >
                        {copied ? "Copied" : "Copy link"}
                      </Button>
                      <Button
                        design="pill"
                        size="xs"
                        icon={ArrowUpRight}
                        disabled={!published}
                        onClick={() => window.open(publicHref, "_blank", "noopener,noreferrer")}
                      >
                        Open board
                      </Button>
                    </div>
                  </SettingsRow>
                </SettingsSection>

                <SettingsSection cardless title="Board">
                  <div className="py-[12px]">
                    <label
                      htmlFor="board-name"
                      className="block text-[13.5px] font-medium leading-tight text-fg-strong"
                    >
                      Board name
                    </label>
                    <TextInput
                      id="board-name"
                      maxLength={COMMUNITY_MAX_NAME}
                      value={draft.name}
                      placeholder="Acme private early access"
                      size="sm"
                      className="mt-2 w-full"
                      disabled={!canRenameBoard}
                      onChange={(event) => update({ name: event.target.value })}
                    />
                  </div>
                  <SettingsDisplayRow label="Members" description="People with access to this board.">
                    <span className="text-[13px] tabular-nums text-muted-foreground">
                      {memberStats.memberCount.toLocaleString()}
                    </span>
                  </SettingsDisplayRow>
                  <SettingsDisplayRow
                    label="Rocko address"
                    description="Your free workspace address, included on every plan."
                  >
                    <span className="max-w-[220px] truncate font-mono text-[12px] text-fg-muted">
                      {publicLabel}
                    </span>
                  </SettingsDisplayRow>
                </SettingsSection>
              </div>
            )}
        </>
      }
    />
    </>
  );
}
