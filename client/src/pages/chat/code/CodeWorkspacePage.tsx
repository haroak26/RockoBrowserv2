import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useLocation, useSearch } from "wouter";
import { useIsMobile } from "@/hooks/use-mobile";
import { useUser } from "@/hooks/use-user";
import {
  Check,
  ExternalLink,
  GitBranch,
  GitPullRequest,
  MoreVertical,
  Pause,
  Play,
  Plus,
  RefreshCw,
  ShieldAlert,
  Trash2,
  X,
} from "lucide-react";
import type {
  CodeMode,
  CodePermission,
  CodeShipResult,
  CodeStatus,
  CodeWorkspace,
  CodeSessionInfo,
} from "@shared/rocko-code/types";
import { HugeiconsIcon, type IconSvgElement } from "@hugeicons/react";
import {
  ComputerIcon,
  ConsoleIcon,
  FileDiffIcon,
  FileScriptIcon,
  GitBranchIcon,
  Search01Icon,
  TerminalIcon,
} from "@hugeicons/core-free-icons";
import { Button, IconButton } from "@/components/button";
import {
  OpenDropdownBackdrop,
  OpenDropdownItem,
  OpenDropdownMenu,
} from "@/components/open-dropdown";
import { TextInput, Textarea } from "@/components/text-input";
import {
  EmptyState,
  MICRO_LABEL,
  RockoModal,
} from "@/components/rocko";
import { cn } from "@/lib/utils";
import {
  abortCodeRun,
  createCodeSession,
  decideCodePermission,
  deleteCodeWorkspace,
  getCodeWorkspace,
  loadCodeDiff,
  loadCodeFileDiff,
  loadCodeMessages,
  loadCodeSessions,
  loadCodeStatus,
  runCodeWorkspace,
  sendCodePrompt,
  shipCodeWorkspace,
  sleepCodeWorkspace,
  stopCodeWorkspaceRun,
  wakeCodeWorkspace,
  CodeRequestError,
} from "./code-api";
import {
  applyCodeEvent,
  codeViewHasContent,
  createCodeView,
  lastUserPrompt,
  type CodeView,
} from "./code-turn-machine";
import { useCodeStream } from "./useCodeStream";
import { CodeChangesPanel, CodeDiffModal, CodeGitPanel } from "./CodeDiff";
import {
  CodeComposer,
  type CodeComposerAttachment,
  type CodeComposerSubmitOptions,
} from "./CodeComposer";
import { CodeEditor } from "./CodeEditor";
import { CodeFileTree } from "./CodeFileTree";
import { CodeSearch } from "./CodeSearch";
import { CodeShell, type CodeShellHandle, type ShellStatus } from "./CodeShell";
import { CodeConsole } from "./CodeConsole";
import { RepoPreview } from "./RepoPreview";

function statusLabel(status: CodeWorkspace["status"]): string {
  switch (status) {
    case "creating":
      return "Preparing";
    case "cloning":
      return "Cloning";
    case "starting":
      return "Starting";
    case "sleeping":
      return "Sleeping";
    case "error":
      return "Needs attention";
    default:
      return "Ready";
  }
}

function PermissionCard({
  permission,
  onDecide,
}: {
  permission: CodePermission;
  onDecide: (response: "once" | "always" | "reject") => Promise<void>;
}) {
  const [busy, setBusy] = useState<string | null>(null);
  const decide = (response: "once" | "always" | "reject") => {
    if (busy) return;
    setBusy(response);
    void onDecide(response).finally(() => setBusy(null));
  };
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-[14px] bg-[var(--rocko-sidebar-deep)] p-2.5">
      <div className="flex min-w-0 flex-1 items-center gap-2.5">
        <span className="grid size-8 shrink-0 place-items-center rounded-[10px] bg-[var(--rocko-sidebar)]">
          <ShieldAlert className="size-4 text-[var(--rocko-mid)]" strokeWidth={1.8} />
        </span>
        <div className="min-w-0">
          <p className="truncate text-[12.5px] font-medium text-[var(--rocko-ink-soft)]">
            {permission.title || "Approval needed"}
          </p>
          <p className="mt-0.5 truncate text-[11px] text-[var(--rocko-muted)]">
            Rocko Code wants to use {permission.type}.
          </p>
        </div>
      </div>
      <div className="flex items-center gap-1.5">
        <Button
          type="button"
          size="xs"
          design="outline"
          isLoading={busy === "reject"}
          onClick={() => decide("reject")}
        >
          Deny
        </Button>
        <Button
          type="button"
          size="xs"
          design="secondary"
          isLoading={busy === "always"}
          onClick={() => decide("always")}
        >
          Allow always
        </Button>
        <Button
          type="button"
          size="xs"
          isLoading={busy === "once"}
          onClick={() => decide("once")}
        >
          Allow once
        </Button>
      </div>
    </div>
  );
}

type EditorTab =
  | "files"
  | "preview"
  | "search"
  | "shell"
  | "console"
  | "changes"
  | "git";

const EDITOR_TABS: { id: EditorTab; label: string; description: string; icon: IconSvgElement }[] = [
  { id: "preview", label: "Preview", description: "The running app in the browser", icon: ComputerIcon },
  { id: "files", label: "Editor", description: "Read and edit the source", icon: FileScriptIcon },
  { id: "search", label: "Search", description: "Find text across the repository", icon: Search01Icon },
  { id: "shell", label: "Shell", description: "A real terminal in the sandbox", icon: TerminalIcon },
  { id: "console", label: "Console", description: "Dev server output and runs", icon: ConsoleIcon },
  { id: "changes", label: "Diff", description: "Review the working changes", icon: FileDiffIcon },
  { id: "git", label: "Git", description: "Repository status and changes", icon: GitBranchIcon },
];

const SHELL_STATUS_LABELS: Record<ShellStatus, string> = {
  idle: "Idle",
  connecting: "Starting",
  live: "Connected",
  closed: "Disconnected",
  error: "Unavailable",
};

const TAB_CLASS =
  "flex h-[34px] shrink-0 items-center gap-[9px] rounded-[10px] border px-[9px] text-[13.5px] font-normal leading-[16px] tracking-[-0.01em] transition-colors duration-150";

const TAB_IDLE_CLASS =
  "border-[var(--rocko-border)] bg-[var(--rocko-bg)] text-[var(--rocko-fg)] hover:bg-[var(--rocko-hover-fill)]";

const TAB_SELECTED_CLASS =
  "border-[var(--rocko-border)] bg-[var(--rocko-fill)] text-[var(--rocko-fg)]";

const TREE_WIDTH = 240;

