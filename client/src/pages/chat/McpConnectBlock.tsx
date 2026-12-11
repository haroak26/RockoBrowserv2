import { useState } from "react";
import { Cable } from "lucide-react";
import { Button } from "@/components/button";
import { FIELD_LABEL } from "@/components/rocko";
import { TextInput } from "@/components/text-input";
import { apiRequest } from "@/lib/queryClient";
import type { ChatMcpSetup } from "./chat-data";

function readError(error: unknown): string {
  if (!(error instanceof Error)) return "Could not connect this server.";
  const match = /^\d{3}:\s*([\s\S]*)$/.exec(error.message);
  const payload = match?.[1] ?? error.message;
  try {
    const parsed: unknown = JSON.parse(payload);
    if (parsed && typeof parsed === "object") {
      const message = (parsed as { message?: unknown }).message;
      if (typeof message === "string" && message.trim()) return message;
    }
  } catch {
    return payload.trim() || "Could not connect this server.";
  }
  return payload.trim() || "Could not connect this server.";
}

function parseHeaders(value: string): Record<string, string> | undefined {
  if (!value.trim()) return undefined;
  let parsed: unknown;
  try {
    parsed = JSON.parse(value);
  } catch {
    throw new Error('Headers must be a JSON object, for example {"Authorization":"Bearer …"}.');
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("Headers must be a JSON object.");
  }
  const entries = Object.entries(parsed as Record<string, unknown>).filter(
    (entry): entry is [string, string] => typeof entry[1] === "string",
  );
  return entries.length > 0 ? Object.fromEntries(entries) : undefined;
}

