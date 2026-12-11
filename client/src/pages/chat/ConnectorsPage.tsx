import { useCallback, useEffect, useMemo, useState } from "react";
import { useLocation, useSearchParams } from "wouter";
import { BookOpen as LucideBookOpen } from "lucide-react";
import { HugeiconsIcon } from "@hugeicons/react";
import {
  Add01Icon,
  AlertCircleIcon,
  BookOpen01Icon,
  CableIcon,
  Cancel01Icon,
  Delete02Icon,
  Loading03Icon,
  Search01Icon,
} from "@hugeicons/core-free-icons";
import { cn } from "@/lib/utils";
import { apiRequest } from "@/lib/queryClient";
import { Button, IconButton } from "@/components/button";
import { TextInput } from "@/components/text-input";
import { EmptyState, RockoModal, RockoToggle } from "@/components/rocko";
import { useUser } from "@/hooks/use-user";
import {
  fetchServerSkills,
  loadCustomSkills,
  mergeSkills,
  saveCustomSkills,
  saveServerSkills,
  type CustomSkill,
} from "./custom-skills";
import { UserStylePanel } from "./UserStylePanel";
import { CollectionCard } from "./CollectionCard";

type TabId = "connectors" | "skills";

interface DirectoryItem {
  id: string;
  name: string;
  description: string;
  category: string;
  logo?: string;
  auth?: "oauth" | "none";
  attachmentCount?: number;
  kind?: "connector" | "mcp";
  enabled?: boolean;
}

interface McpServer {
  id: string;
  name: string;
  url: string;
  enabled: boolean;
}

interface ComposioConnection {
  toolkit: string;
  status: string;
  accountId: string;
  alias: string | null;
}

interface ConnectorStatus {
  configured: boolean;
  mode?: "project" | "consumer" | null;
  toolkits: DirectoryItem[];
  connections: ComposioConnection[];
}

/** Shown even when connection status cannot be fetched, so apps stay connectable. */
const FALLBACK_TOOLKITS: DirectoryItem[] = [
  {
    id: "gmail",
    name: "Gmail",
    description: "Read threads, summarize the inbox and draft replies without leaving the chat.",
    category: "Google Workspace",
    logo: "/connectors/gmail.svg",
  },
  {
    id: "googledrive",
    name: "Google Drive",
    description: "Find, read and cite docs, sheets and slides from your drive.",
    category: "Google Workspace",
    logo: "/connectors/googledrive.svg",
  },
  {
    id: "googleslides",
    name: "Google Slides",
    description: "Open, update and share decks in your Google account.",
    category: "Google Workspace",
    logo: "/connectors/googleslides.svg",
  },
  {
    id: "magicslides",
    name: "MagicSlides",
    description: "Generate an editable slide deck from your content and return an editor link.",
    category: "Design",
    logo: "/connectors/magicslides.svg",
  },
  {
    id: "googlecalendar",
    name: "Google Calendar",
    description: "Check availability, list events and plan work around your schedule.",
    category: "Google Workspace",
    logo: "/connectors/googlecalendar.svg",
  },
  {
    id: "googletasks",
    name: "Google Tasks",
    description: "Create, complete and review tasks across your task lists.",
    category: "Google Workspace",
    logo: "/connectors/googletasks.svg",
  },
  {
    id: "google_maps",
    name: "Google Maps",
    description: "Look up places, directions and travel times.",
    category: "Google Workspace",
    logo: "/connectors/google-maps.svg",
  },
  {
    id: "notion",
    name: "Notion",
    description: "Search pages and databases across your team workspace.",
    category: "Files",
    logo: "/connectors/notion.svg",
  },
  {
    id: "slack",
    name: "Slack",
    description: "Read channels and catch up on the conversations you missed.",
    category: "Communication",
    logo: "/connectors/slack.svg",
  },
  {
    id: "github",
    name: "GitHub",
    description: "Read repositories, issues and pull requests in context.",
    category: "Developer",
    logo: "/connectors/github.svg",
  },
  {
    id: "figma",
    name: "Figma",
    description: "Inspect files, frames and the latest design changes.",
    category: "Design",
    logo: "/connectors/figma.svg",
  },
  {
    id: "reddit",
    name: "Reddit",
    description: "Browse subreddits, read threads and create posts.",
    category: "Social media",
    logo: "/connectors/reddit.svg",
  },
  {
    id: "hackernews",
    name: "Hacker News",
    description: "Follow top stories and discussions from Y Combinator's Hacker News.",
    category: "Social media",
    logo: "/connectors/hackernews.svg",
    auth: "none",
  },
];

