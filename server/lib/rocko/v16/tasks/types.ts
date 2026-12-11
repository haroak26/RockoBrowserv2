import type { Evidence, StepDisplay, StepKind, StepStatus, TaskStatus } from "@shared/rocko-v16/events";

export interface PlannedTask {
  id: string;
  index: number;
  title: string;
  goal: string;
  doneWhen: string;
}

export interface TaskStep {
  id: string;
  taskId: string;
  kind: StepKind;
  display: StepDisplay;
  status: StepStatus;
  evidence: Evidence[];
  error?: string;
  /** The write likely succeeded but confirmation was incomplete. */
  warning?: string;
  /** The provider may have completed a write despite an error. */
  ambiguous?: boolean;
  startedAt?: number;
  durationMs?: number;
  capabilityId?: string;
  risk?: "read" | "write_local" | "write_external" | "destructive";
}

export interface TaskState {
  plan: PlannedTask;
  status: TaskStatus;
  startedAt?: number;
  durationMs?: number;
  steps: TaskStep[];
  evidence: Evidence[];
  summary?: string;
  error?: string;
}

export interface PlannedTaskDraft {
  title: string;
  goal: string;
  doneWhen: string;
}

export type TaskCompleteArgs =
  | { status: "done"; summary: string; handoff?: string }
  | { status: "failed"; summary: string; handoff?: string };

export interface TaskAddArgs {
  title: string;
  goal: string;
  doneWhen: string;
}
