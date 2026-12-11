import type {
  PlannedTaskWire,
  RockbotFileWire,
  RockbotHistoryMessage,
} from "../../shared/rockbot/events";
import type { RockbotConfig } from "../config";
import type { TurnEmitter } from "../events/bus";
import type { ModelClient, ChatMessage, AssistantMessage } from "../models/client";
import { collect, messageText } from "../models/client";
import { parseFallbackToolCalls } from "../models/fallback_parser";
import type { ToolRegistry } from "../tools/registry";
import { toProviderSpec, type FileState, type ToolContext, type WebProvider } from "../tools/base";
import { ToolExecutor, type ExecutedCall, type WriteAttempt } from "../tools/executor";
import type { PermissionGate } from "../permissions/gate";
import type { ConnectorRegistry } from "../connectors/registry";
import type { Sandbox } from "../sandbox/types";
import { fitMessages, estimateTokens, clip } from "../context/truncation";
import { workerPrompt, type PromptContext } from "../prompts/index";
import type { LoopCheckInput, LoopDecision, TaskOutcome } from "./planner_types";
import { addUsage } from "./planner_types";
import { cleanOutcomeLine } from "./outcome";

export interface WorkerDeps {
  config: RockbotConfig;
  client: ModelClient;
  fallbackClient?: ModelClient | null;
  registry: ToolRegistry;
  connectors: ConnectorRegistry;
  emitter: TurnEmitter;
  permissions: PermissionGate;
  sandbox: Sandbox;
  signal: AbortSignal;
  files: FileState;
  web?: WebProvider;
  context: PromptContext;
  history: RockbotHistoryMessage[];
  turnSummaries: string[];
  latest: string;
  loopDecision?: (input: LoopCheckInput) => Promise<LoopDecision>;
  onUsage: (usage: Record<string, number> | null, model: string) => void;
  onError: (message: string, recoverable: boolean) => void;
  askUser: ToolContext["askUser"];
  startedAt: number;
}

export interface WorkerTaskResult {
  status: "done" | "failed" | "skipped";
  summary?: string;
  error?: string;
  replanReason?: string;
  artifacts: RockbotFileWire[];
  evidence: string[];
  steps: number;
  mutations: number;
}

interface StepResult {
  message: AssistantMessage;
  text: string;
  calls: { id: string; name: string; arguments: string }[];
}

function fromHistory(history: RockbotHistoryMessage[]): ChatMessage[] {
  return history.map((message) => ({
    role: message.role,
    content: clip(
      [
        message.content,
        (message.attachments ?? []).length > 0
          ? `[Attached: ${(message.attachments ?? []).map((file) => file.name).join(", ")}]`
          : "",
      ]
        .filter(Boolean)
        .join("\n\n"),
      message.role === "assistant" ? 4_000 : 8_000,
    ),
  }));
}

function assistantMessage(
  message: AssistantMessage,
  visibleText: string,
  calls: StepResult["calls"],
): ChatMessage {
  return {
    role: "assistant",
    content: visibleText || (calls.length > 0 ? null : message.content || null),
    ...(calls.length > 0
      ? {
          tool_calls: calls.map((call) => ({
            id: call.id,
            type: "function" as const,
            function: { name: call.name, arguments: call.arguments },
          })),
        }
      : {}),
  };
}

function toolMessage(callId: string, ok: boolean, output: string): ChatMessage {
  return {
    role: "tool",
    tool_call_id: callId,
    content: `${ok ? "[ok]" : "[error]"} ${clip(output, 6_000)}`,
  };
}

function lastLine(value: string): string {
  return cleanOutcomeLine(value);
}

function intentOnly(value: string): boolean {
  const clean = value.replace(/\s+/g, " ").trim();
  if (!clean || clean.length > 320) return false;
  return /^(?:i'll|i will|i’ll|let me|i'm going to|i am going to|next,? i|first,? i)\b/i.test(
    clean,
  );
}

function firstSentence(value: string): string {
  const clean = value.replace(/\s+/g, " ").trim();
  if (!clean) return "";
  const match = /^(.{20,160}?[.!?])(?:\s|$)/.exec(clean);
  return (match?.[1] ?? clean.slice(0, 160)).trim();
}