const FALLBACK_LOGO_BY_ID = new Map(
  FALLBACK_TOOLKITS.map((toolkit) => [
    toolkit.id.toLowerCase().replace(/[^a-z0-9]/g, ""),
    toolkit.logo,
  ]),
);

function resolveToolkitLogo(item: DirectoryItem): string | undefined {
  if (item.logo) return item.logo;
  const key = item.id.toLowerCase().replace(/[^a-z0-9]/g, "");
  return FALLBACK_LOGO_BY_ID.get(key);
}

const CONNECTOR_CATEGORY_ORDER = [
  "MCP servers",
  "Google Workspace",
  "Social media",
  "Communication",
  "Files",
  "Productivity",
  "Developer",
  "Design",
];


function Toggle({
  checked,
  label,
  disabled = false,
  onChange,
}: {
  checked: boolean;
  label: string;
  disabled?: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <RockoToggle
      checked={checked}
      disabled={disabled}
      onCheckedChange={onChange}
      aria-label={label}
    />
  );
}

function DirectoryCard({
  item,
  enabled,
  busy,
  disabled,
  onToggle,
  onDelete,
  tab,
}: {
  item: DirectoryItem;
  enabled: boolean;
  busy?: boolean;
  disabled?: boolean;
  onToggle: () => void;
  onDelete?: () => void;
  tab: TabId;
}) {
  const logo = resolveToolkitLogo(item);
  const isMcp = item.kind === "mcp";
  const avatar = logo ? (
    <span className="grid h-10 w-10 shrink-0 place-items-center rounded-[6px] border border-[var(--rocko-line)] bg-[var(--rocko-surface)]">
      <img
        src={logo}
        alt=""
        className="size-[21px] select-none object-contain"
        draggable={false}
      />
    </span>
  ) : (
    <span className="grid h-10 w-10 shrink-0 place-items-center rounded-[6px] bg-[var(--rocko-fill)] text-[var(--rocko-faint)]">
      <HugeiconsIcon
        icon={isMcp ? CableIcon : BookOpen01Icon}
        size={18}
        strokeWidth={1.8}
      />
    </span>
  );

  const status =
    tab === "connectors"
      ? item.auth === "none"
        ? "Ready"
        : enabled
          ? "Connected"
          : "Not connected"
      : enabled
        ? "On"
        : "Off";

  return (
    <CollectionCard
      name={item.name}
      avatar={avatar}
      action={
        tab === "connectors" && item.auth === "none" ? (
          <span className="rounded-full bg-[var(--rocko-fill)] px-2 py-1 text-[10px] font-medium uppercase tracking-[0.04em] text-[var(--rocko-muted)]">
            Ready
          </span>
        ) : tab === "connectors" && !enabled ? (
          <Button
            type="button"
            design="pill"
            size="xs"
            isLoading={busy}
            disabled={disabled || busy}
            onClick={onToggle}
            aria-label={`Connect ${item.name}`}
          >
            Connect
          </Button>
        ) : busy ? (
          <span className="grid size-6 place-items-center text-[var(--rocko-muted)]">
            <HugeiconsIcon
              icon={Loading03Icon}
              size={16}
              strokeWidth={2}
              className="animate-spin"
            />
          </span>
        ) : (
          <div className="flex items-center gap-0.5">
            <Toggle
              checked={enabled}
              disabled={disabled || busy}
              label={`${enabled ? "Disable" : "Enable"} ${item.name}`}
              onChange={onToggle}
            />
            {onDelete ? (
              <IconButton
                design="ghost"
                size="xs"
                type="button"
                onClick={onDelete}
                aria-label={`Delete ${item.name}`}
                title={`Delete ${item.name}`}
              >
                <HugeiconsIcon icon={Delete02Icon} size={12} strokeWidth={1.8} />
              </IconButton>
            ) : null}
          </div>
        )
      }
      meta={
        <>
          <span className="shrink-0">
            {tab === "connectors" ? "Connector" : "Skill"}
          </span>
          <span aria-hidden="true" className="h-2.5 w-px shrink-0 bg-current" />
          <span className="truncate">{item.category}</span>
        </>
      }
      description={item.description}
      footerPrimary={status}
      footerTag={item.category}
      footerHint={
        tab === "connectors"
          ? item.auth === "none"
            ? "No sign-in needed"
            : enabled
              ? "Available in every chat"
              : "Connect to use in chats"
          : enabled
            ? item.attachmentCount
              ? `${item.attachmentCount} ${
                  item.attachmentCount === 1 ? "attachment" : "attachments"
                } · Loaded when relevant`
              : "Loaded when relevant"
            : "Hidden from Rocko"
      }
    />
  );
}