export function McpConnectBlock({
  setup,
  onConnected,
}: {
  setup: ChatMcpSetup;
  onConnected?: () => void;
}) {
  const [name, setName] = useState(setup.name);
  const [url, setUrl] = useState("");
  const [headersText, setHeadersText] = useState("");
  const [headersOpen, setHeadersOpen] = useState(false);
  const [status, setStatus] = useState<"idle" | "saving" | "connected">("idle");
  const [error, setError] = useState<string | null>(null);
  const existing = Boolean(setup.serverId);
  const saving = status === "saving";
  const canSubmit = existing || url.trim().length > 3;

  const connect = async () => {
    if (!canSubmit || status !== "idle") return;
    setStatus("saving");
    setError(null);
    let serverId = setup.serverId ?? null;
    try {
      if (existing && setup.serverId) {
        await apiRequest(
          "PUT",
          `/api/account/mcp-servers/${encodeURIComponent(setup.serverId)}`,
          { enabled: true },
        );
      } else {
        const headers = parseHeaders(headersText);
        const response = await apiRequest("POST", "/api/account/mcp-servers", {
          name: name.trim() || setup.name,
          url: url.trim(),
          ...(headers ? { headers } : {}),
        });
        const body = (await response.json().catch(() => null)) as
          | { server?: { id?: unknown } }
          | null;
        serverId =
          body && body.server && typeof body.server.id === "string"
            ? body.server.id
            : null;
      }
      if (!serverId) throw new Error("The server was saved but could not be tested.");

      const testResponse = await apiRequest(
        "POST",
        `/api/account/mcp-servers/${encodeURIComponent(serverId)}/test`,
      );
      const test = (await testResponse.json().catch(() => null)) as
        | { tools?: unknown }
        | null;
      const tools = Array.isArray(test?.tools) ? test.tools : [];
      if (tools.length === 0) {
        throw new Error("The server connected but did not expose any tools.");
      }

      setStatus("connected");
      onConnected?.();
    } catch (connectError) {
      if (!existing && serverId) {
        await apiRequest(
          "DELETE",
          `/api/account/mcp-servers/${encodeURIComponent(serverId)}`,
        ).catch(() => {});
      }
      setStatus("idle");
      setError(`Could not connect: ${readError(connectError)}`);
    }
  };

  return (
    <div className="marco-step-in overflow-hidden rounded-[14px] bg-[var(--rocko-fill)]">
      <div className="px-3 py-2.5">
        <div className="flex items-start gap-2.5">
          <span className="grid size-8 shrink-0 place-items-center rounded-[7px] bg-[var(--rocko-surface)] text-[var(--rocko-mid)]">
            <Cable className="size-3.5" strokeWidth={1.8} />
          </span>
          <div className="min-w-0 flex-1">
            <p className="text-[9px] font-medium uppercase leading-none tracking-[0.04em] text-[var(--rocko-faint)]">
              MCP server
            </p>
            <p className="mt-1 text-[12px] font-medium leading-[1.4] text-[var(--rocko-ink-soft)]">
              {existing ? `Enable ${setup.name}` : `Connect ${setup.name}`}
            </p>
            <p className="mt-0.5 text-[11px] leading-[1.5] text-[var(--rocko-muted)]">
              {setup.reason}
            </p>
          </div>
        </div>

        {existing ? null : (
          <form
            className="mt-2.5 space-y-1.5"
            onSubmit={(event) => {
              event.preventDefault();
              void connect();
            }}
          >
            <label className="block">
              <span className={FIELD_LABEL}>Server name</span>
              <TextInput
                value={name}
                onChange={(event) => setName(event.target.value)}
                placeholder={setup.name}
                size="sm"
                className="h-[32px] max-md:h-10 bg-[var(--rocko-surface)] text-[11.5px] max-md:text-[16px]"
                disabled={saving}
                aria-label="Server name"
              />
            </label>
            <label className="block">
              <span className={FIELD_LABEL}>Server URL</span>
              <TextInput
                type="url"
                value={url}
                onChange={(event) => setUrl(event.target.value)}
                placeholder="https://mcp.example.com/mcp"
                size="sm"
                className="h-[32px] max-md:h-10 bg-[var(--rocko-surface)] text-[11.5px] max-md:text-[16px]"
                disabled={saving}
                aria-label="Server URL"
              />
            </label>
            <p className="text-[10px] leading-[1.5] text-[var(--rocko-muted)]">
              If this server needs an API key, add it under headers.
            </p>
            <button
              type="button"
              onClick={() => setHeadersOpen((open) => !open)}
              aria-expanded={headersOpen}
              className="rounded-[5px] text-[10.5px] font-medium text-[var(--rocko-muted)] underline decoration-[var(--rocko-ghost)] underline-offset-2 transition-colors hover:text-[var(--rocko-fg)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[color-mix(in_srgb,var(--rocko-fg)_10%,transparent)]"
            >
              {headersOpen ? "Hide headers" : "Add API key / headers (optional)"}
            </button>
            {headersOpen ? (
              <label className="block">
                <span className={FIELD_LABEL}>Headers (JSON)</span>
                <TextInput
                  value={headersText}
                  onChange={(event) => setHeadersText(event.target.value)}
                  placeholder='{"Authorization":"Bearer …"}'
                  size="sm"
                  className="h-[32px] max-md:h-10 bg-[var(--rocko-surface)] font-mono text-[11.5px] max-md:text-[16px]"
                  disabled={saving}
                  aria-label="Headers"
                />
              </label>
            ) : null}
          </form>
        )}

        {error ? (
          <p
            className="mt-1.5 break-words text-[11px] leading-[1.45] text-[var(--rocko-danger-text)] [overflow-wrap:anywhere]"
            role="alert"
          >
            {error}
          </p>
        ) : null}
      </div>

      <div className="flex items-center justify-between gap-3 py-2 pl-3 pr-2">
        <span className="text-[10px] font-medium text-[var(--rocko-faint)]">
          Continues automatically
        </span>
        <Button
          type="button"
          design="pill"
          size="xs"
          isLoading={saving}
          disabled={!canSubmit || status === "connected"}
          onClick={() => void connect()}
          className="bg-[var(--rocko-fg)] text-[var(--rocko-bg)] hover:bg-[var(--rocko-fg)] active:bg-[var(--rocko-fg)]"
        >
          {status === "connected"
            ? "Connected"
            : existing
              ? "Enable & continue"
              : "Connect & continue"}
        </Button>
      </div>
    </div>
  );
}
