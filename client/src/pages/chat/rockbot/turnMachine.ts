import type {
  ComputerActionKind,
  ComputerControl,
  ComputerSessionStatus,
  PlannedTaskWire,
  RockbotEvent,
  RockbotFileWire,
  TaskCountsWire,
  TaskRunStatus,
  ToolRisk,
  TurnUsageWire,
} from "@shared/rockbot/events";

export interface RockbotThinkingView {
  id: string;
  taskId?: string;
  step: number;
  text: string;
  summary?: string;
  streaming: boolean;
  startedAt?: number;
  durationMs?: number;
}

export interface RockbotToolView {
  callId: string;
  tool: string;
  label?: string;
  args: Record<string, unknown>;
  risk?: ToolRisk;
  parallelGroup?: number;
  status: "preparing" | "running" | "done" | "error";
  output?: string;
  truncated?: boolean;
  savedPath?: string;
  durationMs?: number;
  artifacts?: RockbotFileWire[];
}

export interface RockbotCommentaryView {
  id: string;
  streamId?: string;
  text: string;
  kind: "opening" | "transition" | "aside" | "note" | "closing";
  streaming: boolean;
  fromTask?: string;
  toTask?: string;
  taskId?: string;
}

export type RockbotTaskEntry =
  | { kind: "thinking"; id: string }
  | { kind: "tool"; id: string }
  | { kind: "note"; id: string }
  | { kind: "file"; id: string };

export interface RockbotTaskView {
  id: string;
  index: number;
  title: string;
  status: TaskRunStatus;
  summary?: string;
  error?: string;
  startedAt?: number;
  durationMs?: number;
  entries: RockbotTaskEntry[];
  thinking: Record<string, RockbotThinkingView>;
  tools: Record<string, RockbotToolView>;
  notes: string[];
  files: RockbotFileWire[];
}

export interface RockbotPermissionView {
  id: string;
  callId: string;
  tool: string;
  args: Record<string, unknown>;
  reason: string;
  risk: ToolRisk;
  taskId?: string;
}

export interface RockbotInputView {
  id: string;
  callId: string;
  question: string;
  options: string[];
  taskId?: string;
}

export interface RockbotConnectorView {
  toolkit: string;
  name: string;
  reason: string;
  url?: string;
}

export interface RockbotComputerStepView {
  step: number;
  action: ComputerActionKind;
  summary: string;
  ok?: boolean;
  pageTitle?: string;
  pageUrl?: string;
}

export interface RockbotComputerCursorView {
  x: number;
  y: number;
  width: number;
  height: number;
  action?: string;
}

export interface RockbotComputerView {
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
  steps: RockbotComputerStepView[];
  cursor?: RockbotComputerCursorView;
  lastStepAt?: number;
}

export interface RockbotHandoffView {
  target: "code";
  appName: string;
  href: string;
  brief: string;
  chatId?: string;
  summary?: string;
}

export type RockbotTimelineItem =
  | { kind: "commentary"; id: string }
  | { kind: "task"; id: string };

export interface RockbotTurnView {
  turnId: string;
  model: string;
  fallbackModel?: string;
  title?: string;
  needsTools: boolean;
  replanned: boolean;
  taskOrder: string[];
  tasks: Record<string, RockbotTaskView>;
  commentary: Record<string, RockbotCommentaryView>;
  timeline: RockbotTimelineItem[];
  files: RockbotFileWire[];
  connectors: RockbotConnectorView[];
  computer?: RockbotComputerView;
  handoff?: RockbotHandoffView;
  permission?: RockbotPermissionView;
  inputRequest?: RockbotInputView;
  answer: {
    text: string;
    streaming: boolean;
    citations: { title: string; url: string }[];
    verification?: "verified" | "partial" | "unverified";
  };
  usage?: TurnUsageWire;
  completed?: {
    status: "done" | "cancelled" | "error";
    durationMs: number;
    tasks?: TaskCountsWire;
  };
  error?: { kind: string; message: string; recoverable: boolean; code?: string };
}