function WorkspaceTabBar({
  active,
  tabs,
  onChange,
  onClose,
  onReorder,
  leading,
  actions,
  newTabActive,
}: {
  active: EditorTab;
  tabs: EditorTab[];
  onChange: (tab: EditorTab) => void;
  onClose: (tab: EditorTab) => void;
  onReorder?: (from: EditorTab, to: EditorTab, side: "before" | "after") => void;
  leading?: ReactNode;
  actions?: ReactNode;
  newTabActive?: boolean;
}) {
  const [dragging, setDragging] = useState<EditorTab | null>(null);
  const [dragOver, setDragOver] = useState<EditorTab | null>(null);
  const [dropTarget, setDropTarget] = useState<{
    id: EditorTab;
    side: "before" | "after";
  } | null>(null);
  const ordered = tabs
    .map((id) => EDITOR_TABS.find((tab) => tab.id === id))
    .filter((tab): tab is (typeof EDITOR_TABS)[number] => Boolean(tab));
  const sideFor = (
    event: React.DragEvent<HTMLDivElement>,
    tabId: EditorTab,
  ): "before" | "after" => {
    const rect = event.currentTarget.getBoundingClientRect();
    const ratio = (event.clientX - rect.left) / rect.width;
    const current = dropTarget?.id === tabId ? dropTarget.side : null;
    if (current === "before") return ratio > 0.6 ? "after" : "before";
    if (current === "after") return ratio < 0.4 ? "before" : "after";
    return ratio < 0.5 ? "before" : "after";
  };

  return (
    <div className="flex h-11 shrink-0 items-center gap-1.5">
      {leading ? (
        <>
          <div className="shrink-0">{leading}</div>
          <span
            aria-hidden
            className="mx-1 h-5 w-px shrink-0 rounded-full bg-[var(--rocko-line)]"
          />
        </>
      ) : null}
      <div
        role="tablist"
        aria-label="Workspace"
        className="flex min-w-0 flex-1 items-center gap-1.5 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      >
        {ordered.map((tab) => {
          const selected = !newTabActive && active === tab.id;
          const closable = tab.id !== "preview";
          if (!closable) {
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={selected}
                onClick={() => onChange(tab.id)}
                className={cn(
                  TAB_CLASS,
                  selected ? TAB_SELECTED_CLASS : TAB_IDLE_CLASS,
                )}
              >
                <HugeiconsIcon
                  icon={tab.icon}
                  size={16}
                  strokeWidth={1.8}
                  className="shrink-0"
                />
                {tab.label}
              </button>
            );
          }
          return (
            <div
              key={tab.id}
              role="tab"
              tabIndex={0}
              aria-selected={selected}
              draggable={Boolean(onReorder)}
              onClick={() => onChange(tab.id)}
              onKeyDown={(event) => {
                if (event.key === "Enter" || event.key === " ") {
                  event.preventDefault();
                  onChange(tab.id);
                }
              }}
              onDragStart={(event) => {
                if (!onReorder) return;
                setDragging(tab.id);
                event.dataTransfer.effectAllowed = "move";
                event.dataTransfer.setData("text/plain", tab.id);
              }}
              onDragEnd={() => {
                setDragging(null);
                setDragOver(null);
                setDropTarget(null);
              }}
              onDragOver={(event) => {
                if (!onReorder || !dragging) return;
                event.preventDefault();
                event.dataTransfer.dropEffect = "move";
                if (dragging === tab.id) {
                  setDragOver(null);
                  setDropTarget(null);
                  return;
                }
                const side = sideFor(event, tab.id);
                setDragOver(tab.id);
                setDropTarget((current) =>
                  current?.id === tab.id && current.side === side
                    ? current
                    : { id: tab.id, side },
                );
              }}
              onDragLeave={() => {
                setDragOver((current) => (current === tab.id ? null : current));
                setDropTarget((current) =>
                  current?.id === tab.id ? null : current,
                );
              }}
              onDrop={(event) => {
                if (!onReorder) return;
                event.preventDefault();
                const from = event.dataTransfer.getData("text/plain") as EditorTab;
                if (from && from !== tab.id) {
                  onReorder(from, tab.id, sideFor(event, tab.id));
                }
                setDragging(null);
                setDragOver(null);
                setDropTarget(null);
              }}
              className={cn(
                TAB_CLASS,
                "group relative cursor-pointer select-none gap-0 pr-[6px]",
                selected ? TAB_SELECTED_CLASS : TAB_IDLE_CLASS,
                dragging === tab.id && "opacity-40",
                dragOver === tab.id &&
                  "border-[var(--rocko-line-strong)] bg-[var(--rocko-hover-fill)]",
              )}
            >
              <HugeiconsIcon
                icon={tab.icon}
                size={16}
                strokeWidth={1.8}
                className="shrink-0"
              />
              <span className="ml-[9px] whitespace-nowrap">{tab.label}</span>
              <button
                type="button"
                aria-label={`Close ${tab.label} tab`}
                title={`Close ${tab.label}`}
                onClick={(event) => {
                  event.stopPropagation();
                  onClose(tab.id);
                }}
                className="ml-[6px] flex h-[34px] w-[22px] shrink-0 items-center justify-center"
              >
                <span
                  className={cn(
                    "grid h-full w-[22px] place-items-center text-[var(--rocko-muted)] transition-opacity duration-150 hover:text-[var(--rocko-danger)]",
                    selected ? "opacity-100" : "opacity-0 group-hover:opacity-100",
                  )}
                >
                  <X className="size-3.5" strokeWidth={2} />
                </span>
              </button>
              <span
                aria-hidden
                className={cn(
                  "pointer-events-none absolute top-1/2 z-10 h-6 w-[2px] -translate-y-1/2 rounded-full bg-[var(--rocko-fg)] opacity-0 transition-opacity duration-150 ease-spring",
                  dropTarget?.id === tab.id && "opacity-100",
                  (dropTarget?.id === tab.id ? dropTarget.side : "before") ===
                    "before"
                    ? "-left-[4px]"
                    : "left-[calc(100%_+_2px)]",
                )}
              />
            </div>
          );
        })}
      </div>
      {actions ? (
        <div className="flex shrink-0 items-center gap-1.5">
          <span aria-hidden className="mx-0.5 h-4 w-px shrink-0 rounded-full bg-[var(--rocko-line)]" />
          {actions}
        </div>
      ) : null}
    </div>
  );
}