export function ConnectorsPage() {
  const [, navigate] = useLocation();
  const [searchParams, setSearchParams] = useSearchParams();
  const tab: TabId = searchParams.get("tab") === "skills" ? "skills" : "connectors";
  const [query, setQuery] = useState("");
  const { data: user, isLoading: userLoading } = useUser();
  const [status, setStatus] = useState<ConnectorStatus | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busyToolkit, setBusyToolkit] = useState<string | null>(null);
  const [skills, setSkills] = useState<CustomSkill[]>(() => loadCustomSkills());
  const [deleteSkill, setDeleteSkill] = useState<CustomSkill | null>(null);
  const [mcpServers, setMcpServers] = useState<McpServer[]>([]);
  const [busyMcpId, setBusyMcpId] = useState<string | null>(null);

  useEffect(() => {
    saveCustomSkills(skills);
    if (user) void saveServerSkills(skills);
  }, [skills, user]);

  const loadConnectors = useCallback(async () => {
    if (!user) {
      setStatus(null);
      return;
    }
    setLoading(true);
    try {
      const response = await fetch("/api/integrations/composio", {
        credentials: "include",
        cache: "no-store",
      });
      const body = (await response.json().catch(() => null)) as
        | (ConnectorStatus & { message?: string })
        | null;
      if (!response.ok) {
        throw new Error(body?.message || "Could not load app connections.");
      }
      if (body) setStatus(body);
      setError(null);
    } catch (loadError) {
      setError(
        loadError instanceof Error ? loadError.message : "Could not load app connections.",
      );
    } finally {
      setLoading(false);
    }
  }, [user]);

  useEffect(() => {
    void loadConnectors();
  }, [loadConnectors]);

  useEffect(() => {
    if (!user) {
      setMcpServers([]);
      return;
    }
    let active = true;
    void (async () => {
      try {
        const response = await fetch("/api/account/mcp-servers", {
          credentials: "include",
          cache: "no-store",
        });
        if (!response.ok) return;
        const body = (await response.json().catch(() => null)) as
          | { servers?: unknown }
          | null;
        if (!active || !body || !Array.isArray(body.servers)) return;
        const servers = body.servers
          .filter((entry): entry is Record<string, unknown> =>
            Boolean(entry) && typeof entry === "object",
          )
          .map((entry) => ({
            id: typeof entry.id === "string" ? entry.id : "",
            name: typeof entry.name === "string" ? entry.name : "MCP server",
            url: typeof entry.url === "string" ? entry.url : "",
            enabled: entry.enabled !== false,
          }))
          .filter((entry) => entry.id.length > 0);
        setMcpServers(servers);
      } catch {
        // The connector list still works when MCP servers cannot be loaded.
      }
    })();
    return () => {
      active = false;
    };
  }, [user]);

  useEffect(() => {
    if (!searchParams.get("connected")) return;
    void loadConnectors();
    let attempts = 0;
    const timer = window.setInterval(() => {
      attempts += 1;
      if (attempts >= 5) window.clearInterval(timer);
      void loadConnectors();
    }, 1_500);
    return () => window.clearInterval(timer);
  }, [searchParams, loadConnectors]);

  // Composio Connect returns on its own success page, so the app can be
  // restored from the back/forward cache with stale connection state.
  useEffect(() => {
    const refresh = () => {
      if (document.visibilityState === "visible") void loadConnectors();
    };
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [loadConnectors]);

  const connectedIds = useMemo(() => {
    return new Set(
      (status?.connections ?? [])
        .filter((connection) => connection.status === "ACTIVE")
        .map((connection) => connection.toolkit),
    );
  }, [status]);

  const setTab = (next: TabId) => {
    setQuery("");
    const params = new URLSearchParams(searchParams);
    if (next === "skills") params.set("tab", "skills");
    else params.delete("tab");
    setSearchParams(params, { replace: true });
  };

  const customSkills = useMemo(
    () => skills.filter((skill) => skill.kind !== "user_style"),
    [skills],
  );
  const skillItems = useMemo<DirectoryItem[]>(
    () =>
      customSkills.map((skill) => ({
        id: skill.id,
        name: skill.name,
        description: skill.instructions,
        category: "Custom",
        attachmentCount: skill.attachments?.length ?? 0,
      })),
    [customSkills],
  );
  const enabledSkillIds = useMemo(
    () =>
      new Set(
        customSkills.filter((skill) => skill.enabled).map((skill) => skill.id),
      ),
    [customSkills],
  );
  const mcpItems = useMemo<DirectoryItem[]>(
    () =>
      mcpServers.map((server) => ({
        id: `mcp:${server.id}`,
        name: server.name,
        description: server.url,
        category: "MCP servers",
        kind: "mcp",
        enabled: server.enabled,
      })),
    [mcpServers],
  );
  const items =
    tab === "connectors"
      ? [
          ...(status?.toolkits && status.toolkits.length > 0
            ? status.toolkits
            : FALLBACK_TOOLKITS),
          ...mcpItems,
        ]
      : skillItems;
  const selected = tab === "connectors" ? connectedIds : enabledSkillIds;

  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (!needle) return items;
    return items.filter((item) =>
      `${item.name} ${item.description} ${item.category}`
        .toLowerCase()
        .includes(needle),
    );
  }, [items, query]);

  const connectorGroups = useMemo(() => {
    if (tab !== "connectors") return [];
    const groups = new Map<string, DirectoryItem[]>();
    for (const item of filtered) {
      const list = groups.get(item.category) ?? [];
      list.push(item);
      groups.set(item.category, list);
    }
    const order = (category: string) => {
      const index = CONNECTOR_CATEGORY_ORDER.indexOf(category);
      return index >= 0 ? index : CONNECTOR_CATEGORY_ORDER.length;
    };
    return [...groups.entries()].sort(([left], [right]) => order(left) - order(right));
  }, [filtered, tab]);

  const connect = useCallback(
    async (toolkit: string) => {
      setBusyToolkit(toolkit);
      setError(null);
      try {
        const response = await fetch("/api/integrations/composio/connect", {
          method: "POST",
          credentials: "include",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ toolkit }),
        });
        const body = (await response.json().catch(() => null)) as
          | { redirectUrl?: string; message?: string }
          | null;
        if (!response.ok) {
          throw new Error(body?.message || "Could not start the app connection.");
        }
        if (body?.redirectUrl) {
          window.location.assign(body.redirectUrl);
          return;
        }
        await loadConnectors();
      } catch (connectError) {
        setError(
          connectError instanceof Error
            ? connectError.message
            : "Could not start the app connection.",
        );
      } finally {
        setBusyToolkit(null);
      }
    },
    [loadConnectors],
  );

  const disconnect = useCallback(
    async (toolkit: string) => {
      setBusyToolkit(toolkit);
      setError(null);
      try {
        const response = await fetch(
          `/api/integrations/composio/${encodeURIComponent(toolkit)}`,
          { method: "DELETE", credentials: "include" },
        );
        const body = (await response.json().catch(() => null)) as
          | { message?: string }
          | null;
        if (!response.ok) {
          throw new Error(body?.message || "Could not disconnect that app.");
        }
        await loadConnectors();
      } catch (disconnectError) {
        setError(
          disconnectError instanceof Error
            ? disconnectError.message
            : "Could not disconnect that app.",
        );
      } finally {
        setBusyToolkit(null);
      }
    },
    [loadConnectors],
  );

  const toggle = (id: string) => {
    if (tab === "connectors") {
      if (connectedIds.has(id)) void disconnect(id);
      else void connect(id);
      return;
    }
    setSkills((current) =>
      current.map((skill) =>
        skill.id === id ? { ...skill, enabled: !skill.enabled } : skill,
      ),
    );
  };

  const toggleMcp = async (server: McpServer) => {
    setBusyMcpId(server.id);
    try {
      const response = await apiRequest(
        "PUT",
        `/api/account/mcp-servers/${encodeURIComponent(server.id)}`,
        { enabled: !server.enabled },
      );
      const body = (await response.json().catch(() => null)) as
        | { server?: { enabled?: unknown } }
        | null;
      const enabled =
        body && body.server && typeof body.server.enabled === "boolean"
          ? body.server.enabled
          : !server.enabled;
      setMcpServers((current) =>
        current.map((entry) =>
          entry.id === server.id ? { ...entry, enabled } : entry,
        ),
      );
      setError(null);
    } catch (toggleError) {
      setError(
        toggleError instanceof Error
          ? toggleError.message
          : "Could not update this connector.",
      );
    } finally {
      setBusyMcpId(null);
    }
  };

  const removeMcp = async (serverId: string) => {
    try {
      await apiRequest(
        "DELETE",
        `/api/account/mcp-servers/${encodeURIComponent(serverId)}`,
      );
      setMcpServers((current) => current.filter((entry) => entry.id !== serverId));
    } catch (removeError) {
      setError(
        removeError instanceof Error
          ? removeError.message
          : "Could not remove this connector.",
      );
    }
  };

  const configured = status?.configured !== false;
  const unavailable = !userLoading && !user;
  const renderDirectoryCard = (item: DirectoryItem) => {
    const skill =
      tab === "skills"
        ? skills.find((entry) => entry.id === item.id)
        : undefined;
    const isMcp = item.kind === "mcp";
    const mcpServer = isMcp
      ? mcpServers.find((entry) => `mcp:${entry.id}` === item.id)
      : undefined;
    return (
      <DirectoryCard
        key={item.id}
        item={item}
        tab={tab}
        enabled={isMcp ? Boolean(item.enabled) : selected.has(item.id)}
        busy={mcpServer ? busyMcpId === mcpServer.id : busyToolkit === item.id}
        disabled={
          tab === "connectors" &&
          !isMcp &&
          (unavailable || !configured || busyToolkit !== null)
        }
        onToggle={() => {
          if (mcpServer) {
            void toggleMcp(mcpServer);
            return;
          }
          toggle(item.id);
        }}
        onDelete={
          mcpServer
            ? () => void removeMcp(mcpServer.id)
            : skill
              ? () => setDeleteSkill(skill)
              : undefined
        }
      />
    );
  };

  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <div className="mx-auto w-full max-w-[820px] px-4 pb-16 pt-6 md:px-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <h1 className="font-sans text-[15px] font-medium leading-tight text-[var(--rocko-fg)]">
              Connectors
            </h1>
            <p className="mt-1 max-w-[460px] text-[12px] leading-relaxed text-[var(--rocko-muted)]">
              Connect apps for chat and manage your custom skills.
            </p>
          </div>
          <div
            role="tablist"
            aria-label="Connector settings"
            className="relative grid h-[34px] w-[208px] shrink-0 grid-cols-2 rounded-full bg-[var(--rocko-fill)] p-[3px]"
          >
            <span
              aria-hidden
              className={cn(
                "pointer-events-none absolute bottom-[3px] left-[3px] top-[3px] w-[calc(50%-3px)] rounded-full bg-[var(--rocko-surface)] shadow-xs",
                "transition-transform duration-200 ease-spring motion-reduce:transition-none",
                tab === "skills" && "translate-x-full",
              )}
            />
            <button
              type="button"
              role="tab"
              aria-selected={tab === "connectors"}
              onClick={() => setTab("connectors")}
              className={cn(
                "relative z-10 h-[28px] rounded-full text-[12.5px] font-medium transition-colors duration-150",
                tab === "connectors"
                  ? "text-[var(--rocko-fg)]"
                  : "text-[var(--rocko-muted)] hover:text-[var(--rocko-fg)]",
              )}
            >
              Connectors
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === "skills"}
              onClick={() => setTab("skills")}
              className={cn(
                "relative z-10 h-[28px] rounded-full text-[12.5px] font-medium transition-colors duration-150",
                tab === "skills"
                  ? "text-[var(--rocko-fg)]"
                  : "text-[var(--rocko-muted)] hover:text-[var(--rocko-fg)]",
              )}
            >
              Skills
            </button>
          </div>
        </div>

        <div className="mt-4 flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
          <div className="relative w-full sm:w-[260px]">
            <HugeiconsIcon
              icon={Search01Icon}
              size={14}
              strokeWidth={2}
              aria-hidden
              className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-[var(--rocko-faint)]"
            />
            <TextInput
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder={tab === "connectors" ? "Search connectors" : "Search skills"}
              aria-label={tab === "connectors" ? "Search connectors" : "Search skills"}
              size="sm"
              className="pl-8 pr-8"
            />
            {query ? (
              <button
                type="button"
                onClick={() => setQuery("")}
                aria-label="Clear search"
                className="absolute right-1.5 top-1/2 grid size-5 -translate-y-1/2 place-items-center rounded-[5px] text-[var(--rocko-faint)] transition-colors hover:bg-[var(--rocko-fill)] hover:text-[var(--rocko-fg)]"
              >
                <HugeiconsIcon icon={Cancel01Icon} size={12} strokeWidth={2} />
              </button>
            ) : null}
          </div>

          {tab === "skills" ? (
            <Button
              type="button"
              design="pill-secondary"
              size="xs"
              onClick={() => navigate("/build/skills/new")}
            >
              <HugeiconsIcon icon={Add01Icon} size={12} strokeWidth={2} />
              New skill
            </Button>
          ) : (
            <Button
              type="button"
              design="pill-secondary"
              size="xs"
              onClick={() => navigate("/build/connectors/new")}
            >
              <HugeiconsIcon icon={Add01Icon} size={12} strokeWidth={2} />
              New connector
            </Button>
          )}
        </div>

        {tab === "connectors" && (unavailable || !configured || error) ? (
          <div className="mt-5 flex items-start gap-3 rounded-[14px] border border-[var(--rocko-line-strong)] bg-[var(--rocko-hover-fill)] px-4 py-3">
            <HugeiconsIcon
              icon={AlertCircleIcon}
              size={16}
              strokeWidth={1.8}
              className="mt-0.5 shrink-0 text-[var(--rocko-muted)]"
            />
            <div className="min-w-0 flex-1">
              <p className="text-[12.5px] leading-relaxed text-[var(--rocko-muted)]">
                {error
                  ? error
                  : unavailable
                    ? "Sign in to connect apps like Gmail, Drive and Calendar."
                    : status?.configured === false
                      ? "Composio isn't configured on this server. Add COMPOSIO_API_KEY to connect apps."
                      : "App connections are temporarily unavailable."}
              </p>
              {error ? (
                <button
                  type="button"
                  onClick={() => void loadConnectors()}
                  className="mt-1 text-[11.5px] font-medium text-[var(--rocko-ink-soft)] underline decoration-[var(--rocko-ghost)] underline-offset-2 transition-colors hover:decoration-[var(--rocko-fg)]"
                >
                  Retry
                </button>
              ) : null}
            </div>
          </div>
        ) : null}

        {tab === "skills" ? (
          <UserStylePanel
            onChanged={() => {
              void fetchServerSkills().then((remote) => {
                const merged = mergeSkills(loadCustomSkills(), remote);
                saveCustomSkills(merged);
                setSkills(merged);
              });
            }}
          />
        ) : null}

        {tab === "skills" && customSkills.length === 0 ? (
          <EmptyState
            className="mt-5"
            icon={LucideBookOpen}
            title="Create your first skill"
            body="Save the instructions you repeat. Rocko applies each skill automatically when a task matches."
            action={
              <Button
                type="button"
                design="pill"
                size="sm"
                onClick={() => navigate("/build/skills/new")}
              >
                <HugeiconsIcon icon={Add01Icon} size={12} strokeWidth={2} />
                New skill
              </Button>
            }
          />
        ) : filtered.length === 0 ? (
          <div className="mt-5 flex items-center gap-3 rounded-[14px] border border-dashed border-[var(--rocko-line-strong)] px-4 py-5">
            <span className="grid size-8 shrink-0 place-items-center rounded-[8px] bg-[var(--rocko-fill)] text-[var(--rocko-faint)]">
              <HugeiconsIcon icon={Search01Icon} size={16} strokeWidth={1.8} />
            </span>
            <p className="text-[12.5px] leading-relaxed text-[var(--rocko-muted)]">
              {loading && tab === "connectors"
                ? "Loading apps..."
                : query
                  ? `No ${tab === "connectors" ? "connectors" : "skills"} match “${query.trim()}”.`
                  : "No connectors available yet."}
            </p>
          </div>
        ) : tab === "skills" ? (
          <div className="mt-6 grid gap-2.5 sm:grid-cols-2">
            {filtered.map(renderDirectoryCard)}
          </div>
        ) : (
          <div className="mt-6 space-y-6">
            {connectorGroups.map(([category, categoryItems]) => (
              <section key={category}>
                <h2 className="mb-2 text-[9.5px] font-medium uppercase tracking-[0.06em] text-[var(--rocko-faint)]">
                  {category}
                </h2>
                <div className="grid gap-2.5 sm:grid-cols-2">
                  {categoryItems.map(renderDirectoryCard)}
                </div>
              </section>
            ))}
          </div>
        )}
      </div>

      <RockoModal
        open={Boolean(deleteSkill)}
        onClose={() => setDeleteSkill(null)}
        labelledBy="delete-skill-title"
      >
        <h2
          id="delete-skill-title"
          className="text-[15px] font-medium leading-tight text-[var(--rocko-fg)]"
        >
          Delete {deleteSkill?.name ?? "this skill"}?
        </h2>
        <p className="mt-1 text-[12px] leading-relaxed text-[var(--rocko-muted)]">
          Rocko will stop using this skill. This cannot be undone.
        </p>
        <div className="mt-5 flex items-center justify-end gap-2">
          <Button
            type="button"
            design="pill-ghost"
            size="sm"
            onClick={() => setDeleteSkill(null)}
          >
            Cancel
          </Button>
          <Button
            type="button"
            design="pill-destructive"
            size="sm"
            onClick={() => {
              if (!deleteSkill) return;
              setSkills((current) =>
                current.filter((skill) => skill.id !== deleteSkill.id),
              );
              setDeleteSkill(null);
            }}
          >
            Delete
          </Button>
        </div>
      </RockoModal>
    </div>
  );
}
