import type {
  ArtifactWire,
  Evidence,
  Lane,
  PendingAction,
  PendingInput,
  PlannedTaskWire,
  RockoV16Event,
  StepDisplay,
  StepKind,
  StepStatus,
  TaskStatus,
  TurnPhase,
  TurnUsageWire,
  TaskCountsWire,
  ReasoningPhase,
} from "@shared/rocko-v16/events";

export interface StepView {
  id: string;
  taskId: string;
  kind: StepKind;
  display: StepDisplay;
  status: StepStatus;
  evidence: Evidence[];
  error?: string;
  startedAt?: number;
  durationMs?: number;
}

export interface ReasoningView {
  id: string;
  phase: ReasoningPhase;
  taskId?: string;
  afterStepId?: string;
  text: string;
  active: boolean;
  startedAt?: number;
  durationMs?: number;
}

export interface TaskView {
  id: string;
  index: number;
  title: string;
  subtitle?: string;
  status: TaskStatus;
  startedAt?: number;
  durationMs?: number;
  steps: StepView[];
  evidence: Evidence[];
  error?: string;
  reasoning: ReasoningView[];
}

export interface CommentaryView {
  id: string;
  taskId?: string;
  text: string;
  streaming: boolean;
  createdAt: number;
}

export type WorkItem =
  | { kind: "task"; id: string }
  | { kind: "commentary"; id: string };

export interface ConnectorView {
  toolkit: string;
  name: string;
  reason: string;
  url?: string;
}

export interface TurnV16View {
  turnId: string;
  phase: TurnPhase;
  model: string;
  fallbackModel?: string;
  lane: Lane;
  plannedTasks: PlannedTaskWire[];
  work: WorkItem[];
  tasks: Record<string, TaskView>;
  commentary: Record<string, CommentaryView>;
  turnReasoning: ReasoningView[];
  answer: {
    text: string;
    streaming: boolean;
    citations: { title: string; url: string }[];
    verification?: "verified" | "partial" | "unverified";
  };
  confirmation?: PendingAction;
  input?: PendingInput;
  artifacts: ArtifactWire[];
  connectors: ConnectorView[];
  notices: { level: "info" | "warning" | "error"; text: string; code?: string }[];
  usage?: TurnUsageWire;
  completed?: {
    status: "done" | "cancelled" | "error";
    tasks?: TaskCountsWire;
    durationMs: number;
  };
  error?: { code: string; message: string; recoverable: boolean };
}

export function createTurnView(): TurnV16View {
  return {
    turnId: "",
    phase: "planning",
    model: "",
    lane: "direct",
    plannedTasks: [],
    work: [],
    tasks: {},
    commentary: {},
    turnReasoning: [],
    answer: { text: "", streaming: false, citations: [] },
    artifacts: [],
    connectors: [],
    notices: [],
  };
}

function upsertTask(view: TurnV16View, task: TaskView): TurnV16View {
  const existing = view.tasks[task.id];
  const nextTask: TaskView = existing
    ? {
        ...existing,
        ...task,
        steps: task.steps.length > 0 ? task.steps : existing.steps,
        reasoning: existing.reasoning,
        evidence: task.evidence.length > 0 ? task.evidence : existing.evidence,
      }
    : task;
  const work = existing
    ? view.work
    : [...view.work, { kind: "task" as const, id: task.id }];
  return {
    ...view,
    tasks: { ...view.tasks, [task.id]: nextTask },
    work,
  };
}

function updateTask(
  view: TurnV16View,
  id: string,
  patch: Partial<TaskView>,
): TurnV16View {
  const task = view.tasks[id];
  if (!task) return view;
  return {
    ...view,
    tasks: { ...view.tasks, [id]: { ...task, ...patch } },
  };
}

