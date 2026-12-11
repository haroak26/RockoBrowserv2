import type { UserMcpServerConfig } from "@shared/schema";
import { completeChat, mistralConfig } from "../../liquid";

export interface McpSelection {
  servers: UserMcpServerConfig[];
  called: boolean;
  explicit: boolean;
  reason: string;
}

const MCP_HINT = /\b(?:mcp|model context protocol|mcp server|connector tool)\b/i;

export function wantsMcpTools(
  message: string,
  servers: UserMcpServerConfig[],
): { wanted: boolean; explicit: boolean } {
  const lowered = message.toLowerCase();
  const explicit = MCP_HINT.test(message);
  const named = servers.some((server) => {
    const name = server.name.trim().toLowerCase();
    return name.length > 1 && lowered.includes(name);
  });
  return { wanted: explicit || named, explicit };
}

export function parseMcpSelection(
  raw: string,
  servers: UserMcpServerConfig[],
): UserMcpServerConfig[] {
  const start = raw.indexOf("{");
  const end = raw.lastIndexOf("}");
  if (start < 0 || end <= start) return [];
  try {
    const parsed: unknown = JSON.parse(raw.slice(start, end + 1));
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return [];
    const ids = (parsed as { servers?: unknown }).servers;
    if (!Array.isArray(ids)) return [];
    const selected = new Set(ids.filter((id): id is string => typeof id === "string"));
    return servers.filter((server) => selected.has(server.id)).slice(0, 3);
  } catch {
    return [];
  }
}

function fallback(
  servers: UserMcpServerConfig[],
  explicit: boolean,
  message: string,
): UserMcpServerConfig[] {
  const enabled = servers.filter((server) => server.enabled);
  if (explicit) return enabled.slice(0, 3);
  const lowered = message.toLowerCase();
  return enabled
    .filter((server) => lowered.includes(server.name.trim().toLowerCase()))
    .slice(0, 3);
}

/**
 * Decision-model router for the user's own MCP servers. It picks the servers
 * relevant to the request (and all of them when the user explicitly asks for
 * MCP), so Rocko only pays the handshake and tool-context cost for what it
 * might actually use. Failures fall back to the explicit request intent.
 */
export async function selectMcpServers(input: {
  message: string;
  servers: UserMcpServerConfig[];
  explicit: boolean;
  signal: AbortSignal;
  timeoutMs?: number;
  /** Override the router model; v14 uses its fast GLM pilot. */
  model?: string;
}): Promise<McpSelection> {
  const enabled = input.servers.filter((server) => server.enabled);
  if (enabled.length === 0) {
    return { servers: [], called: false, explicit: input.explicit, reason: "none enabled" };
  }
  if (enabled.length === 1) {
    return {
      servers: enabled,
      called: false,
      explicit: input.explicit,
      reason: "only one enabled server",
    };
  }
  if (!mistralConfig()) {
    return {
      servers: fallback(enabled, input.explicit, input.message),
      called: false,
      explicit: input.explicit,
      reason: "decision model unavailable",
    };
  }
  const timeoutMs = Math.max(600, Math.min(input.timeoutMs ?? 1_600, 5_000));
  try {
    const result = await completeChat({
      model:
        input.model?.replace(/^(?:mistral|liquid)\//, "").trim() ||
        process.env.ROCKO_V12_MCP_MODEL?.trim() ||
        "mistral-small-2603",
      provider: "mistral",
      messages: [
        {
          role: "system",
          content: [
            "You are Rocko's MCP router.",
            "Given the user request and the user's configured MCP servers, choose the servers whose tools are relevant.",
            "Return ONLY JSON: {\"servers\":[\"server id\"],\"reason\":\"short reason\"}.",
            "Rules:",
            "- Use only ids from the list.",
            "- Select at most 3 servers.",
            "- If the request explicitly asks for MCP, connectors or a named server and no specific match is clear, select the enabled servers.",
            "- If the request is ordinary chat and no server is relevant, return an empty list.",
            "- Do not invent servers or capabilities.",
          ].join("\n"),
        },
        {
          role: "user",
          content: JSON.stringify({
            request: input.message.slice(0, 2_000),
            servers: enabled.map((server) => ({
              id: server.id,
              name: server.name,
              url: server.url.slice(0, 200),
            })),
          }),
        },
      ],
      maxTokens: 180,
      temperature: 0,
      reasoningEffort: "none",
      signal: AbortSignal.any([input.signal, AbortSignal.timeout(timeoutMs)]),
    });
    const selected = parseMcpSelection(result.content, enabled);
    const chosen =
      selected.length > 0
        ? selected
        : fallback(enabled, input.explicit, input.message);
    return {
      servers: chosen,
      called: true,
      explicit: input.explicit,
      reason:
        selected.length > 0
          ? "model selected"
          : input.explicit
            ? "explicit request fallback"
            : "no relevant server",
    };
  } catch {
    return {
      servers: fallback(enabled, input.explicit, input.message),
      called: true,
      explicit: input.explicit,
      reason: "decision failed",
    };
  }
}
