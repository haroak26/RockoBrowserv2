import { randomUUID } from "node:crypto";
import type {
  PlannedTaskWire,
  RockbotFileWire,
  RockbotHistoryMessage,
  TaskCountsWire,
} from "../../shared/rockbot/events";
import type { RockbotConfig } from "../config";
import { EventBus, TurnEmitter, type LiveCommentary } from "../events/bus";
import type { EventStore } from "../events/store";
import type { ModelClient } from "../models/client";
import type { Router } from "./router";
import { Router as RouterClass } from "./router";
import { cleanOutcomeLine } from "./outcome";
import {
  taskHintsAreReadOnly,
  Worker,
  type WorkerTaskResult,
} from "./worker";
import { verifyTurn, type VerificationResult } from "./verifier";
import type { ToolRegistry } from "../tools/registry";
import type { ConnectorRegistry } from "../connectors/registry";
import type { PermissionGate } from "../permissions/gate";
import type { Sandbox } from "../sandbox/types";
import type { FileState, ToolContext, WebProvider } from "../tools/base";
import {
  addUsage,
  emptyUsage,
  type HarnessUsage,
  type LoopCheckInput,
  type LoopDecision,
  type Plan,
  type TaskOutcome,
} from "./planner_types";
import {
  contextBlock as buildContextBlock,
  directPrompt,
  finalPrompt,
  type PromptContext,
} from "../prompts/index";

export interface TurnDeps {
  config: RockbotConfig;
  store: EventStore;
  sessionId: string;
  routerClient: ModelClient;
  fastRouterClient?: ModelClient | null;
  workerClient: ModelClient;
  fallbackClient?: ModelClient | null;
  verifierClient: ModelClient;
  registry: ToolRegistry;
  connectors: ConnectorRegistry;
  permissions: PermissionGate;
  sandbox: Sandbox;
  files: FileState;
  web?: WebProvider;
  signal: AbortSignal;
  context: PromptContext;
  history: RockbotHistoryMessage[];
  turnSummaries: string[];
  latest: string;
  /** Local lane signal for the router when the turn clearly needs tools. */
  routingHint?: string;
  loopDecision?: (input: LoopCheckInput) => Promise<LoopDecision>;
  /** Return user-facing files created during this turn that were not sent explicitly. */
  autoDeliver?: () => Promise<RockbotFileWire[]>;
  askUser: ToolContext["askUser"];
  /** Resolves after image notes and attachment context are ready. */
  imageReady?: () => Promise<void>;
  /** Resolves after skills and attachments are ready for tasks. */
  executionReady?: () => Promise<void>;
  /** Resolves after connector/MCP discovery; awaited only for app-tool tasks. */
  connectorsReady?: () => Promise<void>;
  /** Create the turn marker on demand; omitted when no sandbox is needed. */
  ensureTurnMarker?: () => Promise<boolean>;
  /** True once the marker was created by eager setup or an earlier hook. */
  sandboxMarkerReady?: () => boolean;
  onEvent?: (event: import("../../shared/rockbot/events").RockbotEvent) => void | Promise<void>;
  turnId?: string;
  bus?: EventBus;
  turnStarted?: boolean;
  turnStartedAt?: number;
  debugLog?: (line: string) => void;
}

export interface TurnResult {
  turnId: string;
  status: "done" | "cancelled" | "error";
  answer: string;
  usage: HarnessUsage;
  tasks: TaskCountsWire;
  artifacts: RockbotFileWire[];
}

function taskCounts(tasks: TaskOutcome[]): TaskCountsWire {
  return {
    total: tasks.length,
    done: tasks.filter((task) => task.status === "done").length,
    failed: tasks.filter((task) => task.status === "failed").length,
    skipped: tasks.filter((task) => task.status === "skipped").length,
  };
}

function notesFromResult(result: WorkerTaskResult): string {
  return result.summary ? cleanOutcomeLine(result.summary) : result.error || "";
}

function isFutureNarration(value: string): boolean {
  const clean = value.replace(/\s+/g, " ").trim();
  if (!clean || clean.length > 180) return false;
  return /^(?:i'll|i will|i’ll|let me|i'm going to|i am going to|next,? i|first,? i)\b/i.test(
    clean,
  );
}