function updateStep(
  view: TurnV16View,
  taskId: string,
  stepId: string,
  patch: Partial<StepView>,
): TurnV16View {
  const task = view.tasks[taskId];
  if (!task) return view;
  const steps = task.steps.map((step) =>
    step.id === stepId ? { ...step, ...patch } : step,
  );
  return {
    ...view,
    tasks: { ...view.tasks, [taskId]: { ...task, steps } },
  };
}

function addReasoning(
  view: TurnV16View,
  reasoning: ReasoningView,
): TurnV16View {
  if (reasoning.taskId && view.tasks[reasoning.taskId]) {
    const task = view.tasks[reasoning.taskId] as TaskView;
    const exists = task.reasoning.some((entry) => entry.id === reasoning.id);
    const list = exists
      ? task.reasoning.map((entry) =>
          entry.id === reasoning.id ? { ...entry, ...reasoning } : entry,
        )
      : [...task.reasoning, reasoning];
    return {
      ...view,
      tasks: { ...view.tasks, [task.id]: { ...task, reasoning: list } },
    };
  }
  const exists = view.turnReasoning.some((entry) => entry.id === reasoning.id);
  return {
    ...view,
    turnReasoning: exists
      ? view.turnReasoning.map((entry) =>
          entry.id === reasoning.id ? { ...entry, ...reasoning } : entry,
        )
      : [...view.turnReasoning, reasoning],
  };
}