export function taskHintsAreReadOnly(
  task: PlannedTaskWire,
  registry: ToolRegistry,
  connectors: ConnectorRegistry,
): boolean {
  if (task.tools_hint.length === 0) return false;
  return task.tools_hint.every((hint) => {
    const spec = registry.get(hint)?.spec;
    const connector = connectors.find(hint);
    if (spec) {
      return (
        spec.readOnly === true ||
        spec.risk === "read" ||
        spec.risk === "network"
      );
    }
    return connector?.readOnly === true;
  });
}

const CONTENT_TASK =
  /\b(?:email|e-mail|message|reply|dm|post|tweet|caption|bio|about me|article|blog|newsletter|document|doc|report|essay|letter|script|screenplay|copy|draft|compose|write|summary|outline|notes?)\b/i;
const CONTENT_TOOL =
  /\b(?:gmail|outlook|slack|linkedin|twitter|x__|facebook|instagram|notion|docs|drive|mailchimp|substack)\b/i;
const CODE_TASK =
  /\b(?:code|function|bug|test|build|npm|python|typescript|javascript|sql|api|repo|commit|debug|refactor|parser|json|csv|yaml|xml|config)\b/i;

function isUserContentTask(task: PlannedTaskWire): boolean {
  const text = `${task.title} ${task.tools_hint.join(" ")}`;
  const code = CODE_TASK.test(text);
  if (code && !/\b(?:email|message|post|bio|article|blog|newsletter|document|report|essay|letter|screenplay)\b/i.test(text)) {
    return false;
  }
  return CONTENT_TASK.test(text) || CONTENT_TOOL.test(text);
}

export class Worker {
  private turnSteps = 0;
  private readonly actionLedger = new Set<string>();
  private readonly failureLedger = new Map<string, number>();
  private readonly toolFailureLedger = new Map<string, number>();
  private readonly writeLedger = new Map<string, WriteAttempt>();
  private readonly readEpoch = { value: 0 };

  constructor(private readonly deps: WorkerDeps) {}

  private isExternalWrite(name: string): boolean {
    const spec = this.deps.registry.get(name)?.spec;
    return Boolean(spec && spec.risk === "external" && spec.readOnly !== true);
  }

  private actionSummary(call: ExecutedCall): string {
    const spec = this.deps.registry.get(call.name)?.spec;
    const args = clip(JSON.stringify(call.args), 160);
    const first = call.result.output.split("\n").find((line) => line.trim());
    return `${spec?.label ?? call.name} ${call.result.ok ? "ok" : "error"}${
      args ? ` ${args}` : ""
    }${!call.result.ok && first ? ` — ${clip(first, 140)}` : ""}`;
  }

  private hintsAreReadOnly(task: PlannedTaskWire): boolean {
    return taskHintsAreReadOnly(
      task,
      this.deps.registry,
      this.deps.connectors,
    );
  }

  private reasoningFor(task: PlannedTaskWire): WorkerDeps["config"]["workerReasoning"] {
    if (task.difficulty === "hard") return this.deps.config.workerReasoning;
    if (task.difficulty === "easy") return this.deps.config.workerReasoningEasy;
    if (!task.difficulty && this.hintsAreReadOnly(task)) {
      return this.deps.config.workerReasoningEasy;
    }
    return this.deps.config.workerReasoning;
  }

