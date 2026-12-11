import type { WebSearchSource } from "@shared/search";
import type { PipelineWireEvent } from "@shared/rocko-events";
import { isGenericChatTitle, sanitizeChatTitle } from "@shared/title";
import { isAgentDeliverable, type AgentDeliverable } from "@shared/rocko";
import type {
  ChatArtifact,
  ChatAttachment,
  ChatConnectorSetup,
  ChatMcpSetup,
  ChatVerification,
  ChatVerificationCheck,
  RouteDecision,
  TriageAgent,
  TriageSummary,
} from "./chat-data";

export interface MarcoHistoryMessage {
  role: "user" | "assistant";
  content: string;
  attachments?: ChatAttachment[];
}

export interface MarcoStreamHandlers {
  userName?: string;
  attachments?: ChatAttachment[];
  connectors?: string[];
  skills?: string[];
  skillCapabilities?: {
    id?: string;
    name: string;
    description?: string;
    instructions: string;
    enabled?: boolean;
    attachments?: {
      id?: string;
      name: string;
      type?: string;
      size?: number;
      kind?: "image" | "file";
      url?: string;
      text?: string;
    }[];
  }[];
  timeZone?: string;
  researchMode?: boolean;
  onReasoning: (delta: string) => void;
  onReasoningDelta?: (delta: string, turn?: number) => void;
  onContent: (delta: string) => void;
  onCommentary?: (text: string, turn?: number) => void;
  onCommentaryDelta?: (delta: string, turn?: number) => void;
  onCommentaryMeta?: (turn: number, hasTools: boolean) => void;
  onPromoteCommentary?: (text: string, turn?: number) => void;
  onAnswerReset?: (turn?: number) => void;
  onNotice: (text: string) => void;
  onPhase?: (phase: string, label?: string) => void;
  onFormat?: (format: "markdown" | "code" | "visual") => void;
  onPatch?: (edits: { find: string; replace: string }[]) => void;
  onReplace?: (text: string, turn?: number) => void;
  onDone?: (info: {
    usage?: unknown;
    turns?: number;
    durationMs?: number;
  }) => void;
  onPlan?: (decision: RouteDecision) => void;
  onResearchDecision?: (needed: boolean, latencyMs: number) => void;
  onTriageStart?: (agent: { id: string; label: string }) => void;
  onTriageAgent?: (agent: TriageAgent) => void;
  onTriageDone?: (summary: TriageSummary, latencyMs: number) => void;
  onActivity?: (activity: import("./chat-data").ChatActivity) => void;
  onVerification?: (verification: ChatVerification) => void;
  onSearchStart: (search: {
    id: string;
    query: string;
    kind: "web" | "images";
    turn?: number;
  }) => void;
  onSearchResults: (id: string, sources: WebSearchSource[]) => void;
  onSearchError: (id: string, message: string) => void;
  onToolStart: (tool: {
    id: string;
    name: string;
    label: string;
    doneLabel?: string;
    chain?: string;
    kind?: "mcp";
    turn?: number;
  }) => void;
  onToolResult: (id: string, status: "done" | "error", summary?: string) => void;
  onMcpSetup?: (setup: ChatMcpSetup) => void;
  onArtifact?: (artifact: ChatArtifact) => void;
  onConnectorSetup?: (setup: ChatConnectorSetup) => void;
  onTerminal: (terminal: {
    id: string;
    title: string;
    lines: string[];
    turn?: number;
  }) => void;
}

type MarcoWireEvent = PipelineWireEvent;

export class MarcoRequestError extends Error {
  readonly code?: string;
  readonly details?: unknown;

  constructor(message: string, code?: string, details?: unknown) {
    super(message);
    this.name = "MarcoRequestError";
    this.code = code;
    this.details = details;
  }
}

function parseSseBlock(block: string): MarcoWireEvent | null {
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
  const raw = data.join("\n");
  if (raw === "[DONE]") return { type: "done" };

  try {
    const parsed: unknown = JSON.parse(raw);
    if (parsed && typeof parsed === "object" && typeof (parsed as { type?: unknown }).type === "string") {
      return parsed as MarcoWireEvent;
    }
  } catch {
    return null;
  }

  return null;
}

function normalize(value: string): string {
  return value.includes("\r") ? value.replace(/\r\n/g, "\n").replace(/\r/g, "\n") : value;
}

