/**
 * Universal turn engine contracts.
 *
 * Nothing in this file (or in the engine loop) knows about Express, the chat
 * route, the Claude Agent SDK or any concrete provider. A host supplies a
 * model client, a decision client and a tool registry; the engine runs the
 * turn and emits portable events. That is what lets the same harness power
 * the chat server, a CLI, a widget or any future surface.
 */

export type TurnMode = "direct" | "agentic";
export type TurnDepth = "concise" | "thorough";

export interface Correction {
  from: string;
  to: string;
}

export interface TurnToolCall {
  id: string;
  name: string;
  arguments: string;
}

export interface HistoryAttachmentMeta {
  id: string;
  name: string;
  type: string;
  size: number;
  kind: "image" | "file";
  url: string;
  turn: number;
  messageId?: string;
}

export interface TurnMessage {
  role: "system" | "user" | "assistant" | "tool";
  content: string | unknown[] | null;
  tool_calls?: TurnToolCall[];
  tool_call_id?: string;
}

export interface TurnModelToolDelta {
  index: number;
  id?: string;
  name?: string;
  arguments?: string;
}

export interface TurnModelDelta {
  content?: string;
  reasoning?: string;
  toolCalls?: TurnModelToolDelta[];
  finishReason?: string | null;
  usage?: unknown;
}

export interface TurnModelRequest {
  messages: TurnMessage[];
  tools?: unknown[];
  toolChoice?: "auto" | "required";
  maxTokens: number;
  temperature: number;
  /** Provider-native reasoning budget. "high" surfaces a live chain of thought. */
  reasoningEffort?: "none" | "high";
  signal: AbortSignal;
}

export interface TurnModelCompleteResult {
  content: string;
  finishReason: string | null;
  usage: unknown;
}

export interface TurnModelClient {
  stream(request: TurnModelRequest): AsyncIterable<TurnModelDelta>;
  complete(request: TurnModelRequest): Promise<TurnModelCompleteResult>;
}

export interface TurnRouteDecision {
  mode: TurnMode;
  depth: TurnDepth;
  useful: boolean;
  confidence: string | null;
  latencyMs: number;
}

/**
 * One batched decision-model call. It answers routing, depth, whether live
 * evidence or a sandbox is needed, and which connected MCP servers apply.
 */
export interface TurnPreflight {
  mode: TurnMode;
  depth: TurnDepth;
  useful: boolean;
  needsSearch: boolean | null;
  needsSandbox: boolean | null;
  needsApps: boolean | null;
  /** Selected user MCP server ids, or null when the model did not answer. */
  mcpServerIds: string[] | null;
  /** Earlier conversation files the turn needs, or null when not asked. */
  fileIds: string[] | null;
  /** How broad the search should be: quick, standard or deep. */
  searchDepth: "quick" | "standard" | "deep" | null;
  confidence: string | null;
  latencyMs: number;
}

export interface TurnMicroBrief {
  corrections: Correction[];
  tasks: string[];
}

export interface CompletenessVerdict {
  complete: boolean;
  probability: number | null;
}

export interface TurnDecisionClient {
  /** Typed Liquid decision: usefulness, lane and depth. Null when unusable. */
  route(input: {
    message: string;
    prior: { role: "user" | "assistant"; content: string }[];
    today: string;
    newChat: boolean;
    signal: AbortSignal;
  }): Promise<TurnRouteDecision | null>;
  /**
   * One batched Liquid decision: route + depth + tool needs + MCP servers.
   * Replaces the separate route and MCP-selection calls when available.
   */
  preflight(input: {
    message: string;
    prior: { role: "user" | "assistant"; content: string }[];
    today: string;
    newChat: boolean;
    servers: { id: string; name: string; url: string }[];
    files?: { id: string; name: string; kind: string; turn: number }[];
    signal: AbortSignal;
  }): Promise<TurnPreflight | null>;
  /** Tiny Mistral call: typo corrections and the multi-part task ledger. */
  brief(input: {
    message: string;
    signal: AbortSignal;
  }): Promise<TurnMicroBrief | null>;
  /** Cheap completeness screen for multi-part answers. */
  completeness(input: {
    message: string;
    tasks: string[];
    answer: string;
    signal: AbortSignal;
  }): Promise<CompletenessVerdict | null>;
}

export interface ChatSkill {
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
}

export interface SourceRef {
  title: string;
  url: string;
  excerpt?: string;
  publishDate?: string | null;
}

export type ToolCategory = "knowledge" | "compute" | "mcp" | "sandbox" | "artifact";

export interface ToolSpec {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
  category: ToolCategory;
  /** Exposed but not implemented yet; execution returns a clear notice. */
  planned?: boolean;
}

export interface ToolRunContext {
  signal: AbortSignal;
  objective: string;
  emit: (event: TurnEvent) => void;
  nextId: () => string;
  sources: SourceRef[];
  pages: { url: string; title: string; chars: number }[];
  /** Queries already executed in this turn, for cross-task dedupe. */
  seenQueries?: Set<string>;
  /** Pages already read in this turn, so a loop cannot re-download them. */
  seenPages?: Set<string>;
  log: (line: string) => void;
}

export interface ToolImagePart {
  type: "image_url";
  image_url: { url: string };
}