  async runTask(input: {
    task: PlannedTaskWire;
    plan: PlannedTaskWire[];
    index: number;
    total: number;
    previous?: TaskOutcome;
  }): Promise<WorkerTaskResult> {
    const startedAt = Date.now();
    let taskSuccessfulWrites = 0;
    let taskConsecutiveFailures = 0;
    let taskLoopCheckPending = false;
    const taskRecentActions: string[] = [];
    const { config, emitter } = this.deps;
    const reasoningEffort = this.reasoningFor(input.task);
    const system = workerPrompt({
      context: "",
      plan: input.plan,
      task: input.task,
      index: input.index,
      total: input.total,
      step: 0,
      ...(input.previous
        ? {
            previous: {
              title: input.previous.title,
              status: input.previous.status,
              ...(input.previous.summary ? { summary: input.previous.summary } : {}),
            },
          }
        : {}),
      connectorTools: this.deps.connectors.loadedNames(),
    });
    const connectedSources = this.deps.context.connectors
      .filter((connector) => connector.connected)
      .map((connector) => connector.name);
    const skillNames = this.deps.context.skills
      .filter((skill) => (skill.instructions ?? "").trim().length > 0)
      .map((skill) => skill.name);
    const contextBlock = [
      this.deps.context.userName ? `The user's name is ${this.deps.context.userName}.` : "",
      this.deps.context.workspace ? `Workspace: ${this.deps.context.workspace}.` : "",
      this.deps.context.date ? `Today: ${this.deps.context.date}.` : "",
      this.deps.context.researchMode ? "Deep research was requested." : "",
      this.deps.context.attachmentContext?.trim()
        ? this.deps.context.attachmentContext.trim()
        : "",
      connectedSources.length > 0
        ? `Connected sources: ${connectedSources.join(", ")}. Use connectors_status for setup or availability questions.`
        : "",
      skillNames.length > 0
        ? `Saved skills: ${skillNames.join(", ")}. If a skill matches this task, call skill_load for its full instructions.`
        : "",
    ]
      .filter(Boolean)
      .join("\n");
    const styleSkill = this.deps.context.skills.find(
      (skill) =>
        skill.id === "user_style" ||
        skill.name.trim().toLowerCase() === "user style",
    );
    const contentTask = isUserContentTask(input.task);
    const userContentStyle =
      styleSkill?.instructions?.trim() && contentTask
        ? [
            "USER CONTENT STYLE (apply only to content written or sent as the user, never to commentary or the final chat answer):",
            styleSkill.instructions.trim(),
            "Always use correct spelling and grammar. Never copy the user's typos or mistakes. Never use em dashes or en dashes; use commas, full stops or parentheses.",
          ].join("\n")
        : "";
    let messages: ChatMessage[] = [
      {
        role: "system",
        content: `${system}\n\n${contextBlock}${userContentStyle ? `\n\n${userContentStyle}` : ""}`.trim(),
      },
      ...fromHistory(this.deps.history),
      {
        role: "user",
        content: `Carry out task ${input.index}: ${input.task.title}. Use tools now, or reply with the one-line outcome if it is already done.`,
      },
    ];
    messages = this.fit(messages);
    let lastText = "";
    let step = 0;
    let artifacts: RockbotFileWire[] = [];
    const evidence: string[] = [];
    let replanReason: string | null = null;
    let taskHadTools = false;
    let nudged = false;
    let budgetNudged = false;
    let mutations = 0;
    const previewedCalls = new Set<string>();
    const cancelPreviews = async (ids: string[]): Promise<void> => {
      for (const callId of ids) {
        previewedCalls.delete(callId);
        await emitter.emit(
          {
            type: "tool_preview_end",
            data: { callId, cancelled: true },
          },
          input.task.id,
        );
      }
    };

    while (step < config.maxStepsPerTask) {
      if (this.deps.signal.aborted) {
        return {
          status: "skipped",
          summary: "Stopped by the user.",
          artifacts,
          evidence,
          steps: step,
          mutations,
        };
      }
      if (this.turnSteps >= config.maxTurnSteps) {
        return {
          status: "failed",
          summary: lastText ? lastLine(lastText) : undefined,
          error: "The turn reached its step budget before this task finished.",
          artifacts,
          evidence,
          steps: step,
          mutations,
        };
      }
      if (Date.now() - this.deps.startedAt > config.maxWallMs) {
        return {
          status: "failed",
          summary: lastText ? lastLine(lastText) : undefined,
          error: "The turn reached its time budget before this task finished.",
          artifacts,
          evidence,
          steps: step,
          mutations,
        };
      }
      this.turnSteps += 1;
      step += 1;
      const wrapAt =
        config.maxStepsPerTask >= 8 ? config.maxStepsPerTask - 4 : Number.POSITIVE_INFINITY;
      if (!budgetNudged && step >= wrapAt) {
        budgetNudged = true;
        messages.push({
          role: "user",
          content:
            "You are close to this task's step budget. Stop exploring. Finish the current artifact, mark deliverable files with send_file, and reply with one short handoff line naming the exact files produced and anything that remains.",
        });
      }
      const thinkingId = `think_${input.task.id}_${step}`;
      let reasoning = "";
      let textSeen = false;
      let reasoningSeen = false;
      let toolSeen = false;
      const stepPreviews: string[] = [];
      const thinkingEnabled = config.thinkingMode !== "off";
      const liveText =
        config.liveWorkerTrace && config.toolMode === "native";
      let traceTextStarted = false;
      let thinkingFinished = false;
      let pendingThinking = "";
      let lastThinkingEmit = 0;

      const flushThinkingDelta = async (force = false) => {
        if (!thinkingEnabled || !pendingThinking) {
          return;
        }
        const now = Date.now();
        if (!force && now - lastThinkingEmit < 80 && pendingThinking.length < 800) {
          return;
        }
        const chunk = pendingThinking;
        pendingThinking = "";
        lastThinkingEmit = now;
        await emitter.emit(
          {
            type: "thinking_delta",
            data: { id: thinkingId, taskId: input.task.id, step, delta: chunk },
          },
          input.task.id,
        );
      };

      const finishThinking = async () => {
        if (!thinkingEnabled || thinkingFinished) return;
        thinkingFinished = true;
        await flushThinkingDelta(true);
        await emitter.emit(
          {
            type: "thinking",
            data: {
              id: thinkingId,
              taskId: input.task.id,
              step,
              text: clip(reasoning, 4_000),
              summary: firstSentence(reasoning),
              streaming: false,
            },
          },
          input.task.id,
        );
      };

      if (thinkingEnabled) {
        await emitter.emit(
          {
            type: "thinking",
            data: {
              id: thinkingId,
              taskId: input.task.id,
              step,
              text: "",
              streaming: true,
            },
          },
          input.task.id,
        );
      }

      const callModel = async (client: ModelClient) =>
        collect(
          client.stream(
            messages,
            config.toolMode === "native"
              ? this.deps.registry.specs().map(toProviderSpec)
              : null,
            {
              temperature: contentTask ? (styleSkill?.temperature ?? 0.2) : 0.2,
              maxTokens: 12_000,
              reasoningEffort,
              signal: this.deps.signal,
            },
          ),
          {
            onReasoning: async (delta) => {
              reasoning += delta;
              reasoningSeen = true;
              if (config.thinkingMode === "raw") {
                pendingThinking += delta;
                await flushThinkingDelta();
              }
            },
            onText: async (delta: string) => {
              textSeen = true;
              if (!liveText) return;
              const separator =
                reasoning && !traceTextStarted ? "\n\n" : "";
              traceTextStarted = true;
              reasoning += separator + delta;
              pendingThinking += separator + delta;
              await flushThinkingDelta();
            },
            onToolCall: async (_delta, call) => {
              if (config.toolPreview && call.id && call.name) {
                toolSeen = true;
                if (!previewedCalls.has(call.id)) {
                  previewedCalls.add(call.id);
                  stepPreviews.push(call.id);
                  const spec = this.deps.registry.get(call.name)?.spec;
                  await emitter.emit(
                    {
                      type: "tool_preview",
                      data: {
                        callId: call.id,
                        tool: call.name,
                        ...(spec?.label ? { label: spec.label } : {}),
                        ...(spec ? { risk: spec.risk } : {}),
                        taskId: input.task.id,
                      },
                    },
                    input.task.id,
                  );
                }
              }
            },
          },
        );

      let message: AssistantMessage;
      try {
        message = await callModel(this.deps.client);
      } catch (error) {
        if (this.deps.signal.aborted) {
          await cancelPreviews(stepPreviews);
          await finishThinking();
          return {
            status: "skipped",
            summary: "Stopped by the user.",
            artifacts,
            evidence,
            steps: step,
            mutations,
          };
        }
        if (
          this.deps.fallbackClient &&
          this.deps.fallbackClient.model !== this.deps.client.model &&
          !textSeen &&
          !reasoningSeen &&
          !toolSeen
        ) {
          try {
            message = await callModel(this.deps.fallbackClient);
          } catch (fallbackError) {
            await cancelPreviews(stepPreviews);
            await finishThinking();
            const detail =
              fallbackError instanceof Error
                ? fallbackError.message.slice(0, 300)
                : "model error";
            this.deps.onError(`The model could not continue: ${detail}`, true);
            return {
              status: "failed",
              error: detail,
              artifacts,
              evidence,
              steps: step,
              mutations,
            };
          }
        } else {
          await cancelPreviews(stepPreviews);
          await finishThinking();
          const detail =
            error instanceof Error ? error.message.slice(0, 300) : "model error";
          this.deps.onError(`The model could not continue: ${detail}`, true);
          return {
            status: "failed",
            error: detail,
            artifacts,
            evidence,
            steps: step,
            mutations,
          };
        }
      }
      this.deps.onUsage(message.usage, this.deps.client.model);

      if (this.deps.signal.aborted) {
        await cancelPreviews(stepPreviews);
        await finishThinking();
        return {
          status: "skipped",
          summary: "Stopped by the user.",
          artifacts,
          evidence,
          steps: step,
          mutations,
        };
      }

      let visible = message.content;
      let calls = message.toolCalls;
      if (config.toolMode === "json_fallback") {
        const parsed = parseFallbackToolCalls(message.content);
        visible = parsed.text;
        calls = parsed.calls;
      }
      lastText = visible.trim() || lastText;
      if (visible.trim() && !(liveText && textSeen)) {
        reasoning = reasoning
          ? `${reasoning}\n\n${visible.trim()}`
          : visible.trim();
      }
      await finishThinking();

      if (calls.length === 0) {
        if (!taskHadTools && intentOnly(visible)) {
          if (!nudged && !this.deps.signal.aborted) {
            nudged = true;
            messages.push({ role: "assistant", content: visible });
            messages.push({
              role: "user",
              content:
                "You have not carried out the task yet. Use the available tools now, or return the finished outcome with evidence. Do not answer with a plan.",
            });
            continue;
          }
          return {
            status: "failed",
            error: "No action was taken after a nudge.",
            artifacts,
            evidence,
            steps: step,
            mutations,
          };
        }
        return {
          status: "done",
          summary: lastLine(visible) || "Completed.",
          artifacts,
          evidence,
          steps: step,
          mutations,
        };
      }

      taskHadTools = true;
      messages.push(assistantMessage(message, visible, calls));
      const requestedWrites = calls.filter((call) =>
        this.isExternalWrite(call.name),
      );
      if (taskLoopCheckPending && requestedWrites.length > 0) {
        let decision: LoopDecision = {
          continue: true,
          reason: "Progress guard unavailable; continuing.",
        };
        if (this.deps.loopDecision) {
          decision = await this.deps.loopDecision({
            latest: this.deps.latest,
            taskTitle: input.task.title,
            planTitles: input.plan.map((task) => task.title),
            successfulWrites: taskSuccessfulWrites,
            consecutiveFailures: taskConsecutiveFailures,
            recentActions: taskRecentActions.slice(-12),
            requestedWrites: requestedWrites.length,
            requestedTools: [...new Set(requestedWrites.map((call) => call.name))],
          });
        }
        if (!decision.continue) {
          await cancelPreviews(stepPreviews);
          const reason =
            decision.reason?.trim() ||
            "The progress guard stopped this task.";
          return {
            status: "failed",
            summary: lastText ? lastLine(lastText) : undefined,
            error: `Progress guard stopped the task: ${reason}`,
            replanReason: `Progress guard stopped the task: ${reason}`,
            artifacts,
            evidence,
            steps: step,
            mutations,
          };
        }
        taskLoopCheckPending = false;
        taskSuccessfulWrites = 0;
      }
      const executor = new ToolExecutor(this.deps.registry, {
        sandbox: this.deps.sandbox,
        workspaceRoot: this.deps.context.workspace,
        emitter,
        taskId: input.task.id,
        signal: this.deps.signal,
        permissions: this.deps.permissions,
        connectors: this.deps.connectors,
        files: this.deps.files,
        ...(this.deps.web ? { web: this.deps.web } : {}),
        maxOutputChars: config.maxOutputChars,
        maxOutputLines: config.maxOutputLines,
        replan: (reason) => {
          replanReason = reason;
        },
        askUser: this.deps.askUser,
        concurrency: config.sandbox.concurrency,
        actionLedger: this.actionLedger,
        failureLedger: this.failureLedger,
        toolFailureLedger: this.toolFailureLedger,
        writeLedger: this.writeLedger,
        readEpoch: this.readEpoch,
      });
      let executed: ExecutedCall[];
      try {
        executed = await executor.run(
          calls.map((call) => ({
            callId: call.id,
            name: call.name,
            arguments: call.arguments,
          })),
        );
      } catch (error) {
        await cancelPreviews(stepPreviews);
        throw error;
      }
      const emittedCalls = new Set(
        executed
          .filter((call) => call.emitted !== false)
          .map((call) => call.callId),
      );
      const stalePreviews = stepPreviews.filter(
        (callId) => !emittedCalls.has(callId),
      );
      if (stalePreviews.length > 0) {
        await cancelPreviews(stalePreviews);
      }
      for (const call of executed) {
        const spec = this.deps.registry.get(call.name)?.spec;
        const mutated =
          call.result.ok &&
          spec !== undefined &&
          spec.readOnly !== true &&
          spec.risk !== "read" &&
          spec.risk !== "network";
        if (mutated) mutations += 1;
        if (call.result.ok) {
          taskConsecutiveFailures = 0;
          if (this.isExternalWrite(call.name)) {
            taskSuccessfulWrites += 1;
          }
        } else {
          taskConsecutiveFailures += 1;
        }
        taskRecentActions.push(this.actionSummary(call));
        if (taskRecentActions.length > 12) taskRecentActions.shift();
        messages.push(toolMessage(call.callId, call.result.ok, call.result.output));
        evidence.push(
          `${call.name} ${call.result.ok ? "ok" : "error"}: ${clip(call.result.output, 1_500)}`,
        );
        if (call.result.artifacts) artifacts = [...artifacts, ...call.result.artifacts];
      }
      if (taskConsecutiveFailures >= config.maxConsecutiveToolFailures) {
        const error = `${taskConsecutiveFailures} consecutive tool actions failed. Stop retrying and report the blocker.`;
        return {
          status: "failed",
          summary: lastText ? lastLine(lastText) : undefined,
          error,
          replanReason: error,
          artifacts,
          evidence,
          steps: step,
          mutations,
        };
      }
      if (taskSuccessfulWrites >= config.loopGuardAfterWrites) {
        taskLoopCheckPending = true;
      }
      if (replanReason) {
        return {
          status: "failed",
          summary: lastText ? lastLine(lastText) : undefined,
          error: `Replan requested: ${replanReason}`,
          replanReason,
          artifacts,
          evidence,
          steps: step,
          mutations,
        };
      }
      messages = this.fit(messages);
    }
    return {
      status: "failed",
      summary: lastText ? lastLine(lastText) : undefined,
      error: `The task reached its step budget after ${step} steps.`,
      artifacts,
      evidence,
      steps: step,
      mutations,
    };
  }

