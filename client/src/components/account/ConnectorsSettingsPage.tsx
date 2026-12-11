import { useState, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, Check, Copy, ExternalLink, Trash2 } from "lucide-react";
import { Link } from "wouter";
import { Button, IconButton } from "@/components/button";
import { useToast } from "@/hooks/use-toast";
import { apiRequest } from "@/lib/queryClient";
import {
  SettingsRow,
  SettingsSection,
  SettingsSwitchRow,
} from "@/components/settings-ui";

export type ConnectorId = "chatgpt" | "opencode";
type ManualConnectorId = "opencode";

type Grant = { clientId: string; client: string; allowed: boolean };
type Connection = {
  id: string;
  clientId: string;
  client: string;
  scope: string;
  createdAt: string;
  lastUsedAt: string | null;
};
const CHATGPT_CLIENT_ID = "waitimo-chatgpt";
const CHATGPT_MARKETPLACE_URL = "https://chatgpt.com/plugins";

const openCodeConfig = `{
  "$schema": "https://opencode.ai/config.json",
  "mcp": {
    "rocko": {
      "type": "remote",
      "url": "https://mcp.askrocko.com/mcp?key=YOUR_KEY"
    }
  }
}`;

const CONNECTORS: Record<
  ConnectorId,
  {
    name: string;
    subtitle: string;
    description: string;
    authLabel: string;
  }
> = {
  chatgpt: {
    name: "ChatGPT",
    subtitle: "Plugin marketplace",
    description: "Use Rocko from ChatGPT with the published plugin.",
    authLabel: "OAuth",
  },
  opencode: {
    name: "opencode",
    subtitle: "Remote MCP server",
    description: "Add Rocko to opencode with your personal MCP key.",
    authLabel: "MCP key",
  },
};

const CONNECTOR_ORDER: ConnectorId[] = ["chatgpt", "opencode"];

function ConnectorLogo({ id, className }: { id: ConnectorId; className?: string }) {
  if (id === "chatgpt") {
    return <img src="/buildgptlogo.svg" alt="" className={className} />;
  }
  return <img src="/opencode-icon.png" alt="" className={`${className} rounded-[3px]`} />;
}

function ConnectorAvatar({ id }: { id: ConnectorId }) {
  return (
    <span className="grid h-10 w-10 shrink-0 place-items-center rounded-[6px] border border-border bg-surface-subtle">
      <ConnectorLogo id={id} className="h-5 w-5" />
    </span>
  );
}

function ConnectorStatusTag({ connected }: { connected: boolean }) {
  return (
    <span
      className={`inline-flex h-[22px] shrink-0 items-center gap-1.5 rounded-[6px] px-2 text-[10.5px] font-semibold leading-none ${
        connected
          ? "bg-[var(--rocko-success-tint)] text-[var(--rocko-success-text)]"
          : "bg-[var(--rocko-fill)] text-[var(--rocko-mid-soft)]"
      }`}
    >
      <span
        aria-hidden="true"
        className={`h-1.5 w-1.5 rounded-full ${
          connected ? "bg-[var(--rocko-success)]" : "bg-[var(--rocko-faint)]"
        }`}
      />
      {connected ? "Connected" : "Not connected"}
    </span>
  );
}

function formatDate(value: string | null): string {
  if (!value) return "Never";
  return new Date(value).toLocaleString(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  });
}

function CopyValueButton({ value, label }: { value: string; label: string }) {
  const [copied, setCopied] = useState(false);
  const { toast } = useToast();

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      toast({
        title: "Could not copy",
        description: "Select the value and copy it manually.",
        variant: "destructive",
      });
    }
  };

  return (
    <IconButton
      design="ghost"
      size="xs"
      type="button"
      icon={copied ? Check : Copy}
      onClick={() => void copy()}
      aria-label={`Copy ${label}`}
      title={`Copy ${label}`}
    />
  );
}

function CodeBlock({ value, label }: { value: string; label: string }) {
  return (
    <div className="relative mt-2 rounded-[10px] bg-[hsl(var(--surface-hover))]">
      <pre className="overflow-x-auto py-2 pl-3 pr-11 font-mono text-[11.5px] leading-[1.6] text-fg-muted">
        {value}
      </pre>
      <div className="absolute right-1 top-1">
        <CopyValueButton value={value} label={label} />
      </div>
    </div>
  );
}

function StepList({ children }: { children: ReactNode }) {
  return (
    <ol className="mt-1.5 flex flex-col gap-2 text-[12px] font-[450] leading-[1.6] text-fg-warm">
      {children}
    </ol>
  );
}

function SetupLabel({ children }: { children: ReactNode }) {
  return <p className="text-[13.5px] font-medium leading-tight text-fg-strong">{children}</p>;
}

