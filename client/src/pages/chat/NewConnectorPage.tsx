import { useState } from "react";
import { useLocation } from "wouter";
import { Button } from "@/components/button";
import { TextInput, Textarea } from "@/components/text-input";
import { FIELD_LABEL, PageShell } from "@/components/rocko";
import { apiRequest } from "@/lib/queryClient";

function readError(error: unknown): string {
  if (!(error instanceof Error)) return "Could not add this connector.";
  const match = /^\d{3}:\s*([\s\S]*)$/.exec(error.message);
  const payload = match?.[1] ?? error.message;
  try {
    const parsed: unknown = JSON.parse(payload);
    if (parsed && typeof parsed === "object") {
      const message = (parsed as { message?: unknown }).message;
      if (typeof message === "string" && message.trim()) return message;
    }
  } catch {
    return payload.trim() || "Could not add this connector.";
  }
  return payload.trim() || "Could not add this connector.";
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

export function NewConnectorPage() {
  const [, navigate] = useLocation();
  const [name, setName] = useState("");
  const [url, setUrl] = useState("");
  const [headers, setHeaders] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const create = async () => {
    if (saving) return;
    if (url.trim().length < 4) {
      setError("Enter the MCP server URL.");
      return;
    }
    setSaving(true);
    setError(null);
    let serverId: string | null = null;
    try {
      const parsedHeaders = parseHeaders(headers);
      const response = await apiRequest("POST", "/api/account/mcp-servers", {
        name: name.trim(),
        url: url.trim(),
        ...(parsedHeaders ? { headers: parsedHeaders } : {}),
      });
      const body = (await response.json().catch(() => null)) as
        | { server?: { id?: unknown } }
        | null;
      serverId =
        body && body.server && typeof body.server.id === "string"
          ? body.server.id
          : null;
      if (!serverId) throw new Error("The connector was saved but could not be tested.");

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

      navigate("/build/connectors");
    } catch (createError) {
      if (serverId) {
        await apiRequest(
          "DELETE",
          `/api/account/mcp-servers/${encodeURIComponent(serverId)}`,
        ).catch(() => {});
      }
      setError(`Could not connect: ${readError(createError)}`);
      setSaving(false);
    }
  };

  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <PageShell width="wide" className="pt-12">
        <label className="block">
          <span className={FIELD_LABEL}>Name</span>
          <TextInput
            value={name}
            onChange={(event) => setName(event.target.value)}
            placeholder="Connector name"
            maxLength={60}
            autoFocus
            aria-label="Connector name"
          />
        </label>

        <div className="mt-5">
          <label className="block">
            <span className={FIELD_LABEL}>Server URL</span>
            <TextInput
              type="url"
              value={url}
              onChange={(event) => setUrl(event.target.value)}
              placeholder="https://mcp.example.com/mcp"
              disabled={saving}
              aria-label="MCP server URL"
            />
          </label>
          <p className="mt-2 text-[11px] leading-relaxed text-[var(--rocko-faint)]">
            Add a streamable HTTP MCP endpoint. Rocko connects only when a task needs it.
          </p>
        </div>

        <label className="mt-5 block">
          <span className={FIELD_LABEL}>Headers (optional)</span>
          <Textarea
            value={headers}
            onChange={(event) => setHeaders(event.target.value)}
            placeholder={'{"Authorization":"Bearer …"}'}
            disabled={saving}
            aria-label="MCP server headers"
            className="min-h-[96px] font-mono text-[12px] leading-[1.7]"
          />
          <span className="mt-2 block text-[11px] leading-relaxed text-[var(--rocko-faint)]">
            Add a JSON object if this server needs an API key.
          </span>
        </label>

        {error ? (
          <p className="mt-6 break-words text-[11.5px] leading-relaxed text-[var(--rocko-danger-text)] [overflow-wrap:anywhere]">
            {error}
          </p>
        ) : null}

        <div className="mt-10 flex items-center justify-between gap-3">
          <Button
            type="button"
            design="pill-ghost"
            size="sm"
            onClick={() => navigate("/build/connectors")}
            disabled={saving}
          >
            Cancel
          </Button>
          <Button
            type="button"
            design="pill"
            size="sm"
            onClick={() => void create()}
            isLoading={saving}
            disabled={!url.trim()}
          >
            Add connector
          </Button>
        </div>
      </PageShell>
    </div>
  );
}