function synthesizeAnswer(
  tasks: TaskOutcome[],
  artifacts: RockbotFileWire[],
  evidence: string[],
): string {
  const done = tasks.filter((task) => task.status === "done" && task.summary);
  const failed = tasks.filter((task) => task.status === "failed");
  const parts: string[] = [];
  if (done.length > 0) {
    parts.push(
      done
        .slice(0, 4)
        .map((task) => cleanOutcomeLine(task.summary as string))
        .join(" "),
    );
  }
  if (artifacts.length > 0) {
    parts.push(
      `Files: ${artifacts
        .slice(0, 8)
        .map((file) => file.display_name)
        .join(", ")}.`,
    );
  }
  if (failed.length > 0) {
    parts.push(
      `I could not finish: ${failed
        .slice(0, 3)
        .map((task) => `${task.title} — ${task.error ?? "unknown error"}`)
        .join("; ")}.`,
    );
  }
  if (parts.length === 0 && evidence.length > 0) {
    parts.push(evidence[evidence.length - 1] as string);
  }
  return parts.join("\n\n").trim() ||
    "I could not finish this request. Tell me what to try next and I will continue.";
}


function lowerTitle(value: string): string {
  const clean = value.replace(/[.!?]+$/, "").trim();
  if (!clean) return "the next step";
  return `${clean.charAt(0).toLowerCase()}${clean.slice(1)}`;
}

function defaultOpening(tasks: PlannedTaskWire[]): string {
  const first = tasks[0];
  if (!first) return "I'll work through this now.";
  const second = tasks[1];
  if (
    second &&
    first.depends_on.length === 0 &&
    second.depends_on.length === 0
  ) {
    return `I'll work on ${first.title} and ${second.title} at the same time.`;
  }
  return `I'll start with ${first.title}.`;
}

function transitionText(previous: TaskOutcome | undefined, task: PlannedTaskWire): string {
  if (previous?.status === "failed") {
    const reason = previous.error ? cleanOutcomeLine(previous.error, 180) : "";
    if (reason && /step budget|time budget/i.test(reason)) {
      return `The last pass ran out of room before it finished. I'll continue with ${lowerTitle(task.title)}.`;
    }
    return reason
      ? `That did not work: ${reason.replace(/[.!?…]+$/, "")}. I'll ${lowerTitle(task.title)} instead.`
      : `That approach did not work. I'll ${lowerTitle(task.title)} instead.`;
  }
  const outcome = previous?.summary ? cleanOutcomeLine(previous.summary) : "";
  if (outcome) {
    return `${outcome.replace(/[.!?…]+$/, "")}. Next, I'll ${lowerTitle(task.title)}.`;
  }
  return `Next, I'll ${lowerTitle(task.title)}.`;
}

function asideText(task: PlannedTaskWire): string {
  return `Meanwhile, I'll ${lowerTitle(task.title)}.`;
}

const WRITE_ACTION =
  /\b(?:send|email|reply|forward|notify|create|add|update|edit|delete|remove|write|run|post|share|invite|schedule|book|pay|upload|move|rename|cancel|archive|complete|set)\b/i;

const SANDBOX_WRITE_HINTS = new Set([
  "bash",
  "write",
  "append",
  "edit",
  "send_file",
]);

interface RunningTask {
  task: PlannedTaskWire;
  index: number;
  startedAt: number;
  parallelSafe: boolean;
  promise: Promise<{
    task: PlannedTaskWire;
    index: number;
    startedAt: number;
    result: WorkerTaskResult;
  }>;
}