function sourceUrl(value: string): string | null {
  const raw = value.trim();
  if (!raw) return null;
  const normalized = /^[a-z][a-z0-9+.-]*:/i.test(raw) ? raw : `https://${raw}`;
  try {
    const url = new URL(normalized);
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;
    return url.toString();
  } catch {
    return null;
  }
}

function parseSources(value: unknown): WebSearchSource[] {
  if (!Array.isArray(value)) return [];
  const sources: WebSearchSource[] = [];
  for (const entry of value) {
    if (!entry || typeof entry !== "object") continue;
    const record = entry as Record<string, unknown>;
    if (typeof record.url !== "string") continue;
    const url = sourceUrl(record.url);
    if (!url) continue;
    const imageUrl =
      typeof record.imageUrl === "string" ? sourceUrl(record.imageUrl) : null;
    sources.push({
      title: typeof record.title === "string" && record.title.trim() ? record.title : url,
      url,
      publishDate: typeof record.publishDate === "string" ? record.publishDate : null,
      excerpt: typeof record.excerpt === "string" ? record.excerpt : "",
      ...(imageUrl ? { imageUrl } : {}),
      width: typeof record.width === "number" ? record.width : null,
      height: typeof record.height === "number" ? record.height : null,
    });
  }
  return sources;
}

function stringValue(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

function parseArtifact(value: unknown): ChatArtifact | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  const id = stringValue(record.id);
  const title = stringValue(record.title);
  const provider = stringValue(record.provider);
  if (!id || !title || !provider) return null;
  const kind =
    record.kind === "document" ||
    record.kind === "sheet" ||
    record.kind === "image" ||
    record.kind === "pdf" ||
    record.kind === "other"
      ? record.kind
      : "slides";
  const status =
    record.status === "generating" ||
    record.status === "importing" ||
    record.status === "preview" ||
    record.status === "ready" ||
    record.status === "failed"
      ? record.status
      : "generating";
  const setupRecord =
    record.setup && typeof record.setup === "object" && !Array.isArray(record.setup)
      ? (record.setup as Record<string, unknown>)
      : null;
  const setup =
    setupRecord && stringValue(setupRecord.toolkit) && stringValue(setupRecord.name)
      ? {
          toolkit: stringValue(setupRecord.toolkit) as string,
          name: stringValue(setupRecord.name) as string,
          reason: stringValue(setupRecord.reason) ?? "Connection needed.",
          ...(stringValue(setupRecord.url) ? { url: stringValue(setupRecord.url) } : {}),
        }
      : undefined;
  return {
    id,
    kind,
    title,
    provider,
    status,
    ...(stringValue(record.previewUrl) ? { previewUrl: stringValue(record.previewUrl) } : {}),
    ...(stringValue(record.editorUrl) ? { editorUrl: stringValue(record.editorUrl) } : {}),
    ...(stringValue(record.nativeUrl) ? { nativeUrl: stringValue(record.nativeUrl) } : {}),
    ...(stringValue(record.embedUrl) ? { embedUrl: stringValue(record.embedUrl) } : {}),
    ...(stringValue(record.downloadUrl) ? { downloadUrl: stringValue(record.downloadUrl) } : {}),
    ...(typeof record.importTarget === "string" ? { importTarget: record.importTarget } : {}),
    ...(stringValue(record.message) ? { message: stringValue(record.message) } : {}),
    ...(setup ? { setup } : {}),
  };
}

function parseConnectorSetup(value: unknown): ChatConnectorSetup | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  const toolkit = stringValue(record.toolkit);
  const name = stringValue(record.name);
  if (!toolkit || !name) return null;
  return {
    toolkit,
    name,
    reason: stringValue(record.reason) ?? "Connection needed.",
    ...(stringValue(record.url) ? { url: stringValue(record.url) } : {}),
  };
}

function parseTriageFields(value: unknown): { label: string; value: string }[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((entry): entry is { label: string; value: string } => {
      if (!entry || typeof entry !== "object") return false;
      const record = entry as Record<string, unknown>;
      return typeof record.label === "string" && typeof record.value === "string";
    })
    .map((entry) => ({ label: entry.label, value: entry.value }));
}

