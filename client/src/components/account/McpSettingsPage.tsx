import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, Copy, Eye, EyeOff, KeyRound, Plus, RefreshCw, Trash2 } from "lucide-react";
import { Button, IconButton } from "@/components/button";
import { TextButton } from "@/components/text-button";
import { TextInput } from "@/components/text-input";
import { TinyToggle } from "@/components/ui/tiny-toggle";
import { ModalCard } from "@/components/ds";
import { useToast } from "@/hooks/use-toast";
import { apiRequest } from "@/lib/queryClient";
import { cn } from "@/lib/utils";
import {
  SettingsDisplayRow,
  SettingsRow,
  SettingsSection,
} from "@/components/settings-ui";

type McpKeyState = {
  generated: boolean;
  key: string | null;
  prefix: string | null;
  url: string | null;
  createdAt: string | null;
  rotatedAt: string | null;
  lastUsedAt: string | null;
};

const EMPTY_STATE: McpKeyState = {
  generated: false,
  key: null,
  prefix: null,
  url: null,
  createdAt: null,
  rotatedAt: null,
  lastUsedAt: null,
};

function formatDate(value: string | null): string {
  if (!value) return "Never";
  return new Date(value).toLocaleString(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  });
}

function CopyButton({ value, label }: { value: string; label: string }) {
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

function CopyableValueRow({
  label,
  description,
  value,
  copyLabel,
  inputLabel,
  revealed,
  onToggleReveal,
}: {
  label: string;
  description: string;
  value: string;
  copyLabel: string;
  inputLabel: string;
  revealed: boolean;
  onToggleReveal: () => void;
}) {
  return (
    <div className="py-[12px]">
      <p className="text-[13.5px] font-medium leading-tight text-fg-strong">{label}</p>
      <p className="mt-0.5 text-[12px] font-[450] leading-tight text-fg-warm">{description}</p>
      <div
        className="mt-2 flex h-8 max-md:h-9 w-full min-w-0 items-center gap-1.5 rounded-[10px] bg-[hsl(var(--surface-hover))] pl-2.5 pr-0.5"
        aria-label={inputLabel}
      >
        <span
          className={cn(
            "min-w-0 flex-1 select-all truncate font-mono text-[12px] text-foreground transition-[filter]",
            !revealed && "select-none blur-[5px]",
          )}
        >
          {value}
        </span>
        <span className="flex shrink-0 items-center gap-0.5">
          <CopyButton value={value} label={copyLabel} />
          <IconButton
            design="ghost"
            size="xs"
            type="button"
            icon={revealed ? EyeOff : Eye}
            onClick={onToggleReveal}
            aria-label={revealed ? `Hide ${label}` : `View ${label}`}
            title={revealed ? `Hide ${label}` : `View ${label}`}
          />
        </span>
      </div>
    </div>
  );
}

type UserMcpServer = {
  id: string;
  name: string;
  url: string;
  headers?: Record<string, string>;
  enabled: boolean;
  createdAt: string;
  updatedAt: string;
};

function RockoMcpServersSection() {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const [name, setName] = useState("");
  const [url, setUrl] = useState("");
  const [headersText, setHeadersText] = useState("");
  const [formError, setFormError] = useState<string | null>(null);

  const serversQuery = useQuery<{ servers: UserMcpServer[] }>({
    queryKey: ["/api/account/mcp-servers"],
    queryFn: async () => {
      const res = await fetch("/api/account/mcp-servers", { credentials: "include" });
      if (!res.ok) throw new Error("Failed to load MCP servers");
      return (await res.json()) as { servers: UserMcpServer[] };
    },
    staleTime: 15_000,
  });

  const invalidate = () =>
    queryClient.invalidateQueries({ queryKey: ["/api/account/mcp-servers"] });

  const create = useMutation({
    mutationFn: async () => {
      let headers: Record<string, string> | undefined;
      if (headersText.trim()) {
        let parsed: unknown;
        try {
          parsed = JSON.parse(headersText);
        } catch {
          throw new Error("Headers must be a JSON object, for example {\"Authorization\":\"Bearer …\"}.");
        }
        if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
          throw new Error("Headers must be a JSON object.");
        }
        headers = Object.fromEntries(
          Object.entries(parsed as Record<string, unknown>)
            .filter((entry): entry is [string, string] => typeof entry[1] === "string")
            .map(([key, value]) => [key, value]),
        );
      }
      const res = await apiRequest("POST", "/api/account/mcp-servers", {
        name,
        url,
        ...(headers ? { headers } : {}),
      });
      return (await res.json()) as { server: UserMcpServer };
    },
    onSuccess: (data) => {
      setName("");
      setUrl("");
      setHeadersText("");
      setFormError(null);
      void invalidate();
      toast({ title: "MCP server added", description: data.server.name, variant: "success" });
    },
    onError: (error) => {
      setFormError(error instanceof Error ? error.message : "Could not add MCP server");
    },
  });

  const update = useMutation({
    mutationFn: async ({ id, enabled }: { id: string; enabled: boolean }) => {
      const res = await apiRequest("PUT", `/api/account/mcp-servers/${encodeURIComponent(id)}`, {
        enabled,
      });
      return (await res.json()) as { server: UserMcpServer };
    },
    onSuccess: () => void invalidate(),
    onError: (error) =>
      toast({
        title: "Could not update MCP server",
        description: error instanceof Error ? error.message : undefined,
        variant: "destructive",
      }),
  });

  const remove = useMutation({
    mutationFn: async (id: string) => {
      await apiRequest("DELETE", `/api/account/mcp-servers/${encodeURIComponent(id)}`);
    },
    onSuccess: () => {
      void invalidate();
      toast({ title: "MCP server removed", variant: "success" });
    },
    onError: (error) =>
      toast({
        title: "Could not remove MCP server",
        description: error instanceof Error ? error.message : undefined,
        variant: "destructive",
      }),
  });

  const test = useMutation({
    mutationFn: async (id: string) => {
      const res = await apiRequest(
        "POST",
        `/api/account/mcp-servers/${encodeURIComponent(id)}/test`,
      );
      return (await res.json()) as { tools: string[]; latencyMs: number };
    },
    onSuccess: (data) => {
      toast({
        title: "MCP connection works",
        description: `${data.tools.length} ${data.tools.length === 1 ? "tool" : "tools"} · ${data.latencyMs}ms`,
        variant: "success",
      });
    },
    onError: (error) =>
      toast({
        title: "Could not connect",
        description: error instanceof Error ? error.message : "Check the URL and headers.",
        variant: "destructive",
      }),
  });

  const servers = serversQuery.data?.servers ?? [];
  const busy = create.isPending || update.isPending || remove.isPending || test.isPending;

  return (
    <SettingsSection cardless title="Connect Rocko to MCP servers">
      <SettingsDisplayRow
        label="Connect your tools"
        description="Add MCP servers here. When you ask Rocko to use MCP, a routing model picks the relevant server and connects only that one."
      />

      {serversQuery.isLoading ? (
        <SettingsRow label="Loading MCP servers…" />
      ) : serversQuery.isError ? (
        <SettingsRow
          label="Could not load MCP servers"
          description={serversQuery.error instanceof Error ? serversQuery.error.message : "Refresh and try again."}
        >
          <Button design="pill-secondary" size="xs" onClick={() => void serversQuery.refetch()}>
            Retry
          </Button>
        </SettingsRow>
      ) : servers.length === 0 ? (
        <SettingsRow
          label="No MCP servers yet"
          description="Add a server below. It stays disabled until you enable it."
        />
      ) : (
        servers.map((server) => (
          <SettingsRow key={server.id} label={server.name} description={server.url}>
            <div className="flex min-w-0 items-center gap-1.5">
              <Button
                design="pill-secondary"
                size="xs"
                disabled={busy}
                isLoading={test.isPending && test.variables === server.id}
                onClick={() => test.mutate(server.id)}
              >
                <RefreshCw className="h-3.5 w-3.5" />
                Test
              </Button>
              <TinyToggle
                checked={server.enabled}
                disabled={busy}
                aria-label={`${server.enabled ? "Disable" : "Enable"} ${server.name}`}
                onCheckedChange={(enabled) => update.mutate({ id: server.id, enabled })}
              />
              <IconButton
                design="ghost"
                size="xs"
                icon={Trash2}
                disabled={busy}
                aria-label={`Remove ${server.name}`}
                title={`Remove ${server.name}`}
                onClick={() => remove.mutate(server.id)}
              />
            </div>
          </SettingsRow>
        ))
      )}

      <SettingsRow label="Server name" description="Shown in Rocko and used by the router.">
        <TextInput
          value={name}
          onChange={(event) => setName(event.target.value)}
          placeholder="Notion"
          size="sm"
          className="min-w-0 w-full sm:w-64"
        />
      </SettingsRow>
      <SettingsRow label="Server URL" description="The remote MCP endpoint (https://…).">
        <TextInput
          value={url}
          onChange={(event) => setUrl(event.target.value)}
          placeholder="https://mcp.example.com/mcp"
          size="sm"
          className="min-w-0 w-full sm:w-64"
        />
      </SettingsRow>
      <SettingsRow
        label="Headers"
        description='Optional JSON headers, e.g. {"Authorization":"Bearer …"}.'
      >
        <TextInput
          value={headersText}
          onChange={(event) => setHeadersText(event.target.value)}
          placeholder="{}"
          size="sm"
          className="min-w-0 w-full sm:w-64 font-mono"
        />
      </SettingsRow>
      {formError ? (
        <SettingsRow label="Could not add server" description={formError} />
      ) : null}
      <SettingsRow
        label="Add MCP server"
        description="Rocko only connects when your request needs one of these servers."
      >
        <Button
          design="pill"
          size="xs"
          isLoading={create.isPending}
          disabled={!url.trim()}
          onClick={() => create.mutate()}
        >
          <Plus className="h-3.5 w-3.5" />
          Add server
        </Button>
      </SettingsRow>
    </SettingsSection>
  );
}

