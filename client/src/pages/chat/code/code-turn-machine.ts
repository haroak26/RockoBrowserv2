import type {
  CodeDiffSummary,
  CodeMessageInfo,
  CodePart,
  CodePermission,
  CodeServerEvent,
  CodeTodo,
  CodeWorkspaceStatus,
} from "@shared/rocko-code/types";

export interface CodeMessageView {
  info: CodeMessageInfo;
  parts: CodePart[];
}

export interface CodeView {
  messages: CodeMessageView[];
  permission: CodePermission | null;
  todos: CodeTodo[];
  diff: CodeDiffSummary[];
  status: "idle" | "busy" | "retry";
  retryMessage: string | null;
  error: string | null;
  workspaceStatus: CodeWorkspaceStatus | null;
}

export function createCodeView(input: {
  messages: { info: CodeMessageInfo; parts: CodePart[] }[];
  todos?: CodeTodo[];
  diff?: CodeDiffSummary[];
  workspaceStatus?: CodeWorkspaceStatus | null;
}): CodeView {
  const messages = [...input.messages].sort(
    (left, right) => left.info.time.created - right.info.time.created,
  );
  const last = messages[messages.length - 1];
  const busy = Boolean(last) && (
    last!.info.role === "user" ||
    (!last!.info.time.completed && !last!.info.error)
  );
  return {
    messages,
    permission: null,
    todos: input.todos ?? [],
    diff: input.diff ?? [],
    status: busy ? "busy" : "idle",
    retryMessage: null,
    error: null,
    workspaceStatus: input.workspaceStatus ?? null,
  };
}

function sortMessages(messages: CodeMessageView[]): CodeMessageView[] {
  return [...messages].sort(
    (left, right) => left.info.time.created - right.info.time.created,
  );
}

function placeholderMessage(part: CodePart): CodeMessageInfo {
  return {
    id: part.messageID,
    sessionID: part.sessionID,
    role: "assistant",
    time: { created: Date.now() },
  };
}

function upsertPart(parts: CodePart[], next: CodePart, delta?: string): CodePart[] {
  const index = parts.findIndex((part) => part.id === next.id);
  if (index === -1) return [...parts, next];
  const current = parts[index];
  let merged = next;
  if (
    delta &&
    (next.type === "text" || next.type === "reasoning") &&
    "text" in current &&
    (next.type === "text" || next.type === "reasoning") &&
    !next.text
  ) {
    merged = { ...next, text: `${current.text}${delta}` } as CodePart;
  }
  const copy = [...parts];
  copy[index] = merged;
  return copy;
}

function messageTextParts(message: CodeMessageView): string {
  return message.parts
    .filter(
      (part): part is Extract<CodePart, { type: "text" }> =>
        part.type === "text" && !part.synthetic && !part.ignored,
    )
    .map((part) => part.text)
    .join("");
}

export function codeMessageText(message: CodeMessageView): string {
  return messageTextParts(message);
}

export function codeViewHasContent(view: CodeView): boolean {
  return view.messages.some((message) => {
    if (message.info.role === "user") {
      return (
        codeMessageText(message).trim().length > 0 ||
        message.parts.some((part) => part.type === "file")
      );
    }
    if (message.info.error) return true;
    return message.parts.length > 0;
  });
}

export function lastUserPrompt(view: CodeView): string {
  for (let index = view.messages.length - 1; index >= 0; index -= 1) {
    const message = view.messages[index];
    if (message.info.role !== "user") continue;
    const text = codeMessageText(message).trim();
    if (text) return text;
  }
  return "";
}

export function applyCodeEvent(view: CodeView, event: CodeServerEvent): CodeView {
  switch (event.type) {
    case "connected":
    case "heartbeat":
      return view;
    case "workspace.status":
      return { ...view, workspaceStatus: event.workspace.status };
    case "message.updated": {
      const info = event.properties.info;
      const index = view.messages.findIndex((message) => message.info.id === info.id);
      if (index === -1) {
        return {
          ...view,
          messages: sortMessages([...view.messages, { info, parts: [] }]),
          ...(info.role === "assistant" && info.error
            ? { status: "idle" as const, retryMessage: null }
            : {}),
        };
      }
      const messages = [...view.messages];
      messages[index] = { ...messages[index], info: { ...messages[index].info, ...info } };
      if (info.role === "assistant" && info.error) {
        return { ...view, messages, status: "idle", retryMessage: null };
      }
      return { ...view, messages };
    }
    case "message.removed":
      return {
        ...view,
        messages: view.messages.filter(
          (message) => message.info.id !== event.properties.messageID,
        ),
      };
    case "message.part.updated": {
      const part = event.properties.part;
      const index = view.messages.findIndex(
        (message) => message.info.id === part.messageID,
      );
      if (index === -1) {
        return {
          ...view,
          messages: sortMessages([
            ...view.messages,
            {
              info: placeholderMessage(part),
              parts: [part],
            },
          ]),
        };
      }
      const messages = [...view.messages];
      messages[index] = {
        ...messages[index],
        parts: upsertPart(messages[index].parts, part, event.properties.delta),
      };
      return { ...view, messages };
    }
    case "message.part.removed": {
      const { messageID, partID } = event.properties;
      return {
        ...view,
        messages: view.messages.map((message) =>
          message.info.id === messageID
            ? {
                ...message,
                parts: message.parts.filter((part) => part.id !== partID),
              }
            : message,
        ),
      };
    }
    case "message.part.delta": {
      const { messageID, partID, field, delta } = event.properties;
      const index = view.messages.findIndex((message) => message.info.id === messageID);
      if (index === -1) return view;
      const parts = view.messages[index].parts;
      const partIndex = parts.findIndex((part) => part.id === partID);
      if (partIndex === -1) return view;
      const part = parts[partIndex] as unknown as Record<string, unknown>;
      const current = part[field];
      if (typeof current !== "string") return view;
      const nextParts = [...parts];
      nextParts[partIndex] = {
        ...(parts[partIndex] as object),
        [field]: current + delta,
      } as unknown as CodePart;
      const messages = [...view.messages];
      messages[index] = { ...messages[index], parts: nextParts };
      return { ...view, messages };
    }
    case "permission.updated":
      return { ...view, permission: event.properties };
    case "permission.replied":
      return {
        ...view,
        permission:
          view.permission?.id === event.properties.permissionID
            ? null
            : view.permission,
      };
    case "session.status": {
      const status = event.properties.status;
      if (status.type === "busy") return { ...view, status: "busy", error: null };
      if (status.type === "retry") {
        return { ...view, status: "retry", retryMessage: status.message };
      }
      return { ...view, status: "idle", retryMessage: null };
    }
    case "session.idle":
      return { ...view, status: "idle", retryMessage: null };
    case "session.error":
      return {
        ...view,
        status: "idle",
        error:
          event.properties.error?.message ||
          event.properties.error?.data?.message ||
          "The model stopped unexpectedly.",
      };
    case "todo.updated":
      return { ...view, todos: event.properties.todos };
    case "session.diff":
      return { ...view, diff: event.properties.diff };
    case "file.edited":
      return view;
    default:
      return view;
  }
}
