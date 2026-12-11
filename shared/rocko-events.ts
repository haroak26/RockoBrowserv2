import type { WebSearchSource } from "./search";

export interface MarcoHistoryMessage {
  role: "user" | "assistant";
  content: string;
}

export interface MarcoToolCall {
  id: string;
  name: string;
  arguments: string;
}

export interface MarcoToolCallPayload {
  id: string;
  type: "function";
  function: { name: string; arguments: string };
}

export type MarcoConversationMessage =
  | {
      role: "user" | "assistant" | "system";
      content: string | null;
      tool_calls?: MarcoToolCallPayload[];
    }
  | { role: "tool"; tool_call_id: string; content: string };

export type MarcoStreamEvent =
  | { type: "reasoning"; delta: string; turn?: number }
  | { type: "content"; delta: string }
  | { type: "usage"; usage: unknown }
  | { type: "tool_call"; call: MarcoToolCall };

export interface MarcoToolDefinition {
  type: "function";
  function: {
    name: string;
    description: string;
    parameters: Record<string, unknown>;
  };
}

export type AgentRoute = "direct" | "web" | "images";
export type OutputFormat = "markdown" | "code" | "visual";

export type PipelineId =
  | "v1"
  | "v2"
  | "v3"
  | "v4"
  | "v6"
  | "v7"
  | "v7.5"
  | "v8"
  | "v8.5"
  | "v9"
  | "v10"
  | "v11"
  | "v12"
  | "v13"
  | "v14"
  | "v14.5"
  | "v15"
  | "v16"
  | "rockbot";

export type TriageAgentId = "task" | "skill" | "research" | "writer" | "verifier";

export type AgentDecisionSource = "d1" | "heuristic" | "model";

export interface TriageAgentField {
  label: string;
  value: string;
}

export interface TriageAgentWireResult {
  id: TriageAgentId;
  label: string;
  status: "done" | "error";
  source: AgentDecisionSource;
  latencyMs: number;
  headline: string;
  detail?: string;
  confidence?: number;
  fields: TriageAgentField[];
}

export interface TriageSummaryWire {
  skillId: string;
  skillLabel: string;
  skillCategory: string;
  skillCount: number;
  taskHeadline: string;
  delivery: string;
  needsResearch: boolean;
  needsClarification: boolean;
  route?: AgentRoute;
  format?: OutputFormat;
  researchDepth?: number;
}

export type AgentToolEvent =
  | {
      type: "search_started";
      id: string;
      query: string;
      kind: "web" | "images";
      objective?: string;
      turn?: number;
    }
  | {
      type: "search_results";
      id: string;
      query: string;
      kind: "web" | "images";
      sources: WebSearchSource[];
      turn?: number;
    }
  | {
      type: "search_error";
      id: string;
      query: string;
      kind: "web" | "images";
      message: string;
      turn?: number;
    }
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
  | {
      type: "tool_result";
      id: string;
      status: "done" | "error";
      summary?: string;
      turn?: number;
    }
  | { type: "terminal"; id: string; title: string; lines: string[]; turn?: number };

export interface PlanWireEvent {
  type: "plan";
  route: AgentRoute;
  thinking: boolean;
  adaptiveUi: boolean;
  source: "d1" | "fallback";
  searchBudget: number;
  verifyPremise: boolean;
  latencyMs: number;
  deliverable: string;
  format?: OutputFormat;
  skillIds?: string[];
  skillId?: string;
  shapeId?: string;
  renderer?: string;
  sourceCount?: number;
  pipeline?: PipelineId;
  lane?: string;
  task?: string;
  layout?: string;
  streamPolicy?: "optimistic" | "guarded";
  verificationLabel?: string;
  confidence?: number;
  attachmentUrls?: string[];
}

export type ActivityKind =
  | "task"
  | "skill"
  | "research"
  | "draft"
  | "review"
  | "present"
  | "verify";

export interface ActivityWireEvent {
  type: "activity";
  id: string;
  kind: ActivityKind;
  label: string;
  status: "running" | "done" | "error";
  detail?: string;
  turn?: number;
  latencyMs?: number;
}

export type VerificationStatus =
  | "pending"
  | "verified"
  | "partial"
  | "unverified"
  | "failed";

export type VerificationCheckStatus = "pass" | "warn" | "fail" | "skip";

export interface VerificationCheckWire {
  id: string;
  label: string;
  status: VerificationCheckStatus;
  detail?: string;
  confidence?: number;
}

export interface VerificationWireEvent {
  type: "verification";
  id: string;
  status: VerificationStatus;
  label: string;
  summary?: string;
  checks: VerificationCheckWire[];
  latencyMs?: number;
  policy?: "optimistic" | "guarded";
  source?: "deterministic" | "d1" | "mixed";
}

export type PipelineWireEvent =
  | MarcoStreamEvent
  | AgentToolEvent
  | PlanWireEvent
  | ActivityWireEvent
  | VerificationWireEvent
  | { type: "triage_started"; id: TriageAgentId; label: string }
  | { type: "triage_agent"; agent: TriageAgentWireResult }
  | {
      type: "triage_done";
      latencyMs: number;
      summary: TriageSummaryWire;
    }
  | {
      type: "mcp_setup";
      id: string;
      name: string;
      reason: string;
      serverId?: string;
    }
  | { type: "phase"; phase: "planning" | "working"; label?: string }
  | { type: "notice"; text: string }
  | { type: "artifact"; artifact: ArtifactWire }
  | {
      type: "connector_setup";
      toolkit: string;
      name: string;
      reason: string;
      url?: string;
    }
  | { type: "commentary"; text: string; turn?: number }
  | { type: "commentary_delta"; delta: string; turn?: number }
  | { type: "commentary_meta"; turn: number; hasTools: boolean }
  | { type: "promote_commentary"; text: string; turn?: number }
  | { type: "answer_reset"; turn?: number }
  | { type: "format"; format: OutputFormat }
  | { type: "patch"; edits: { find: string; replace: string }[] }
  | { type: "replace"; text: string; final?: boolean; turn?: number }
  | { type: "research_decision"; needed: boolean; latencyMs: number }
  | {
      type: "done";
      usage?: unknown;
      finishReason?: string | null;
      pipeline?: PipelineId;
      skillIds?: string[];
      format?: OutputFormat;
      turns?: number;
      durationMs?: number;
      review?: string;
      verification?: VerificationStatus;
      verificationId?: string;
    }
  | { type: "error"; message?: string; code?: string; details?: unknown };

export interface ArtifactSetupWire {
  toolkit: string;
  name: string;
  reason: string;
  url?: string;
}

export interface ArtifactWire {
  id: string;
  kind: "slides" | "document" | "sheet" | "image" | "pdf" | "other";
  title: string;
  provider: string;
  status: "generating" | "importing" | "preview" | "ready" | "failed";
  previewUrl?: string;
  editorUrl?: string;
  nativeUrl?: string;
  embedUrl?: string;
  downloadUrl?: string;
  importTarget?: string | null;
  message?: string;
  setup?: ArtifactSetupWire;
}

export interface RejectionPayload {
  code: string;
  message: string;
  support?: unknown;
}

export interface Rejection {
  payload: RejectionPayload;
  countStrike: boolean;
}
