import { randomUUID } from "node:crypto";
import type {
  Evidence,
  Lane,
  PendingInputField,
  PlannedTaskWire,
  RockoV16EventBody,
  StepStatus,
  TaskStatus,
  TurnUsageWire,
} from "@shared/rocko-v16/events";
import type {
  ChatTurnInput,
  PipelineContext,
  PipelineResult,
} from "../shared/types";
import {
  v16AnswerReasoning,
  v16CommentaryMaxChars,
  v16Configured,
  v16DirectMaxTokens,
  v16DirectReasoning,
  v16FallbackModel,
  v16HistoryChars,
  v16MaxOutputTokens,
  v16Model,
  v16PlanReasoning,
  v16TaskAddEnabled,
  v16TaskMaxRounds,
  v16TaskMaxSteps,
  v16TaskMaxTasks,
  v16TaskNudges,
  v16TemperatureAnswer,
  v16TemperatureWork,
  v16ToolBudget,
  v16WorkReasoning,
} from "./config";
import {
  addUsage,
  createV16ModelClient,
  parseToolArguments,
  readUsage,
  runModelRound,
  type V16Message,
  type V16ModelClient,
  type V16ModelRequest,
  type V16ModelRoundResult,
  type V16ToolCall,
} from "./model";
import { classifyTurn } from "./classify";
import {
  answerPrompt,
  contextBlock,
  directPrompt,
  planPrompt,
  workPrompt,
} from "./prompts";
import { commentaryText, displayTitle, sanitizeReasoning, sanitizeText, taskTitle } from "./display";
import { verifyAnswer } from "./claim-verifier";
import {
  TASK_ADD_TOOL,
  TASK_COMPLETE_TOOL,
  TASK_PLAN_TOOL,
  parseTaskAdd,
  parseTaskComplete,
  planTasksFromDrafts,
  taskAddSpec,
  taskCompleteSpec,
  taskPlanSpec,
  validatePlanArgs,
  normalizePlan,
} from "./tasks/schema";
import type { PlannedTask, PlannedTaskDraft, TaskState, TaskStep } from "./tasks/types";
import {
  addStep,
  closeTask,
  completionError,
  createTaskState,
  failedOrSkipped,
  finishStep,
  openTasks,
  plannedWire,
  startTask,
  stepWire,
  taskCounts,
  taskWire,
} from "./tasks/controller";
import { CORE_TOOL_NAMES, ToolBroker } from "./capabilities/broker";
import {
  actionKey,
  isReadRisk,
  isWriteRisk,
  TurnActionCache,
} from "./capabilities/action-cache";
import {
  capabilitiesForSelection,
  parseToolSelection,
  toolSelectionCatalog,
  toolSelectorPrompt,
} from "./capabilities/selection";
import type { Capability, CapabilityContext, CapabilityExecution } from "./capabilities/types";
import { evidenceDigest } from "./capabilities/evidence";
import {
  syncAttachments,
  attachmentPath,
  type V16File,
} from "./workspace";
import { cancelTurnGates, waitForAction, waitForInput, type GateResult } from "./gates";
import {
  composioToolkit,
  detectContextToolkits,
  detectRequiredComposioToolkits,
} from "../../composio";
import {
  followUpRouterPrompt,
  parseRouterReply,
  recentConversationText,
  shouldRouteWithModel,
} from "./context";

export interface V16Context extends Omit<PipelineContext, "write"> {
  write(event: RockoV16EventBody): void;
}

interface RoundOptions {
  messages: V16Message[];
  tools?: V16ModelRequest["tools"];
  toolChoice?: V16ModelRequest["toolChoice"];
  maxTokens: number;
  temperature: number;
  reasoningEffort: V16ModelRequest["reasoningEffort"];
}

function clip(value: string, max: number): string {
  if (value.length <= max) return value;
  const head = Math.floor(max * 0.65);
  return `${value.slice(0, head)}\n… [trimmed] …\n${value.slice(-(max - head - 24))}`;
}

function capabilityMatchesApp(capability: Capability, appName: string): boolean {
  const haystack = `${capability.display.title} ${
    capability.display.subtitle ?? ""
  } ${capability.description}`.toLowerCase();
  const name = appName.toLowerCase();
  if (haystack.includes(name)) return true;
  return name
    .split(/\s+/)
    .filter((word) => word.length >= 4 && word !== "google")
    .some((word) => haystack.includes(word));
}

