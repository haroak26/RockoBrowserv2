export { rockbotConfig, isRockbotConfigured, conditionallyConfigured, type RockbotConfig, type ModelEndpoint } from "./config";
export { runTurn, type TurnDeps, type TurnResult } from "./core/turn";
export { Router } from "./core/router";
export { Worker } from "./core/worker";
export { streamQuickAnswer, type QuickWriterInput, type QuickWriterResult } from "./core/quick";
export { verifyTurn, type VerificationResult } from "./core/verifier";
export { Session, type TurnSummary } from "./core/session";
export type { Plan, TaskOutcome, HarnessUsage } from "./core/planner_types";
export { emptyUsage, addUsage } from "./core/planner_types";
export { EventBus, TurnEmitter, type EventSubscriber } from "./events/bus";
export { MemoryEventStore, defaultEventStore, type EventStore, type StoredMessage } from "./events/store";
export { OpenAICompatibleClient, collect, complete, type ModelClient, type ChatMessage, type ChatContent, type ChatContentPart, type ToolSpec, type AssistantMessage, type StreamOptions } from "./models/client";
export { FakeModelClient } from "./models/fake";
export { parseFallbackToolCalls, parseToolArguments } from "./models/fallback_parser";
export { ToolRegistry, validateArguments } from "./tools/registry";
export { ToolExecutor, type ToolCallInput, type ExecutedCall } from "./tools/executor";
export { builtinTools } from "./tools/builtin/index";
export type { ComputerToolDeps } from "./tools/builtin/computer";
export { runComputerOperator } from "./computer/operator";
export type {
  ComputerController,
  ComputerSnapshot,
  ComputerOperatorResult,
  ComputerOperatorStep,
} from "./computer/types";
export { viewImageTool, type ConversationImage, type ReadConversationImage } from "./tools/builtin/image";
export type { Tool, ToolContext, ToolResult, HarnessToolSpec, FileState, WebProvider, WebSearchResult } from "./tools/base";
export { ConnectorRegistry, type ConnectorSource, type ConnectorToolDescriptor } from "./connectors/registry";
export { PermissionGate, type PermissionAsk, type PermissionAskInput, type PermissionAskResult } from "./permissions/gate";
export { toolDefaultRisk, bashRisk } from "./permissions/rules";
export { RockoSandbox } from "./sandbox/remote_backend";
export { MemorySandbox } from "./sandbox/memory";
export { resolveSandboxPath, isInsideWorkspace, NetworkPolicy, SandboxPolicyError } from "./sandbox/policy";
export type { Sandbox, SandboxEntry, CommandResult } from "./sandbox/types";
export { fitMessages, estimateTokens, clip } from "./context/truncation";
export {
  ROUTER_PROMPT,
  WORKER_PROMPT,
  VERIFIER_PROMPT,
  COMPACTION_PROMPT,
  contextBlock,
  finalPrompt,
  directPrompt,
  routerPrompt,
  workerPrompt,
  verifierUserPrompt,
  type PromptContext,
} from "./prompts/index";

export type {
  RockbotEvent,
  RockbotEventBody,
  RockbotEventType,
  RockbotRequest,
  StoredRockbotTurn,
  PlannedTaskWire,
  TaskRunStatus,
  PermissionDecision,
  ToolRisk,
} from "../shared/rockbot/events";