function parseTriageAgent(value: unknown): TriageAgent | null {
  if (!value || typeof value !== "object") return null;
  const record = value as Record<string, unknown>;
  if (typeof record.id !== "string" || !record.id) return null;
  if (typeof record.label !== "string" || !record.label) return null;
  const status =
    record.status === "done"
      ? "done"
      : record.status === "error"
        ? "error"
        : null;
  if (!status) return null;
  return {
    id: record.id,
    label: record.label,
    status,
    source:
      record.source === "d1"
        ? "d1"
        : record.source === "model"
          ? "model"
          : record.source === "heuristic"
            ? "heuristic"
            : undefined,
    latencyMs:
      typeof record.latencyMs === "number" ? record.latencyMs : undefined,
    headline:
      typeof record.headline === "string" && record.headline.trim()
        ? record.headline
        : undefined,
    detail:
      typeof record.detail === "string" && record.detail.trim()
        ? record.detail
        : undefined,
    confidence:
      typeof record.confidence === "number" ? record.confidence : undefined,
    fields: parseTriageFields(record.fields),
  };
}

function parseTriageSummary(value: unknown): TriageSummary | null {
  if (!value || typeof value !== "object") return null;
  const record = value as Record<string, unknown>;
  if (typeof record.skillId !== "string" || !record.skillId) return null;
  if (typeof record.skillLabel !== "string" || !record.skillLabel) return null;
  if (typeof record.taskHeadline !== "string") return null;
  return {
    skillId: record.skillId,
    skillLabel: record.skillLabel,
    skillCategory:
      typeof record.skillCategory === "string" ? record.skillCategory : undefined,
    skillCount:
      typeof record.skillCount === "number" ? record.skillCount : undefined,
    taskHeadline: record.taskHeadline,
    delivery: typeof record.delivery === "string" ? record.delivery : "",
    needsResearch: record.needsResearch === true,
    needsClarification: record.needsClarification === true,
  };
}

function parseVerification(value: {
  id?: unknown;
  status?: unknown;
  label?: unknown;
  summary?: unknown;
  checks?: unknown;
  latencyMs?: unknown;
  policy?: unknown;
  source?: unknown;
}): ChatVerification | null {
  if (typeof value.id !== "string" || !value.id) return null;
  if (typeof value.label !== "string" || !value.label.trim()) return null;
  const status =
    value.status === "verified" ||
    value.status === "partial" ||
    value.status === "unverified" ||
    value.status === "failed" ||
    value.status === "pending"
      ? value.status
      : "pending";
  const checks = Array.isArray(value.checks)
    ? value.checks
        .map((entry) => {
          if (!entry || typeof entry !== "object") return null;
          const record = entry as Record<string, unknown>;
          if (typeof record.id !== "string" || typeof record.label !== "string") {
            return null;
          }
          const checkStatus: ChatVerificationCheck["status"] =
            record.status === "pass" ||
            record.status === "warn" ||
            record.status === "fail" ||
            record.status === "skip"
              ? record.status
              : "skip";
          return {
            id: record.id,
            label: record.label,
            status: checkStatus,
            ...(typeof record.detail === "string" && record.detail.trim()
              ? { detail: record.detail }
              : {}),
            ...(typeof record.confidence === "number"
              ? { confidence: record.confidence }
              : {}),
          };
        })
        .filter((entry): entry is NonNullable<typeof entry> => Boolean(entry))
    : [];
  return {
    id: value.id,
    status,
    label: value.label,
    ...(typeof value.summary === "string" && value.summary.trim()
      ? { summary: value.summary }
      : {}),
    checks,
    ...(typeof value.latencyMs === "number" ? { latencyMs: value.latencyMs } : {}),
    ...(value.policy === "guarded" || value.policy === "optimistic"
      ? { policy: value.policy }
      : {}),
    ...(value.source === "deterministic" ||
    value.source === "d1" ||
    value.source === "mixed"
      ? { source: value.source }
      : {}),
  };
}

async function readErrorMessage(
  response: Response,
): Promise<{ message: string; code?: string; details?: unknown }> {
  if (response.status === 503) {
    return {
      message: "Rocko is not connected yet. Add LIQUID_API_KEY to the API environment.",
    };
  }
  if (response.status === 429) {
    return { message: "You're sending messages too quickly. Try again in a minute." };
  }

  try {
    const body: unknown = await response.json();
    if (body && typeof body === "object") {
      const record = body as { message?: unknown; code?: unknown };
      if (typeof record.message === "string" && record.message.trim()) {
        return {
          message: record.message,
          code: typeof record.code === "string" ? record.code : undefined,
          details: body,
        };
      }
    }
  } catch {
    return { message: "Rocko couldn't reply right now. Please try again." };
  }

  return { message: "Rocko couldn't reply right now. Please try again." };
}