export interface ToolOutcome {
  ok: boolean;
  /** Text handed back to the model as the tool result. */
  content: string;
  /** Short human-readable line for the tool row in the UI. */
  summary?: string;
  /** Infrastructure/tool failure, as opposed to a valid negative result. */
  failure?: boolean;
  /** Images the model should see alongside the tool result. */
  parts?: ToolImagePart[];
  /** The tool needs a specific user answer before it can continue. */
  needsUserInput?: string;
}

export interface ToolPrepareInput {
  signal: AbortSignal;
  objective: string;
  mcpWanted: boolean;
  /** The user has connectors enabled, so keep MCP tools available. */
  hasConnectors?: boolean;
  log: (line: string) => void;
}

export interface ToolRegistry {
  specs(): ToolSpec[];
  execute(
    name: string,
    args: Record<string, unknown>,
    ctx: ToolRunContext,
  ): Promise<ToolOutcome>;
  /** Lazy setup (MCP connections) before the first model round. */
  prepare?(input: ToolPrepareInput): Promise<void>;
}

export interface TurnPlan {
  mode: TurnMode;
  depth: TurnDepth;
  source: "d1" | "fallback";
  task: string;
  decisionLatencyMs: number;
  searchBudget: number;
  corrections: Correction[];
  tasks: string[];
}

export type TurnEvent =
  | { type: "phase"; label: string }
  | { type: "plan"; plan: TurnPlan }
  | { type: "reasoning"; delta: string; turn?: number }
  | { type: "commentary"; text: string; turn?: number }
  | { type: "commentary_delta"; delta: string; turn?: number }
  | { type: "commentary_meta"; turn: number; hasTools: boolean }
  | { type: "promote_commentary"; text: string; turn?: number }
  | { type: "answer_reset"; turn?: number }
  | { type: "content"; delta: string }
  | { type: "replace"; text: string; final?: boolean; turn?: number }
  | { type: "search_started"; id: string; query: string; turn?: number }
  | { type: "search_results"; id: string; query: string; sources: SourceRef[]; turn?: number }
  | { type: "search_error"; id: string; query: string; message: string; turn?: number }
  | {
      type: "tool_started";
      id: string;
      name: string;
      label: string;
      /** Past-tense label shown once the tool finishes. */
      doneLabel?: string;
      /** Groups related meta-tool calls into one trace row. */
      chain?: string;
      kind?: "mcp";
      turn?: number;
    }
  | { type: "tool_result"; id: string; status: "done" | "error"; summary?: string; turn?: number }
  | { type: "terminal"; id: string; title: string; lines: string[]; turn?: number }
  | { type: "usage"; usage: unknown }
  | {
      type: "activity";
      id: string;
      kind: "task" | "skill" | "research" | "draft" | "review" | "present" | "verify";
      label: string;
      status: "running" | "done" | "error";
      detail?: string;
      turn?: number;
      latencyMs?: number;
    }
  | { type: "notice"; text: string };

export interface TurnBudget {
  maxTurns: number;
  maxSearches: number;
  maxPageReads: number;
  maxTools: number;
  maxDirectTokens: number;
  maxAnswerTokens: number;
}

export interface TurnRequest {
  /** Current user message, already typo-normalized by the host. */
  latest: string;
  /** Original user message as typed, used to validate typo corrections. */
  raw?: string;
  /** Extracted text from attached documents, folded into the user turn. */
  attachmentText?: string;
  /** Compressed image parts (image_url blocks) for the user turn. */
  attachmentParts?: unknown[];
  prior: { role: "user" | "assistant"; content: string }[];
  /** Connector ids the user has enabled in Rocko settings. */
  connectors?: string[];
  /** Skill ids the user has enabled in Rocko settings. */
  skills?: string[];
  /** Deep Research toggle from the composer. */
  researchMode?: boolean;
  modeOverride?: TurnMode | null;
  depthOverride?: TurnDepth | null;
  today: string;
}

export interface TurnDeps {
  model: TurnModelClient;
  decisions: TurnDecisionClient;
  tools: ToolRegistry;
  emit: (event: TurnEvent) => void;
  signal: AbortSignal;
  budget: TurnBudget;
  temperature: number;
  /** Native reasoning budget for agentic rounds. */
  reasoningEffort?: "none" | "high";
  decisionsEnabled: boolean;
  historyChars: number;
  /** Extra corrections from the host's deterministic typo pass. */
  knownCorrections?: Correction[];
  log: (line: string) => void;
}

export interface TurnResult {
  text: string;
  mode: TurnMode;
  depth: TurnDepth;
  turns: number;
  modelCalls: number;
  decisionCalls: number;
  toolCalls: number;
  searchCount: number;
  pageCount: number;
  sources: SourceRef[];
  correctionsApplied: number;
  tasks: string[];
  complete: boolean;
  repaired: boolean;
  finishReason: string | null;
  durationMs: number;
  plan: TurnPlan;
}

export class TurnAbortedError extends Error {
  constructor() {
    super("The turn was aborted.");
    this.name = "TurnAbortedError";
  }
}

export function isTurnAborted(error: unknown, signal: AbortSignal): boolean {
  if (error instanceof TurnAbortedError) return true;
  if (signal.aborted) return true;
  return (
    error instanceof Error &&
    (error.name === "AbortError" || /aborted/i.test(error.message))
  );
}
