import type {
  Evidence,
  PlannedTaskWire,
  StepWire,
  TaskCountsWire,
  TaskStatus,
  TaskWire,
} from "@shared/rocko-v16/events";
import type { PlannedTask, TaskState, TaskStep } from "./types";
import { evidenceDigest, hasWriteEvidence } from "../capabilities/evidence";

export function createTaskState(plan: PlannedTask): TaskState {
  return {
    plan,
    status: "pending",
    steps: [],
    evidence: [],
  };
}

export function plannedWire(plan: PlannedTask): PlannedTaskWire {
  return {
    id: plan.id,
    index: plan.index,
    title: plan.title,
  };
}

export function startTask(state: TaskState, now = Date.now()): TaskState {
  state.status = "running";
  state.startedAt = now;
  return state;
}

export function taskWire(state: TaskState): TaskWire {
  return {
    id: state.plan.id,
    index: state.plan.index,
    title: state.plan.title,
    status: state.status,
    ...(state.startedAt ? { startedAt: state.startedAt } : {}),
    ...(state.durationMs !== undefined ? { durationMs: state.durationMs } : {}),
    steps: state.steps.map(stepWire),
    ...(state.evidence.length > 0 ? { evidence: state.evidence } : {}),
    ...(state.error ? { error: state.error } : {}),
  };
}

export function stepWire(step: TaskStep): StepWire {
  return {
    id: step.id,
    taskId: step.taskId,
    kind: step.kind,
    display: step.display,
    status: step.status,
    ...(step.evidence.length > 0 ? { evidence: step.evidence } : {}),
    ...(step.error ? { error: step.error } : {}),
    ...(step.startedAt ? { startedAt: step.startedAt } : {}),
    ...(step.durationMs !== undefined ? { durationMs: step.durationMs } : {}),
  };
}

export function addStep(state: TaskState, step: TaskStep): TaskStep {
  state.steps.push(step);
  if (step.evidence.length > 0) {
    const seen = new Set(state.evidence.map((item) => `${item.kind}:${item.value}`));
    for (const item of step.evidence) {
      const key = `${item.kind}:${item.value}`;
      if (!seen.has(key)) {
        seen.add(key);
        state.evidence.push(item);
      }
    }
  }
  return step;
}

export function finishStep(
  step: TaskStep,
  patch: {
    status: TaskStep["status"];
    display?: TaskStep["display"];
    evidence?: Evidence[];
    error?: string;
    warning?: string;
    ambiguous?: boolean;
    durationMs?: number;
  },
): TaskStep {
  step.status = patch.status;
  if (patch.display) step.display = patch.display;
  if (patch.evidence) {
    step.evidence = patch.evidence;
  }
  if (patch.error) step.error = patch.error;
  if (patch.warning) step.warning = patch.warning;
  if (patch.ambiguous) step.ambiguous = true;
  if (patch.durationMs !== undefined) step.durationMs = patch.durationMs;
  return step;
}

export function closeTask(
  state: TaskState,
  status: TaskStatus,
  summary: string,
  error?: string,
  now = Date.now(),
): TaskState {
  state.status = status;
  state.durationMs = state.startedAt ? Math.max(0, now - state.startedAt) : 0;
  if (summary.trim()) state.summary = summary.trim();
  if (error) state.error = error;
  return state;
}

export function completionError(state: TaskState, status: "done" | "failed"): string | null {
  if (status === "failed") return null;
  if (state.status === "awaiting_confirmation" || state.status === "awaiting_input") {
    return "The task is waiting on the user. It cannot be completed yet.";
  }
  if (state.steps.length === 0) {
    return "This task has no actions or evidence. Perform the work first, or mark the task failed.";
  }
  const verifiesWrite = (index: number): boolean =>
    state.steps.slice(index + 1).some(
      (later) =>
        later.status === "done" &&
        hasWriteEvidence(later.evidence) &&
        (later.risk === "read" ||
          later.kind === "read" ||
          later.kind === "search" ||
          later.kind === "file" ||
          later.kind === "image" ||
          later.kind === "code" ||
          later.kind === "skill"),
    );
  for (let index = 0; index < state.steps.length; index += 1) {
    const step = state.steps[index] as TaskStep;
    if (step.risk !== "write_external" && step.risk !== "destructive") continue;
    if (
      step.status === "error" ||
      step.status === "cancelled" ||
      step.status === "skipped"
    ) {
      if (step.ambiguous && verifiesWrite(index)) continue;
      return step.ambiguous
        ? "A write in this task may have completed. Verify it with a read action, or mark the task failed."
        : "A write in this task did not complete. Retry it, add a recovery task, or mark the task failed.";
    }
    if (step.status === "done" && !hasWriteEvidence(step.evidence)) {
      return "A write in this task has no verifiable result. Retry it or mark the task failed.";
    }
  }
  if (state.steps.some((step) => step.status === "running")) {
    return "A step is still running. Wait for it to finish before completing the task.";
  }
  return null;
}

export function taskLedger(tasks: TaskState[]): string {
  if (tasks.length === 0) return "No tasks were required.";
  return tasks
    .map((task, index) => {
      const parts = [
        `${index + 1}. ${task.plan.title} — ${task.status}`,
        task.summary ? `result: ${task.summary}` : "",
        task.evidence.length > 0 ? `evidence: ${evidenceDigest(task.evidence)}` : "",
        task.error ? `error: ${task.error}` : "",
        `done when: ${task.plan.doneWhen}`,
      ].filter(Boolean);
      return parts.join(" | ");
    })
    .join("\n");
}

export function taskCounts(tasks: TaskState[]): TaskCountsWire {
  return {
    total: tasks.length,
    done: tasks.filter((task) => task.status === "done").length,
    failed: tasks.filter((task) => task.status === "error" || task.status === "cancelled").length,
    skipped: tasks.filter((task) => task.status === "skipped").length,
  };
}

export function openTasks(tasks: TaskState[]): TaskState[] {
  return tasks.filter(
    (task) => task.status === "pending" || task.status === "running",
  );
}

export function failedOrSkipped(tasks: TaskState[]): TaskState[] {
  return tasks.filter(
    (task) =>
      task.status === "error" ||
      task.status === "skipped" ||
      task.status === "cancelled",
  );
}
