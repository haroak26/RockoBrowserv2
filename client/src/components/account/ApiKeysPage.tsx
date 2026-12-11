import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, Copy, KeyRound, Plus } from "lucide-react";
import { Button, IconButton } from "@/components/button";
import { TextButton, TextLink } from "@/components/text-button";
import { TextInput } from "@/components/text-input";
import { ModalCard } from "@/components/ds";
import { useToast } from "@/hooks/use-toast";
import { useProject } from "@/contexts/project-context";
import { cn } from "@/lib/utils";
import {
  SettingsDisplayRow,
  SettingsRow,
  SettingsSection,
} from "@/components/settings-ui";

type ApiKeyRow = {
  id: string;
  name: string;
  prefix: string;
  scopes: string[];
  lastUsedAt: string | null;
  expiresAt: string | null;
  revokedAt: string | null;
  createdAt: string;
  expired: boolean;
};

type ApiKeysResponse = {
  keys: ApiKeyRow[];
  plan: string;
  apiAccess: boolean;
};

type CreateKeyResponse = {
  key: string;
  apiKey: ApiKeyRow;
};

const EXPIRY_OPTIONS = [
  { value: 30, label: "30 days" },
  { value: 90, label: "90 days" },
  { value: 365, label: "1 year" },
];

function formatDate(value: string | null): string {
  if (!value) return "Never";
  return new Date(value).toLocaleString(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  });
}