export function applyV16Event(
  current: TurnV16View,
  event: RockoV16Event,
): TurnV16View {
  let view = current;
  switch (event.type) {
    case "turn.started":
      return {
        ...view,
        turnId: event.turnId,
        model: event.model,
        ...(event.fallbackModel ? { fallbackModel: event.fallbackModel } : {}),
        lane: event.lane,
        phase: event.lane === "direct" ? "answering" : "planning",
      };
    case "phase":
      return { ...view, phase: event.phase };
    case "tasks.planned": {
      const known = new Set(view.plannedTasks.map((task) => task.id));
      return {
        ...view,
        plannedTasks: [
          ...view.plannedTasks,
          ...event.tasks.filter((task) => !known.has(task.id)),
        ],
      };
    }
    case "task.added":
      return {
        ...view,
        plannedTasks: view.plannedTasks.some((task) => task.id === event.task.id)
          ? view.plannedTasks
          : [...view.plannedTasks, event.task],
      };
    case "task.started":
      return {
        ...upsertTask(view, {
        id: event.task.id,
        index: event.task.index,
        title: event.task.title,
        ...(event.task.subtitle ? { subtitle: event.task.subtitle } : {}),
        status: event.task.status,
        ...(event.task.startedAt ? { startedAt: event.task.startedAt } : {}),
        ...(event.task.durationMs !== undefined
          ? { durationMs: event.task.durationMs }
          : {}),
        steps: event.task.steps.map((step) => ({
          id: step.id,
          taskId: step.taskId,
          kind: step.kind,
          display: step.display,
          status: step.status,
          evidence: step.evidence ?? [],
          ...(step.error ? { error: step.error } : {}),
          ...(step.startedAt ? { startedAt: step.startedAt } : {}),
          ...(step.durationMs !== undefined ? { durationMs: step.durationMs } : {}),
        })),
        evidence: event.task.evidence ?? [],
        ...(event.task.error ? { error: event.task.error } : {}),
        reasoning: view.tasks[event.task.id]?.reasoning ?? [],
        }),
        ...(view.phase === "planning" ? { phase: "working" as const } : {}),
      };
    case "task.updated": {
      const task = view.tasks[event.id];
      if (!task) return view;
      return updateTask(view, event.id, {
        ...(event.display
          ? {
              title: event.display.title,
              ...(event.display.subtitle ? { subtitle: event.display.subtitle } : {}),
            }
          : {}),
        ...(event.status ? { status: event.status } : {}),
      });
    }
    case "task.completed":
      return updateTask(view, event.id, {
        status: event.status,
        durationMs: event.durationMs,
        ...(event.evidence ? { evidence: event.evidence } : {}),
        ...(event.error ? { error: event.error } : {}),
      });
    case "step.started": {
      const task = view.tasks[event.step.taskId];
      if (!task) return view;
      if (task.steps.some((step) => step.id === event.step.id)) {
        return updateStep(view, event.step.taskId, event.step.id, {
          display: event.step.display,
          status: event.step.status,
          evidence: event.step.evidence ?? [],
        });
      }
      return {
        ...view,
        tasks: {
          ...view.tasks,
          [task.id]: {
            ...task,
            steps: [
              ...task.steps,
              {
                id: event.step.id,
                taskId: event.step.taskId,
                kind: event.step.kind,
                display: event.step.display,
                status: event.step.status,
                evidence: event.step.evidence ?? [],
                ...(event.step.error ? { error: event.step.error } : {}),
                ...(event.step.startedAt ? { startedAt: event.step.startedAt } : {}),
                ...(event.step.durationMs !== undefined
                  ? { durationMs: event.step.durationMs }
                  : {}),
              },
            ],
          },
        },
      };
    }
    case "step.updated": {
      const next = updateStep(view, event.taskId, event.id, {
        ...(event.display ? { display: event.display } : {}),
        ...(event.status ? { status: event.status } : {}),
      });
      if (
        event.status === "awaiting_confirmation" ||
        event.status === "awaiting_input"
      ) {
        return updateTask(next, event.taskId, { status: event.status });
      }
      if (event.status === "running") {
        const cleared = {
          ...next,
          input: undefined,
          confirmation:
            next.confirmation?.stepId === event.id
              ? undefined
              : next.confirmation,
        };
        const task = cleared.tasks[event.taskId];
        if (
          task &&
          (task.status === "awaiting_confirmation" || task.status === "awaiting_input")
        ) {
          return updateTask(cleared, event.taskId, { status: "running" });
        }
        return cleared;
      }
      return next;
    }
    case "step.completed":
      return updateStep(view, event.taskId, event.id, {
        status: event.status,
        display: event.display,
        evidence: event.evidence ?? [],
        ...(event.error ? { error: event.error } : {}),
      });
    case "reasoning.started":
      return addReasoning(view, {
        id: event.id,
        phase: event.phase,
        ...(event.taskId ? { taskId: event.taskId } : {}),
        ...(event.afterStepId ? { afterStepId: event.afterStepId } : {}),
        text: "",
        active: true,
        ...(event.startedAt ? { startedAt: event.startedAt } : {}),
      });
    case "reasoning.delta": {
      const task = Object.values(view.tasks).find((entry) =>
        entry.reasoning.some((reasoning) => reasoning.id === event.id),
      );
      if (task) {
        return {
          ...view,
          tasks: {
            ...view.tasks,
            [task.id]: {
              ...task,
              reasoning: task.reasoning.map((entry) =>
                entry.id === event.id
                  ? { ...entry, text: entry.text + event.delta }
                  : entry,
              ),
            },
          },
        };
      }
      return {
        ...view,
        turnReasoning: view.turnReasoning.map((entry) =>
          entry.id === event.id
            ? { ...entry, text: entry.text + event.delta }
            : entry,
        ),
      };
    }
    case "reasoning.completed": {
      const task = Object.values(view.tasks).find((entry) =>
        entry.reasoning.some((reasoning) => reasoning.id === event.id),
      );
      if (task) {
        return {
          ...view,
          tasks: {
            ...view.tasks,
            [task.id]: {
              ...task,
              reasoning: task.reasoning.map((entry) =>
                entry.id === event.id
                  ? { ...entry, active: false, durationMs: event.durationMs }
                  : entry,
              ),
            },
          },
        };
      }
      return {
        ...view,
        turnReasoning: view.turnReasoning.map((entry) =>
          entry.id === event.id
            ? { ...entry, active: false, durationMs: event.durationMs }
            : entry,
        ),
      };
    }
    case "commentary.started":
      return {
        ...view,
        commentary: {
          ...view.commentary,
          [event.id]: {
            id: event.id,
            ...(event.taskId ? { taskId: event.taskId } : {}),
            text: "",
            streaming: true,
            createdAt: event.startedAt,
          },
        },
        work: view.work.some(
          (item) => item.kind === "commentary" && item.id === event.id,
        )
          ? view.work
          : [...view.work, { kind: "commentary", id: event.id }],
      };
    case "commentary.delta": {
      const entry = view.commentary[event.id];
      if (!entry) return view;
      return {
        ...view,
        commentary: {
          ...view.commentary,
          [event.id]: { ...entry, text: entry.text + event.delta },
        },
      };
    }
    case "commentary.completed": {
      const entry = view.commentary[event.id];
      if (!entry) return view;
      return {
        ...view,
        commentary: {
          ...view.commentary,
          [event.id]: { ...entry, text: event.text, streaming: false },
        },
      };
    }
    case "action.confirmation_required":
      return {
        ...(view.tasks[event.action.taskId]
          ? updateTask(view, event.action.taskId, { status: "awaiting_confirmation" })
          : view),
        confirmation: event.action,
      };
    case "action.confirmed":
    case "action.rejected":
      return { ...view, confirmation: undefined };
    case "input.required":
      return {
        ...(view.tasks[event.input.taskId]
          ? updateTask(view, event.input.taskId, { status: "awaiting_input" })
          : view),
        input: event.input,
      };
    case "answer.started":
      return {
        ...view,
        phase: "answering",
        answer: { ...view.answer, streaming: true },
      };
    case "answer.delta":
      return {
        ...view,
        answer: { ...view.answer, text: view.answer.text + event.delta, streaming: true },
      };
    case "answer.completed":
      return {
        ...view,
        answer: {
          text: event.text,
          streaming: false,
          citations: event.citations,
          verification: event.verification,
        },
      };
    case "artifact":
      return {
        ...view,
        artifacts: view.artifacts.some((item) => item.id === event.artifact.id)
          ? view.artifacts.map((item) =>
              item.id === event.artifact.id ? event.artifact : item,
            )
          : [...view.artifacts, event.artifact],
      };
    case "connector.required":
      return {
        ...view,
        connectors: view.connectors.some(
          (item) => item.toolkit === event.connector.toolkit,
        )
          ? view.connectors
          : [...view.connectors, event.connector],
      };
    case "notice":
      return {
        ...view,
        notices: [
          ...view.notices,
          {
            level: event.level,
            text: event.text,
            ...(event.code ? { code: event.code } : {}),
          },
        ],
      };
    case "turn.completed":
      return {
        ...view,
        phase: event.status === "error" ? "error" : "done",
        answer: { ...view.answer, streaming: false },
        usage: event.usage,
        completed: {
          status: event.status,
          ...(event.tasks ? { tasks: event.tasks } : {}),
          durationMs: event.durationMs,
        },
      };
    case "error":
      return {
        ...view,
        phase: "error",
        answer: { ...view.answer, streaming: false },
        error: {
          code: event.code,
          message: event.message,
          recoverable: event.recoverable,
        },
      };
    default:
      return view;
  }
}

export function reduceV16Events(events: RockoV16Event[]): TurnV16View {
  return events.reduce(
    (view, event) => applyV16Event(view, event),
    createTurnView(),
  );
}

export function turnTaskCount(view: TurnV16View): number {
  return Math.max(view.plannedTasks.length, Object.keys(view.tasks).length);
}

export function activeTask(view: TurnV16View): TaskView | null {
  return (
    Object.values(view.tasks)
      .filter(
        (task) =>
          task.status === "running" ||
          task.status === "awaiting_confirmation" ||
          task.status === "awaiting_input",
      )
      .sort((left, right) => left.index - right.index)[0] ?? null
  );
}