export async function streamMarcoReply(
  messages: MarcoHistoryMessage[],
  signal: AbortSignal,
  handlers: MarcoStreamHandlers,
): Promise<void> {
  let response: Response;
  try {
    response = await fetch("/api/chat", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "text/event-stream",
      },
      body: JSON.stringify({
        messages,
        userName: handlers.userName,
        ...(handlers.attachments && handlers.attachments.length > 0
          ? { attachments: handlers.attachments }
          : {}),
        ...(handlers.connectors && handlers.connectors.length > 0
          ? { connectors: handlers.connectors }
          : {}),
        ...(handlers.skills && handlers.skills.length > 0
          ? { skills: handlers.skills }
          : {}),
        ...(handlers.skillCapabilities && handlers.skillCapabilities.length > 0
          ? { skillCapabilities: handlers.skillCapabilities }
          : {}),
        ...(handlers.timeZone ? { timeZone: handlers.timeZone } : {}),
        ...(handlers.researchMode ? { researchMode: true } : {}),
      }),
      credentials: "same-origin",
      cache: "no-store",
      signal,
    });
  } catch (error) {
    if (signal.aborted) throw error;
    throw new MarcoRequestError(
      "Rocko couldn't reach the server. Check your connection and try again.",
    );
  }

  if (!response.ok) {
    const failure = await readErrorMessage(response);
    throw new MarcoRequestError(failure.message, failure.code, failure.details);
  }
  if (!response.body) {
    throw new MarcoRequestError("Rocko returned an empty response.");
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let contentStarted = false;

  const handle = (event: MarcoWireEvent | null) => {
    if (!event) return;

    if (event.type === "reasoning") {
      if (
        (!contentStarted || typeof event.turn === "number") &&
        typeof event.delta === "string" &&
        event.delta
      ) {
        const turn = typeof event.turn === "number" ? event.turn : undefined;
        if (handlers.onReasoningDelta) {
          handlers.onReasoningDelta(event.delta, turn);
        } else {
          handlers.onReasoning(event.delta);
        }
      }
      return;
    }

    if (event.type === "content") {
      if (typeof event.delta === "string" && event.delta) {
        contentStarted = true;
        handlers.onContent(event.delta);
      }
      return;
    }

    if (event.type === "plan") {
      if (contentStarted) return;
      handlers.onPlan?.({
        kind: "route",
        route: event.route === "web" || event.route === "images" ? event.route : "direct",
        thinking: event.thinking === true,
        adaptiveUi: event.adaptiveUi === true,
        source: event.source === "d1" ? "d1" : "fallback",
        deliverable: isAgentDeliverable(event.deliverable)
          ? event.deliverable
          : undefined,
        searchBudget:
          typeof event.searchBudget === "number" ? event.searchBudget : undefined,
        latencyMs: typeof event.latencyMs === "number" ? event.latencyMs : undefined,
        format:
          event.format === "visual" || event.format === "code"
            ? event.format
            : event.format === "markdown"
              ? "markdown"
              : undefined,
        pipeline: typeof event.pipeline === "string" ? event.pipeline : undefined,
        lane: typeof event.lane === "string" ? event.lane : undefined,
        task: typeof event.task === "string" ? event.task : undefined,
        layout: typeof event.layout === "string" ? event.layout : undefined,
        skillId: typeof event.skillId === "string" ? event.skillId : undefined,
        shapeId: typeof event.shapeId === "string" ? event.shapeId : undefined,
        renderer: typeof event.renderer === "string" ? event.renderer : undefined,
        sourceCount:
          typeof event.sourceCount === "number" ? event.sourceCount : undefined,
        streamPolicy:
          event.streamPolicy === "guarded"
            ? "guarded"
            : event.streamPolicy === "optimistic"
              ? "optimistic"
              : undefined,
        verificationLabel:
          typeof event.verificationLabel === "string"
            ? event.verificationLabel
            : undefined,
        confidence:
          typeof event.confidence === "number" ? event.confidence : undefined,
        attachmentUrls: Array.isArray(event.attachmentUrls)
          ? event.attachmentUrls.filter(
              (url): url is string => typeof url === "string" && url.length > 0,
            )
          : undefined,
      });
      return;
    }

    if (event.type === "format") {
      if (contentStarted) return;
      handlers.onFormat?.(
        event.format === "visual" || event.format === "code"
          ? event.format
          : "markdown",
      );
      return;
    }

    if (event.type === "replace") {
      if (
        typeof event.text === "string" &&
        (!contentStarted || event.final === true)
      ) {
        handlers.onReplace?.(
          event.text,
          typeof event.turn === "number" ? event.turn : undefined,
        );
      }
      return;
    }

    if (event.type === "answer_reset") {
      handlers.onAnswerReset?.(
        typeof event.turn === "number" ? event.turn : undefined,
      );
      return;
    }

    if (event.type === "patch") {
      if (!Array.isArray(event.edits)) return;
      const edits = event.edits
        .filter((entry): entry is { find: string; replace: string } => {
          if (!entry || typeof entry !== "object") return false;
          const record = entry as Record<string, unknown>;
          return typeof record.find === "string" && typeof record.replace === "string";
        })
        .map((entry) => ({ find: entry.find, replace: entry.replace }));
      if (!contentStarted && edits.length > 0) handlers.onPatch?.(edits);
      return;
    }

    if (event.type === "research_decision") {
      handlers.onResearchDecision?.(
        event.needed === true,
        typeof event.latencyMs === "number" ? event.latencyMs : 0,
      );
      return;
    }

    if (event.type === "triage_started") {
      if (contentStarted || typeof event.id !== "string" || !event.id) return;
      handlers.onTriageStart?.({
        id: event.id,
        label:
          typeof event.label === "string" && event.label.trim()
            ? event.label
            : event.id,
      });
      return;
    }

    if (event.type === "triage_agent") {
      if (contentStarted) return;
      const agent = parseTriageAgent(event.agent);
      if (agent) handlers.onTriageAgent?.(agent);
      return;
    }

    if (event.type === "triage_done") {
      if (contentStarted) return;
      const summary = parseTriageSummary(event.summary);
      if (summary) {
        handlers.onTriageDone?.(
          summary,
          typeof event.latencyMs === "number" ? event.latencyMs : 0,
        );
      }
      return;
    }

    if (event.type === "activity") {
      if (typeof event.id !== "string" || !event.id) return;
      if (typeof event.label !== "string" || !event.label.trim()) return;
      const kind =
        event.kind === "task" ||
        event.kind === "skill" ||
        event.kind === "research" ||
        event.kind === "draft" ||
        event.kind === "review" ||
        event.kind === "present" ||
        event.kind === "verify"
          ? event.kind
          : null;
      if (!kind) return;
      const status =
        event.status === "running"
          ? "running"
          : event.status === "error"
            ? "error"
            : "done";
      handlers.onActivity?.({
        id: event.id,
        kind,
        label: event.label,
        status,
        ...(typeof event.detail === "string" && event.detail.trim()
          ? { detail: event.detail }
          : {}),
        ...(typeof event.turn === "number" ? { turn: event.turn } : {}),
        ...(typeof event.latencyMs === "number" ? { latencyMs: event.latencyMs } : {}),
      });
      return;
    }

    if (event.type === "verification") {
      const verification = parseVerification(event);
      if (verification) handlers.onVerification?.(verification);
      return;
    }

    if (event.type === "search_started") {
      if (typeof event.id !== "string" || !event.id) return;
      handlers.onSearchStart({
        id: event.id,
        query: typeof event.query === "string" ? event.query : "",
        kind: event.kind === "images" ? "images" : "web",
        ...(typeof event.turn === "number" ? { turn: event.turn } : {}),
      });
      return;
    }

    if (event.type === "search_results") {
      if (typeof event.id !== "string" || !event.id) return;
      handlers.onSearchResults(event.id, parseSources(event.sources));
      return;
    }

    if (event.type === "search_error") {
      if (typeof event.id !== "string" || !event.id) return;
      handlers.onSearchError(
        event.id,
        typeof event.message === "string" && event.message.trim()
          ? event.message
          : "Search failed.",
      );
      return;
    }

    if (event.type === "tool_started") {
      if (typeof event.id !== "string" || !event.id) return;
      handlers.onToolStart({
        id: event.id,
        name: typeof event.name === "string" && event.name.trim() ? event.name : "tool",
        label:
          typeof event.label === "string" && event.label.trim()
            ? event.label
            : "a tool",
        ...(typeof event.doneLabel === "string" && event.doneLabel.trim()
          ? { doneLabel: event.doneLabel }
          : {}),
        ...(typeof event.chain === "string" && event.chain.trim()
          ? { chain: event.chain }
          : {}),
        ...(event.kind === "mcp" ? { kind: "mcp" as const } : {}),
        ...(typeof event.turn === "number" ? { turn: event.turn } : {}),
      });
      return;
    }

    if (event.type === "tool_result") {
      if (typeof event.id !== "string" || !event.id) return;
      handlers.onToolResult(
        event.id,
        event.status === "error" ? "error" : "done",
        typeof event.summary === "string" && event.summary.trim()
          ? event.summary
          : undefined,
      );
      return;
    }

    if (event.type === "mcp_setup") {
      if (
        typeof event.id !== "string" ||
        !event.id ||
        typeof event.name !== "string" ||
        !event.name.trim()
      ) {
        return;
      }
      handlers.onMcpSetup?.({
        id: event.id,
        name: event.name,
        reason:
          typeof event.reason === "string" && event.reason.trim()
            ? event.reason
            : `${event.name} isn’t connected to Rocko yet.`,
        ...(typeof event.serverId === "string" && event.serverId
          ? { serverId: event.serverId }
          : {}),
      });
      return;
    }

    if (event.type === "terminal") {
      if (typeof event.id !== "string" || !event.id) return;
      const lines = Array.isArray(event.lines)
        ? event.lines.filter((line): line is string => typeof line === "string" && line.trim().length > 0)
        : [];
      if (lines.length === 0) return;
      handlers.onTerminal({
        id: event.id,
        title:
          typeof event.title === "string" && event.title.trim()
            ? event.title
            : "Terminal",
        lines,
        ...(typeof event.turn === "number" ? { turn: event.turn } : {}),
      });
      return;
    }

    if (event.type === "artifact") {
      const artifact = parseArtifact(event.artifact);
      if (artifact) handlers.onArtifact?.(artifact);
      return;
    }

    if (event.type === "connector_setup") {
      const setup = parseConnectorSetup(event);
      if (setup) handlers.onConnectorSetup?.(setup);
      return;
    }

    if (event.type === "phase") {
      if (contentStarted || typeof event.phase !== "string" || !event.phase) return;
      handlers.onPhase?.(
        event.phase,
        typeof event.label === "string" && event.label.trim()
          ? event.label
          : undefined,
      );
      return;
    }

    if (event.type === "commentary") {
      if (typeof event.text === "string" && event.text.trim()) {
        handlers.onCommentary?.(
          event.text.trim(),
          typeof event.turn === "number" ? event.turn : undefined,
        );
      }
      return;
    }

    if (event.type === "commentary_delta") {
      if (typeof event.delta === "string" && event.delta) {
        handlers.onCommentaryDelta?.(
          event.delta,
          typeof event.turn === "number" ? event.turn : undefined,
        );
      }
      return;
    }

    if (event.type === "commentary_meta") {
      if (typeof event.turn === "number") {
        handlers.onCommentaryMeta?.(event.turn, event.hasTools === true);
      }
      return;
    }

    if (event.type === "promote_commentary") {
      if (typeof event.text === "string") {
        handlers.onPromoteCommentary?.(
          event.text.trim(),
          typeof event.turn === "number" ? event.turn : undefined,
        );
      }
      return;
    }

    if (event.type === "notice") {
      if (typeof event.text === "string" && event.text.trim()) {
        handlers.onNotice(event.text);
      }
      return;
    }

    if (event.type === "done") {
      handlers.onDone?.({
        ...(event.usage !== undefined ? { usage: event.usage } : {}),
        ...(typeof event.turns === "number" ? { turns: event.turns } : {}),
        ...(typeof event.durationMs === "number"
          ? { durationMs: event.durationMs }
          : {}),
      });
      return;
    }

    if (event.type === "error") {
      const message = typeof event.message === "string" && event.message.trim()
        ? event.message
        : "Rocko couldn't reply right now. Please try again.";
      throw new MarcoRequestError(
        message,
        typeof event.code === "string" ? event.code : undefined,
        event.details,
      );
    }
  };

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;

      buffer = normalize(buffer + decoder.decode(value, { stream: true }));
      let boundary = buffer.indexOf("\n\n");

      while (boundary !== -1) {
        handle(parseSseBlock(buffer.slice(0, boundary)));
        buffer = buffer.slice(boundary + 2);
        boundary = buffer.indexOf("\n\n");
      }
    }

    buffer = normalize(buffer + decoder.decode());
    if (buffer.trim()) handle(parseSseBlock(buffer));
  } finally {
    reader.releaseLock();
  }
}

