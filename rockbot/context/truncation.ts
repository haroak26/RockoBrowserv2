export function estimateTokens(text: string): number {
  return Math.ceil(text.length / 3.5);
}

export function clip(value: string, maxChars: number): string {
  if (value.length <= maxChars) return value;
  const head = Math.floor(maxChars * 0.6);
  const tail = Math.max(0, maxChars - head - 24);
  return `${value.slice(0, head)}\n… [trimmed] …\n${tail > 0 ? value.slice(-tail) : ""}`;
}

export function truncateLines(value: string, maxLines: number): string {
  const lines = value.split("\n");
  if (lines.length <= maxLines) return value;
  return `${lines.slice(0, maxLines).join("\n")}\n[+${lines.length - maxLines} lines]`;
}

type MessageContent =
  | string
  | null
  | readonly ({ type: "text"; text: string } | { type: "image_url"; image_url: { url: string } })[];

export interface BudgetedMessage {
  role: "system" | "user" | "assistant" | "tool";
  content: MessageContent;
  tool_call_id?: string;
}

function contentChars(value: MessageContent): number {
  if (typeof value === "string") return value.length;
  if (!Array.isArray(value)) return 0;
  return value.reduce((total, part) => {
    if (part.type === "text") return total + part.text.length;
    return total + 1_000;
  }, 0);
}

function contentTokens(value: MessageContent): number {
  return Math.ceil(contentChars(value) / 3.5);
}

/**
 * Keeps assistant tool calls and their results together. Old tool output is
 * replaced with a one-line stub before whole turns are dropped.
 */
export function fitMessages<T extends BudgetedMessage>(
  messages: T[],
  maxTokens: number,
  options: { keepLast?: number; stub?: (message: T) => string } = {},
): T[] {
  const keepLast = options.keepLast ?? 8;
  let total = messages.reduce(
    (sum, message) => sum + contentTokens(message.content),
    0,
  );
  if (total <= maxTokens) return messages;
  const next = messages.map((message) => ({ ...message }));
  for (let index = 0; index < next.length - keepLast; index += 1) {
    const message = next[index] as T;
    if (message.role !== "tool") continue;
    const stub = options.stub?.(message) ?? "[old tool output omitted]";
    total -= contentTokens(message.content);
    message.content = stub;
    total += estimateTokens(stub);
    if (total <= maxTokens) return next;
  }
  while (next.length > keepLast && total > maxTokens) {
    const groupSize = next[0]?.role === "assistant" && next[1]?.role === "tool" ? 2 : 1;
    const removed = next.splice(0, groupSize);
    total -= removed.reduce(
      (sum, message) => sum + contentTokens(message.content),
      0,
    );
  }
  return next;
}