function appListLabel(names: string[]): string {
  if (names.length <= 1) return names[0] ?? "connected app";
  return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

function lastUserMessage(input: ChatTurnInput): string {
  return [...input.messages].reverse().find((message) => message.role === "user")?.content ?? "";
}

function buildHistory(input: ChatTurnInput): V16Message[] {
  const budget = v16HistoryChars();
  const cleaned: V16Message[] = input.messages.map((message) => {
    const attachments = (message.attachments ?? []).map((file) => file.name);
    const content = [
      message.content,
      attachments.length > 0 ? `[Attached: ${attachments.join(", ")}]` : "",
    ]
      .filter(Boolean)
      .join("\n\n");
    return {
      role: message.role,
      content: clip(content, message.role === "assistant" ? 4_000 : 8_000),
    };
  });
  const kept: V16Message[] = [];
  let total = 0;
  for (let index = cleaned.length - 1; index >= 0; index -= 1) {
    const message = cleaned[index] as V16Message;
    const length = typeof message.content === "string" ? message.content.length : 0;
    if (kept.length > 0 && total + length > budget) break;
    kept.unshift(message);
    total += length;
  }
  return kept;
}

function workspaceFiles(input: ChatTurnInput, owner: string): V16File[] {
  const seen = new Set<string>();
  const files: V16File[] = [];
  input.messages.forEach((message, index) => {
    for (const attachment of message.attachments ?? []) {
      if (seen.has(attachment.id)) continue;
      seen.add(attachment.id);
      files.push({
        ...attachment,
        turn: index + 1,
        path: attachmentPath(attachment, index + 1),
      });
    }
  });
  return files;
}

function assistantToolMessage(
  content: string,
  calls: V16ToolCall[],
): V16Message {
  return {
    role: "assistant",
    content: content || null,
    ...(calls.length > 0
      ? {
          tool_calls: calls.map((call) => ({
            id: call.id || `call_${randomUUID()}`,
            type: "function" as const,
            function: { name: call.name, arguments: call.arguments || "{}" },
          })),
        }
      : {}),
  };
}

function toolResult(callId: string, content: string): V16Message {
  return { role: "tool", tool_call_id: callId, content: clip(content, 6_000) };
}

function raceGate(promise: Promise<GateResult>, signal: AbortSignal): Promise<GateResult> {
  if (signal.aborted) return Promise.resolve({ type: "cancelled" });
  return new Promise((resolve) => {
    const onAbort = () => resolve({ type: "cancelled" });
    signal.addEventListener("abort", onAbort, { once: true });
    void promise.then((result) => {
      signal.removeEventListener("abort", onAbort);
      resolve(result);
    });
  });
}

export async function runV16Pipeline(
  input: ChatTurnInput,
  ctx: V16Context,
): Promise<PipelineResult> {
  const startedAt = Date.now();
  const turnId = `turn_${randomUUID()}`;
  const owner = input.sandboxKey || input.clientKey || "anonymous";
  const latest = lastUserMessage(input).trim();
  const primary = createV16ModelClient(v16Model());
  const fallback = createV16ModelClient(v16FallbackModel());
  let activeClient: V16ModelClient = primary;
  let activeModel = primary.model;
  let fallbackUsed = false;
  let seq = 0;
  let usage: TurnUsageWire = {
    promptTokens: 0,
    completionTokens: 0,
    totalTokens: 0,
    costUsd: 0,
  };
  let finished = false;
  let activeTask: TaskState | null = null;
  const taskStates: TaskState[] = [];

  const emit = (event: RockoV16EventBody): void => {
    seq += 1;
    ctx.write({ ...event, seq } as unknown as RockoV16EventBody);
  };
  const log = (line: string): void => ctx.log(`v16 ${line}`);

  const recordRound = (
    result: V16ModelRoundResult,
    model: string,
    stage: string,
  ): void => {
    const next = readUsage(result.usage, model);
    usage = addUsage(usage, next);
    ctx.metrics.modelCalls += 1;
    ctx.metrics.promptTokens += next.promptTokens;
    ctx.metrics.completionTokens += next.completionTokens;
    ctx.metrics.totalTokens += next.totalTokens;
    ctx.metrics.costUsd += next.costUsd;
    const byStage = (ctx.metrics.usageByStage ??= {});
    const bucket = (byStage[stage] ??= {
      promptTokens: 0,
      completionTokens: 0,
      costUsd: 0,
      calls: 0,
    });
    bucket.promptTokens += next.promptTokens;
    bucket.completionTokens += next.completionTokens;
    bucket.costUsd += next.costUsd;
    bucket.calls += 1;
  };

  const runRound = async (
    options: RoundOptions,
    handlers: {
      onReasoning?: (delta: string) => void;
      onContent?: (delta: string) => void;
    },
    stage: string,
  ): Promise<V16ModelRoundResult> => {
    let contentSeen = "";
    let reasoningSeen = "";
    const attempt = async (client: V16ModelClient): Promise<V16ModelRoundResult> => {
      const result = await runModelRound(
        client,
        {
          messages: options.messages,
          ...(options.tools ? { tools: options.tools } : {}),
          ...(options.toolChoice ? { toolChoice: options.toolChoice } : {}),
          maxTokens: options.maxTokens,
          temperature: options.temperature,
          ...(options.reasoningEffort
            ? { reasoningEffort: options.reasoningEffort }
            : {}),
          signal: ctx.signal,
        },
        {
          onReasoning: (delta) => {
            reasoningSeen += delta;
            handlers.onReasoning?.(delta);
          },
          onContent: (delta) => {
            contentSeen += delta;
            handlers.onContent?.(delta);
          },
        },
      );
      return result;
    };

    try {
      const result = await attempt(activeClient);
      recordRound(result, activeModel, stage);
      return result;
    } catch (error) {
      if (ctx.signal.aborted) throw error;
      if (contentSeen.length > 0) throw error;
      const detail = error instanceof Error ? error.message.slice(0, 200) : "model error";
      if (!fallbackUsed && fallback.model !== activeModel) {
        fallbackUsed = true;
        activeClient = fallback;
        activeModel = fallback.model;
        ctx.metrics.fallbackReasons.push("model");
        emit({
          type: "notice",
          level: "warning",
          text: "The primary model was unavailable, so I switched to the backup model.",
          code: "model.fallback",
        });
        log(`fallback → ${activeModel} (${detail})`);
        const result = await attempt(activeClient);
        recordRound(result, activeModel, stage);
        return result;
      }
      throw error;
    }
  };

  const reasoningStream = (
    phase: "planning" | "task" | "answer",
    taskId?: string,
    afterStepId?: string,
  ) => {
    const id = `reason_${randomUUID()}`;
    let started = false;
    let startedAt = 0;
    let text = "";
    return {
      push: (delta: string) => {
        if (!delta) return;
        if (!started) {
          started = true;
          startedAt = Date.now();
          emit({
            type: "reasoning.started",
            id,
            phase,
            ...(taskId ? { taskId } : {}),
            ...(afterStepId ? { afterStepId } : {}),
            startedAt,
          });
        }
        text += delta;
        emit({ type: "reasoning.delta", id, delta: sanitizeReasoning(delta) });
      },
      finish: () => {
        if (!started) return;
        emit({
          type: "reasoning.completed",
          id,
          durationMs: Math.max(0, Date.now() - startedAt),
        });
        started = false;
        log(`reasoning ${phase} ${text.length} chars`);
      },
    };
  };

  const commentaryStream = (taskId?: string) => {
    const id = `commentary_${randomUUID()}`;
    let started = false;
    let text = "";
    return {
      push: (delta: string) => {
        if (!delta) return;
        if (!started) {
          started = true;
          emit({ type: "commentary.started", id, ...(taskId ? { taskId } : {}), startedAt: Date.now() });
        }
        text += delta;
        emit({
          type: "commentary.delta",
          id,
          delta: sanitizeText(delta, v16CommentaryMaxChars()),
        });
      },
      finish: () => {
        if (!started) return "";
        const clean = commentaryText(text, v16CommentaryMaxChars());
        emit({ type: "commentary.completed", id, text: clean });
        started = false;
        return clean;
      },
    };
  };

  const emitCompletedCommentary = (text: string, taskId?: string): string | null => {
    const clean = commentaryText(text, v16CommentaryMaxChars());
    if (!clean) return null;
    const id = `commentary_${randomUUID()}`;
    const now = Date.now();
    emit({ type: "commentary.started", id, ...(taskId ? { taskId } : {}), startedAt: now });
    emit({ type: "commentary.delta", id, delta: clean });
    emit({ type: "commentary.completed", id, text: clean });
    return clean;
  };

  const finish = (status: "done" | "cancelled" | "error", finishReason?: string): void => {
    if (finished) return;
    finished = true;
    cancelTurnGates(turnId);
    ctx.metrics.finishedAt = Date.now();
    emit({
      type: "turn.completed",
      status,
      tasks: taskCounts(taskStates),
      usage,
      durationMs: Math.max(0, Date.now() - startedAt),
      ...(finishReason ? { finishReason } : {}),
    });
  };

  const closeActive = (status: TaskStatus, summary: string, error?: string): void => {
    if (!activeTask) return;
    closeTask(activeTask, status, summary, error);
    emit({
      type: "task.completed",
      id: activeTask.plan.id,
      status,
      durationMs: activeTask.durationMs ?? 0,
      ...(activeTask.summary ? { summary: activeTask.summary } : {}),
      ...(activeTask.evidence.length > 0 ? { evidence: activeTask.evidence } : {}),
      ...(activeTask.error ? { error: activeTask.error } : {}),
    });
    activeTask = null;
  };

  const abortCheck = (): boolean => {
    if (!ctx.signal.aborted) return false;
    if (activeTask) {
      closeActive("cancelled", "Stopped by the user.");
      activeTask = null;
    }
    finish("cancelled");
    return true;
  };

  if (!v16Configured()) {
    emit({
      type: "turn.started",
      turnId,
      model: activeModel,
      fallbackModel: fallback.model,
      lane: "direct",
      reasoningEffort: "none",
      startedAt,
    });
    emit({
      type: "error",
      code: "model_not_configured",
      message: "Rocko is not configured yet. Add MISTRAL_API_KEY to the API environment.",
      recoverable: false,
    });
    finish("error");
    return { completed: false };
  }

  let classification = classifyTurn(input, latest);
  let routedApps: string[] = [];
  if (classification.lane === "direct" && shouldRouteWithModel(input, latest)) {
    try {
      const routed = await activeClient.complete({
        messages: [
          {
            role: "system",
            content: followUpRouterPrompt(input, latest),
          },
        ],
        maxTokens: 300,
        temperature: 0,
        reasoningEffort: "low",
        signal: ctx.signal,
      });
      recordRound(routed, activeModel, "route");
      const parsed = parseRouterReply(routed.content);
      if (parsed?.lane === "work") {
        classification = { lane: "work", reason: "model-router" };
        routedApps = parsed.apps;
        log(`router=work apps=${routedApps.join(",") || "-"}`);
      }
    } catch (error) {
      if (ctx.signal.aborted) throw error;
      log(
        `router failed · ${
          error instanceof Error ? error.message.slice(0, 160) : "model error"
        }`,
      );
    }
  }
  const lane: Lane = classification.lane;
  const contextual =
    classification.reason === "context-followup" ||
    classification.reason === "model-router";
  const contextualText = contextual
    ? recentConversationText(input, 6)
    : latest;
  const contextualApps = contextual
    ? detectContextToolkits(contextualText)
    : detectRequiredComposioToolkits(`${latest}\n${contextualText}`);
  const requiredToolkits = [
    ...new Set([
      ...(input.requiredToolkits ?? []),
      ...routedApps,
      ...contextualApps.map((id) => composioToolkit(id)?.name ?? id),
    ]),
  ].filter(Boolean);
  emit({
    type: "turn.started",
    turnId,
    model: activeModel,
    fallbackModel: fallback.model,
    lane,
    reasoningEffort:
      lane === "direct" ? v16DirectReasoning() : v16WorkReasoning(),
    startedAt,
  });
  log(`lane=${lane} reason=${classification.reason}`);
  if (ctx.signal.aborted) {
    finish("cancelled");
    return { completed: true };
  }

  const history = buildHistory(input);
  const previousFiles = workspaceFiles(input, owner);
  const turnNumber = input.messages.length;
  const synced = await syncAttachments(owner, input.attachments ?? [], turnNumber);
  const fileMap = new Map<string, V16File>();
  for (const file of [...previousFiles, ...synced]) fileMap.set(file.id, file);
  const files = [...fileMap.values()];
  const skills = (input.skillCapabilities ?? []).filter(
    (skill) => skill.enabled !== false && skill.instructions.trim(),
  );
  const context = contextBlock({
    userName: input.userName,
    timeZone: input.timeZone,
    files,
    skills,
    connectedApps: [
      ...(input.connectors ?? []),
      ...requiredToolkits,
    ],
  });

  const answerOnce = async (
    prompt: string,
    maxTokens: number,
    temperature: number,
    effort: V16ModelRequest["reasoningEffort"],
    onReasoning?: (delta: string) => void,
  ): Promise<{ result: V16ModelRoundResult; text: string }> => {
    emit({ type: "phase", phase: "answering" });
    emit({ type: "answer.started" });
    let text = "";
    const result = await runRound(
      {
        messages: [
          { role: "system", content: prompt },
          ...history,
          { role: "user", content: "Write the final answer now." },
        ],
        maxTokens,
        temperature,
        reasoningEffort: effort,
      },
      {
        onReasoning,
        onContent: (delta) => {
          text += delta;
          emit({ type: "answer.delta", delta });
        },
      },
      "answer",
    );
    return { result, text };
  };

  try {
    if (lane === "direct") {
      const reasoning = reasoningStream("answer");
      const { result, text } = await answerOnce(
        directPrompt({ context, researchMode: input.researchMode }),
        v16DirectMaxTokens(),
        v16TemperatureAnswer(),
        v16DirectReasoning(),
        reasoning.push,
      );
      reasoning.finish();
      const answer = text || result.content;
      if (!answer.trim()) {
        emit({
          type: "error",
          code: "empty_answer",
          message: "Rocko could not produce an answer. Please try again.",
          recoverable: true,
        });
        finish("error", result.finishReason ?? undefined);
        return { completed: false };
      }
      const verified = verifyAnswer({ answer, tasks: [] });
      if (verified.removedClaim) {
        emit({
          type: "notice",
          level: "warning",
          text: "I removed a claim I could not verify.",
          code: "claim.removed",
        });
      }
      emit({
        type: "answer.completed",
        text: verified.answer,
        citations: verified.citations,
        verification: verified.verification,
      });
      ctx.metrics.outputChars = verified.answer.length;
      finish("done", result.finishReason ?? undefined);
      return { completed: true };
    }

    emit({ type: "phase", phase: "planning" });
    const planReasoning = reasoningStream("planning");
    const planHistory: V16Message[] = [
      { role: "system", content: planPrompt({ context, researchMode: input.researchMode }) },
      ...history,
    ];
    let planResult = await runRound(
      {
        messages: planHistory,
        tools: [taskPlanSpec],
        toolChoice: { name: TASK_PLAN_TOOL },
        maxTokens: 2_000,
        temperature: 0.2,
        reasoningEffort: v16PlanReasoning(),
      },
      { onReasoning: planReasoning.push },
      "plan",
    );
    planReasoning.finish();

    let drafts: PlannedTaskDraft[] | null = null;
    let planCall = planResult.toolCalls.find((call) => call.name === TASK_PLAN_TOOL) ?? null;
    if (planCall) {
      const parsed = parseToolArguments(planCall.arguments);
      drafts = parsed.args ? normalizePlan(parsed.args, v16TaskMaxTasks()) : null;
      const planError = parsed.error ?? validatePlanArgs(parsed.args);
      if (planError) drafts = null;
    }

    if (!drafts) {
      emit({
        type: "notice",
        level: "info",
        text: "I’m simplifying the plan so I can get started.",
        code: "plan.retry",
      });
      const retryReasoning = reasoningStream("planning");
      const retryMessages: V16Message[] = [
        ...planHistory,
        ...(planResult.content
          ? [{ role: "assistant" as const, content: planResult.content }]
          : []),
        {
          role: "user",
          content:
            "Call task_plan now with valid JSON. Use 1 to 4 outcome-oriented tasks. Do not do any other work.",
        },
      ];
      planResult = await runRound(
        {
          messages: retryMessages,
          tools: [taskPlanSpec],
          toolChoice: { name: TASK_PLAN_TOOL },
          maxTokens: 2_000,
          temperature: 0.2,
          reasoningEffort: v16PlanReasoning(),
        },
        { onReasoning: retryReasoning.push },
        "plan",
      );
      retryReasoning.finish();
      planCall = planResult.toolCalls.find((call) => call.name === TASK_PLAN_TOOL) ?? null;
      if (planCall) {
        const parsed = parseToolArguments(planCall.arguments);
        drafts = parsed.args ? normalizePlan(parsed.args, v16TaskMaxTasks()) : null;
        if (parsed.error || validatePlanArgs(parsed.args)) drafts = null;
      }
    }

    if (!drafts) {
      drafts = [
        {
          title: taskTitle(latest, "Handle the request"),
          goal: latest.slice(0, 400),
          doneWhen: "The request is handled or the limitation is clear.",
        },
      ];
      emit({
        type: "notice",
        level: "warning",
        text: "I’m handling this as one task.",
        code: "plan.fallback",
      });
    }

    const planned: PlannedTask[] = planTasksFromDrafts(drafts, latest);
    for (const plan of planned) taskStates.push(createTaskState(plan));
    emit({
      type: "tasks.planned",
      tasks: planned.map(plannedWire),
    });

    const broker = new ToolBroker();
    await broker.collect({
      userId: owner,
      turnId,
      owner,
      message: latest,
      tasks: planned.map((plan) => ({ title: plan.title, goal: plan.goal })),
      skills,
      requiredToolkits,
      mcpServers: input.mcpServers ?? [],
      connectorMcpServers: input.connectorMcpServers ?? [],
      files,
      location: input.country ?? null,
      signal: ctx.signal,
      log,
    });

    const selectionCatalog = toolSelectionCatalog(
      broker.all(),
      CORE_TOOL_NAMES,
    );
    let toolSelection: Map<number, string[]> | null = null;
    if (selectionCatalog.length > 4) {
      try {
        const selectionRound = await runRound(
          {
            messages: [
              {
                role: "system",
                content: toolSelectorPrompt({
                  message: latest,
                  conversation: recentConversationText(input, 6),
                  tasks: planned.map((task) => ({
                    index: task.index,
                    title: task.title,
                    goal: task.goal,
                  })),
                  catalog: selectionCatalog,
                }),
              },
              { role: "user", content: "Return the JSON now." },
            ],
            maxTokens: 1_500,
            temperature: 0,
            reasoningEffort: v16PlanReasoning(),
          },
          {},
          "tools",
        );
        toolSelection = parseToolSelection(
          selectionRound.content,
          planned.map((task) => ({
            index: task.index,
            title: task.title,
            goal: task.goal,
          })),
          selectionCatalog,
        );
        log(
          `tool selection ${
            toolSelection ? [...toolSelection.keys()].join(",") : "fallback"
          }`,
        );
      } catch (error) {
        log(
          `tool selection failed · ${
            error instanceof Error ? error.message.slice(0, 200) : "model error"
          }`,
        );
      }
    }

    emit({ type: "phase", phase: "working" });
    const workMessages: V16Message[] = [];
    const commentaryTaken: string[] = [];
    let toolCallsUsed = 0;
    const actionCache = new TurnActionCache();

    for (let taskIndex = 0; taskIndex < taskStates.length; taskIndex += 1) {
      if (abortCheck()) return { completed: true };
      const state = taskStates[taskIndex] as TaskState;
      if (state.status !== "pending") continue;
      activeTask = state;
      startTask(state);
      emit({ type: "task.started", task: taskWire(state) });
      const taskText = `${state.plan.title} ${state.plan.goal}`;
      const taskApps = detectRequiredComposioToolkits(taskText);
      const messageApps =
        taskApps.length === 0
          ? contextual
            ? detectContextToolkits(contextualText)
            : detectRequiredComposioToolkits(`${latest}\n${contextualText}`)
          : [];
      const requiredForTask = [
        ...new Set([
          ...requiredToolkits,
          ...[...taskApps, ...messageApps].map(
            (id) => composioToolkit(id)?.name ?? id,
          ),
        ]),
      ];
      const missingTaskApps = requiredForTask.filter(
        (name) =>
          !broker
            .all()
            .some((capability) => capabilityMatchesApp(capability, name)),
      );
      if (missingTaskApps.length > 0) {
        const label = appListLabel(missingTaskApps);
        closeActive(
          "error",
          `Couldn’t reach ${label}.`,
          `I hit a connection problem with ${label} just now, so I couldn’t finish this step.`,
        );
        continue;
      }
      let rounds = 0;
      let nudges = 0;
      let closed = false;

      while (!closed) {
        if (abortCheck()) return { completed: true };
        if (rounds >= v16TaskMaxRounds()) {
          closeActive("error", "Ran out of attempts.", "This task took too many rounds.");
          closed = true;
          break;
        }
        if (state.steps.length >= v16TaskMaxSteps()) {
          closeActive("error", "Reached the step limit.", "This task took too many steps.");
          closed = true;
          break;
        }
        const selectedCapabilities = capabilitiesForSelection(
          broker.all(),
          toolSelection?.get(state.plan.index),
        );
        const coreCapabilities = broker.all().filter((capability) =>
          CORE_TOOL_NAMES.has(capability.modelName),
        );
        const shortlist = selectedCapabilities
          ? [...coreCapabilities, ...selectedCapabilities]
          : broker.shortlist(
              broker.all(),
              state.plan,
              latest,
              undefined,
              requiredForTask,
            );
        const tools = [
          taskCompleteSpec,
          ...(v16TaskAddEnabled() ? [taskAddSpec] : []),
          ...broker.specs(shortlist),
        ];
        const afterStepId = state.steps[state.steps.length - 1]?.id;
        const reasoning = reasoningStream("task", state.plan.id, afterStepId);
        const commentary = commentaryStream(state.plan.id);
        const result = await runRound(
          {
            messages: [
              {
                role: "system",
                content: workPrompt({
                  context,
                  tasks: taskStates.map((task) => task.plan),
                  current: state,
                  index: state.plan.index,
                  total: taskStates.length,
                  stepCount: state.steps.length,
                  researchMode: input.researchMode,
                  requiredToolkits: requiredForTask,
                }),
              },
              ...history,
              ...workMessages,
            ],
            tools,
            toolChoice: "auto",
            maxTokens: 6_000,
            temperature: v16TemperatureWork(),
            reasoningEffort: v16WorkReasoning(),
          },
          { onReasoning: reasoning.push, onContent: commentary.push },
          "work",
        );
        reasoning.finish();
        const spoken = commentary.finish();
        if (spoken) commentaryTaken.push(spoken);
        rounds += 1;

        if (abortCheck()) return { completed: true };

        const calls = result.toolCalls.map((call) => ({
          ...call,
          id: call.id || `call_${randomUUID()}`,
        }));

        if (calls.length === 0) {
          nudges += 1;
          if (nudges > v16TaskNudges()) {
            closeActive(
              "error",
              "The task stopped making progress.",
              "The model did not use an action or close the task.",
            );
            closed = true;
            break;
          }
          workMessages.push(assistantToolMessage(result.content, []));
          workMessages.push({
            role: "user",
            content:
              "If this task is complete, call task_complete. If it is not, use an action to continue. Do not write the final answer yet.",
          });
          continue;
        }

        const completeCall = calls.find(
          (call) => call.name === TASK_COMPLETE_TOOL,
        );
        const controlCalls = calls.filter(
          (call) => call.name === TASK_ADD_TOOL,
        );
        const actionCalls = calls.filter(
          (call) =>
            call.name !== TASK_COMPLETE_TOOL &&
            call.name !== TASK_ADD_TOOL &&
            call.name !== TASK_PLAN_TOOL,
        );
        workMessages.push(assistantToolMessage(result.content, calls));
        for (const call of calls.filter((entry) => entry.name === TASK_PLAN_TOOL)) {
          workMessages.push(
            toolResult(
              call.id,
              "The plan is already set. Continue with the current task or call task_complete.",
            ),
          );
        }

        if (completeCall && calls.length > 1) {
          workMessages.push(
            toolResult(
              completeCall.id,
              "Finish the task in a separate step after seeing the results of the other actions.",
            ),
          );
        }

        for (const call of actionCalls) {
          if (toolCallsUsed >= v16ToolBudget()) {
            workMessages.push(
              toolResult(
                call.id,
                "The action budget for this turn is exhausted. Close the task or mark it failed.",
              ),
            );
            continue;
          }
          const capability = broker
            .all()
            .find((entry) => entry.modelName === call.name);
          if (!capability) {
            workMessages.push(
              toolResult(
                call.id,
                "That action is not available. Use one of the actions offered or explain the limitation.",
              ),
            );
            continue;
          }
          const parsed = parseToolArguments(call.arguments);
          if (parsed.error) {
            workMessages.push(
              toolResult(
                call.id,
                `The action arguments are invalid: ${parsed.error}. Retry with valid JSON.`,
              ),
            );
            continue;
          }
          const key = actionKey(capability.id, parsed.args);
          if (isWriteRisk(capability.risk)) {
            const prior = actionCache.writeBlocker(key);
            if (prior) {
              workMessages.push(
                toolResult(
                  call.id,
                  [
                    "ALREADY ATTEMPTED — do not repeat this exact action.",
                    prior.ok
                      ? "It reported success."
                      : prior.ambiguous
                        ? "It reported an error but may still have completed."
                        : "It reported a failure.",
                    prior.warning ?? "",
                    prior.evidence.length > 0
                      ? `EVIDENCE: ${evidenceDigest(prior.evidence)}`
                      : "",
                    "Verify it with a read action, or report the outcome. Never run the same write twice.",
                  ]
                    .filter(Boolean)
                    .join("\n"),
                ),
              );
              continue;
            }
          }
          if (isReadRisk(capability.risk)) {
            const cached = actionCache.cachedRead(key);
            if (cached) {
              workMessages.push(
                toolResult(
                  call.id,
                  [
                    "CACHED RESULT — this read already ran in this turn.",
                    cached.summary,
                    cached.content,
                    cached.evidence.length > 0
                      ? `EVIDENCE: ${evidenceDigest(cached.evidence)}`
                      : "",
                  ]
                    .filter(Boolean)
                    .join("\n"),
                ),
              );
              continue;
            }
          }
          toolCallsUsed += 1;
          ctx.metrics.toolCalls += 1;
          const stepId = `step_${randomUUID()}`;
          const startedStepAt = Date.now();
          const step: TaskStep = {
            id: stepId,
            taskId: state.plan.id,
            kind: capability.kind,
            display: capability.display,
            status: "running",
            evidence: [],
            startedAt: startedStepAt,
            capabilityId: capability.id,
            risk: capability.risk,
          };
          addStep(state, step);
          emit({ type: "step.started", step: stepWire(step) });
          const execution = await executeCapability({
            broker,
            capability,
            args: parsed.args,
            ctx,
            owner,
            turnId,
            state,
            step,
            emit,
            log,
            timeZone: input.timeZone,
          });
          const stepStatus: StepStatus = execution.skipped
            ? "skipped"
            : execution.ok
              ? "done"
              : "error";
          finishStep(step, {
            status: stepStatus,
            display: {
              ...step.display,
              title: displayTitle(step.display, stepStatus === "done"),
            },
            evidence: execution.evidence,
            ...(execution.error ? { error: execution.error } : {}),
            ...(execution.warning ? { warning: execution.warning } : {}),
            ...(execution.ambiguous ? { ambiguous: true } : {}),
            durationMs: Math.max(0, Date.now() - startedStepAt),
          });
          emit({
            type: "step.completed",
            id: step.id,
            taskId: step.taskId,
            status: step.status,
            display: step.display,
            ...(step.evidence.length > 0 ? { evidence: step.evidence } : {}),
            ...(step.error ? { error: step.error } : {}),
          });
          const summary = execution.summary || step.display.title;
          workMessages.push(
            toolResult(
              call.id,
              [
                execution.ok ? "OK" : execution.skipped ? "CANCELLED" : "FAILED",
                summary,
                execution.content,
                execution.evidence.length > 0
                  ? `EVIDENCE: ${evidenceDigest(execution.evidence)}`
                  : "",
                execution.warning ? `WARNING: ${execution.warning}` : "",
                execution.ambiguous
                  ? "This action may have completed. Verify before retrying."
                  : "",
              ]
                .filter(Boolean)
                .join("\n"),
            ),
          );
          if (isWriteRisk(capability.risk)) {
            actionCache.recordWrite(key, execution);
          } else if (isReadRisk(capability.risk)) {
            actionCache.recordRead(key, execution);
          }
          if (execution.parts && execution.parts.length > 0) {
            workMessages.push({
              role: "user",
              content: [
                { type: "text", text: "The action returned this image." },
                ...execution.parts,
              ],
            });
          }
        }

        for (const call of controlCalls) {
          if (taskStates.length >= v16TaskMaxTasks()) {
            workMessages.push(
              toolResult(
                call.id,
                "The task limit for this turn is reached. Continue with the existing tasks.",
              ),
            );
            continue;
          }
          const parsed = parseTaskAdd(parseToolArguments(call.arguments).args);
          if (!parsed.ok) {
            workMessages.push(toolResult(call.id, parsed.error));
            continue;
          }
          const plan: PlannedTask = {
            id: `task-${taskStates.length + 1}`,
            index: taskStates.length + 1,
            title: parsed.value.title,
            goal: parsed.value.goal,
            doneWhen: parsed.value.doneWhen,
          };
          taskStates.push(createTaskState(plan));
          emit({ type: "task.added", task: plannedWire(plan) });
          workMessages.push(
            toolResult(call.id, `Added task ${plan.index}: ${plan.title}`),
          );
        }

        if (completeCall && calls.length === 1) {
          const parsed = parseTaskComplete(parseToolArguments(completeCall.arguments).args);
          if (!parsed.ok) {
            workMessages.push(toolResult(completeCall.id, parsed.error));
            nudges += 1;
            if (nudges > v16TaskNudges()) {
              closeActive("error", "The task could not be closed.", parsed.error);
              closed = true;
            }
            continue;
          }
          const invalid = completionError(state, parsed.value.status);
          if (invalid) {
            workMessages.push(toolResult(completeCall.id, invalid));
            nudges += 1;
            if (nudges > v16TaskNudges()) {
              closeActive("error", "The task could not be completed.", invalid);
              closed = true;
            }
            continue;
          }
          closeTask(state, parsed.value.status === "done" ? "done" : "error", parsed.value.summary);
          emit({
            type: "task.completed",
            id: state.plan.id,
            status: state.status,
            durationMs: state.durationMs ?? 0,
            summary: state.summary,
            ...(state.evidence.length > 0 ? { evidence: state.evidence } : {}),
          });
          workMessages.push(
            toolResult(
              completeCall.id,
              `Task ${state.plan.index} closed as ${state.status}.`,
            ),
          );
          if (parsed.value.handoff) {
            const clean = emitCompletedCommentary(parsed.value.handoff, state.plan.id);
            if (clean) commentaryTaken.push(clean);
          }
          activeTask = null;
          closed = true;
          break;
        }
      }
      if (abortCheck()) return { completed: true };
    }

    for (const state of openTasks(taskStates)) {
      closeTask(state, "skipped", "Skipped because the turn ended.");
      emit({
        type: "task.completed",
        id: state.plan.id,
        status: "skipped",
        durationMs: 0,
        summary: state.summary,
      });
    }
    if (activeTask) {
      closeActive("cancelled", "The turn ended.");
    }

    const answerReasoning = reasoningStream("answer");
    const { result, text } = await answerOnce(
      answerPrompt({
        context,
        tasks: taskStates,
        commentary: commentaryTaken,
        researchMode: input.researchMode,
      }),
      v16MaxOutputTokens(),
      v16TemperatureAnswer(),
      v16AnswerReasoning(),
      answerReasoning.push,
    );
    answerReasoning.finish();
    const answer = text || result.content;
    if (!answer.trim()) {
      emit({
        type: "error",
        code: "empty_answer",
        message: "Rocko could not produce an answer. Please try again.",
        recoverable: true,
      });
      finish("error", result.finishReason ?? undefined);
      return { completed: false };
    }
    const verified = verifyAnswer({ answer, tasks: taskStates });
    if (verified.removedClaim) {
      emit({
        type: "notice",
        level: "warning",
        text: "I removed a claim I could not verify.",
        code: "claim.removed",
      });
    }
    emit({
      type: "answer.completed",
      text: verified.answer,
      citations: verified.citations,
      verification: verified.verification,
    });
    ctx.metrics.outputChars = verified.answer.length;
    const failures = failedOrSkipped(taskStates);
    if (failures.length > 0) {
      log(`turn finished with ${failures.length} failed/skipped task(s)`);
    }
    finish("done", result.finishReason ?? undefined);
    return { completed: true };
  } catch (error) {
    if (ctx.signal.aborted) {
      if (activeTask) closeActive("cancelled", "Stopped by the user.");
      finish("cancelled");
      return { completed: true };
    }
    const detail = error instanceof Error ? error.message : String(error);
    log(`turn failed · ${detail.slice(0, 300)}`);
    if (activeTask) {
      closeActive("error", "The task stopped because of an error.", detail.slice(0, 300));
    }
    emit({
      type: "error",
      code: "turn_failed",
      message: "Rocko couldn't finish this turn. Please try again.",
      recoverable: true,
    });
    finish("error");
    return { completed: false };
  }
}

async function executeCapability(input: {
  broker: ToolBroker;
  capability: Capability;
  args: Record<string, unknown>;
  ctx: V16Context;
  owner: string;
  turnId: string;
  state: TaskState;
  step: TaskStep;
  emit: (event: RockoV16EventBody) => void;
  log: (line: string) => void;
  timeZone?: string;
}): Promise<CapabilityExecution> {
  const capabilityContext: CapabilityContext = {
    userId: input.owner,
    turnId: input.turnId,
    taskId: input.state.plan.id,
    stepId: input.step.id,
    signal: input.ctx.signal,
    ...(input.timeZone ? { timeZone: input.timeZone } : {}),
    emit: (event) => {
      if (event && typeof event === "object" && "type" in event) {
        input.emit(event as RockoV16EventBody);
      }
    },
    log: input.log,
    confirm: async (action) => {
      input.emit({ type: "phase", phase: "awaiting_confirmation" });
      input.emit({
        type: "step.updated",
        id: input.step.id,
        taskId: input.step.taskId,
        status: "awaiting_confirmation",
      });
      const gate = waitForAction({ owner: input.owner, turnId: input.turnId });
      input.emit({
        type: "action.confirmation_required",
        action: {
          id: gate.id,
          taskId: input.state.plan.id,
          stepId: input.step.id,
          capabilityId: input.capability.id,
          display: input.step.display,
          fields: action.fields,
          risk: action.risk,
          ...(action.preview ? { preview: action.preview } : {}),
        },
      });
      const result = await raceGate(gate.promise, input.ctx.signal);
      input.emit({ type: "phase", phase: "working" });
      input.emit({
        type: "step.updated",
        id: input.step.id,
        taskId: input.step.taskId,
        status: "running",
      });
      if (result.type === "approved") {
        input.emit({ type: "action.confirmed", id: gate.id });
        return true;
      }
      input.emit({ type: "action.rejected", id: gate.id });
      if (result.type === "timeout") {
        input.emit({
          type: "notice",
          level: "warning",
          text: "The confirmation timed out, so I didn’t make the change.",
          code: "confirmation.timeout",
        });
      }
      return false;
    },
    requestInput: async (fields: PendingInputField[]) => {
      input.emit({ type: "phase", phase: "awaiting_input" });
      input.emit({
        type: "step.updated",
        id: input.step.id,
        taskId: input.step.taskId,
        status: "awaiting_input",
      });
      const gate = waitForInput({ owner: input.owner, turnId: input.turnId });
      input.emit({
        type: "input.required",
        input: {
          id: gate.id,
          taskId: input.state.plan.id,
          stepId: input.step.id,
          capabilityId: input.capability.id,
          display: input.step.display,
          fields,
        },
      });
      const result = await raceGate(gate.promise, input.ctx.signal);
      input.emit({ type: "phase", phase: "working" });
      input.emit({
        type: "step.updated",
        id: input.step.id,
        taskId: input.step.taskId,
        status: "running",
      });
      if (result.type === "input") return result.values;
      if (result.type === "timeout") {
        input.emit({
          type: "notice",
          level: "warning",
          text: "The request for details timed out, so I stopped this step.",
          code: "input.timeout",
        });
      }
      return null;
    },
  };
  return input.broker.execute(input.capability.id, input.args, capabilityContext);
}