export async function generateChatTitle(
  message: string,
  reply?: string,
): Promise<string | null> {
  try {
    const response = await fetch("/api/chat/title", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        message,
        ...(reply && reply.trim() ? { reply: reply.slice(0, 8_000) } : {}),
      }),
      credentials: "same-origin",
      cache: "no-store",
    });
    if (!response.ok) return null;

    const body: unknown = await response.json();
    if (body && typeof body === "object") {
      const title = (body as { title?: unknown }).title;
      if (typeof title === "string" && title.trim()) {
        const clean = sanitizeChatTitle(title.trim());
        return clean && !isGenericChatTitle(clean) ? clean : null;
      }
    }
    return null;
  } catch {
    return null;
  }
}

export async function requestAnswerUpdate(
  messages: MarcoHistoryMessage[],
  answer: string,
  userName?: string,
  deliverable?: AgentDeliverable,
): Promise<string | null> {
  try {
    const history = messages
      .slice(-20)
      .map((message) => ({
        role: message.role,
        content: message.content.slice(0, 8_000),
      }));
    const response = await fetch("/api/chat/update", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        messages: history,
        answer,
        userName,
        ...(deliverable ? { deliverable } : {}),
      }),
      credentials: "same-origin",
      cache: "no-store",
    });
    if (!response.ok) return null;

    const body: unknown = await response.json();
    if (!body || typeof body !== "object") return null;
    const record = body as { updated?: unknown; answer?: unknown };
    if (record.updated === true && typeof record.answer === "string" && record.answer.trim()) {
      return record.answer.trim();
    }
    return null;
  } catch {
    return null;
  }
}