function NewWorkspaceTabPanel({
  tabs,
  onClose,
  onSelectTab,
}: {
  tabs: EditorTab[];
  onClose: () => void;
  onSelectTab: (tab: EditorTab) => void;
}) {
  const [query, setQuery] = useState("");
  const needle = query.trim().toLowerCase();
  const matches = EDITOR_TABS.filter(
    (tab) =>
      !needle ||
      tab.label.toLowerCase().includes(needle) ||
      tab.description.toLowerCase().includes(needle),
  );

  return (
    <div className="relative flex min-h-0 flex-1 flex-col overflow-y-auto overscroll-contain">
      <IconButton
        design="ghost"
        size="xs"
        aria-label="Close new tab panel"
        onClick={onClose}
        className="absolute right-2 top-2"
      >
        <Plus className="size-3.5 rotate-45" strokeWidth={2} />
      </IconButton>
      <div className="m-auto w-full max-w-[400px] px-4 py-10">
        <div className="relative min-w-0">
          <HugeiconsIcon
            icon={Search01Icon}
            size={14}
            strokeWidth={1.8}
            className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-[var(--rocko-faint)]"
          />
          <TextInput
            autoFocus
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Escape") onClose();
            }}
            placeholder="Search tabs"
            aria-label="Search tabs"
            size="xs"
            className="pl-8"
          />
        </div>
        <div className="mt-2 overflow-hidden rounded-[12px] border border-[var(--rocko-border)] bg-[var(--rocko-surface)]">
          {matches.length === 0 ? (
            <p className="px-3 py-3 text-[12px] text-[var(--rocko-muted)]">
              No tabs match “{query.trim()}”.
            </p>
          ) : (
            matches.map((tab, index) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => onSelectTab(tab.id)}
                title={tab.description}
                className={cn(
                  "group flex w-full items-center gap-2.5 px-3 py-3 text-left transition-colors duration-150 hover:bg-[var(--rocko-hover-fill)]",
                  index > 0 && "border-t border-[var(--rocko-hairline)]",
                )}
              >
                <HugeiconsIcon
                  icon={tab.icon}
                  size={17}
                  strokeWidth={1.8}
                  className="shrink-0 text-[var(--rocko-mid)]"
                />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[13px] font-medium leading-[1.4] text-[var(--rocko-ink-soft)]">
                    {tab.label}
                  </span>
                  <span className="mt-0.5 block truncate text-[12px] leading-[1.4] text-[var(--rocko-muted)]">
                    {tab.description}
                  </span>
                </span>
                {tabs.includes(tab.id) ? (
                  <span className={MICRO_LABEL}>Open</span>
                ) : (
                  <span className="flex shrink-0 items-center gap-1 text-[11px] font-medium text-[var(--rocko-mid)]">
                    <Plus className="size-3" strokeWidth={2} />
                    Add
                  </span>
                )}
              </button>
            ))
          )}
        </div>
      </div>
    </div>
  );
}