export function McpSettingsPage() {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const [confirmAction, setConfirmAction] = useState<"rotate" | "revoke" | null>(null);
  const [revealed, setRevealed] = useState(false);

  const keyQuery = useQuery<McpKeyState>({
    queryKey: ["/api/mcp/key"],
    queryFn: async () => {
      const res = await fetch("/api/mcp/key", { credentials: "include" });
      if (!res.ok) {
        const data = (await res.json().catch(() => null)) as { message?: string } | null;
        throw new Error(data?.message ?? "Failed to load MCP key");
      }
      return (await res.json()) as McpKeyState;
    },
    staleTime: 30_000,
  });

  const rotate = useMutation({
    mutationFn: async () => {
      const res = await apiRequest("POST", "/api/mcp/key");
      return (await res.json()) as McpKeyState;
    },
    onSuccess: (state) => {
      const wasGenerated = Boolean(keyQuery.data?.generated);
      queryClient.setQueryData(["/api/mcp/key"], state);
      setConfirmAction(null);
      setRevealed(false);
      toast({
        title: wasGenerated ? "MCP key rotated" : "MCP key generated",
        description: wasGenerated
          ? "The previous key and URL stopped working."
          : "Your MCP key and MCP URL are ready.",
        variant: "success",
      });
    },
    onError: (error) => {
      toast({
        title: "Could not generate MCP key",
        description: error instanceof Error ? error.message : undefined,
        variant: "destructive",
      });
    },
  });

  const revoke = useMutation({
    mutationFn: async () => {
      const res = await apiRequest("DELETE", "/api/mcp/key");
      return (await res.json()) as McpKeyState;
    },
    onSuccess: () => {
      queryClient.setQueryData(["/api/mcp/key"], EMPTY_STATE);
      setConfirmAction(null);
      setRevealed(false);
      toast({ title: "MCP key revoked", variant: "success" });
    },
    onError: (error) => {
      toast({
        title: "Could not revoke MCP key",
        description: error instanceof Error ? error.message : undefined,
        variant: "destructive",
      });
    },
  });

  const state = keyQuery.data;
  const generated = Boolean(state?.generated && state.key && state.url);

  const confirmRotate = () => {
    if (!generated) {
      rotate.mutate();
      return;
    }
    setConfirmAction("rotate");
  };

  const confirmRevoke = () => {
    setConfirmAction("revoke");
  };

  const actionPending = rotate.isPending || revoke.isPending;

  const runConfirmedAction = () => {
    if (confirmAction === "rotate") rotate.mutate();
    else if (confirmAction === "revoke") revoke.mutate();
  };

  return (
    <div className="space-y-10">
      <RockoMcpServersSection />

      <SettingsSection cardless title="Expose Rocko as an MCP server">
        {keyQuery.isLoading ? (
          <SettingsRow label="Loading MCP settings…" />
        ) : keyQuery.isError ? (
          <SettingsRow
            label="Could not load MCP settings"
            description={
              keyQuery.error instanceof Error ? keyQuery.error.message : "Try refreshing the page."
            }
          >
            <Button design="pill-secondary" size="xs" onClick={() => void keyQuery.refetch()}>
              Retry
            </Button>
          </SettingsRow>
        ) : !generated ? (
          <>
            <SettingsDisplayRow
              label="MCP access"
              description="Connect opencode or another MCP client to your Rocko workspaces. Generate a key to reveal the MCP key and MCP URL."
            />
            <SettingsRow
              label="Generate MCP key"
              description="The key and URL stay hidden until you generate them."
            >
              <Button
                design="pill"
                size="xs"
                onClick={confirmRotate}
                isLoading={rotate.isPending}
              >
                <KeyRound className="h-3.5 w-3.5" />
                Generate key
              </Button>
            </SettingsRow>
          </>
        ) : (
          <>
            <SettingsDisplayRow label="Status" value="Active" />
            <CopyableValueRow
              label="MCP key"
              description="Keep this secret. Anyone with the key can read your workspaces."
              value={state?.key ?? ""}
              copyLabel="MCP key"
              inputLabel="MCP key"
              revealed={revealed}
              onToggleReveal={() => setRevealed((current) => !current)}
            />
            <CopyableValueRow
              label="MCP URL"
              description="Paste this into your MCP client. It includes the MCP key."
              value={state?.url ?? ""}
              copyLabel="MCP URL"
              inputLabel="MCP URL"
              revealed={revealed}
              onToggleReveal={() => setRevealed((current) => !current)}
            />
            <SettingsDisplayRow label="Created" value={formatDate(state?.createdAt ?? null)} />
            {state?.rotatedAt ? (
              <SettingsDisplayRow
                label="Last rotated"
                value={formatDate(state.rotatedAt)}
              />
            ) : null}
            <SettingsDisplayRow
              label="Last used"
              value={formatDate(state?.lastUsedAt ?? null)}
            />
            <SettingsRow
              label="Rotate key"
              description="Invalidate the current key and URL, then create a fresh pair."
            >
              <TextButton onClick={confirmRotate} disabled={rotate.isPending}>
                {rotate.isPending ? "Rotating…" : "Rotate"}
              </TextButton>
            </SettingsRow>
            <SettingsRow
              label="Revoke"
              description="Disconnect every MCP client. You can generate a new key later."
            >
              <TextButton
                className="text-danger"
                onClick={confirmRevoke}
                disabled={revoke.isPending}
              >
                {revoke.isPending ? "Revoking…" : "Revoke"}
              </TextButton>
            </SettingsRow>
          </>
        )}
      </SettingsSection>

      <ModalCard
        open={confirmAction !== null}
        onClose={() => {
          if (!actionPending) setConfirmAction(null);
        }}
        size="sm"
        title={confirmAction === "revoke" ? "Revoke MCP key?" : "Rotate MCP key?"}
        description={
          confirmAction === "revoke"
            ? "Every MCP client using the current URL will lose access. You can generate a new key later."
            : "The current key and URL stop working immediately. Any connected client will need the new pair."
        }
        footer={
          <>
            <Button
              design="pill-ghost"
              size="sm"
              type="button"
              disabled={actionPending}
              onClick={() => setConfirmAction(null)}
            >
              Cancel
            </Button>
            <Button
              design={confirmAction === "revoke" ? "pill-destructive" : "pill"}
              size="sm"
              type="button"
              isLoading={actionPending}
              onClick={runConfirmedAction}
            >
              {confirmAction === "revoke" ? "Revoke key" : "Rotate key"}
            </Button>
          </>
        }
      >
        <div
          className={cn(
            "rounded-[10px] border px-3 py-2.5",
            confirmAction === "revoke"
              ? "border-danger/25 bg-danger/5"
              : "border-warning/25 bg-warning/5",
          )}
        >
          <p
            className={cn(
              "text-[12px] font-medium leading-relaxed",
              confirmAction === "revoke" ? "text-danger" : "text-warning",
            )}
          >
            {confirmAction === "revoke"
              ? "This disconnects every MCP client immediately."
              : "The old key and URL cannot be recovered."}
          </p>
          <p
            className={cn(
              "mt-1.5 text-[11.5px] font-medium leading-relaxed",
              confirmAction === "revoke" ? "text-danger" : "text-warning",
            )}
          >
            {confirmAction === "revoke"
              ? "Generate a new key afterwards if you want to reconnect."
              : "Copy the new key and URL after rotating."}
          </p>
        </div>
      </ModalCard>
    </div>
  );
}