  async directAnswer(input: {
    prompt: string;
    onDelta: (delta: string) => Promise<void>;
  }): Promise<{ text: string; usage: Record<string, number> | null }> {
    const { config } = this.deps;
    let text = "";
    const messages: ChatMessage[] = [
      { role: "system", content: input.prompt },
      ...fromHistory(this.deps.history),
      { role: "user", content: "Answer now." },
    ];
    const run = async (client: ModelClient) =>
      collect(
        client.stream(this.fit(messages), null, {
          temperature: 0.6,
          maxTokens: 8_000,
          reasoningEffort: config.finalReasoning,
          signal: this.deps.signal,
        }),
        {
          onText: async (delta) => {
            text += delta;
            await input.onDelta(delta);
          },
        },
      );
    let message: AssistantMessage;
    try {
      message = await run(this.deps.client);
    } catch (error) {
      const fallback = this.deps.fallbackClient;
      if (
        fallback &&
        fallback.model !== this.deps.client.model &&
        !text
      ) {
        message = await run(fallback);
      } else {
        throw error;
      }
    }
    this.deps.onUsage(message.usage, this.deps.client.model);
    return { text: message.content || text, usage: message.usage };
  }

  async finalReply(input: {
    prompt: string;
    onDelta: (delta: string) => Promise<void>;
  }): Promise<{ text: string; usage: Record<string, number> | null }> {
    return this.directAnswer(input);
  }

  private fit(messages: ChatMessage[]): ChatMessage[] {
    if (messages.length <= 2) return messages;
    const system = messages[0];
    if (!system) return fitMessages(messages, this.deps.config.contextMaxTokens);
    const rest = fitMessages(messages.slice(1), this.deps.config.contextMaxTokens - estimateTokens(messageText(system.content)), {
      keepLast: 8,
      stub: () => "[older tool output omitted; refer to the files or re-read if needed]",
    });
    return [system, ...rest];
  }
}