export function CodeWorkspacePage({
  workspaceId,
  onSignIn,
}: {
  workspaceId: string;
  onSignIn?: () => void;
}) {
  const [, navigate] = useLocation();
  const search = useSearch();
  const [status, setStatus] = useState<CodeStatus | null>(null);
  const [workspace, setWorkspace] = useState<CodeWorkspace | null>(null);
  const [sessions, setSessions] = useState<CodeSessionInfo[]>([]);
  const [activeSessionId, setActiveSessionId] = useState<string | null>(null);
  const [view, setView] = useState<CodeView>(() =>
    createCodeView({ messages: [], todos: [], diff: [] }),
  );
  const [loading, setLoading] = useState(true);
  const [loadingMessages, setLoadingMessages] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [prompt, setPrompt] = useState("");
  const [model, setModel] = useState("");
  const [mode, setMode] = useState<CodeMode>("build");
  const [sending, setSending] = useState(false);
  const [busy, setBusy] = useState(false);
  const [filesRefresh, setFilesRefresh] = useState(0);
  const [editorTab, setEditorTab] = useState<EditorTab>("preview");
  const [openEditorTabs, setOpenEditorTabs] = useState<EditorTab[]>(["preview", "console"]);
  const [newTabOpen, setNewTabOpen] = useState(false);
  const selectEditorTab = useCallback((tab: EditorTab) => {
    setOpenEditorTabs((current) =>
      current.includes(tab) ? current : [...current, tab],
    );
    setEditorTab(tab);
    setNewTabOpen(false);
  }, []);
  const reorderEditorTabs = useCallback(
    (from: EditorTab, to: EditorTab, side: "before" | "after") => {
      setOpenEditorTabs((current) => {
        const fromIndex = current.indexOf(from);
        const toIndex = current.indexOf(to);
        if (fromIndex === -1 || toIndex === -1 || fromIndex === toIndex) {
          return current;
        }
        const next = [...current];
        next.splice(fromIndex, 1);
        const insertAt = next.indexOf(to) + (side === "after" ? 1 : 0);
        next.splice(insertAt, 0, from);
        return next;
      });
    },
    [],
  );
  const [previewDiff, setPreviewDiff] = useState<{ path: string; diff: string; loading: boolean } | null>(null);
  const [prOpen, setPrOpen] = useState(false);
  const [shipTitle, setShipTitle] = useState("");
  const [shipBody, setShipBody] = useState("");
  const [shipping, setShipping] = useState(false);
  const [shipResult, setShipResult] = useState<CodeShipResult | null>(null);
  const [shipped, setShipped] = useState<CodeShipResult | null>(null);
  const [shipError, setShipError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [workspaceMenuOpen, setWorkspaceMenuOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [waking, setWaking] = useState(false);
  const [diffLoading, setDiffLoading] = useState(false);
  const [needsAuth, setNeedsAuth] = useState(false);
  const [previewNonce, setPreviewNonce] = useState(0);
  const [runBusy, setRunBusy] = useState(false);
  const [selectedPath, setSelectedPath] = useState<string | null>(null);
  const [dirtyFile, setDirtyFile] = useState(false);
  const isMobile = useIsMobile();
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [shellStatus, setShellStatus] = useState<ShellStatus>("idle");
  const shellRef = useRef<CodeShellHandle | null>(null);
  const autoRunRef = useRef<string | null>(null);
  const stoppedManuallyRef = useRef(false);
  const { data: user } = useUser();
  const userId = user?.id ?? null;

  const brief = useMemo(
    () => new URLSearchParams(search).get("brief")?.trim() ?? "",
    [search],
  );
  const briefAppliedRef = useRef<string | null>(null);

  const models = status?.models ?? [];
  const selectedModel = useMemo(() => {
    if (model) return model;
    return status?.defaultModel || models[0]?.id || "";
  }, [model, models, status?.defaultModel]);
  const changedFiles = useMemo(
    () => new Set(view.diff.map((entry) => entry.file)),
    [view.diff],
  );
  const ready = workspace?.status === "ready";

  useEffect(() => {
    // The tree is a drawer on mobile, so it starts closed there.
    setSidebarOpen((current) => (isMobile ? false : current));
  }, [isMobile]);

  const refreshDiff = useCallback(async () => {
    if (!workspaceId) return;
    setDiffLoading(true);
    try {
      const payload = await loadCodeDiff(workspaceId, activeSessionId);
      setView((current) => ({ ...current, diff: payload.diff }));
      setFilesRefresh((value) => value + 1);
    } catch {
    } finally {
      setDiffLoading(false);
    }
  }, [activeSessionId, workspaceId]);

  const refreshMessages = useCallback(
    async (sessionId: string | null) => {
      if (!workspaceId) return;
      setLoadingMessages(true);
      try {
        const payload = await loadCodeMessages(workspaceId, sessionId);
        setActiveSessionId(payload.sessionId);
        setSessions((current) =>
          current.some((entry) => entry.id === payload.sessionId)
            ? current
            : [
                {
                  id: payload.sessionId,
                  title: "opencode session",
                  createdAt: Date.now(),
                  updatedAt: Date.now(),
                },
                ...current,
              ],
        );
        setView(
          createCodeView({
            messages: payload.messages,
            todos: payload.todos,
            diff: payload.diff,
            workspaceStatus: "ready",
          }),
        );
        setError(null);
      } catch (loadError) {
        setError(loadError instanceof Error ? loadError.message : "Could not load this session.");
      } finally {
        setLoadingMessages(false);
      }
    },
    [workspaceId],
  );

  const loadSessions = useCallback(async () => {
    try {
      const payload = await loadCodeSessions(workspaceId);
      setSessions(payload.sessions);
      setActiveSessionId(payload.activeSessionId);
      if (payload.activeSessionId) {
        await refreshMessages(payload.activeSessionId);
      } else if (payload.sessions[0]) {
        setActiveSessionId(payload.sessions[0].id);
        await refreshMessages(payload.sessions[0].id);
      }
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : "Could not load sessions.");
    }
  }, [refreshMessages, workspaceId]);

  const loadWorkspace = useCallback(async () => {
    try {
      const [nextStatus, payload] = await Promise.all([
        loadCodeStatus(),
        getCodeWorkspace(workspaceId),
      ]);
      setStatus(nextStatus);
      setModel((current) => current || nextStatus.defaultModel);
      setWorkspace(payload.workspace);
      setLoading(false);
      setNeedsAuth(false);
      setError(null);
      if (payload.workspace.status === "ready") {
        await loadSessions();
      } else if (
        payload.workspace.status === "sleeping" ||
        payload.workspace.status === "error"
      ) {
        // Opening a project starts its sandbox so the shell and preview work.
        setWaking(true);
        try {
          const woke = await wakeCodeWorkspace(workspaceId);
          setWorkspace(woke.workspace);
          if (woke.workspace.status === "ready") {
            await loadSessions();
          }
          setError(null);
        } catch (wakeError) {
          setError(
            wakeError instanceof Error
              ? wakeError.message
              : "Could not start the sandbox.",
          );
        } finally {
          setWaking(false);
        }
      }
    } catch (loadError) {
      if (loadError instanceof CodeRequestError && loadError.status === 401) {
        setNeedsAuth(true);
      }
      const message =
        loadError instanceof CodeRequestError && loadError.status === 404
          ? "This code workspace no longer exists."
          : loadError instanceof Error
            ? loadError.message
            : "Could not load this workspace.";
      setError(message);
    } finally {
      setLoading(false);
    }
  }, [loadSessions, workspaceId]);

  useEffect(() => {
    setStatus(null);
    setWorkspace(null);
    setSessions([]);
    setActiveSessionId(null);
    setView(createCodeView({ messages: [], todos: [], diff: [] }));
    setLoading(true);
    setLoadingMessages(false);
    setError(null);
    setPrompt("");
    setModel("");
    setMode("build");
    setSending(false);
    setBusy(false);
    setFilesRefresh(0);
    setOpenEditorTabs(["preview", "console"]);
    setEditorTab("preview");
    setNewTabOpen(false);
    setPreviewDiff(null);
    setPrOpen(false);
    setShipResult(null);
    setShipped(null);
    setShipError(null);
    setConfirmDelete(false);
    setWorkspaceMenuOpen(false);
    setDeleting(false);
    setWaking(false);
    setDiffLoading(false);
    setNeedsAuth(false);
    setPreviewNonce(0);
    setRunBusy(false);
    setSelectedPath(null);
    setDirtyFile(false);
  }, [workspaceId]);

  useEffect(() => {
    void loadWorkspace();
  }, [loadWorkspace]);

  // A brief handed over from Rockbot lands in the agent composer as soon as
  // the workspace is ready, so the user can send it with one keystroke.
  useEffect(() => {
    if (!brief || !ready) return;
    if (briefAppliedRef.current === brief) return;
    briefAppliedRef.current = brief;
    setPrompt((current) => (current.trim() ? current : brief));
  }, [brief, ready]);

  useEffect(() => {
    if (!userId || !needsAuth) return;
    setNeedsAuth(false);
    void loadWorkspace();
  }, [loadWorkspace, needsAuth, userId]);

  useEffect(() => {
    if (!workspace || workspace.status === "ready" || workspace.status === "error") return;
    const timer = window.setInterval(() => {
      void getCodeWorkspace(workspaceId)
        .then((payload) => {
          setWorkspace(payload.workspace);
          if (payload.workspace.status === "ready") {
            void loadSessions();
          }
        })
        .catch(() => undefined);
    }, 2_000);
    return () => window.clearInterval(timer);
  }, [loadSessions, workspace, workspaceId]);

  useEffect(() => {
    if (workspace?.runStatus !== "starting") return;
    const timer = window.setInterval(() => {
      void getCodeWorkspace(workspaceId)
        .then((payload) => {
          setWorkspace(payload.workspace);
          if (payload.workspace.runStatus === "running") {
            setPreviewNonce((value) => value + 1);
          }
        })
        .catch(() => undefined);
    }, 2_500);
    return () => window.clearInterval(timer);
  }, [workspace?.runStatus, workspaceId]);

  const runRepo = async () => {
    if (!workspace) return;
    stoppedManuallyRef.current = false;
    selectEditorTab("preview");
    setRunBusy(true);
    setError(null);
    try {
      const payload = await runCodeWorkspace(workspaceId);
      setWorkspace(payload.workspace);
    } catch (runError) {
      setError(
        runError instanceof Error ? runError.message : "Could not start the app.",
      );
    } finally {
      setRunBusy(false);
    }
  };

  const stopRepo = async () => {
    stoppedManuallyRef.current = true;
    setRunBusy(true);
    setError(null);
    // Flip the toolbar to Start immediately; the request reconciles below.
    setWorkspace((current) =>
      current
        ? { ...current, runStatus: "stopped", previewUrl: null, previewPort: null }
        : current,
    );
    try {
      const payload = await stopCodeWorkspaceRun(workspaceId);
      setWorkspace(payload.workspace);
    } catch (stopError) {
      setError(
        stopError instanceof Error ? stopError.message : "Could not stop the app.",
      );
      void getCodeWorkspace(workspaceId)
        .then((payload) => setWorkspace(payload.workspace))
        .catch(() => undefined);
    } finally {
      setRunBusy(false);
    }
  };

  useEffect(() => {
    stoppedManuallyRef.current = false;
    autoRunRef.current = null;
  }, [workspaceId]);

  useEffect(() => {
    if (!ready || !workspace) return;
    if (workspace.runStatus !== "stopped" || loading || runBusy) return;
    if (stoppedManuallyRef.current) return;
    const key = `${workspace.id}:${workspace.sandboxId ?? ""}`;
    if (autoRunRef.current === key) return;
    autoRunRef.current = key;
    void runRepo();
  }, [loading, ready, runBusy, workspace]);

  useCodeStream({
    workspaceId,
    sessionId: activeSessionId,
    enabled: Boolean(ready && activeSessionId),
    onEvent: (event) => {
      setView((current) => applyCodeEvent(current, event));
      if (event.type === "session.created" || event.type === "session.updated") {
        const info = event.properties.info;
        setSessions((current) => {
          const index = current.findIndex((entry) => entry.id === info.id);
          if (index === -1) return [info, ...current];
          const next = [...current];
          next[index] = { ...next[index], ...info };
          return next;
        });
      }
      if (event.type === "session.status") {
        setBusy(event.properties.status.type !== "idle");
      }
      if (event.type === "session.idle") {
        setBusy(false);
        void refreshDiff();
      }
      if (event.type === "session.diff") {
        setFilesRefresh((value) => value + 1);
      }
    },
    onConnected: () => {
      void refreshMessages(activeSessionId);
    },
  });

  useEffect(() => {
    if (view.status === "busy") setBusy(true);
    if (view.status === "idle" && !sending) setBusy(false);
  }, [sending, view.status]);

  const send = async (
    attachments: CodeComposerAttachment[] = [],
    options: CodeComposerSubmitOptions = { reasoning: "high" },
  ) => {
    const text = prompt.trim();
    if (!text || sending || !ready || busy || !selectedModel) return false;
    setShipped(null);
    setPrompt("");
    setSending(true);
    setBusy(true);
    setView((current) => ({ ...current, status: "busy", error: null }));
    try {
      const result = await sendCodePrompt(workspaceId, {
        text,
        sessionId: activeSessionId,
        model: selectedModel,
        agent: mode,
        variant: options.reasoning,
        attachments: attachments.map(({ name, mime, url }) => ({
          filename: name,
          mime,
          url,
        })),
      });
      if (result.sessionId && result.sessionId !== activeSessionId) {
        setActiveSessionId(result.sessionId);
        setSessions((current) =>
          current.some((entry) => entry.id === result.sessionId)
            ? current
            : [
                {
                  id: result.sessionId,
                  title: "opencode session",
                  createdAt: Date.now(),
                  updatedAt: Date.now(),
                },
                ...current,
              ],
        );
      }
      setError(null);
      return true;
    } catch (sendError) {
      setPrompt(text);
      setBusy(false);
      setView((current) => ({ ...current, status: "idle" }));
      setError(sendError instanceof Error ? sendError.message : "Could not send the message.");
      return false;
    } finally {
      setSending(false);
    }
  };

  const stop = async () => {
    try {
      await abortCodeRun(workspaceId, activeSessionId);
    } catch {
    }
    setBusy(false);
  };

  const newSession = async () => {
    try {
      const payload = await createCodeSession(workspaceId);
      setSessions((current) => [payload.session, ...current]);
      setActiveSessionId(payload.session.id);
      setView(createCodeView({ messages: [], todos: [], diff: [] }));
      setLoadingMessages(true);
      await refreshMessages(payload.session.id);
    } catch (sessionError) {
      setError(sessionError instanceof Error ? sessionError.message : "Could not start a session.");
    }
  };

  const switchSession = async (sessionId: string) => {
    if (sessionId === activeSessionId) return;
    setActiveSessionId(sessionId);
    setView(createCodeView({ messages: [], todos: [], diff: [] }));
    setLoadingMessages(true);
    await refreshMessages(sessionId);
  };

  const openDiff = async (path: string) => {
    setPreviewDiff({ path, diff: "", loading: true });
    try {
      const payload = await loadCodeFileDiff(workspaceId, path);
      setPreviewDiff({ path, diff: payload.diff ?? "", loading: false });
    } catch {
      setPreviewDiff({ path, diff: "", loading: false });
    }
  };

  const openPr = () => {
    if (shipped) {
      setShipTitle("");
      setShipBody("");
      setShipResult(shipped);
      setShipError(null);
      setPrOpen(true);
      return;
    }
    if (busy) {
      setError("Wait for Rocko Code to finish before opening a pull request.");
      return;
    }
    const title =
      lastUserPrompt(view)
        .split("\n")[0]
        .slice(0, 72)
        .trim() || `Update ${workspace?.repoName ?? "repository"}`;
    setShipTitle(title);
    setShipBody("Shipped with Rocko Code.");
    setShipResult(null);
    setShipError(null);
    setPrOpen(true);
  };

  const ship = async () => {
    if (!shipTitle.trim() || shipping) return;
    setShipping(true);
    setShipError(null);
    try {
      const result = await shipCodeWorkspace(workspaceId, shipTitle.trim(), shipBody.trim());
      setShipResult(result);
      setShipped(result);
      void refreshDiff();
    } catch (shipFailure) {
      setShipError(shipFailure instanceof Error ? shipFailure.message : "Could not create the pull request.");
    } finally {
      setShipping(false);
    }
  };

  const wake = async () => {
    setWaking(true);
    setError(null);
    try {
      const payload = await wakeCodeWorkspace(workspaceId);
      setWorkspace(payload.workspace);
      if (payload.workspace.status === "ready") {
        await loadSessions();
      }
    } catch (wakeError) {
      setError(wakeError instanceof Error ? wakeError.message : "Could not wake the workspace.");
    } finally {
      setWaking(false);
    }
  };

  const sleep = async () => {
    try {
      await sleepCodeWorkspace(workspaceId);
      setWorkspace((current) =>
        current
          ? {
              ...current,
              status: "sleeping",
              statusDetail: "Paused",
              lastError: null,
            }
          : current,
      );
    } catch (sleepError) {
      setError(sleepError instanceof Error ? sleepError.message : "Could not pause the workspace.");
    }
  };

  const remove = async () => {
    setDeleting(true);
    try {
      await deleteCodeWorkspace(workspaceId);
      navigate("/build/code");
    } catch (deleteError) {
      setError(deleteError instanceof Error ? deleteError.message : "Could not delete the workspace.");
      setDeleting(false);
    }
  };

  const decide = async (permissionId: string, response: "once" | "always" | "reject") => {
    try {
      await decideCodePermission(workspaceId, permissionId, response, activeSessionId);
      setView((current) => ({ ...current, permission: null }));
    } catch (permissionError) {
      setError(permissionError instanceof Error ? permissionError.message : "Could not answer that request.");
    }
  };

  if (loading) {
    return (
      <div className="flex min-h-0 flex-1 items-center justify-center">
        <span className="text-[13px] text-[var(--rocko-muted)]">Loading workspace…</span>
      </div>
    );
  }

  if (!workspace) {
    return (
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto w-full max-w-[820px] px-4 py-10 md:px-6">
          <EmptyState
            icon={GitBranch}
            title="Workspace unavailable"
            body={error ?? "This code workspace could not be loaded."}
            action={
              needsAuth ? (
                <Button type="button" size="sm" onClick={onSignIn}>
                  Sign in
                </Button>
              ) : (
                <Button type="button" size="sm" onClick={() => navigate("/build/code")}>
                  Back to Rocko Code
                </Button>
              )
            }
          />
        </div>
      </div>
    );
  }

  if (!ready) {
    return (
      <div className="flex min-h-0 flex-1 flex-col">
        <div className="flex min-h-0 flex-1 items-center justify-center px-4">
          <div className="flex max-w-[420px] flex-col items-center text-center">
            <span className="grid size-11 place-items-center rounded-[12px] bg-[var(--rocko-fill)] text-[var(--rocko-muted)]">
              <GitBranch className="size-5" strokeWidth={1.8} />
            </span>
            <p className="mt-4 text-[15px] font-medium text-[var(--rocko-fg)]">
              {workspace.status === "error"
                ? "This workspace needs attention"
                : workspace.status === "sleeping"
                  ? "This workspace is asleep"
                  : statusLabel(workspace.status)}
            </p>
            <p className="mt-1.5 text-[13px] leading-relaxed text-[var(--rocko-muted)]">
              {workspace.lastError ||
                workspace.statusDetail ||
                (workspace.status === "sleeping"
                  ? "Wake it up to continue where Rocko Code left off."
                  : "Rocko Code is getting the repository ready.")}
            </p>
            <div className="mt-5 flex items-center gap-2">
              {workspace.status === "error" || workspace.status === "sleeping" ? (
                <Button
                  type="button"
                  size="sm"
                  isLoading={waking}
                  onClick={() => void wake()}
                >
                  {workspace.status === "error" ? "Retry" : "Wake workspace"}
                </Button>
              ) : (
                <Button type="button" size="sm" isLoading disabled>
                  {statusLabel(workspace.status)}
                </Button>
              )}
              <Button
                type="button"
                size="sm"
                design="outline"
                onClick={() => navigate("/build/code")}
              >
                Back
              </Button>
            </div>
            {error && (
              <p className="mt-4 text-[11.5px] leading-relaxed text-[var(--rocko-danger-text)]">
                {error}
              </p>
            )}
          </div>
        </div>
      </div>
    );
  }

  const repoTab = (
    <div className="relative flex h-8 items-center gap-1.5 rounded-[10px] border border-[var(--rocko-border)] bg-[var(--rocko-surface)] pl-2.5 pr-1">
      <span className="min-w-[160px] max-w-[240px] truncate text-[12.5px] font-medium text-[var(--rocko-fg)]">
        {workspace.repoName}
      </span>
      {workspaceMenuOpen ? (
        <>
          <OpenDropdownBackdrop onClick={() => setWorkspaceMenuOpen(false)} />
          <OpenDropdownMenu align="right" className="w-[200px]">
            <OpenDropdownItem
              onClick={() => {
                setWorkspaceMenuOpen(false);
                void sleep();
              }}
            >
              <span className="flex items-center gap-2">
                <Pause className="size-3.5" strokeWidth={1.8} />
                Pause workspace
              </span>
            </OpenDropdownItem>
            <OpenDropdownItem
              onClick={() => {
                setWorkspaceMenuOpen(false);
                setConfirmDelete(true);
              }}
            >
              <span className="flex items-center gap-2 text-[var(--rocko-danger-text)]">
                <Trash2 className="size-3.5" strokeWidth={1.8} />
                Delete workspace
              </span>
            </OpenDropdownItem>
          </OpenDropdownMenu>
        </>
      ) : null}
      <button
        type="button"
        aria-label="Workspace menu"
        title="Workspace menu"
        aria-expanded={workspaceMenuOpen}
        onClick={() => setWorkspaceMenuOpen((open) => !open)}
        className={cn(
          "grid size-6 shrink-0 place-items-center rounded-[6px] transition-colors",
          workspaceMenuOpen
            ? "bg-[var(--rocko-fill)] text-[var(--rocko-fg)]"
            : "text-[var(--rocko-mid)] hover:bg-[var(--rocko-fill)] hover:text-[var(--rocko-fg)]",
        )}
      >
        <MoreVertical className="size-3" strokeWidth={1.8} />
      </button>
    </div>
  );

  const editorTabs = (
    <WorkspaceTabBar
      active={editorTab}
      tabs={openEditorTabs}
      leading={repoTab}
      onChange={selectEditorTab}
      onReorder={reorderEditorTabs}
      onClose={(tab) => {
        setOpenEditorTabs((current) => {
          if (tab === "preview" || current.length <= 1) return current;
          const next = current.filter((id) => id !== tab);
          if (editorTab === tab) {
            setEditorTab(next[next.length - 1] ?? "files");
          }
          return next;
        });
      }}
      newTabActive={newTabOpen}
      actions={
        <>
          {view.diff.length > 0 ? (
            <button
              type="button"
              onClick={openPr}
              className={cn(
                TAB_CLASS,
                "border-[var(--rocko-accent)] bg-[var(--rocko-accent)] text-white hover:bg-[color-mix(in_srgb,var(--rocko-accent)_88%,var(--rocko-bg))]",
              )}
            >
              <GitPullRequest className="size-3.5 shrink-0" strokeWidth={1.9} />
              Ship
            </button>
          ) : null}
          <button
            type="button"
            aria-label="New tab"
            title="New tab"
            aria-pressed={newTabOpen}
            onClick={() => setNewTabOpen((current) => !current)}
            className={cn(
              TAB_CLASS,
              "w-[34px] justify-center px-0",
              newTabOpen ? TAB_SELECTED_CLASS : TAB_IDLE_CLASS,
            )}
          >
            <Plus className="size-4" strokeWidth={1.8} />
          </button>
          <span
            aria-hidden
            className="mx-0.5 h-4 w-px shrink-0 rounded-full bg-[var(--rocko-line)]"
          />
          {workspace.runStatus === "running" ? (
            <button
              type="button"
              aria-label="Stop"
              title="Stop"
              disabled={runBusy}
              onClick={() => void stopRepo()}
              className={cn(
                TAB_CLASS,
                "justify-center border-[var(--rocko-danger)] bg-[var(--rocko-danger)] px-3 text-white hover:bg-[color-mix(in_srgb,var(--rocko-danger)_88%,var(--rocko-bg))] disabled:cursor-wait disabled:opacity-70",
              )}
            >
              <span className="size-3.5 shrink-0 rounded-[3px] bg-white" />
            </button>
          ) : (
            <button
              type="button"
              aria-label="Run"
              title="Run"
              disabled={runBusy || workspace.runStatus === "starting"}
              onClick={() => void runRepo()}
              className={cn(
                TAB_CLASS,
                "border-[var(--rocko-accent)] bg-[var(--rocko-accent)] text-white hover:bg-[color-mix(in_srgb,var(--rocko-accent)_88%,var(--rocko-bg))] disabled:cursor-wait disabled:opacity-70",
              )}
            >
              <Play className="size-3.5 shrink-0" strokeWidth={2} />
              {workspace.runStatus === "starting" ? "Starting" : "Run"}
            </button>
          )}
        </>
      }
    />
  );

  const shellPane = (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden bg-[var(--rocko-surface)]">
      <div className="flex h-9 shrink-0 items-center gap-1.5 border-b border-[var(--rocko-hairline)] bg-[var(--rocko-sidebar)] px-2.5">
        <span
          aria-hidden
          className={cn(
            "size-1.5 shrink-0 rounded-full",
            shellStatus === "live"
              ? "bg-[var(--rocko-success)]"
              : shellStatus === "connecting"
                ? "animate-pulse bg-[var(--rocko-warning)]"
                : shellStatus === "error"
                  ? "bg-[var(--rocko-danger)]"
                  : "bg-[var(--rocko-ghost)]",
          )}
        />
        <span className={MICRO_LABEL}>{SHELL_STATUS_LABELS[shellStatus]}</span>
        <span className="ml-auto flex items-center gap-1">
          <IconButton
            design="ghost"
            size="xs"
            aria-label="Clear terminal"
            title="Clear terminal"
            onClick={() => shellRef.current?.clear()}
          >
            <Trash2 className="size-3" strokeWidth={2} />
          </IconButton>
          <IconButton
            design="ghost"
            size="xs"
            aria-label="Restart shell"
            title="Restart shell"
            onClick={() => shellRef.current?.restart()}
          >
            <RefreshCw className="size-3" strokeWidth={2} />
          </IconButton>
        </span>
      </div>
      <div className="min-h-0 flex-1 overflow-hidden">
        <CodeShell
          ref={shellRef}
          workspaceId={workspaceId}
          active={editorTab === "shell"}
          onStatus={setShellStatus}
        />
      </div>
    </div>
  );

  const contentPane = (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden bg-[var(--rocko-bg)]">
      <div
        className={cn(
          "relative min-h-0 flex-1",
          editorTab === "files" ? "flex" : "hidden",
        )}
      >
        {sidebarOpen && isMobile ? (
          <button
            type="button"
            aria-label="Close the file tree"
            onClick={() => setSidebarOpen(false)}
            className="absolute inset-0 z-20 bg-[var(--rocko-fg)]/20"
          />
        ) : null}
        <aside
          className={cn(
            "min-h-0 shrink-0 flex-col border-r border-[var(--rocko-hairline)] bg-[var(--rocko-editor-bg)]",
            sidebarOpen ? "flex" : "hidden",
            isMobile && "absolute inset-y-0 left-0 z-30 shadow-rocko-float",
          )}
          style={{ width: isMobile ? "min(78vw, 280px)" : `${TREE_WIDTH}px` }}
        >
          <CodeFileTree
            workspaceId={workspaceId}
            refreshKey={filesRefresh}
            selectedPath={selectedPath}
            changed={changedFiles}
            onSelect={(path) => {
              setSelectedPath(path);
              selectEditorTab("files");
              if (isMobile) setSidebarOpen(false);
            }}
            onRefresh={() => setFilesRefresh((value) => value + 1)}
          />
        </aside>
        <CodeEditor
          key={workspaceId}
          workspaceId={workspaceId}
          path={selectedPath}
          editable
          refreshKey={filesRefresh}
          onDirtyChange={setDirtyFile}
        />
      </div>
      <div
        className={cn(
          "min-h-0 flex-1 flex-col",
          editorTab === "preview" ? "flex" : "hidden",
        )}
      >
        <RepoPreview
          workspace={workspace}
          nonce={previewNonce}
          stopping={runBusy}
          onRefresh={() => {
            if (workspace.runStatus === "running") {
              setPreviewNonce((value) => value + 1);
            } else {
              void runRepo();
            }
          }}
          onStop={() => void stopRepo()}
        />
      </div>
      <div
        className={cn(
          "min-h-0 flex-1 flex-col",
          editorTab === "search" ? "flex" : "hidden",
        )}
      >
        <CodeSearch workspaceId={workspaceId} />
      </div>
      <div
        className={cn(
          "min-h-0 flex-1 flex-col",
          editorTab === "shell" ? "flex" : "hidden",
        )}
      >
        {shellPane}
      </div>
      <div
        className={cn(
          "min-h-0 flex-1 flex-col",
          editorTab === "console" ? "flex" : "hidden",
        )}
      >
        <CodeConsole
          workspaceId={workspaceId}
          runStatus={workspace.runStatus}
          active={editorTab === "console"}
          onStop={() => void stopRepo()}
        />
      </div>
      <div
        className={cn(
          "min-h-0 flex-1 flex-col",
          editorTab === "changes" ? "flex" : "hidden",
        )}
      >
        <CodeChangesPanel
          diff={view.diff}
          loading={diffLoading}
          onOpenFile={(path) => void openDiff(path)}
        />
      </div>
      <div
        className={cn(
          "min-h-0 flex-1 flex-col",
          editorTab === "git" ? "flex" : "hidden",
        )}
      >
        <CodeGitPanel
          workspace={workspace}
          diff={view.diff}
          loading={diffLoading}
          onOpenFile={(path) => void openDiff(path)}
          onCreatePr={openPr}
          onRefresh={() => void refreshDiff()}
          shipping={shipping}
        />
      </div>
    </div>
  );

  return (
    <div className="flex min-h-0 flex-1 flex-col pt-[env(safe-area-inset-top)]">
      <section className="flex min-h-0 min-w-0 flex-1 flex-col bg-[var(--rocko-editor-bg)] px-2 pb-2 md:px-3 md:pb-3">
        {editorTabs}
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-[12px] border border-[var(--rocko-border)] bg-[var(--rocko-bg)] shadow-xs">
          {newTabOpen ? (
            <NewWorkspaceTabPanel
              tabs={openEditorTabs}
              onClose={() => setNewTabOpen(false)}
              onSelectTab={selectEditorTab}
            />
          ) : (
            contentPane
          )}
        </div>
      </section>

      {view.permission ? (
        <div className="shrink-0 border-t border-[var(--rocko-hairline)] bg-[var(--rocko-bg)] px-3 py-2">
          <PermissionCard
            permission={view.permission}
            onDecide={(response) => decide(view.permission!.id, response)}
          />
        </div>
      ) : null}

      {error || workspace.runStatus !== "running" ? (
        <div
          className={cn(
            "flex h-8 shrink-0 items-center gap-2 border-t border-[var(--rocko-hairline)] bg-[var(--rocko-bg)] px-3 text-[11px] leading-4",
            error ? "text-[var(--rocko-danger-text)]" : "text-[var(--rocko-muted)]",
          )}
        >
          <span
            aria-hidden
            className={cn(
              "size-1.5 shrink-0 rounded-full",
              error ? "bg-[var(--rocko-danger)]" : "bg-[var(--rocko-ghost)]",
            )}
          />
          <span className="truncate">{error ?? "Preview not running"}</span>
        </div>
      ) : null}

      <CodeDiffModal
        open={Boolean(previewDiff)}
        title={previewDiff?.path ?? ""}
        diff={previewDiff?.diff ?? ""}
        loading={Boolean(previewDiff?.loading)}
        onClose={() => setPreviewDiff(null)}
      />
      <RockoModal open={prOpen} onClose={() => setPrOpen(false)} labelledBy="code-pr-title">
        <div className="flex items-start gap-2.5">
          <span className="grid size-9 shrink-0 place-items-center rounded-[10px] bg-[var(--rocko-fill)] text-[var(--rocko-mid)]">
            <GitPullRequest className="size-4" strokeWidth={1.8} />
          </span>
          <div className="min-w-0 flex-1">
            <h2 id="code-pr-title" className="text-[15px] font-medium text-[var(--rocko-fg)]">
              {shipResult ? "Pull request" : "Create pull request"}
            </h2>
            <p className="mt-1 text-[12px] leading-relaxed text-[var(--rocko-muted)]">
              Rocko Code commits the working tree to a new branch and opens the PR against{" "}
              <span className="font-mono">{workspace.branch}</span>.
            </p>
          </div>
        </div>
        {shipResult ? (
          <div className="mt-4 rounded-[10px] border border-[var(--rocko-success-border)] bg-[var(--rocko-success-tint)] px-3 py-3 text-[12.5px] leading-relaxed text-[var(--rocko-success-text)]">
            <p className="flex items-center gap-1.5 font-medium">
              <Check className="size-3.5" strokeWidth={2.4} />
              {shipResult.created ? "Pull request opened" : "Pull request updated"}
            </p>
            <a
              href={shipResult.url}
              target="_blank"
              rel="noreferrer"
              className="mt-1 inline-flex items-center gap-1 font-medium underline underline-offset-2"
            >
              Open on GitHub <ExternalLink className="size-3" strokeWidth={2} />
            </a>
          </div>
        ) : (
          <div className="mt-4 space-y-3">
            <label className="block">
              <span className="mb-1.5 block text-[12px] font-medium text-[var(--rocko-muted)]">
                Title
              </span>
              <TextInput
                value={shipTitle}
                onChange={(event) => setShipTitle(event.target.value)}
                placeholder="Summarise the change"
                maxLength={200}
              />
            </label>
            <label className="block">
              <span className="mb-1.5 block text-[12px] font-medium text-[var(--rocko-muted)]">
                Description
              </span>
              <Textarea
                value={shipBody}
                onChange={(event) => setShipBody(event.target.value)}
                placeholder="What changed?"
                className="min-h-[100px]"
                maxLength={10_000}
              />
            </label>
            {shipError && (
              <p className="rounded-[8px] border border-[var(--rocko-danger-border)] bg-[var(--rocko-danger-tint)] px-2.5 py-2 text-[11.5px] leading-relaxed text-[var(--rocko-danger-text)]">
                {shipError}
              </p>
            )}
          </div>
        )}
        <div className="mt-5 flex items-center justify-end gap-2">
          <Button type="button" size="sm" design="outline" onClick={() => setPrOpen(false)}>
            {shipResult ? "Close" : "Cancel"}
          </Button>
          {!shipResult && (
            <Button
              type="button"
              size="sm"
              isLoading={shipping}
              disabled={!shipTitle.trim() || view.diff.length === 0}
              onClick={() => void ship()}
            >
              Create pull request
            </Button>
          )}
        </div>
      </RockoModal>

      <RockoModal
        open={confirmDelete}
        onClose={() => setConfirmDelete(false)}
        labelledBy="code-delete-title"
      >
        <h2 id="code-delete-title" className="text-[15px] font-medium text-[var(--rocko-fg)]">
          Delete this workspace?
        </h2>
        <p className="mt-1.5 text-[12.5px] leading-relaxed text-[var(--rocko-muted)]">
          Rocko stops the sandbox and forgets this workspace. Anything not pushed to
          GitHub is lost.
        </p>
        <div className="mt-5 flex justify-end gap-2">
          <Button type="button" size="sm" design="outline" onClick={() => setConfirmDelete(false)}>
            Cancel
          </Button>
          <Button type="button" size="sm" design="destructive" isLoading={deleting} onClick={() => void remove()}>
            Delete workspace
          </Button>
        </div>
      </RockoModal>
    </div>
  );
}