export function createRockbotView(): RockbotTurnView {
  return {
    turnId: "",
    model: "",
    needsTools: false,
    replanned: false,
    taskOrder: [],
    tasks: {},
    commentary: {},
    timeline: [],
    files: [],
    connectors: [],
    computer: undefined,
    handoff: undefined,
    answer: { text: "", streaming: false, citations: [] },
  };
}

function addTask(view: RockbotTurnView, planned: PlannedTaskWire): RockbotTurnView {
  const existing = view.tasks[planned.id];
  const index = view.taskOrder.indexOf(planned.id);
  const task: RockbotTaskView =
    existing ??
    {
      id: planned.id,
      index: index >= 0 ? index + 1 : view.taskOrder.length + 1,
      title: planned.title,
      status: "pending",
      entries: [],
      thinking: {},
      tools: {},
      notes: [],
      files: [],
    };
  return {
    ...view,
    tasks: {
      ...view.tasks,
      [planned.id]: {
        ...task,
        title: planned.title,
        index: index >= 0 ? index + 1 : task.index,
      },
    },
    taskOrder: index >= 0 ? view.taskOrder : [...view.taskOrder, planned.id],
    timeline: index >= 0
      ? view.timeline
      : [...view.timeline, { kind: "task" as const, id: planned.id }],
  };
}

function ensureTask(view: RockbotTurnView, id: string, index: number, title: string): RockbotTurnView {
  if (view.tasks[id]) return view;
  return addTask(view, {
    id,
    title,
    depends_on: [],
    tools_hint: [],
  });
}

function updateTask(
  view: RockbotTurnView,
  id: string,
  patch: Partial<RockbotTaskView>,
): RockbotTurnView {
  const task = view.tasks[id];
  if (!task) return view;
  return { ...view, tasks: { ...view.tasks, [id]: { ...task, ...patch } } };
}

function currentTaskId(view: RockbotTurnView): string | undefined {
  return view.taskOrder
    .map((id) => view.tasks[id])
    .find((task) => task?.status === "running")?.id;
}

function appendEntry(
  task: RockbotTaskView,
  entry: RockbotTaskEntry,
): RockbotTaskView {
  if (task.entries.some((item) => item.kind === entry.kind && item.id === entry.id)) {
    return task;
  }
  return { ...task, entries: [...task.entries, entry] };
}

function placeCommentary(
  view: RockbotTurnView,
  commentary: RockbotCommentaryView,
): RockbotTurnView {
  const existing = Object.values(view.commentary).find(
    (entry) => entry.streamId && entry.streamId === commentary.streamId,
  );
  const id = existing?.id ?? commentary.id;
  const value: RockbotCommentaryView = {
    ...(existing ?? {}),
    ...commentary,
    id,
  };
  const commentaryMap = { ...view.commentary, [id]: value };
  if (value.kind === "note" && value.taskId) {
    const task = view.tasks[value.taskId];
    if (task) {
      return {
        ...view,
        commentary: commentaryMap,
        tasks: {
          ...view.tasks,
          [value.taskId]: {
            ...appendEntry(task, { kind: "note", id }),
            notes: task.notes.includes(id) ? task.notes : [...task.notes, id],
          },
        },
      };
    }
  }
  const inTimeline = view.timeline.some(
    (item) => item.kind === "commentary" && item.id === id,
  );
  if (inTimeline) {
    return { ...view, commentary: commentaryMap };
  }
  const timeline = [...view.timeline];
  if (value.kind === "opening") {
    const at = timeline.findIndex((item) => item.kind === "task");
    timeline.splice(at >= 0 ? at : 0, 0, { kind: "commentary", id });
  } else if (
    (value.kind === "transition" || value.kind === "aside") &&
    value.toTask
  ) {
    const at = timeline.findIndex(
      (item) => item.kind === "task" && item.id === value.toTask,
    );
    timeline.splice(at >= 0 ? at : timeline.length, 0, {
      kind: "commentary",
      id,
    });
  } else {
    timeline.push({ kind: "commentary", id });
  }
  return { ...view, commentary: commentaryMap, timeline };
}

