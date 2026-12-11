import type { UserMcpServerConfig } from "@shared/schema";
import type {
  OutputFormat,
  PipelineId,
  PipelineWireEvent,
  Rejection,
} from "./events";

export interface ChatTurnMessage {
  role: "user" | "assistant";
  content: string;
  /** Files attached to this message. Metadata only; contents load on demand. */
  attachments?: ChatAttachment[];
}

export interface ChatAttachment {
  id: string;
  name: string;
  type: string;
  size: number;
  kind: "image" | "file";
  url: string;
  text?: string;
  notes?: string;
}

export interface ChatTurnInput {
  messages: ChatTurnMessage[];
  userName?: string;
  clientKey: string;
  /** Stable owner key for the user's Daytona sandbox (user id when signed in). */
  sandboxKey?: string;
  country?: string;
  acceptLanguage?: string;
  attachments?: ChatAttachment[];
  /** Connector ids enabled in the user's Rocko settings. */
  connectors?: string[];
  /** External MCP servers the signed-in user connected in Account → MCP. */
  mcpServers?: UserMcpServerConfig[];
  /** Composio app tools for the signed-in user's connected accounts. */
  connectorMcpServers?: UserMcpServerConfig[];
  /** Skill ids enabled in the user's Rocko settings. */
  skills?: string[];
  /** Connected app display names the current turn needs (internal routing hint). */
  requiredToolkits?: string[];
  /** Full skill capability objects for the current engine. */
  skillCapabilities?: {
    id?: string;
    name: string;
    description?: string;
    instructions: string;
    enabled?: boolean;
    temperature?: number;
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
  /** IANA timezone from the browser, for dates and calendar actions. */
  timeZone?: string;
  /** The composer's Deep Research toggle. Forces agentic + thorough. */
  researchMode?: boolean;
  /** The composer's /computer command. Forces an agentic computer task. */
  computerMode?: boolean;
  /** Precomputed fast-lane decision from the route. */
  lane?: "quick" | "agentic";
  laneDecisionMs?: number;
  laneDecisionSource?: "d1" | "local";
  /** No human is watching: ask becomes deny and ask_user returns "proceed". */
  unattended?: boolean;
  /** Connect cards the route detected before the turn. */
  connectorNotices?: {
    toolkit: string;
    name: string;
    reason: string;
    url?: string;
  }[];
  /** Client chat id, used for cross-surface handoffs. */
  chatId?: string;
}

export interface StageUsage {
  promptTokens: number;
  completionTokens: number;
  costUsd: number;
  calls: number;
}

export interface PipelineMetrics {
  pipeline: PipelineId;
  startedAt: number;
  firstEventAt?: number;
  firstPlanAt?: number;
  firstPlanTokenAt?: number;
  planReadyAt?: number;
  firstTaskAt?: number;
  firstToolPreviewAt?: number;
  finalStartAt?: number;
  lane?: "quick" | "agentic";
  decisionMs?: number;
  decisionSource?: "d1" | "local";
  firstContentAt?: number;
  finishedAt?: number;
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  costUsd: number;
  /** Token and cost breakdown by harness stage (route, executor, writer…). */
  usageByStage?: Record<string, StageUsage>;
  modelCalls: number;
  decisionCalls: number;
  toolCalls: number;
  retries: number;
  fallbackReasons: string[];
  skillIds: string[];
  skillId?: string;
  shapeId?: string;
  sourceCount?: number;
  format?: OutputFormat;
  outputChars: number;
  finishReason?: string | null;
  outputBlocked?: boolean;
  duplicateCut?: boolean;
  rawScaffoldingRemoved?: boolean;
  leaksRemoved?: boolean;
  typoFixes?: number;
}

export interface PipelineContext {
  signal: AbortSignal;
  write(event: PipelineWireEvent): void;
  abort(): void;
  log(message: string): void;
  recordBlock(): void;
  isEvading?: boolean;
  country?: string;
  acceptLanguage?: string;
  metrics: PipelineMetrics;
}

export interface PipelineResult {
  rejection?: Rejection;
  blocked?: boolean;
  completed?: boolean;
}

export interface ChatPipeline {
  id: PipelineId;
  run(input: ChatTurnInput, context: PipelineContext): Promise<PipelineResult>;
}

export function createPipelineMetrics(pipeline: PipelineId): PipelineMetrics {
  return {
    pipeline,
    startedAt: Date.now(),
    promptTokens: 0,
    completionTokens: 0,
    totalTokens: 0,
    costUsd: 0,
    modelCalls: 0,
    decisionCalls: 0,
    toolCalls: 0,
    retries: 0,
    fallbackReasons: [],
    skillIds: [],
    outputChars: 0,
  };
}
