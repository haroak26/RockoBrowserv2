/**
 * Rocko v16 wire contract.
 *
 * One turn is a sequence of tasks, optional commentary between them, and one
 * final answer. The server emits these events; the client reducer replays them
 * and never infers task or step state from text.
 */

export type Lane = "direct" | "work";

export type TurnPhase =
  | "planning"
  | "working"
  | "awaiting_confirmation"
  | "awaiting_input"
  | "answering"
  | "done"
  | "error";

export type TaskStatus =
  | "pending"
  | "running"
  | "done"
  | "error"
  | "skipped"
  | "cancelled"
  | "awaiting_confirmation"
  | "awaiting_input";

export type StepKind =
  | "search"
  | "read"
  | "file"
  | "image"
  | "code"
  | "action"
  | "skill"
  | "artifact";

export type StepStatus =
  | "running"
  | "done"
  | "error"
  | "skipped"
  | "cancelled"
  | "awaiting_confirmation"
  | "awaiting_input";

export type ReasoningPhase = "planning" | "task" | "answer";

export type V16ReasoningEffort = "none" | "low" | "high" | "max";

export interface TaskDisplay {
  title: string;
  subtitle?: string;
}

export interface StepDisplay {
  /** Present-tense title while the step is running. */
  title: string;
  /** Past-tense title once the step is done. */
  titleDone?: string;
  subtitle?: string;
  detail?: string;
  icon?: string;
}

export interface Evidence {
  kind: "id" | "url" | "message" | "thread" | "count" | "success" | "recipient";
  label: string;
  value: string;
}

export interface PlannedTaskWire {
  id: string;
  index: number;
  title: string;
  subtitle?: string;
}

export interface StepWire {
  id: string;
  taskId: string;
  kind: StepKind;
  display: StepDisplay;
  status: StepStatus;
  evidence?: Evidence[];
  error?: string;
  startedAt?: number;
  durationMs?: number;
}

export interface TaskWire extends PlannedTaskWire {
  status: TaskStatus;
  startedAt?: number;
  durationMs?: number;
  steps: StepWire[];
  evidence?: Evidence[];
  error?: string;
}

export interface PendingAction {
  id: string;
  taskId: string;
  stepId: string;
  capabilityId: string;
  display: StepDisplay;
  fields: { label: string; value: string }[];
  risk: "write_external" | "destructive";
  preview?: string;
}

export interface PendingInputField {
  name: string;
  label: string;
  type: "text" | "number" | "email" | "date" | "datetime" | "select";
  required: boolean;
  options?: string[];
  description?: string;
}

export interface PendingInput {
  id: string;
  taskId: string;
  stepId: string;
  capabilityId: string;
  display: StepDisplay;
  fields: PendingInputField[];
}

export interface ArtifactWire {
  id: string;
  kind: string;
  title: string;
  provider: string;
  status: string;
  previewUrl?: string;
  editorUrl?: string;
  nativeUrl?: string;
  downloadUrl?: string;
  message?: string;
}

export interface TurnUsageWire {
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  costUsd: number;
  cachedTokens?: number;
}

export interface TaskCountsWire {
  total: number;
  done: number;
  failed: number;
  skipped: number;
}

export type RockoV16EventBody =
  | {
      type: "turn.started";
      turnId: string;
      model: string;
      fallbackModel?: string;
      lane: Lane;
      reasoningEffort: V16ReasoningEffort;
      startedAt: number;
    }
  | { type: "phase"; phase: TurnPhase; label?: string }
  | { type: "tasks.planned"; tasks: PlannedTaskWire[] }
  | { type: "task.added"; task: PlannedTaskWire }
  | { type: "task.started"; task: TaskWire }
  | {
      type: "task.updated";
      id: string;
      display?: TaskDisplay;
      status?: TaskStatus;
      progress?: string;
    }
  | {
      type: "task.completed";
      id: string;
      status: TaskStatus;
      durationMs: number;
      summary?: string;
      evidence?: Evidence[];
      error?: string;
    }
  | { type: "step.started"; step: StepWire }
  | {
      type: "step.updated";
      id: string;
      taskId: string;
      display?: StepDisplay;
      status?: StepStatus;
      progress?: string;
    }
  | {
      type: "step.completed";
      id: string;
      taskId: string;
      status: StepStatus;
      display: StepDisplay;
      evidence?: Evidence[];
      error?: string;
    }
  | {
      type: "reasoning.started";
      id: string;
      phase: ReasoningPhase;
      taskId?: string;
      afterStepId?: string;
      startedAt: number;
    }
  | { type: "reasoning.delta"; id: string; delta: string }
  | { type: "reasoning.completed"; id: string; durationMs: number }
  | { type: "commentary.started"; id: string; taskId?: string; startedAt: number }
  | { type: "commentary.delta"; id: string; delta: string }
  | { type: "commentary.completed"; id: string; text: string }
  | { type: "action.confirmation_required"; action: PendingAction }
  | { type: "action.confirmed"; id: string }
  | { type: "action.rejected"; id: string }
  | { type: "input.required"; input: PendingInput }
  | { type: "answer.started" }
  | { type: "answer.delta"; delta: string }
  | {
      type: "answer.completed";
      text: string;
      citations: { title: string; url: string }[];
      verification: "verified" | "partial" | "unverified";
    }
  | { type: "artifact"; taskId?: string; artifact: ArtifactWire }
  | {
      type: "connector.required";
      taskId?: string;
      connector: { toolkit: string; name: string; reason: string; url?: string };
    }
  | {
      type: "notice";
      level: "info" | "warning" | "error";
      text: string;
      code?: string;
    }
  | {
      type: "turn.completed";
      status: "done" | "cancelled" | "error";
      tasks?: TaskCountsWire;
      usage?: TurnUsageWire;
      durationMs: number;
      finishReason?: string;
    }
  | {
      type: "error";
      code: string;
      message: string;
      recoverable: boolean;
    };

export type RockoV16Event = RockoV16EventBody & { seq: number };

export interface ChatV16HistoryMessage {
  role: "user" | "assistant";
  content: string;
  attachments?: {
    id: string;
    name: string;
    type: string;
    size: number;
    kind: "image" | "file";
    url: string;
    text?: string;
  }[];
}

export interface ChatV16Request {
  messages: ChatV16HistoryMessage[];
  userName?: string;
  attachments?: ChatV16HistoryMessage["attachments"];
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
}

/** One stored v16 turn: the request, the event log and the final answer. */
export interface StoredV16Turn {
  turnId: string;
  events: RockoV16Event[];
  answer: string;
  createdAt: number;
}