export async function runTurn(deps: TurnDeps): Promise<TurnResult> {
  const turnId = deps.turnId ?? `turn_${randomUUID()}`;
  const bus = deps.bus ?? new EventBus(deps.sessionId, deps.store);
  if (deps.onEvent) bus.subscribe(deps.onEvent);
  const emitter = new TurnEmitter(bus, turnId);
  const startedAt = deps.turnStartedAt ?? Date.now();
  let usage = emptyUsage();
  let answer = "";
  let artifacts: RockbotFileWire[] = [];
  const outcomes: TaskOutcome[] = [];
  const toolResults: string[] = [];
  let status: "done" | "cancelled" | "error" = "done";
  let closingIssues: string[] = [];

  const onUsage = (value: Record<string, number> | null | undefined, model: string) => {
    usage = addUsage(usage, value, model);
  };

  const emitError = async (
    kind: string,
    message: string,
    recoverable: boolean,
  ) => {
    await emitter.emit({ type: "error", data: { kind, message, recoverable } });
  };

  const finish = async (finishReason?: string) => {
    await emitter.emit({
      type: "turn_end",
      data: {
        status,
        durationMs: Math.max(0, Date.now() - startedAt),
        usage,
        tasks: taskCounts(outcomes),
        ...(finishReason ? { finishReason } : {}),
      },
    });
  };

  if (!deps.turnStarted) {
    await emitter.emit({
      type: "turn_start",
      data: {
        model: deps.workerClient.model,
        ...(deps.fallbackClient ? { fallbackModel: deps.fallbackClient.model } : {}),
        ...(deps.context.userName ? { userName: deps.context.userName } : {}),
        startedAt,
        ...(deps.latest ? { title: deps.latest.slice(0, 80) } : {}),
      },
    });
  }

  const router = new RouterClass({
    client: deps.routerClient,
    ...(deps.fastRouterClient ? { fastClient: deps.fastRouterClient } : {}),
    config: deps.config,
    tools: deps.registry,
    signal: deps.signal,
    onUsage: (value) => onUsage(value, deps.routerClient.model),
  });

  const worker = new Worker({
    config: deps.config,
    client: deps.workerClient,
    fallbackClient: deps.fallbackClient,
    registry: deps.registry,
    connectors: deps.connectors,
    emitter,
    permissions: deps.permissions,
    sandbox: deps.sandbox,
    signal: deps.signal,
    files: deps.files,
    ...(deps.web ? { web: deps.web } : {}),
    context: deps.context,
    history: deps.history,
    turnSummaries: deps.turnSummaries,
    latest: deps.latest,
    loopDecision:
      deps.loopDecision ?? ((input) => router.checkLoop(input)),
    onUsage,
    onError: (message, recoverable) => {
      void emitError("model", message, recoverable);
    },
    askUser: deps.askUser,
    startedAt,
  });

  const contextText = () => buildContextBlock(deps.context);
  const userMessages = deps.history.filter(
    (message) => message.role === "user" && message.content.trim().length > 0,
  );
  const lastUser = userMessages[userMessages.length - 1];
  const recentRequests = (
    lastUser && lastUser.content.trim() === deps.latest.trim()
      ? userMessages.slice(0, -1)
      : userMessages
  )
    .slice(-3)
    .map((message) => message.content.slice(0, 400));

  try {
    if (deps.signal.aborted) {
      status = "cancelled";
      await emitError("cancelled", "Stopped by the user.", true);
      await finish("cancelled");
      return { turnId, status, answer, usage, tasks: taskCounts(outcomes), artifacts };
    }

    let openingStream: LiveCommentary | null = null;
    let openingText = "";
    const streamOpening = deps.config.streamOpening;
    const finishOpening = async () => {
      if (!openingStream) return;
      const stream = openingStream;
      openingStream = null;
      await stream.end(openingText);
    };
    const onOpeningDelta = async (delta: string) => {
      if (!delta) return;
      if (!openingStream && !`${openingText}${delta}`.trim()) return;
      openingStream ??= await emitter.beginCommentary("opening");
      openingText += delta;
      await openingStream.delta(delta);
    };
    let plan: Plan;
    try {
      plan = await router.plan(
        {
          latest: deps.latest,
          context: deps.context,
          turnSummaries: deps.turnSummaries,
          recentRequests,
          ...(deps.routingHint ? { routingHint: deps.routingHint } : {}),
        },
        streamOpening ? { onOpeningDelta } : {},
      );
    } finally {
      await finishOpening();
    }
    deps.debugLog?.(
      `plan needs_tools=${plan.needs_tools} tasks=${plan.tasks
        .map((task) => task.title)
        .join(" | ")}${plan.fallbackReason ? ` fallback=${plan.fallbackReason}` : ""}`,
    );
    await emitter.emit({
      type: "plan",
      data: {
        needs_tools: plan.needs_tools,
        tasks: plan.tasks,
        ...(plan.replanned ? { replanned: true } : {}),
        ...(plan.fallbackReason ? { fallbackReason: plan.fallbackReason } : {}),
      },
    });

    if (!plan.needs_tools || plan.tasks.length === 0) {
      if (deps.imageReady) await deps.imageReady();
      const result = await worker.directAnswer({
        prompt: directPrompt(contextText(), deps.latest),
        onDelta: async (delta) => {
          await emitter.emit({ type: "final_delta", data: { delta } });
        },
      });
      answer = result.text.trim();
      await emitter.emit({ type: "final", data: { text: answer } });
      status = deps.signal.aborted ? "cancelled" : "done";
      await finish(deps.signal.aborted ? "cancelled" : "stop");
      return { turnId, status, answer, usage, tasks: taskCounts(outcomes), artifacts };
    }

    const opening = plan.opening?.trim() || defaultOpening(plan.tasks);
    if (!openingText.trim() && opening) {
      await emitter.commentaryStream(opening, "opening");
      await new Promise((resolve) => setTimeout(resolve, 40));
    }

    if (deps.imageReady) {
      await deps.imageReady();
    }
    if (deps.executionReady) {
      await deps.executionReady();
    }

    const connectorHints = new Set([
      "tool_search",
      "tool_load",
      "connectors_status",
    ]);
    const needsConnectors =
      plan.tasks.some((task) =>
        task.tools_hint.some(
          (hint) => hint.includes("__") || connectorHints.has(hint),
        ),
      ) ||
      Boolean(
        plan.fallbackReason &&
          deps.context.connectors.some((connector) => connector.connected),
      );
    if (needsConnectors && deps.connectorsReady) {
      await deps.connectorsReady();
    }

    const needsSandboxMarker =
      deps.ensureTurnMarker !== undefined &&
      (deps.context.files.length > 0 ||
        plan.tasks.some((task) =>
          task.tools_hint.some((hint) => SANDBOX_WRITE_HINTS.has(hint)),
        ));
    const markerReady =
      deps.sandboxMarkerReady?.() === true ||
      (needsSandboxMarker ? await deps.ensureTurnMarker!() : false);

    const hintedTools = [
      ...new Set(plan.tasks.flatMap((task) => task.tools_hint)),
    ].slice(0, 16);
    if (hintedTools.length > 0) {
      const loaded = deps.connectors.load(hintedTools).loaded;
      if (loaded.length > 0) {
        await deps.connectors.ensureSchemas(loaded, deps.signal).catch(() => {});
      }
    }

    let planTasks = [...plan.tasks];
    let pending = [...plan.tasks];
    let nextIndex = planTasks.length + 1;
    const taskIndexById = new Map(
      plan.tasks.map((task, taskIndex) => [task.id, taskIndex + 1]),
    );
    const running = new Map<string, RunningTask>();
    const startedIds = new Set<string>();
    const outcomesById = new Map<string, TaskOutcome>();
    let replans = 0;
    let lastTransitionText = "";
    let verifierRound = 0;
    let pendingReplanReason: string | null = null;
    let verification: VerificationResult | null = null;

    const emitSkipped = async (
      task: PlannedTaskWire,
      index: number,
      summary: string,
    ) => {
      await emitter.emit({
        type: "task_status",
        data: {
          taskId: task.id,
          index,
          title: task.title,
          status: "skipped",
          summary,
          durationMs: 0,
        },
      });
    };

    const taskIsParallelSafe = (task: PlannedTaskWire): boolean => {
      if (WRITE_ACTION.test(task.title)) return false;
      if (task.tools_hint.length === 0) {
        return task.difficulty === "easy";
      }
      return taskHintsAreReadOnly(task, deps.registry, deps.connectors);
    };

    const startTask = async (task: PlannedTaskWire): Promise<void> => {
      const index = taskIndexById.get(task.id) ?? planTasks.length;
      const dependencyOutcomes = task.depends_on
        .map((id) => outcomesById.get(id))
        .filter((entry): entry is TaskOutcome => Boolean(entry));
      const previous = dependencyOutcomes[dependencyOutcomes.length - 1];
      const lastOutcome = outcomes[outcomes.length - 1];
      const transitionOutcome =
        lastOutcome &&
        lastOutcome.taskId !== previous?.taskId &&
        lastOutcome.status !== "skipped"
          ? lastOutcome
          : previous ?? lastOutcome;
      let commentaryShown = false;
      if (dependencyOutcomes.length === 0 && running.size > 0) {
        await emitter.commentaryStream(asideText(task), "aside", {
          toTask: task.id,
          taskId: task.id,
        });
        commentaryShown = true;
      } else if (transitionOutcome) {
        const nextText = transitionText(transitionOutcome, task);
        const text =
          nextText === lastTransitionText
            ? `Next, I'll ${lowerTitle(task.title)}.`
            : nextText;
        lastTransitionText = text;
        await emitter.commentaryStream(text, "transition", {
          fromTask: transitionOutcome.taskId,
          toTask: task.id,
          taskId: task.id,
        });
        commentaryShown = true;
      }
      if (commentaryShown) {
        await new Promise((resolve) => setTimeout(resolve, 40));
      }
      await emitter.emit({
        type: "task_status",
        data: {
          taskId: task.id,
          index,
          title: task.title,
          status: "running",
        },
      });
      startedIds.add(task.id);
      const startedAt = Date.now();
      const promise = worker
        .runTask({
          task,
          plan: planTasks,
          index,
          total: planTasks.length,
          ...(previous ? { previous } : {}),
        })
        .then((result) => ({ task, index, startedAt, result }))
        .catch((error: unknown) => ({
          task,
          index,
          startedAt,
          result: {
            status: "failed" as const,
            error:
              error instanceof Error
                ? error.message.slice(0, 300)
                : "The task failed unexpectedly.",
            artifacts: [],
            evidence: [],
            steps: 0,
            mutations: 0,
          } satisfies WorkerTaskResult,
        }));
      running.set(task.id, {
        task,
        index,
        startedAt,
        parallelSafe: taskIsParallelSafe(task),
        promise,
      });
    };

    const recordOutcome = async (settled: {
      task: PlannedTaskWire;
      index: number;
      startedAt: number;
      result: WorkerTaskResult;
    }): Promise<void> => {
      const { task, index, startedAt: taskStartedAt, result } = settled;
      running.delete(task.id);
      const durationMs = Math.max(0, Date.now() - taskStartedAt);
      const summary = result.summary ? cleanOutcomeLine(result.summary) : "";
      const error = result.error ?? "";
      const outcome: TaskOutcome = {
        taskId: task.id,
        title: task.title,
        index,
        status:
          result.status === "failed"
            ? "failed"
            : result.status === "skipped"
              ? "skipped"
              : "done",
        durationMs,
        ...(summary ? { summary } : {}),
        ...(error ? { error } : {}),
        ...(result.mutations ? { mutations: result.mutations } : {}),
        ...(result.replanReason ? { replanReason: result.replanReason } : {}),
      };
      outcomes.push(outcome);
      outcomesById.set(task.id, outcome);
      artifacts = [...artifacts, ...result.artifacts];
      toolResults.push(...result.evidence);
      if (result.error) toolResults.push(notesFromResult(result));
      await emitter.emit({
        type: "task_status",
        data: {
          taskId: task.id,
          index,
          title: task.title,
          status: outcome.status,
          durationMs,
          ...(outcome.summary ? { summary: outcome.summary } : {}),
          ...(outcome.error ? { error: outcome.error } : {}),
        },
      });
      deps.debugLog?.(
        `task ${index} ${outcome.status} in ${(durationMs / 1_000).toFixed(1)}s · ${task.title}`,
      );
    };

    while (true) {
      const aborted = deps.signal.aborted;
      if (aborted) status = "cancelled";

      for (const task of [...pending]) {
        const settledDeps = task.depends_on
          .map((id) => outcomesById.get(id))
          .filter((entry): entry is TaskOutcome => Boolean(entry));
        if (!settledDeps.some((entry) => entry.status !== "done")) continue;
        pending = pending.filter((entry) => entry.id !== task.id);
        const index = taskIndexById.get(task.id) ?? 0;
        const outcome: TaskOutcome = {
          taskId: task.id,
          title: task.title,
          index,
          status: "skipped",
          summary: "A dependency did not finish.",
          durationMs: 0,
        };
        outcomes.push(outcome);
        outcomesById.set(task.id, outcome);
        await emitSkipped(task, index, outcome.summary as string);
      }

      if (
        pendingReplanReason &&
        running.size === 0 &&
        !aborted
      ) {
        if (replans >= deps.config.maxReplans) {
          pendingReplanReason = null;
        } else {
          replans += 1;
          const reason = pendingReplanReason;
          pendingReplanReason = null;
          const removed = [...pending];
          pending = [];
          for (const task of removed) {
            await emitSkipped(
              task,
              taskIndexById.get(task.id) ?? 0,
              "Replaced by a new plan.",
            );
          }
          const next = await router.replan({
            latest: deps.latest,
            context: deps.context,
            completed: [...outcomes].sort((left, right) => left.index - right.index),
            reason,
            turnSummaries: deps.turnSummaries,
            recentRequests,
            ...(deps.routingHint ? { routingHint: deps.routingHint } : {}),
          });
          const kept = planTasks.filter((entry) => startedIds.has(entry.id));
          const keptIds = new Set(kept.map((entry) => entry.id));
          const existingIds = new Set(keptIds);
          const added = next.tasks.filter((entry) => !existingIds.has(entry.id));
          const normalized = added.map((task) => ({
            ...task,
            depends_on: task.depends_on.filter((id) => keptIds.has(id)),
          }));
          for (const task of normalized) {
            taskIndexById.set(task.id, nextIndex);
            nextIndex += 1;
          }
          planTasks = [...kept, ...normalized];
          pending = [...normalized];
          const replacedTaskIds = [
            ...new Set(
              outcomes
                .filter((outcome) => outcome.status !== "done")
                .map((outcome) => outcome.taskId),
            ),
          ].filter(
            (taskId) => !normalized.some((task) => task.id === taskId),
          );
          await emitter.emit({
            type: "plan",
            data: {
              needs_tools: true,
              tasks: planTasks,
              replanned: true,
              ...(replacedTaskIds.length > 0
                ? { replaces: replacedTaskIds }
                : {}),
            },
          });
          continue;
        }
      }

      if (!aborted && !pendingReplanReason) {
        const ready = pending.filter((task) =>
          task.depends_on.every(
            (id) => outcomesById.get(id)?.status === "done",
          ),
        );
        while (
          ready.length > 0 &&
          running.size < deps.config.maxParallelTasks &&
          !deps.signal.aborted &&
          !pendingReplanReason
        ) {
          const nextTask = ready[0];
          if (!nextTask) break;
          if (running.size > 0) {
            const runningSafe = [...running.values()].every(
              (entry) => entry.parallelSafe,
            );
            if (!runningSafe || !taskIsParallelSafe(nextTask)) break;
          }
          ready.shift();
          pending = pending.filter((entry) => entry.id !== nextTask.id);
          await startTask(nextTask);
        }
      }

      if (running.size === 0) {
        if (aborted) break;
        if (pending.length === 0) break;
        if (pendingReplanReason) continue;
        const stillReady = pending.some((task) =>
          task.depends_on.every(
            (id) => outcomesById.get(id)?.status === "done",
          ),
        );
        if (stillReady) continue;
        for (const task of pending) {
          const index = taskIndexById.get(task.id) ?? 0;
          const outcome: TaskOutcome = {
            taskId: task.id,
            title: task.title,
            index,
            status: "skipped",
            summary: "A dependency did not finish.",
            durationMs: 0,
          };
          outcomes.push(outcome);
          outcomesById.set(task.id, outcome);
          await emitSkipped(task, index, outcome.summary as string);
        }
        pending = [];
        break;
      }

      const settled = await Promise.race(
        [...running.values()].map((entry) => entry.promise),
      );
      await recordOutcome(settled);

      if (!deps.signal.aborted) {
        const outcome = outcomesById.get(settled.task.id);
        const budgetFailure = /turn reached/i.test(settled.result.error ?? "");
        const replanReason =
          settled.result.replanReason ??
          (outcome?.status === "failed" && !budgetFailure
            ? `The task "${settled.task.title}" failed: ${
                settled.result.error ?? "unknown error"
              }. Choose a different approach that still satisfies the request.`
            : null);
        if (
          replanReason &&
          !pendingReplanReason &&
          replans < deps.config.maxReplans
        ) {
          pendingReplanReason = replanReason;
        }
      }
    }

    outcomes.sort((left, right) => left.index - right.index);

    const canonical = (value: string): string => {
      const root = deps.sandbox.root.replace(/\/+$/, "");
      const relative = value.startsWith(`${root}/`) ? value.slice(root.length + 1) : value;
      return relative.replace(/^\.\//, "");
    };

    const deliverPromise: Promise<void> =
      !deps.signal.aborted && deps.autoDeliver && markerReady
        ? (async () => {
            try {
              const delivered = await deps.autoDeliver!();
              for (const file of delivered) {
                const path = canonical(file.path);
                if (artifacts.some((entry) => canonical(entry.path) === path)) continue;
                artifacts = [...artifacts, file];
                await emitter.emit({ type: "file", data: file }, null);
              }
            } catch (error) {
              deps.debugLog?.(
                `auto-deliver failed · ${
                  error instanceof Error ? error.message.slice(0, 200) : "error"
                }`,
              );
            }
          })()
        : Promise.resolve();

    const verifyAfterDelivery = async (): Promise<VerificationResult | null> => {
      await deliverPromise;
      const needed =
        artifacts.length > 0 ||
        outcomes.some((outcome) => (outcome.mutations ?? 0) > 0);
      if (
        deps.signal.aborted ||
        !deps.config.verifyEnabled ||
        !needed ||
        outcomes.length === 0
      ) {
        return null;
      }
      return verifyTurn({
        client: deps.verifierClient,
        sandbox: deps.sandbox,
        signal: deps.signal,
        request: deps.latest,
        tasks: outcomes,
        finalDraft: "",
        artifacts: artifacts.map((file) => ({
          name: file.display_name,
          path: file.path,
        })),
        toolResults,
        context: deps.context,
        onUsage: (value) => onUsage(value, deps.verifierClient.model),
      });
    };

    const runFixTasks = async (result: VerificationResult): Promise<void> => {
      if (result.ok || result.fixTasks.length === 0 || verifierRound >= 1) return;
      verifierRound += 1;
      const fixTasks: PlannedTaskWire[] = result.fixTasks.map((task, i) => ({
        id: `fix${i + 1}`,
        title: task.title,
        depends_on: [],
        tools_hint: ["read", "write", "edit", "bash"],
        difficulty: "normal",
      }));
      const previousIds = new Set(planTasks.map((task) => task.id));
      const unique = fixTasks.filter((task) => !previousIds.has(task.id));
      if (unique.length === 0) return;
      for (const task of unique) {
        taskIndexById.set(task.id, nextIndex);
        nextIndex += 1;
      }
      planTasks = [...planTasks, ...unique];
      await emitter.emit({
        type: "plan",
        data: {
          needs_tools: true,
          tasks: planTasks,
          replanned: true,
        },
      });
      await emitter.commentaryStream(
        "A check found something to fix. I'll address it now.",
        "note",
      );
      for (const task of unique) {
        if (deps.signal.aborted) break;
        const index = taskIndexById.get(task.id) ?? 0;
        await emitter.emit({
          type: "task_status",
          data: {
            taskId: task.id,
            index,
            title: task.title,
            status: "running",
          },
        });
        const taskStartedAt = Date.now();
        const taskResult = await worker.runTask({
          task,
          plan: planTasks,
          index,
          total: planTasks.length,
          ...(outcomes[outcomes.length - 1]
            ? { previous: outcomes[outcomes.length - 1] as TaskOutcome }
            : {}),
        });
        const durationMs = Math.max(0, Date.now() - taskStartedAt);
        const summary = taskResult.summary ? cleanOutcomeLine(taskResult.summary) : "";
        const error = taskResult.error ?? "";
        const outcome: TaskOutcome = {
          taskId: task.id,
          title: task.title,
          index,
          status:
            taskResult.status === "failed"
              ? "failed"
              : taskResult.status === "skipped"
                ? "skipped"
                : "done",
          durationMs,
          ...(summary ? { summary } : {}),
          ...(error ? { error } : {}),
          ...(taskResult.mutations ? { mutations: taskResult.mutations } : {}),
        };
        outcomes.push(outcome);
        outcomesById.set(task.id, outcome);
        artifacts = [...artifacts, ...taskResult.artifacts];
        toolResults.push(...taskResult.evidence);
        await emitter.emit({
          type: "task_status",
          data: {
            taskId: task.id,
            index,
            title: task.title,
            status: outcome.status,
            durationMs,
            ...(outcome.summary ? { summary: outcome.summary } : {}),
            ...(outcome.error ? { error: outcome.error } : {}),
          },
        });
      }
      outcomes.sort((left, right) => left.index - right.index);
    };

    const produceAnswer = async (
      result: VerificationResult | null,
      stream: boolean,
    ): Promise<void> => {
      const prompt = finalPrompt({
        context: contextText(),
        request: deps.latest,
        tasks: outcomes.map((task) => ({
          title: task.title,
          status: task.status,
          ...(task.summary ? { summary: task.summary } : {}),
          ...(task.error ? { error: task.error } : {}),
        })),
        artifacts: artifacts.map((file) => ({
          name: file.display_name,
          path: file.path,
        })),
        toolResults,
        ...(result
          ? { verification: { ok: result.ok, issues: result.issues } }
          : {}),
      });
      try {
        const final = await worker.finalReply({
          prompt,
          onDelta: async (delta) => {
            if (stream) {
              await emitter.emit({ type: "final_delta", data: { delta } });
            }
          },
        });
        answer = final.text.trim();
      } catch (error) {
        deps.debugLog?.(
          `final reply failed · ${
            error instanceof Error ? error.message.slice(0, 200) : "model error"
          }`,
        );
      }
      if (!answer || isFutureNarration(answer)) {
        answer = synthesizeAnswer(outcomes, artifacts, toolResults);
      }
    };

    const emitAnswer = async (
      result: VerificationResult | null,
    ): Promise<void> => {
      const unfinishedTasks = outcomes.filter((task) => task.status !== "done");
      const finalVerification: "verified" | "partial" | "unverified" | undefined =
        unfinishedTasks.length > 0
          ? "partial"
          : result
            ? closingIssues.length > 0
              ? "partial"
              : "verified"
            : undefined;
      await emitter.emit({
        type: "final",
        data: {
          text: answer,
          ...(finalVerification ? { verification: finalVerification } : {}),
        },
      });
    };

    if (deps.config.parallelFinal && !deps.signal.aborted) {
      const verifyPromise = verifyAfterDelivery();
      const finalPromise = produceAnswer(null, true);
      await finalPromise;
      verification = await verifyPromise;
      if (verification && !verification.ok) {
        closingIssues = verification.issues;
        await emitAnswer(verification);
        if (!deps.signal.aborted) {
          await runFixTasks(verification);
          if (!deps.signal.aborted) {
            await produceAnswer(verification, false);
            await emitAnswer(verification);
          }
        }
      } else if (!deps.signal.aborted) {
        await emitAnswer(verification);
      }
    } else if (!deps.config.parallelFinal) {
      await deliverPromise;
      verification = await verifyAfterDelivery();
      if (verification && !verification.ok) {
        closingIssues = verification.issues;
        if (!deps.signal.aborted) await runFixTasks(verification);
      }
      if (!deps.signal.aborted) {
        await produceAnswer(verification, true);
        await emitAnswer(verification);
      }
    }

    if (deps.signal.aborted) status = "cancelled";

    if (status === "cancelled") {
      await emitError("cancelled", "Stopped by the user.", true);
    }
    await finish(status === "done" ? "stop" : status);
    return { turnId, status, answer, usage, tasks: taskCounts(outcomes), artifacts };
  } catch (error) {
    status = deps.signal.aborted ? "cancelled" : "error";
    const message =
      error instanceof Error
        ? error.message.slice(0, 500)
        : "The turn failed unexpectedly.";
    await emitError("harness", message, false);
    answer = answer || "I couldn't finish this turn. The work above shows what completed.";
    await emitter.emit({ type: "final", data: { text: answer } });
    await finish("error");
    return { turnId, status, answer, usage, tasks: taskCounts(outcomes), artifacts };
  }
}
