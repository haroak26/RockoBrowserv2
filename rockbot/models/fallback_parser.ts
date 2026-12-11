import type { AssistantToolCall } from "./client";

interface FallbackCall {
  name?: unknown;
  arguments?: unknown;
  args?: unknown;
}

function callsFrom(value: unknown): FallbackCall[] {
  if (Array.isArray(value)) return value as FallbackCall[];
  if (value && typeof value === "object") {
    const record = value as Record<string, unknown>;
    if (Array.isArray(record.tool_calls)) return record.tool_calls as FallbackCall[];
    if (Array.isArray(record.toolCalls)) return record.toolCalls as FallbackCall[];
    if (typeof record.name === "string") return [record as FallbackCall];
  }
  return [];
}

function parseArguments(value: unknown): string {
  if (typeof value === "string") return value.trim() || "{}";
  if (value === undefined || value === null) return "{}";
  try {
    return JSON.stringify(value);
  } catch {
    return "{}";
  }
}

/**
 * Fallback protocol for models without reliable native tool calling: the
 * worker is asked to emit one fenced JSON block shaped like
 * `{"tool_calls":[{"name":"read","arguments":{"path":"a.txt"}}]}`.
 */
export function parseFallbackToolCalls(
  text: string,
): { text: string; calls: AssistantToolCall[] } {
  const fence =
    /```(?:json)?\s*([\s\S]*?)```/i.exec(text) ??
    /\{[\s\S]*"tool_calls"[\s\S]*\}/i.exec(text);
  if (!fence) return { text, calls: [] };
  const raw = (fence[1] ?? fence[0] ?? "").trim();
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { text, calls: [] };
  }
  const calls = callsFrom(parsed)
    .slice(0, 12)
    .map((call, index) => {
      const name = typeof call.name === "string" ? call.name.trim() : "";
      const args = parseArguments(call.arguments ?? call.args);
      return {
        id: `call_fallback_${Date.now()}_${index}`,
        name,
        arguments: args,
      };
    })
    .filter((call) => call.name.length > 0);
  const visible = text.replace(fence[0], "").trim();
  return { text: visible, calls };
}

export interface ToolArgumentError {
  ok: false;
  error: string;
}

/** Parse tool-call argument JSON without throwing. */
export function parseToolArguments(
  raw: string,
): { ok: true; value: Record<string, unknown> } | ToolArgumentError {
  const text = raw.trim() || "{}";
  try {
    const parsed: unknown = JSON.parse(text);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return { ok: false, error: "Tool arguments must be a JSON object." };
    }
    return { ok: true, value: parsed as Record<string, unknown> };
  } catch (error) {
    return {
      ok: false,
      error: `Invalid JSON arguments: ${
        error instanceof Error ? error.message : "parse error"
      }`,
    };
  }
}
