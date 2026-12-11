/**
 * RockBot wire contract.
 *
 * RockBot is an event-rendered agent harness: the server owns the plan, task,
 * tool and reply state, and the client is a pure reducer over these events.
 * Every visible change is one event.
 */

export type RockbotEventType =
  | "turn_start"
  | "plan"
  | "task_status"
  | "commentary"
  | "commentary_delta"
  | "thinking"
  | "thinking_delta"
  | "tool_preview"
  | "tool_preview_end"
  | "tool_call"
  | "tool_result"
  | "file"
  | "permission_request"
  | "permission_decision"
  | "user_input_request"
  | "user_input_response"
  | "connector_required"
  | "handoff"
  | "computer_session"
  | "computer_step"
  | "computer_cursor"
  | "error"
  | "final_delta"
  | "final"
  | "turn_end";

export type TaskRunStatus =
  | "pending"
  | "running"
  | "done"
  | "failed"
  | "skipped";

export type TaskDifficulty = "easy" | "normal" | "hard";

export type CommentaryKind =
  | "opening"
  | "transition"
  | "aside"
  | "note"
  | "closing";

export type ToolRisk = "read" | "write" | "exec" | "network" | "external";

export type ComputerSessionStatus =
  | "starting"
  | "live"
  | "paused"
  | "ended"
  | "error";

export type ComputerControl = "agent" | "user";

export type ComputerActionKind =
  | "open"
  | "click"
  | "move"
  | "type"
  | "key"
  | "scroll"
  | "wait"
  | "confirm"
  | "observe";

export type PermissionDecision = "allow_once" | "allow_session" | "deny";

export interface PlannedTaskWire {
  id: string;
  title: string;
  depends_on: string[];
  tools_hint: string[];
  difficulty?: TaskDifficulty;
  quiet?: boolean;
}

export interface TaskCountsWire {
  total: number;
  done: number;
  failed: number;
  skipped: number;
}

export interface TurnUsageWire {
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  costUsd: number;
  calls?: number;
}

export interface RockbotFileWire {
  path: string;
  display_name: string;
  mime: string;
  size: number;
  url?: string;
}

export interface RockbotEventMeta {
  id: string;
  sessionId: string;
  turnId: string;
  taskId: string | null;
  /** Monotonic per session. */
  seq: number;
  ts: number;
}