export interface RepairResult {
  answer: string;
  verification: ChatVerification | null;
}

export async function requestAnswerRepair(
  verificationId: string,
  answer: string,
): Promise<RepairResult | null> {
  try {
    const response = await fetch("/api/chat/repair", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ verificationId, answer }),
      credentials: "same-origin",
      cache: "no-store",
    });
    if (!response.ok) return null;
    const body: unknown = await response.json();
    if (!body || typeof body !== "object") return null;
    const record = body as {
      updated?: unknown;
      answer?: unknown;
      verification?: unknown;
    };
    if (record.updated !== true || typeof record.answer !== "string") return null;
    const verification =
      record.verification && typeof record.verification === "object"
        ? parseVerification(record.verification as Parameters<typeof parseVerification>[0])
        : null;
    return { answer: record.answer, verification };
  } catch {
    return null;
  }
}

export interface RoutineDraft {
  name: string;
  description: string;
  time: string;
  schedule: "daily" | "weekdays" | "weekly";
  prompt: string;
  steps: string[];
}

export async function requestRoutineDraft(prompt: string): Promise<RoutineDraft | null> {
  try {
    const response = await fetch("/api/chat/routine", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ prompt }),
      credentials: "same-origin",
      cache: "no-store",
    });
    if (!response.ok) return null;
    const body: unknown = await response.json();
    if (!body || typeof body !== "object") return null;
    const routine = (body as { routine?: unknown }).routine;
    if (!routine || typeof routine !== "object") return null;
    const record = routine as Record<string, unknown>;
    if (typeof record.name !== "string" || typeof record.prompt !== "string") return null;
    return {
      name: record.name,
      description: typeof record.description === "string" ? record.description : "",
      time: typeof record.time === "string" ? record.time : "09:00",
      schedule:
        record.schedule === "weekdays" || record.schedule === "weekly"
          ? record.schedule
          : "daily",
      prompt: record.prompt,
      steps: Array.isArray(record.steps)
        ? record.steps
            .filter((step): step is string => typeof step === "string" && step.trim().length > 0)
            .map((step) => step.trim())
            .slice(0, 5)
        : [],
    };
  } catch {
    return null;
  }
}