function ConnectorCard({ id, connected }: { id: ConnectorId; connected: boolean }) {
  const connector = CONNECTORS[id];

  return (
    <article className="group relative flex flex-col overflow-hidden rounded-[16px] border border-border bg-card">
      <div className="flex flex-1 flex-col p-3.5">
        <div className="flex items-start gap-2.5">
          <ConnectorAvatar id={id} />
          <div className="min-w-0 flex-1">
            <Link href={`/account/connectors/${id}`} className="block">
              <h3 className="truncate text-[14.5px] font-semibold leading-5 tracking-[-0.01em] after:absolute after:inset-0 group-hover:text-brand">
                {connector.name}
              </h3>
              <p className="mt-0.5 truncate text-[12px] text-fg-soft">{connector.subtitle}</p>
            </Link>
          </div>
        </div>

        <p className="mt-2.5 line-clamp-2 text-[12.5px] leading-[1.55] text-fg-soft">
          {connector.description}
        </p>

        <span className="mt-auto pt-3 text-[11.5px] text-fg-faint">{connector.authLabel}</span>
      </div>

      <div className="flex items-center justify-between gap-3 border-t border-border py-2.5 pl-3.5 pr-2.5">
        <span className="truncate text-[12.5px] font-medium text-foreground">
          {id === "chatgpt" ? "ChatGPT plugin" : "Personal MCP key"}
        </span>
        <ConnectorStatusTag connected={connected} />
      </div>
    </article>
  );
}

function ConnectorsList({ connected }: { connected: Record<ConnectorId, boolean> }) {
  return (
    <div className="space-y-10">
      <SettingsSection cardless title="Available connectors">
        <div className="grid gap-3 py-[12px] sm:grid-cols-2">
          {CONNECTOR_ORDER.map((id) => (
            <ConnectorCard key={id} id={id} connected={connected[id]} />
          ))}
        </div>
      </SettingsSection>
    </div>
  );
}

function ConnectorDetail({
  id,
  connected,
  grant,
  grantLoading,
  onSetGrant,
  grantPending,
  connections,
  connectionsLoading,
  onRevoke,
  revokePending,
  revokeVariables,
  manualConnected,
  onSetManualConnected,
}: {
  id: ConnectorId;
  connected: boolean;
  grant: Grant | undefined;
  grantLoading: boolean;
  onSetGrant: (allowed: boolean) => void;
  grantPending: boolean;
  connections: Connection[];
  connectionsLoading: boolean;
  onRevoke: (id: string) => void;
  revokePending: boolean;
  revokeVariables: string | undefined;
  manualConnected: boolean;
  onSetManualConnected: (connected: boolean) => void;
}) {
  const connector = CONNECTORS[id];

  return (
    <div>
      <div className="mb-6 flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 items-center gap-3">
          <ConnectorAvatar id={id} />
          <div className="min-w-0">
            <h1 className="truncate font-sans text-[15px] font-medium leading-tight text-foreground">
              {connector.name}
            </h1>
            <p className="mt-0.5 truncate text-[12px] font-[450] leading-snug text-fg-warm">
              {connector.subtitle}
            </p>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-3">
          <Link
            href="/account/connectors"
            className="inline-flex items-center gap-1 text-[12px] font-medium text-fg-muted no-underline transition-colors hover:text-foreground"
          >
            <ArrowLeft size={13} />
            Connectors
          </Link>
          <ConnectorStatusTag connected={connected} />
        </div>
      </div>

      {id === "chatgpt" ? (
        <div className="space-y-8 pb-8">
          <SettingsSection cardless title="Setup">
            <div className="py-[12px]">
              <SetupLabel>Install from the plugin marketplace</SetupLabel>
              <p className="mt-0.5 text-[12px] font-[450] leading-[1.6] text-fg-warm">
                Rocko is published in the ChatGPT plugin marketplace. Install it there, then
                connect your Rocko account when prompted.
              </p>
              <a
                href={CHATGPT_MARKETPLACE_URL}
                target="_blank"
                rel="noreferrer"
                className="mt-2.5 inline-flex"
              >
                <Button design="pill" size="xs">
                  <ExternalLink className="h-3.5 w-3.5" />
                  Open plugin marketplace
                </Button>
              </a>
            </div>
            <SettingsSwitchRow
              label="Allow ChatGPT to connect"
              description="Skip the consent screen for future ChatGPT connections."
              checked={Boolean(grant?.allowed)}
              onCheckedChange={onSetGrant}
              disabled={grantLoading || grantPending}
            />
          </SettingsSection>

          {connectionsLoading ? null : connections.length > 0 ? (
            <SettingsSection cardless title="Connections">
              {connections.map((connection) => (
                <SettingsRow
                  key={connection.id}
                  label={connection.client}
                  description={`Connected ${formatDate(connection.createdAt)} · Last used ${formatDate(
                    connection.lastUsedAt,
                  )}`}
                >
                  <Button
                    design="pill-destructive"
                    size="xs"
                    onClick={() => onRevoke(connection.id)}
                    isLoading={revokePending && revokeVariables === connection.id}
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    Disconnect
                  </Button>
                </SettingsRow>
              ))}
            </SettingsSection>
          ) : null}
        </div>
      ) : (
        <div className="space-y-8 pb-8">
          <SettingsSection cardless title="Setup">
            <div className="py-[12px]">
              <SetupLabel>Connect {connector.name}</SetupLabel>
              <StepList>
                <li>1. Generate your key in Account → MCP.</li>
                <li>
                  2. Add Rocko to{" "}
                  <span className="font-mono text-[11.5px]">opencode.json</span>:
                </li>
              </StepList>
              <CodeBlock value={openCodeConfig} label={`${connector.name} config`} />
              <div className="mt-2.5 flex flex-wrap items-center gap-3">
                <Link href="/account/mcp" className="inline-flex">
                  <Button design="pill-secondary" size="xs">
                    Get your MCP key
                  </Button>
                </Link>
              </div>
            </div>
          </SettingsSection>

          <SettingsSection cardless title="Connection">
            <SettingsSwitchRow
              label="Mark as connected"
              description={`Turn this on once Rocko is working in ${connector.name}.`}
              checked={manualConnected}
              onCheckedChange={onSetManualConnected}
            />
          </SettingsSection>
        </div>
      )}
    </div>
  );
}

