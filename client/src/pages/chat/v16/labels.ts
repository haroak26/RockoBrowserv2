import type { TaskStatus, TurnPhase } from "@shared/rocko-v16/events";
import { activeTask, turnTaskCount, type TurnV16View } from "./turnMachine";

export function secondsLabel(value?: number): string {
  if (!value || value < 1_000) return "";
  return `${Math.max(1, Math.round(value / 1_000))}s`;
}

export function workHeaderLabel(view: TurnV16View, live: boolean): string {
  const total = turnTaskCount(view);
  const tasks = Object.values(view.tasks);
  const failed = tasks.filter((task) => task.status === "error").length;
  const skipped = tasks.filter(
    (task) => task.status === "skipped" || task.status === "cancelled",
  ).length;
  if (view.completed) {
    const duration = secondsLabel(view.completed.durationMs);
    if (view.completed.status === "cancelled") {
      return total > 0
        ? `Stopped after ${total} ${total === 1 ? "task" : "tasks"}`
        : "Stopped";
    }
    if (view.completed.status === "error") return "The work stopped";
    const base = duration
      ? total > 0
        ? `Worked for ${duration} · ${total} ${total === 1 ? "task" : "tasks"}`
        : `Worked for ${duration}`
      : total > 0
        ? `Worked through ${total} ${total === 1 ? "task" : "tasks"}`
        : "Worked through it";
    const problems = failed + skipped;
    if (problems === 0) return base;
    if (failed > 0 && skipped === 0) {
      return `${base} · ${failed} failed`;
    }
    if (failed === 0 && skipped > 0) {
      return `${base} · ${skipped} unfinished`;
    }
    return `${base} · ${failed} failed · ${skipped} unfinished`;
  }
  if (view.phase === "planning") return "Planning the work";
  if (!live) return "Stopped before finishing";
  const current = activeTask(view);
  if (current) {
    if (total <= 1) return `Working on it · ${current.title}`;
    return `Working on task ${current.index} of ${total} · ${current.title}`;
  }
  return "Working on it";
}

export function directReasoningLabel(durationMs?: number): string {
  const duration = secondsLabel(durationMs);
  return duration ? `Thought for ${duration}` : "Thought for a moment";
}

export function taskStatusLabel(status: TaskStatus): string {
  if (status === "running") return "Working";
  if (status === "done") return "Done";
  if (status === "error") return "Failed";
  if (status === "skipped") return "Skipped";
  if (status === "cancelled") return "Stopped";
  if (status === "awaiting_confirmation") return "Waiting for approval";
  if (status === "awaiting_input") return "Waiting for details";
  return "Queued";
}

export function phaseLabel(phase: TurnPhase): string {
  if (phase === "planning") return "Planning the work";
  if (phase === "working") return "Working on it";
  if (phase === "answering") return "Answering";
  if (phase === "awaiting_confirmation") return "Waiting for approval";
  if (phase === "awaiting_input") return "Waiting for details";
  if (phase === "done") return "Done";
  return "Stopped";
}