export type RockbotEventBody =
  | {
      type: "turn_start";
      data: {
        model: string;
        fallbackModel?: string;
        userName?: string;
        startedAt: number;
        title?: string;
      };
    }
  | {
      type: "plan";
      data: {
        needs_tools: boolean;
        tasks: PlannedTaskWire[];
        replanned?: boolean;
        /** Task ids this plan supersedes; the client hides their old cards. */
        replaces?: string[];
        fallbackReason?: string;
      };
    }
  | {
      type: "task_status";
      data: {
        taskId: string;
        index: number;
        title: string;
        status: TaskRunStatus;
        summary?: string;
        durationMs?: number;
        error?: string;
      };
    }
  | {
      type: "commentary";
      data: {
        text: string;
        kind: CommentaryKind;
        from_task?: string;
        to_task?: string;
        streaming?: boolean;
        streamId?: string;
      };
    }
  | {
      type: "commentary_delta";
      data: { streamId: string; delta: string; kind: CommentaryKind };
    }
  | {
      type: "thinking";
      data: {
        id: string;
        taskId?: string;
        step: number;
        text: string;
        summary?: string;
        streaming?: boolean;
      };
    }
  | {
      type: "thinking_delta";
      data: { id: string; taskId?: string; step: number; delta: string };
    }
  | {
      type: "tool_preview";
      data: {
        callId: string;
        tool: string;
        label?: string;
        risk?: ToolRisk;
        taskId?: string;
      };
    }
  | {
      type: "tool_preview_end";
      data: { callId: string; cancelled?: boolean };
    }
  | {
      type: "tool_call";
      data: {
        callId: string;
        tool: string;
        label?: string;
        args: Record<string, unknown>;
        risk?: ToolRisk;
        parallelGroup?: number;
        taskId?: string;
      };
    }
  | {
      type: "tool_result";
      data: {
        callId: string;
        tool: string;
        ok: boolean;
        output: string;
        truncated: boolean;
        durationMs: number;
        savedPath?: string;
        artifacts?: RockbotFileWire[];
        taskId?: string;
      };
    }
  | {
      type: "file";
      data: RockbotFileWire & { taskId?: string };
    }
  | {
      type: "permission_request";
      data: {
        id: string;
        callId: string;
        tool: string;
        label?: string;
        args: Record<string, unknown>;
        reason: string;
        risk: ToolRisk;
        taskId?: string;
      };
    }
  | {
      type: "permission_decision";
      data: {
        id: string;
        callId: string;
        decision: PermissionDecision;
      };
    }
  | {
      type: "user_input_request";
      data: {
        id: string;
        callId: string;
        question: string;
        options: string[];
        taskId?: string;
      };
    }
  | {
      type: "user_input_response";
      data: { id: string; answer: string };
    }
  | {
      type: "connector_required";
      data: {
        toolkit: string;
        name: string;
        reason: string;
        url?: string;
      };
    }
  | {
      type: "handoff";
      data: {
        target: "code";
        appName: string;
        href: string;
        brief: string;
        chatId?: string;
        summary?: string;
      };
    }
  | {
      type: "computer_session";
      data: {
        sessionId: string;
        chatId: string;
        status: ComputerSessionStatus;
        startedAt?: number;
        expiresAt?: number;
        pageTitle?: string;
        pageUrl?: string;
        summary?: string;
        message?: string;
        control?: ComputerControl;
        taskId?: string;
      };
    }
  | {
      type: "computer_step";
      data: {
        sessionId: string;
        step: number;
        action: ComputerActionKind;
        summary: string;
        ok?: boolean;
        pageTitle?: string;
        pageUrl?: string;
      };
    }
  | {
      type: "computer_cursor";
      data: {
        sessionId: string;
        x: number;
        y: number;
        width: number;
        height: number;
        action?: string;
      };
    }
  | {
      type: "error";
      data: {
        kind: string;
        message: string;
        recoverable: boolean;
        code?: string;
      };
    }
  | { type: "final_delta"; data: { delta: string } }
  | {
      type: "final";
      data: {
        text: string;
        citations?: { title: string; url: string }[];
        verification?: "verified" | "partial" | "unverified";
      };
    }
  | {
      type: "turn_end";
      data: {
        status: "done" | "cancelled" | "error";
        durationMs: number;
        usage?: TurnUsageWire;
        tasks?: TaskCountsWire;
        finishReason?: string;
      };
    };

export type RockbotEvent = RockbotEventMeta & RockbotEventBody;

export interface RockbotHistoryMessage {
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

export interface RockbotRequest {
  messages: RockbotHistoryMessage[];
  userName?: string;
  attachments?: RockbotHistoryMessage["attachments"];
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
  computerMode?: boolean;
  chatId?: string;
  messageId?: string;
}

export type RockbotRunStatus =
  | "running"
  | "awaiting_approval"
  | "awaiting_input"
  | "completed"
  | "failed"
  | "cancelled"
  | "interrupted"
  | "expired";

export interface RockbotRunSnapshot {
  id: string;
  chatId: string;
  messageId: string;
  turnId: string | null;
  status: RockbotRunStatus;
  events: RockbotEvent[];
  error?: string;
  startedAt: number;
  updatedAt: number;
  completedAt?: number;
}

/** One persisted RockBot turn: event log + the settled answer. */
export interface StoredRockbotTurn {
  turnId: string;
  events: RockbotEvent[];
  answer: string;
  createdAt: number;
}

export const ROCKBOT_DELTA_EVENTS: ReadonlySet<RockbotEventType> = new Set([
  "commentary_delta",
  "thinking_delta",
  "tool_preview",
  "tool_preview_end",
  "computer_cursor",
  "final_delta",
]);