export function ConnectorsSettingsPage({ detailId }: { detailId?: ConnectorId }) {
  const queryClient = useQueryClient();
  const { toast } = useToast();

  const grantQuery = useQuery<Grant>({
    queryKey: ["/api/oauth/grants", CHATGPT_CLIENT_ID],
    queryFn: async () => {
      const res = await fetch(
        `/api/oauth/grants?clientId=${encodeURIComponent(CHATGPT_CLIENT_ID)}`,
        { credentials: "include" },
      );
      if (!res.ok) throw new Error("Failed to load connectors");
      return (await res.json()) as Grant;
    },
  });

  const connectionsQuery = useQuery<{ connections: Connection[] }>({
    queryKey: ["/api/oauth/connections"],
    queryFn: async () => {
      const res = await fetch("/api/oauth/connections", { credentials: "include" });
      if (!res.ok) throw new Error("Failed to load connections");
      return (await res.json()) as { connections: Connection[] };
    },
  });

  const setGrant = useMutation({
    mutationFn: async (allowed: boolean) => {
      const res = await apiRequest("PUT", "/api/oauth/grants", {
        clientId: CHATGPT_CLIENT_ID,
        allowed,
      });
      return (await res.json()) as Grant;
    },
    onSuccess: (grant) => {
      queryClient.setQueryData(["/api/oauth/grants", CHATGPT_CLIENT_ID], grant);
      toast({
        title: grant.allowed ? "ChatGPT is allowed" : "ChatGPT access removed",
        description: grant.allowed
          ? "ChatGPT can now connect without asking again."
          : "New ChatGPT connections will need approval.",
        variant: "success",
      });
    },
    onError: (error) => {
      toast({
        title: "Could not update ChatGPT access",
        description: error instanceof Error ? error.message : undefined,
        variant: "destructive",
      });
    },
  });

  const revoke = useMutation({
    mutationFn: async (id: string) => {
      await apiRequest("DELETE", `/api/oauth/connections/${encodeURIComponent(id)}`);
      return id;
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["/api/oauth/connections"] });
      toast({ title: "ChatGPT disconnected", variant: "success" });
    },
    onError: (error) => {
      toast({
        title: "Could not disconnect ChatGPT",
        description: error instanceof Error ? error.message : undefined,
        variant: "destructive",
      });
    },
  });

  const [manualConnected, setManualConnected] = useState<Record<ManualConnectorId, boolean>>(() => {
    const read = (id: ManualConnectorId) => {
      try {
        return localStorage.getItem(`rocko:connector-connected:${id}`) === "1";
      } catch {
        return false;
      }
    };
    return { opencode: read("opencode") };
  });

  const setManualConnectorConnected = (id: ManualConnectorId, next: boolean) => {
    setManualConnected((current) => ({ ...current, [id]: next }));
    try {
      localStorage.setItem(`rocko:connector-connected:${id}`, next ? "1" : "0");
    } catch {}
  };

  const connections = connectionsQuery.data?.connections ?? [];
  const connected: Record<ConnectorId, boolean> = {
    chatgpt: connections.length > 0,
    opencode: manualConnected.opencode,
  };

  if (detailId) {
    return (
      <ConnectorDetail
        id={detailId}
        connected={connected[detailId]}
        grant={grantQuery.data}
        grantLoading={grantQuery.isLoading}
        onSetGrant={(allowed) => setGrant.mutate(allowed)}
        grantPending={setGrant.isPending}
        connections={connections}
        connectionsLoading={connectionsQuery.isLoading}
        onRevoke={(id) => revoke.mutate(id)}
        revokePending={revoke.isPending}
        revokeVariables={revoke.variables}
        manualConnected={detailId === "chatgpt" ? false : manualConnected[detailId]}
        onSetManualConnected={(next) => setManualConnectorConnected(detailId as ManualConnectorId, next)}
      />
    );
  }

  return <ConnectorsList connected={connected} />;
}
