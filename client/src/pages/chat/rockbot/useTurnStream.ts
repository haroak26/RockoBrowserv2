import type {
  PermissionDecision,
  RockbotEvent,
  RockbotRequest,
  RockbotRunSnapshot,
} from "@shared/rockbot/events";
import {
  applyRockbotEvent,
  createRockbotView,
  type RockbotTurnView,
} from "./turnMachine";

export class RockbotRequestError extends Error {
  readonly code?: string;
  readonly details?: unknown;

  constructor(message: string, code?: string, details?: unknown) {
    super(message);
    this.name = "RockbotRequestError";
    this.code = code;
    this.details = details;
  }
}

async function errorMessage(response: Response): Promise<RockbotRequestError> {
  try {
    const body: unknown = await response.json();
    if (body && typeof body === "object") {
      const record = body as { message?: unknown; code?: unknown; details?: unknown };
      if (typeof record.message === "string" && record.message.trim()) {
        return new RockbotRequestError(
          record.message.trim(),
          typeof record.code === "string" ? record.code : undefined,
          record.details,
        );
      }
    }
  } catch {
    // Fall through.
  }
  if (response.status === 429) {
    return new RockbotRequestError(
      "You’re sending messages too quickly. Try again in a minute.",
    );
  }
  return new RockbotRequestError(
    "RockBot couldn’t reply right now. Please try again.",
  );
}

function parseBlock(block: string): RockbotEvent | null {
  const data: string[] = [];
  for (const rawLine of block.split("\n")) {
    const line = rawLine.endsWith("\r") ? rawLine.slice(0, -1) : rawLine;
    if (!line || line.startsWith(":")) continue;
    if (!line.startsWith("data:")) continue;
    let value = line.slice(5);
    if (value.startsWith(" ")) value = value.slice(1);
    data.push(value);
  }
  if (data.length === 0) return null;
  try {
    const parsed: unknown = JSON.parse(data.join("\n"));
    if (
      parsed &&
      typeof parsed === "object" &&
      typeof (parsed as { type?: unknown }).type === "string" &&
      typeof (parsed as { seq?: unknown }).seq === "number"
    ) {
      return parsed as RockbotEvent;
    }
  } catch {
    return null;
  }
  return null;
}

export async function streamRockbotReply(
  input: RockbotRequest,
  signal: AbortSignal,
  handlers: {
    onEvent?: (event: RockbotEvent, view: RockbotTurnView) => void;
  } = {},
): Promise<{ events: RockbotEvent[]; view: RockbotTurnView }> {
  let response: Response;
  try {
    response = await fetch("/api/chat/rockbot", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "text/event-stream",
      },
      body: JSON.stringify(input),
      credentials: "same-origin",
      cache: "no-store",
      signal,
    });
  } catch (error) {
    if (signal.aborted) throw error;
    throw new RockbotRequestError(
      "RockBot couldn’t reach the server. Check your connection and try again.",
    );
  }
  if (!response.ok) throw await errorMessage(response);
  if (!response.body) throw new RockbotRequestError("RockBot returned an empty response.");

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let view = createRockbotView();
  const events: RockbotEvent[] = [];
  const seen = new Set<number>();

  const handle = (event: RockbotEvent | null) => {
    if (!event) return;
    if (seen.has(event.seq)) return;
    seen.add(event.seq);
    events.push(event);
    view = applyRockbotEvent(view, event);
    handlers.onEvent?.(event, view);
  };

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let boundary = buffer.indexOf("\n\n");
    while (boundary >= 0) {
      const block = buffer.slice(0, boundary);
      buffer = buffer.slice(boundary + 2);
      handle(parseBlock(block));
      boundary = buffer.indexOf("\n\n");
    }
  }
  buffer += decoder.decode();
  if (buffer.trim()) handle(parseBlock(buffer));
  return { events, view };
}

export async function fetchRockbotRun(
  chatId: string,
): Promise<RockbotRunSnapshot | null> {
  const response = await fetch(
    `/api/chat/rockbot/runs/${encodeURIComponent(chatId)}`,
    { credentials: "same-origin", cache: "no-store" },
  );
  if (response.status === 404) return null;
  if (!response.ok) throw await errorMessage(response);
  const payload = (await response.json()) as { run?: RockbotRunSnapshot };
  return payload.run ?? null;
}

export async function cancelRockbotRun(chatId: string): Promise<void> {
  const response = await fetch(
    `/api/chat/rockbot/runs/${encodeURIComponent(chatId)}/cancel`,
    {
      method: "POST",
      credentials: "same-origin",
      cache: "no-store",
    },
  );
  if (!response.ok && response.status !== 404) {
    throw await errorMessage(response);
  }
}

export async function decideRockbotPermission(
  id: string,
  decision: PermissionDecision,
): Promise<void> {
  const response = await fetch(
    `/api/chat/rockbot/permissions/${encodeURIComponent(id)}`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ decision }),
      credentials: "same-origin",
      cache: "no-store",
    },
  );
  if (!response.ok) throw await errorMessage(response);
}

export async function answerRockbotInput(
  id: string,
  answer: string,
): Promise<void> {
  const response = await fetch(
    `/api/chat/rockbot/input/${encodeURIComponent(id)}`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ answer }),
      credentials: "same-origin",
      cache: "no-store",
    },
  );
  if (!response.ok) throw await errorMessage(response);
}