export function applyRockbotEvent(
  view: RockbotTurnView,
  event: RockbotEvent,
): RockbotTurnView {
  switch (event.type) {
    case "turn_start":
      return {
        ...view,
        turnId: event.turnId,
        model: event.data.model,
        ...(event.data.fallbackModel ? { fallbackModel: event.data.fallbackModel } : {}),
        ...(event.data.title ? { title: event.data.title } : {}),
      };
    case "plan": {
      const replaced = new Set(event.data.replaces ?? []);
      let next = view;
      if (replaced.size > 0) {
        next = {
          ...next,
          tasks: Object.fromEntries(
            Object.entries(next.tasks).filter(([id]) => !replaced.has(id)),
          ),
          taskOrder: next.taskOrder.filter((id) => !replaced.has(id)),
          timeline: next.timeline.filter(
            (item) => item.kind !== "task" || !replaced.has(item.id),
          ),
        };
      }
      for (const task of event.data.tasks) {
        if (!replaced.has(task.id)) next = addTask(next, task);
      }
      return {
        ...next,
        needsTools: event.data.needs_tools,
        replanned: next.replanned || event.data.replanned === true,
      };
    }
    case "task_status": {
      const { taskId, index, title, status } = event.data;
      let next = ensureTask(view, taskId, index, title);
      const task = next.tasks[taskId];
      if (!task) return view;
      next = updateTask(next, taskId, {
        index,
        title,
        status,
        ...(event.data.summary ? { summary: event.data.summary } : {}),
        ...(event.data.error ? { error: event.data.error } : {}),
        ...(event.data.durationMs !== undefined ? { durationMs: event.data.durationMs } : {}),
        ...(status === "running" && !task.startedAt ? { startedAt: event.ts } : {}),
      });
      return next;
    }
    case "commentary": {
      return placeCommentary(view, {
        id: event.id,
        ...(event.data.streamId ? { streamId: event.data.streamId } : {}),
        text: event.data.text,
        kind: event.data.kind,
        streaming: event.data.streaming === true,
        ...(event.data.from_task ? { fromTask: event.data.from_task } : {}),
        ...(event.data.to_task ? { toTask: event.data.to_task } : {}),
        ...(event.taskId ? { taskId: event.taskId } : {}),
      });
    }
    case "commentary_delta": {
      const entry = Object.values(view.commentary).find(
        (item) => item.streamId === event.data.streamId,
      );
      if (!entry) return view;
      return {
        ...view,
        commentary: {
          ...view.commentary,
          [entry.id]: { ...entry, text: entry.text + event.data.delta, streaming: true },
        },
      };
    }
    case "thinking": {
      const taskId = event.data.taskId ?? event.taskId ?? currentTaskId(view);
      if (!taskId) return view;
      let next = ensureTask(view, taskId, view.taskOrder.indexOf(taskId) + 1, "Task");
      const task = next.tasks[taskId];
      if (!task) return view;
      const existing = task.thinking[event.data.id];
      const streaming = event.data.streaming === true;
      const thinking: RockbotThinkingView = {
        id: event.data.id,
        taskId,
        step: event.data.step,
        text: event.data.text,
        ...(event.data.summary ? { summary: event.data.summary } : {}),
        streaming,
        startedAt: existing?.startedAt ?? event.ts,
        ...(!streaming ? { durationMs: event.ts - (existing?.startedAt ?? event.ts) } : {}),
      };
      next = updateTask(next, taskId, {
        thinking: { ...task.thinking, [thinking.id]: thinking },
        entries: existing
          ? task.entries
          : [...task.entries, { kind: "thinking", id: thinking.id }],
      });
      return next;
    }
    case "thinking_delta": {
      const taskId = event.data.taskId ?? event.taskId ?? currentTaskId(view);
      if (!taskId) return view;
      const task = view.tasks[taskId];
      if (!task) return view;
      const existing = task.thinking[event.data.id];
      const thinking = existing
        ? { ...existing, text: existing.text + event.data.delta }
        : {
            id: event.data.id,
            taskId,
            step: event.data.step,
            text: event.data.delta,
            streaming: true,
            startedAt: event.ts,
          };
      return updateTask(view, taskId, {
        thinking: { ...task.thinking, [thinking.id]: thinking },
        entries: existing ? task.entries : [...task.entries, { kind: "thinking", id: thinking.id }],
      });
    }
    case "tool_preview": {
      const taskId = event.data.taskId ?? event.taskId ?? currentTaskId(view);
      if (!taskId) return view;
      let next = ensureTask(view, taskId, view.taskOrder.indexOf(taskId) + 1, "Task");
      const task = next.tasks[taskId];
      if (!task) return view;
      const tool: RockbotToolView = {
        callId: event.data.callId,
        tool: event.data.tool,
        ...(event.data.label ? { label: event.data.label } : {}),
        args: {},
        ...(event.data.risk ? { risk: event.data.risk } : {}),
        status: "preparing",
      };
      next = updateTask(next, taskId, {
        tools: { ...task.tools, [tool.callId]: tool },
        entries: task.entries.some(
          (entry) => entry.kind === "tool" && entry.id === tool.callId,
        )
          ? task.entries
          : [...task.entries, { kind: "tool", id: tool.callId }],
      });
      return next;
    }
    case "tool_preview_end": {
      const taskId =
        view.taskOrder.find((id) =>
          Boolean(view.tasks[id]?.tools[event.data.callId]),
        ) ?? currentTaskId(view);
      if (!taskId) return view;
      const task = view.tasks[taskId];
      if (!task) return view;
      const tool = task.tools[event.data.callId];
      if (!tool || tool.status !== "preparing") return view;
      const tools = { ...task.tools };
      delete tools[event.data.callId];
      return updateTask(view, taskId, {
        tools,
        entries: task.entries.filter(
          (entry) => !(entry.kind === "tool" && entry.id === event.data.callId),
        ),
      });
    }
    case "tool_call": {
      const taskId = event.data.taskId ?? event.taskId ?? currentTaskId(view);
      if (!taskId) return view;
      let next = ensureTask(view, taskId, view.taskOrder.indexOf(taskId) + 1, "Task");
      const task = next.tasks[taskId];
      if (!task) return view;
      const tool: RockbotToolView = {
        callId: event.data.callId,
        tool: event.data.tool,
        ...(event.data.label ? { label: event.data.label } : {}),
        args: event.data.args,
        ...(event.data.risk ? { risk: event.data.risk } : {}),
        ...(event.data.parallelGroup !== undefined
          ? { parallelGroup: event.data.parallelGroup }
          : {}),
        status: "running",
      };
      next = updateTask(next, taskId, {
        tools: { ...task.tools, [tool.callId]: tool },
        entries: task.entries.some(
          (entry) => entry.kind === "tool" && entry.id === tool.callId,
        )
          ? task.entries
          : [...task.entries, { kind: "tool", id: tool.callId }],
      });
      return next;
    }
    case "tool_result": {
      const taskId = event.data.taskId ?? event.taskId ?? currentTaskId(view);
      if (!taskId) return view;
      const task = view.tasks[taskId];
      if (!task) return view;
      const tool = task.tools[event.data.callId];
      if (!tool) return view;
      return updateTask(view, taskId, {
        tools: {
          ...task.tools,
          [event.data.callId]: {
            ...tool,
            status: event.data.ok ? "done" : "error",
            output: event.data.output,
            truncated: event.data.truncated,
            ...(event.data.savedPath ? { savedPath: event.data.savedPath } : {}),
            durationMs: event.data.durationMs,
            ...(event.data.artifacts ? { artifacts: event.data.artifacts } : {}),
          },
        },
      });
    }
    case "file": {
      const file: RockbotFileWire = {
        path: event.data.path,
        display_name: event.data.display_name,
        mime: event.data.mime,
        size: event.data.size,
        ...(event.data.url ? { url: event.data.url } : {}),
      };
      const taskId = event.data.taskId ?? event.taskId ?? currentTaskId(view);
      let next = view;
      if (taskId && next.tasks[taskId]) {
        const task = next.tasks[taskId];
        next = updateTask(next, taskId, {
          files: [...task.files, file],
          entries: [...task.entries, { kind: "file", id: `${file.path}:${file.display_name}` }],
        });
      }
      return {
        ...next,
        files: next.files.some((entry) => entry.path === file.path)
          ? next.files
          : [...next.files, file],
      };
    }
    case "permission_request":
      return {
        ...view,
        permission: {
          id: event.data.id,
          callId: event.data.callId,
          tool: event.data.tool,
          args: event.data.args,
          reason: event.data.reason,
          risk: event.data.risk,
          ...(event.data.taskId ? { taskId: event.data.taskId } : {}),
        },
      };
    case "permission_decision":
      return view.permission?.id === event.data.id
        ? { ...view, permission: undefined }
        : view;
    case "user_input_request":
      return {
        ...view,
        inputRequest: {
          id: event.data.id,
          callId: event.data.callId,
          question: event.data.question,
          options: event.data.options,
          ...(event.data.taskId ? { taskId: event.data.taskId } : {}),
        },
      };
    case "user_input_response":
      return view.inputRequest?.id === event.data.id
        ? { ...view, inputRequest: undefined }
        : view;
    case "computer_session": {
      const startedAt = event.data.startedAt ?? event.ts;
      const existing =
        view.computer?.sessionId === event.data.sessionId
          ? view.computer
          : undefined;
      const computer: RockbotComputerView = {
        sessionId: event.data.sessionId,
        chatId: event.data.chatId,
        status: event.data.status,
        startedAt: existing?.startedAt ?? startedAt,
        ...(event.data.expiresAt ?? existing?.expiresAt
          ? { expiresAt: event.data.expiresAt ?? existing?.expiresAt }
          : {}),
        ...(event.data.pageTitle ?? existing?.pageTitle
          ? { pageTitle: event.data.pageTitle ?? existing?.pageTitle }
          : {}),
        ...(event.data.pageUrl ?? existing?.pageUrl
          ? { pageUrl: event.data.pageUrl ?? existing?.pageUrl }
          : {}),
        ...(event.data.summary ?? existing?.summary
          ? { summary: event.data.summary ?? existing?.summary }
          : {}),
        ...(event.data.message ?? existing?.message
          ? { message: event.data.message ?? existing?.message }
          : {}),
        control: event.data.control ?? existing?.control,
        steps: existing?.steps ?? [],
        ...(existing?.cursor ? { cursor: existing.cursor } : {}),
        ...(existing?.lastStepAt ? { lastStepAt: existing.lastStepAt } : {}),
      };
      return { ...view, computer };
    }
    case "computer_cursor": {
      const existing =
        view.computer?.sessionId === event.data.sessionId
          ? view.computer
          : undefined;
      if (!existing) return view;
      return {
        ...view,
        computer: {
          ...existing,
          cursor: {
            x: event.data.x,
            y: event.data.y,
            width: event.data.width,
            height: event.data.height,
            ...(event.data.action ? { action: event.data.action } : {}),
          },
        },
      };
    }
    case "computer_step": {
      const existing =
        view.computer?.sessionId === event.data.sessionId
          ? view.computer
          : undefined;
      if (!existing) return view;
      const step: RockbotComputerStepView = {
        step: event.data.step,
        action: event.data.action,
        summary: event.data.summary,
        ...(event.data.ok !== undefined ? { ok: event.data.ok } : {}),
        ...(event.data.pageTitle ? { pageTitle: event.data.pageTitle } : {}),
        ...(event.data.pageUrl ? { pageUrl: event.data.pageUrl } : {}),
      };
      return {
        ...view,
        computer: {
          ...existing,
          ...(event.data.pageTitle ? { pageTitle: event.data.pageTitle } : {}),
          ...(event.data.pageUrl ? { pageUrl: event.data.pageUrl } : {}),
          steps: [...existing.steps, step].slice(-24),
          lastStepAt: event.ts,
        },
      };
    }
    case "connector_required":
      return {
        ...view,
        connectors: view.connectors.some(
          (connector) => connector.toolkit === event.data.toolkit,
        )
          ? view.connectors
          : [...view.connectors, event.data],
      };
    case "handoff":
      return {
        ...view,
        handoff: {
          target: event.data.target,
          appName: event.data.appName,
          href: event.data.href,
          brief: event.data.brief,
          ...(event.data.chatId ? { chatId: event.data.chatId } : {}),
          ...(event.data.summary ? { summary: event.data.summary } : {}),
        },
      };
    case "error":
      return {
        ...view,
        error: {
          kind: event.data.kind,
          message: event.data.message,
          recoverable: event.data.recoverable,
          ...(event.data.code ? { code: event.data.code } : {}),
        },
      };
    case "final_delta":
      return {
        ...view,
        answer: {
          ...view.answer,
          text: view.answer.text + event.data.delta,
          streaming: true,
        },
      };
    case "final":
      return {
        ...view,
        answer: {
          text: event.data.text,
          streaming: false,
          citations: event.data.citations ?? [],
          ...(event.data.verification ? { verification: event.data.verification } : {}),
        },
      };
    case "turn_end": {
      let next = view;
      if (event.data.status !== "done") {
        for (const id of view.taskOrder) {
          const task = view.tasks[id];
          if (!task) continue;
          if (
            task.status === "running" ||
            task.status === "pending"
          ) {
            next = updateTask(next, id, {
              status: event.data.status === "cancelled" ? "skipped" : "failed",
            });
          }
        }
      }
      return {
        ...next,
        answer: { ...next.answer, streaming: false },
        usage: event.data.usage,
        completed: {
          status: event.data.status,
          durationMs: event.data.durationMs,
          ...(event.data.tasks ? { tasks: event.data.tasks } : {}),
        },
      };
    }
    default:
      return view;
  }
}

