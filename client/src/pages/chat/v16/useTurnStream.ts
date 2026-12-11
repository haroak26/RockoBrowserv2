import type {
  ChatV16Request,
  RockoV16Event,
} from "@shared/rocko-v16/events";
import { applyV16Event, createTurnView, type TurnV16View } from "./turnMachine";

export class V16RequestError extends Error {
  readonly code?: string;
  readonly details?: unknown;
  constructor(message: string, code?: string, details?: unknown) {
    super(message);
    this.name = "V16RequestError";
    this.code = code;
    this.details = details;
  }
}

async function errorMessage(response: Response): Promise<V16RequestError> {
  try {
    const body: unknown = await response.json();
    if (body && typeof body === "object") {
      const record = body as { message?: unknown; code?: unknown; details?: unknown };
      if (typeof record.message === "string" && record.message.trim()) {
        return new V16RequestError(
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
    return new V16RequestError("You’re sending messages too quickly. Try again in a minute.");
  }
  return new V16RequestError("Rocko couldn’t reply right now. Please try again.");
}

function parseBlock(block: string): RockoV16Event | null {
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
      typeof (parsed as { type?: unknown }).type === "string"
    ) {
      return parsed as RockoV16Event;
    }
  } catch {
    return null;
  }
  return null;
}

export async function streamV16Reply(
  input: ChatV16Request,
  signal: AbortSignal,
  handlers: {
    onEvent?: (event: RockoV16Event, view: TurnV16View) => void;
  } = {},
): Promise<{ events: RockoV16Event[]; view: TurnV16View }> {
  let response: Response;
  try {
    response = await fetch("/api/chat/v16", {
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
    throw new V16RequestError(
      "Rocko couldn’t reach the server. Check your connection and try again.",
    );
  }
  if (!response.ok) throw await errorMessage(response);
  if (!response.body) throw new V16RequestError("Rocko returned an empty response.");

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let view = createTurnView();
  const events: RockoV16Event[] = [];
  const seen = new Set<number>();

  const handle = (event: RockoV16Event | null) => {
    if (!event) return;
    if (typeof event.seq === "number") {
      if (seen.has(event.seq)) return;
      seen.add(event.seq);
    }
    events.push(event);
    view = applyV16Event(view, event);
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

export async function confirmV16Action(
  id: string,
  approved: boolean,
): Promise<void> {
  const response = await fetch(
    `/api/chat/v16/actions/${encodeURIComponent(id)}/confirm`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ approved }),
      credentials: "same-origin",
      cache: "no-store",
    },
  );
  if (!response.ok) throw await errorMessage(response);
}

export async function submitV16Input(
  id: string,
  values: Record<string, unknown>,
): Promise<void> {
  const response = await fetch(
    `/api/chat/v16/input/${encodeURIComponent(id)}`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ values }),
      credentials: "same-origin",
      cache: "no-store",
    },
  );
  if (!response.ok) throw await errorMessage(response);
}