function formatDay(value: string | null): string {
  if (!value) return "Never";
  return new Date(value).toLocaleDateString(undefined, { dateStyle: "medium" });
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
        description: "Select the key and copy it manually.",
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

function statusFor(key: ApiKeyRow): { label: string; tone: string } {
  if (key.revokedAt) return { label: "Revoked", tone: "text-fg-faint" };
  if (key.expired) return { label: "Expired", tone: "text-warning" };
  return { label: "Active", tone: "text-success" };
}

export function ApiKeysPage() {
  const { activeProject } = useProject();
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const projectId = activeProject?.id ?? null;
  const queryKey = ["/api/workspaces", projectId, "api-keys"] as const;

  const [createOpen, setCreateOpen] = useState(false);
  const [name, setName] = useState("");
  const [scopes, setScopes] = useState<"read" | "write">("read");
  const [expiresInDays, setExpiresInDays] = useState(90);
  const [createdKey, setCreatedKey] = useState<string | null>(null);
  const [revokeId, setRevokeId] = useState<string | null>(null);

  const keysQuery = useQuery<ApiKeysResponse>({
    queryKey,
    enabled: Boolean(projectId),
    queryFn: async () => {
      const res = await fetch(`/api/workspaces/${projectId}/api-keys`, {
        credentials: "include",
      });
      if (!res.ok) {
        const data = (await res.json().catch(() => null)) as { message?: string } | null;
        throw new Error(data?.message ?? "Failed to load API keys");
      }
      return (await res.json()) as ApiKeysResponse;
    },
    staleTime: 15_000,
  });

  const createKey = useMutation({
    mutationFn: async () => {
      const res = await fetch(`/api/workspaces/${projectId}/api-keys`, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: name.trim(),
          scopes: scopes === "write" ? ["read", "write"] : ["read"],
          expiresInDays,
        }),
      });
      const data = (await res.json().catch(() => null)) as
        | (CreateKeyResponse & { message?: string })
        | null;
      if (!res.ok) throw new Error(data?.message ?? "Failed to create the API key");
      return data as CreateKeyResponse;
    },
    onSuccess: (data) => {
      setCreatedKey(data.key);
      setName("");
      setScopes("read");
      setExpiresInDays(90);
      void queryClient.invalidateQueries({ queryKey });
      toast({ title: "API key created", variant: "success" });
    },
    onError: (error) => {
      toast({
        title: "Could not create the API key",
        description: error instanceof Error ? error.message : undefined,
        variant: "destructive",
      });
    },
  });

  const revokeKey = useMutation({
    mutationFn: async (id: string) => {
      const res = await fetch(`/api/workspaces/${projectId}/api-keys/${id}`, {
        method: "DELETE",
        credentials: "include",
      });
      if (!res.ok) {
        const data = (await res.json().catch(() => null)) as { message?: string } | null;
        throw new Error(data?.message ?? "Failed to revoke the API key");
      }
    },
    onSuccess: () => {
      setRevokeId(null);
      void queryClient.invalidateQueries({ queryKey });
      toast({ title: "API key revoked", variant: "success" });
    },
    onError: (error) => {
      toast({
        title: "Could not revoke the API key",
        description: error instanceof Error ? error.message : undefined,
        variant: "destructive",
      });
    },
  });

  if (!projectId) {
    return (
      <SettingsSection cardless title="API keys">
        <SettingsRow
          label="No workspace selected"
          description="API keys are scoped to a workspace. Open a workspace to manage its keys."
        />
      </SettingsSection>
    );
  }

  const apiAccess = keysQuery.data?.apiAccess ?? false;
  const keys = keysQuery.data?.keys ?? [];

  return (
    <div className="space-y-10">
      <SettingsSection
        cardless
        title="API keys"
        action={
          apiAccess ? (
            <Button
              design="pill"
              size="xs"
              onClick={() => {
                setCreatedKey(null);
                setCreateOpen(true);
              }}
            >
              <Plus className="h-3.5 w-3.5" />
              Create key
            </Button>
          ) : undefined
        }
      >
        {keysQuery.isLoading ? (
          <SettingsRow label="Loading API keys…" />
        ) : keysQuery.isError ? (
          <SettingsRow
            label="Could not load API keys"
            description={
              keysQuery.error instanceof Error
                ? keysQuery.error.message
                : "Try refreshing the page."
            }
          >
            <Button
              design="pill-secondary"
              size="xs"
              onClick={() => void keysQuery.refetch()}
            >
              Retry
            </Button>
          </SettingsRow>
        ) : !apiAccess ? (
          <SettingsRow
            label="API access requires Basic or Business"
            description="Upgrade the workspace plan to create workspace-scoped API keys."
          >
            <TextLink href="/workspaces/configure/billing">Upgrade</TextLink>
          </SettingsRow>
        ) : keys.length === 0 ? (
          <SettingsRow
            label="No API keys yet"
            description="Create a key to read members, waitlists, feedback and Changelog entries from your own code."
          />
        ) : (
          keys.map((key) => {
            const status = statusFor(key);
            return (
              <div key={key.id} className="flex flex-col gap-2 py-[12px]">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-[13.5px] font-medium leading-tight text-fg-strong">
                      {key.name}
                    </p>
                    <p className="mt-0.5 font-mono text-[12px] text-fg-warm">
                      {key.prefix}…
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className={cn("text-[11px] font-medium", status.tone)}>
                      {status.label}
                    </span>
                    <span className="rounded-full bg-surface-hover px-2 py-0.5 text-[10.5px] font-medium text-fg-muted">
                      {key.scopes.includes("write") ? "Read + write" : "Read only"}
                    </span>
                    {!key.revokedAt && !key.expired ? (
                      <TextButton
                        className="text-danger"
                        onClick={() => setRevokeId(key.id)}
                      >
                        Revoke
                      </TextButton>
                    ) : null}
                  </div>
                </div>
                <div className="flex flex-wrap gap-x-5 gap-y-1 text-[11.5px] font-[450] text-fg-faint">
                  <span>Created {formatDay(key.createdAt)}</span>
                  <span>Last used {formatDate(key.lastUsedAt)}</span>
                  <span>Expires {formatDay(key.expiresAt)}</span>
                </div>
              </div>
            );
          })
        )}
      </SettingsSection>

      <SettingsSection cardless title="Authentication">
        <SettingsDisplayRow
          label="Base URL"
          description="Send the key as a Bearer token on every request."
          value="https://askrocko.com/api/v1"
        />
        <SettingsDisplayRow
          label="Reference"
          description="OpenAPI 3 specification for every endpoint."
          value="/api/v1/openapi.json"
        />
        <SettingsRow
          label="Docs"
          description="Quickstart, endpoints and examples."
        >
          <TextLink href="/docs/api">Read the API docs</TextLink>
        </SettingsRow>
      </SettingsSection>

      <ModalCard
        open={createOpen}
        onClose={() => {
          if (!createKey.isPending) {
            setCreateOpen(false);
            setCreatedKey(null);
          }
        }}
        size="sm"
        title={createdKey ? "Copy your API key" : "Create API key"}
        description={
          createdKey
            ? "This is the only time the full key is shown. Store it somewhere safe."
            : `Create a key for ${activeProject?.name ?? "this workspace"}.`
        }
        footer={
          createdKey ? (
            <Button
              design="pill"
              size="sm"
              type="button"
              onClick={() => {
                setCreateOpen(false);
                setCreatedKey(null);
              }}
            >
              Done
            </Button>
          ) : (
            <>
              <Button
                design="pill-ghost"
                size="sm"
                type="button"
                disabled={createKey.isPending}
                onClick={() => setCreateOpen(false)}
              >
                Cancel
              </Button>
              <Button
                design="pill"
                size="sm"
                type="button"
                isLoading={createKey.isPending}
                disabled={!name.trim()}
                onClick={() => createKey.mutate()}
              >
                Create key
              </Button>
            </>
          )
        }
      >
        {createdKey ? (
          <div className="space-y-3">
            <div className="flex min-w-0 items-center gap-1.5 rounded-[10px] bg-[hsl(var(--surface-hover))] py-2 pl-2.5 pr-0.5">
              <span className="min-w-0 flex-1 select-all truncate font-mono text-[12px] text-foreground">
                {createdKey}
              </span>
              <CopyButton value={createdKey} label="API key" />
            </div>
            <p className="text-[12px] font-[450] leading-relaxed text-fg-warm">
              Use it as{" "}
              <span className="font-mono text-[11.5px]">
                Authorization: Bearer {createdKey.slice(0, 12)}…
              </span>
              . Revoke it from this page if it leaks.
            </p>
          </div>
        ) : (
          <div className="space-y-4">
            <div>
              <p className="text-[13px] font-medium text-fg-strong">Name</p>
              <TextInput
                className="mt-1.5"
                size="sm"
                value={name}
                maxLength={60}
                placeholder="Production server"
                onChange={(event) => setName(event.target.value)}
                autoFocus
              />
            </div>
            <div>
              <p className="text-[13px] font-medium text-fg-strong">Permissions</p>
              <div className="mt-1.5 grid grid-cols-2 gap-2">
                {(
                  [
                    ["read", "Read only"],
                    ["write", "Read and write"],
                  ] as const
                ).map(([value, label]) => (
                  <button
                    key={value}
                    type="button"
                    onClick={() => setScopes(value)}
                    className={cn(
                      "h-9 rounded-[10px] border text-[12.5px] font-medium transition-colors",
                      scopes === value
                        ? "border-foreground/25 bg-surface-hover text-foreground"
                        : "border-[hsl(var(--card-divider))] text-fg-muted hover:bg-surface-hover/60",
                    )}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>
            <div>
              <p className="text-[13px] font-medium text-fg-strong">Expiry</p>
              <div className="mt-1.5 grid grid-cols-3 gap-2">
                {EXPIRY_OPTIONS.map((option) => (
                  <button
                    key={option.value}
                    type="button"
                    onClick={() => setExpiresInDays(option.value)}
                    className={cn(
                      "h-9 rounded-[10px] border text-[12.5px] font-medium transition-colors",
                      expiresInDays === option.value
                        ? "border-foreground/25 bg-surface-hover text-foreground"
                        : "border-[hsl(var(--card-divider))] text-fg-muted hover:bg-surface-hover/60",
                    )}
                  >
                    {option.label}
                  </button>
                ))}
              </div>
            </div>
          </div>
        )}
      </ModalCard>

      <ModalCard
        open={revokeId !== null}
        onClose={() => {
          if (!revokeKey.isPending) setRevokeId(null);
        }}
        size="sm"
        title="Revoke API key?"
        description="Any integration using this key stops working immediately."
        footer={
          <>
            <Button
              design="pill-ghost"
              size="sm"
              type="button"
              disabled={revokeKey.isPending}
              onClick={() => setRevokeId(null)}
            >
              Cancel
            </Button>
            <Button
              design="pill-destructive"
              size="sm"
              type="button"
              isLoading={revokeKey.isPending}
              onClick={() => revokeId && revokeKey.mutate(revokeId)}
            >
              Revoke key
            </Button>
          </>
        }
      >
        <div className="rounded-[10px] border border-danger/25 bg-danger/5 px-3 py-2.5">
          <p className="text-[12px] font-medium leading-relaxed text-danger">
            This cannot be undone. Create a new key if you need API access again.
          </p>
        </div>
      </ModalCard>
    </div>
  );
}