function isWeakFinal(value: string): boolean {
  const clean = value.replace(/\s+/g, " ").trim();
  if (!clean) return true;
  if (clean.length > 420) return false;
  return /^(?:i'll|i will|i’ll|let me|i'm going to|i am going to|next,? i|first,? i)\b/i.test(
    clean,
  );
}

function repairWeakFinal(view: RockbotTurnView): RockbotTurnView {
  const finalText = view.answer.text.trim();
  if (!finalText) return view;
  const notes = Object.values(view.commentary).filter(
    (entry) => entry.kind === "note" && entry.text.trim(),
  );
  if (notes.length === 0) return view;
  const duplicated = notes.some((entry) => entry.text.trim() === finalText);
  if (!duplicated && !isWeakFinal(finalText)) return view;
  const last = notes[notes.length - 1];
  const replacement = last?.text.trim();
  if (
    !replacement ||
    replacement === finalText ||
    (!duplicated && replacement.length < finalText.length + 40)
  ) {
    return view;
  }
  return {
    ...view,
    answer: { ...view.answer, text: replacement },
  };
}

export function reduceRockbotEvents(events: RockbotEvent[]): RockbotTurnView {
  return repairWeakFinal(
    events.reduce(applyRockbotEvent, createRockbotView()),
  );
}

export function activeRockbotTask(view: RockbotTurnView): RockbotTaskView | null {
  return (
    view.taskOrder
      .map((id) => view.tasks[id])
      .find((task) => task?.status === "running") ?? null
  );
}

export function rockbotTaskCount(view: RockbotTurnView): number {
  return view.taskOrder.length;
}
