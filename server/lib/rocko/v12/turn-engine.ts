import { cleanAnswer } from "../v11/engine/hygiene";
import { calculate } from "../v11/engine/calculator";
import type {
  SourceRef,
  ToolOutcome,
  ToolRegistry,
  ToolRunContext,
  ToolSpec,
  TurnMessage,
  TurnModelClient,
  TurnModelDelta,
  TurnToolCall,
} from "../v11/engine/types";
import type { V12Plan, V12Task, V12TaskResult } from "./contracts";
import type { V12TurnRequest } from "./contracts";
import { buildTaskSystem } from "./prompts";
import { recordStep, type V12Ledger } from "./context";
import { planEvidenceWave } from "./evidence";
import type { V12Steward, V12ToolNote } from "./steward";
import { taskCheck } from "./verify";

interface CollectedRound {
  text: string;
  finishReason: string | null;
  calls: TurnToolCall[];
}

interface ToolCallParts {
  id?: string;
  name?: string;
  arguments: string;
  order: number;
}

export interface V12TurnDeps {
  model: TurnModelClient;
  tools: ToolRegistry;
  emit: (event: import("../v11/engine/types").TurnEvent) => void;
  signal: AbortSignal;
  maxTaskTurns: number;
  maxTaskTokens: number;
  maxAnswerTokens: number;
  maxEvidenceWaves: number;
  temperature: number;
  reasoningEffort: "none" | "high";
  today: string;
  request: V12TurnRequest;
  plan: V12Plan;
  ledger: V12Ledger;
  memory?: string;
  steward?: V12Steward;
  connectors?: string[];
  skills?: string[];
  mcpTools?: string[];
  mcpConfigured?: boolean;
  mcpRequested?: boolean;
  hasSandbox?: boolean;
  /** The host will run the context steward and ledger update after a wave. */
  deferLedger?: boolean;
  decisionTimeoutMs: number;
  log: (line: string) => void;
}

function abortIfNeeded(signal: AbortSignal): void {
  if (signal.aborted) throw new Error("aborted");
}

function mergeToolDeltas(
  store: Map<number, ToolCallParts>,
  deltas: TurnModelDelta["toolCalls"],
): void {
  for (const delta of deltas ?? []) {
    const index = Number.isInteger(delta.index) ? delta.index : store.size;
    const current = store.get(index) ?? { arguments: "", order: index };
    if (delta.id) current.id = delta.id;
    if (delta.name && !current.name) current.name = delta.name;
    if (delta.arguments) current.arguments += delta.arguments;
    store.set(index, current);
  }
}

function parseArguments(raw: string): Record<string, unknown> {
  if (!raw.trim()) return {};
  try {
    const parsed: unknown = JSON.parse(raw);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

function toolPayload(specs: ToolSpec[]): unknown[] {
  return specs.map((spec) => ({
    type: "function",
    function: {
      name: spec.name,
      description: spec.description,
      parameters: spec.parameters,
    },
  }));
}

function expressionFrom(text: string): string {
  const match = text.match(/(\d[\d\s,.]*(?:[+\-*/x×÷%]\s*\d[\d\s,.]*)+)/);
  if (!match) return "";
  return match[1]
    .replace(/,/g, "")
    .replace(/[x×]/g, "*")
    .replace(/÷/g, "/")
    .trim();
}

function specsForTask(all: ToolSpec[], task: V12Task): ToolSpec[] {
  if (task.tools === "none") return [];
  if (task.tools === "all") return all;
  if (task.tools === "compute") {
    return all.filter((spec) => spec.name === "calculator");
  }
  return all.filter(
    (spec) =>
      spec.name === "web_search" ||
      spec.name === "read_page" ||
      spec.name === "calculator",
  );
}

export async function runTask(input: {
  deps: V12TurnDeps;
  task: V12Task;
  turn: number;
  nextTask?: V12Task;
  dependencies: V12TaskResult[];
  baseMessages: TurnMessage[];
  sharedSources: SourceRef[];
  sharedPages: { url: string; title: string; chars: number }[];
  toolContext: ToolRunContext;
}): Promise<V12TaskResult> {
  const { deps, task, turn } = input;
  const startedAt = Date.now();
  const specs = specsForTask(deps.tools.specs(), task);
  const specsPayload = toolPayload(specs);
  const hasSearch = specs.some((spec) => spec.name === "web_search");
  const system = buildTaskSystem({
    today: deps.today,
    latest: deps.request.latest,
    ...(deps.memory ? { memory: deps.memory } : {}),
    plan: deps.plan,
    task,
    dependencies: input.dependencies,
    hasSearch,
    hasSources: input.sharedSources.length > 0,
    hasAttachments: Boolean(deps.request.attachmentText || deps.request.attachmentParts?.length),
    ledger: deps.ledger,
    ...(input.nextTask ? { nextTask: input.nextTask } : {}),
    ...(task.final && input.sharedSources.length > 0
      ? { sources: input.sharedSources }
      : {}),
    ...(deps.connectors ? { connectors: deps.connectors } : {}),
    ...(deps.skills ? { skills: deps.skills } : {}),
    ...(deps.mcpTools ? { mcpTools: deps.mcpTools } : {}),
    ...(deps.mcpConfigured ? { mcpConfigured: true } : {}),
    ...(deps.mcpRequested ? { mcpRequested: true } : {}),
    ...(deps.hasSandbox ? { hasSandbox: true } : {}),
    ...(deps.request.researchMode ? { researchMode: true } : {}),
  });
  const messages: TurnMessage[] = [
    { role: "system", content: system },
    ...input.baseMessages,
    {
      role: "user",
      content: [
        `CURRENT TASK (${task.kind}): ${task.goal}`,
        task.final
          ? "Write the complete final answer now."
          : "Complete only this task and return findings or output for the final writer.",
      ].join("\n\n"),
    },
  ];

  const taskSources: SourceRef[] = [];
  const beforeSources = input.sharedSources.length;
  const emit = (event: import("../v11/engine/types").TurnEvent) => {
    deps.emit({ ...event, turn } as import("../v11/engine/types").TurnEvent);
  };
  const toolContext: ToolRunContext = {
    ...input.toolContext,
    emit,
    sources: input.sharedSources,
    pages: input.sharedPages,
  };

  const showTask = deps.plan.multiStep && !task.final;
  const taskLabel =
    task.kind === "research"
      ? "Researching sources"
      : task.kind === "compare"
        ? "Comparing evidence"
        : task.kind === "analysis"
          ? "Analysing the findings"
          : task.kind === "action"
            ? "Running the action"
            : task.kind === "draft"
              ? "Drafting"
              : "Writing the answer";
  if (showTask) {
    deps.emit({
      type: "activity",
      id: `v12_task_${turn}`,
      kind: "task",
      label: taskLabel,
      status: "running",
      detail: task.kind,
      turn,
    });
  }

  let rounds = 0;
  let toolCalls = 0;
  let modelCalls = 0;
  let decisionCalls = 0;
  let corrections = 0;
  let evidenceWaves = 0;
  let decisionOnTask: boolean | null = null;
  let finishReason: string | null = null;
  let collected = "";
  let adequate = true;
  let computed = "";
  let computedValue = "";
  const toolLog: V12ToolNote[] = [];

  const collectRound = async (
    withTools: boolean,
    emitContent: boolean,
    requireTool = false,
  ): Promise<CollectedRound> => {
    rounds += 1;
    modelCalls += 1;
    const store = new Map<number, ToolCallParts>();
    let text = "";
    let roundFinish: string | null = null;
    for await (const delta of deps.model.stream({
      messages,
      ...(withTools && specsPayload.length > 0
        ? {
            tools: specsPayload,
            toolChoice:
              requireTool ||
              (rounds === 1 && (task.tools === "compute" || task.kind === "action"))
                ? ("required" as const)
                : ("auto" as const),
          }
        : {}),
      maxTokens: task.final ? deps.maxAnswerTokens : deps.maxTaskTokens,
      temperature: deps.temperature,
      reasoningEffort: task.final
        ? "none"
        : rounds <= 1
          ? deps.reasoningEffort
          : "none",
      signal: deps.signal,
    })) {
      abortIfNeeded(deps.signal);
      if (delta.usage) deps.emit({ type: "usage", usage: delta.usage });
      if (delta.finishReason) roundFinish = delta.finishReason;
      if (delta.reasoning) {
        emit({ type: "reasoning", delta: delta.reasoning, turn });
      }
      if (delta.content) {
        text += delta.content;
        if (task.final && emitContent) emit({ type: "content", delta: delta.content });
      }
      if (delta.toolCalls) mergeToolDeltas(store, delta.toolCalls);
    }
    const calls: TurnToolCall[] = [...store.entries()]
      .sort(([left], [right]) => left - right)
      .flatMap(([index, call]) => {
        if (!call.name) return [];
        return [
          {
            id: call.id || `v12_${turn}_${index}_${Date.now()}`,
            name: call.name,
            arguments: call.arguments,
          },
        ];
      });
    return { text, finishReason: roundFinish, calls };
  };

  /**
   * A thinking-only round must not replace evidence gathering. When coverage
   * is missing, run the follow-up searches a strong researcher would run,
   * feed the results back and let the stage update its findings.
   */
  const runEvidenceWave = async (allowExhausted = false): Promise<boolean> => {
    if (task.final || deps.signal.aborted) return false;
    if (!hasSearch || evidenceWaves >= deps.maxEvidenceWaves) return false;
    if (!allowExhausted && rounds >= deps.maxTaskTurns) return false;
    if (task.kind !== "research" && task.kind !== "compare" && task.kind !== "analysis") {
      return false;
    }
    const wave = planEvidenceWave({
      prompt: deps.request.latest,
      goals: deps.plan.tasks.map((entry) => entry.goal),
      queries: [...(toolContext.seenQueries ?? [])],
      sources: input.sharedSources,
      findings: collected,
      stage: task.kind,
      today: new Date(),
      maxQueries: task.kind === "compare" ? 3 : 2,
      requireComparisonQuery: task.kind === "compare",
    });
    if (!wave) return false;
    evidenceWaves += 1;
    deps.log(
      `v12 follow-up wave turn=${turn} queries=${wave.queries.join(" | ")} reasons=${wave.reasons.join(", ")}`,
    );
    emit({ type: "phase", label: "Checking the missing evidence" });
    const outcomes = await Promise.all(
      wave.queries.map(async (query): Promise<ToolOutcome> => {
        toolCalls += 1;
        try {
          return await deps.tools.execute("web_search", { query }, toolContext);
        } catch (error) {
          return {
            ok: false,
            content: error instanceof Error ? error.message : String(error),
            summary: "Search failed",
          };
        }
      }),
    );
    const usable: string[] = [];
    outcomes.forEach((outcome, index) => {
      const query = wave.queries[index] ?? "";
      toolLog.push({
        name: "web_search",
        status: outcome.ok ? "done" : "error",
        ...(outcome.summary ? { summary: outcome.summary } : {}),
        ...(outcome.content ? { content: outcome.content } : {}),
      });
      if (outcome.ok) usable.push(`SEARCH "${query}":\n${outcome.content.slice(0, 6_000)}`);
    });
    if (usable.length === 0) return false;
    messages.push({
      role: "assistant",
      content: collected || "(no findings yet)",
    });
    messages.push({
      role: "user",
      content: [
        `Targeted follow-up searches were run because the evidence was missing: ${wave.reasons.join(
          ", ",
        )}.`,
        usable.join("\n\n"),
        "Update your findings using this evidence. Keep exact names, dates and numbers, cite [n], and note any conflict between sources. Return updated findings only. Do not write the final answer or a recommendation.",
      ].join("\n\n"),
    });
    return true;
  };

  const finalToolPhase = task.final && specsPayload.length > 0;
  while (rounds < deps.maxTaskTurns && !deps.signal.aborted) {
    const round = await collectRound(true, task.final && !finalToolPhase);
    finishReason = round.finishReason ?? finishReason;
    if (round.text.trim()) collected = round.text.trim();
    if (round.calls.length === 0) {
      if (!task.final) {
        adequate = true;
        if (await runEvidenceWave()) continue;
        if (task.kind === "research" || task.kind === "compare" || task.kind === "analysis") {
          decisionCalls += 1;
          const verdict = await taskCheck({
            goal: task.goal,
            findings: collected,
            sourceCount: input.sharedSources.length - beforeSources,
            stage: task.kind,
            signal: deps.signal,
            timeoutMs: deps.decisionTimeoutMs,
          });
          if (verdict) decisionOnTask = verdict.onTask ?? decisionOnTask;
          if (verdict?.onTask === false) adequate = false;
          if (
            verdict?.onTask === false &&
            corrections < 1 &&
            rounds < deps.maxTaskTurns
          ) {
            corrections += 1;
            messages.push({
              role: "assistant",
              content: collected || "(no findings yet)",
            });
            messages.push({
              role: "user",
              content: [
                "Your output drifted outside this stage or into the final answer.",
                `Do only this stage: ${task.goal}`,
                "Return only the facts or analysis this stage needs. Do not write the next stage's work, a recommendation or the final answer.",
              ].join(" "),
            });
            continue;
          }
          if (verdict?.onTask === false && corrections >= 1) break;
          if (verdict?.sufficient === false && rounds < deps.maxTaskTurns) {
            adequate = false;
            messages.push({
              role: "assistant",
              content: collected || "(no findings yet)",
            });
            messages.push({
              role: "user",
              content:
                "These findings are still incomplete for this stage. Take one more targeted action or fill the missing facts. Return updated findings only.",
            });
            continue;
          }
        }
      }
      break;
    }

    messages.push({
      role: "assistant",
      content: round.text.trim() ? round.text : null,
      tool_calls: round.calls.map((call) => ({
        id: call.id,
        name: call.name,
        arguments: call.arguments,
      })),
    });
    const outcomes = await Promise.all(
      round.calls.map(async (call): Promise<ToolOutcome> => {
        toolCalls += 1;
        try {
          return await deps.tools.execute(call.name, parseArguments(call.arguments), toolContext);
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          return {
            ok: false,
            content: `Tool ${call.name} failed: ${message.slice(0, 200)}`,
            summary: "Tool failed",
          };
        }
      }),
    );
    round.calls.forEach((call, index) => {
      const outcome = outcomes[index];
      if (call.name === "calculator" && outcome?.ok) {
        computed = outcome.content;
      }
      toolLog.push({
        name: call.name,
        status: outcome?.ok ? "done" : "error",
        ...(outcome?.summary ? { summary: outcome.summary } : {}),
        ...(outcome?.content ? { content: outcome.content } : {}),
      });
      messages.push({
        role: "tool",
        tool_call_id: call.id,
        content: outcome?.content ?? "The tool produced no output.",
      });
    });
  }

  // A comparison stage must never end without a comparative query, even when
  // the model used every round on tool calls.
  if (task.kind === "compare" && hasSearch && !deps.signal.aborted) {
    if (await runEvidenceWave(true)) {
      const updated = await collectRound(false, false);
      if (updated.text.trim()) collected = updated.text.trim();
    }
  }

  // Evidence guard for research/compare tasks that produced no source.
  if (
    (task.kind === "research" || task.kind === "compare") &&
    hasSearch &&
    input.sharedSources.length === beforeSources &&
    !deps.signal.aborted
  ) {
    emit({ type: "phase", label: "Checking sources" });
    try {
      const forced = await deps.tools.execute(
        "web_search",
        { query: task.goal.slice(0, 180) },
        toolContext,
      );
      toolCalls += 1;
      if (input.sharedSources.length > beforeSources) {
        messages.push({
          role: "user",
          content: [
            "I added these search results:",
            forced.content.slice(0, 6_000),
            task.final
              ? "Use them in the complete final answer."
              : "Incorporate them into your findings and return the updated findings only.",
          ].join("\n\n"),
        });
        const extra = await collectRound(false, false);
        if (extra.text.trim()) collected = extra.text.trim();
      }
    } catch {
      // The final writer will state what could not be verified.
    }
  }

  if (task.tools === "compute" && !deps.signal.aborted) {
    const expression = expressionFrom(task.goal);
    if (expression) {
      try {
        const result = calculate(expression);
        computed = `${result.expression} = ${result.value}`;
        computedValue = String(result.value);
      } catch {
        // The model still has the calculator tool if it needs it.
      }
    }
  }

  if (finalToolPhase && !deps.signal.aborted) {
    messages.push({
      role: "user",
      content: [
        computed
          ? `The calculator result is authoritative: ${computed}. Use it exactly and do not recompute mentally.`
          : "",
        "Now write the complete final answer using the evidence above. Do not call tools. Cover every part of the original request and cite sources inline as [n].",
      ]
        .filter(Boolean)
        .join("\n\n"),
    });
    let finalRound = await collectRound(false, true);
    if (!finalRound.text.trim()) finalRound = await collectRound(false, true);
    if (finalRound.text.trim()) collected = finalRound.text.trim();
    if (computedValue && !collected.includes(computedValue) && !deps.signal.aborted) {
      emit({ type: "answer_reset", turn });
      messages.push({
        role: "user",
        content: `The authoritative calculator result is exactly ${computedValue}. Rewrite the final answer now and use that exact number. Do not recompute the arithmetic.`,
      });
      const corrected = await collectRound(false, true);
      if (corrected.text.trim()) collected = corrected.text.trim();
    }
  }

  if (task.tools === "compute") {
    collected = collected.replace(/\[\d+\]/g, "");
    if (computedValue && !collected.includes(computedValue)) {
      collected = `**Answer: ${computedValue}**\n\n${collected}`.trim();
    }
  }

  if (!collected.trim() && task.final && !deps.signal.aborted) {
    // Never leave the final task empty: one plain completion retry.
    messages.push({
      role: "user",
      content: "Write the complete final answer now in Markdown. Do not return an empty response.",
    });
    const retry = await collectRound(false, true);
    if (retry.text.trim()) collected = retry.text.trim();
  }

  taskSources.push(...input.sharedSources.slice(beforeSources));
  const text = cleanAnswer(collected);
  let recordedFacts = 0;
  let stepCommentary: string | null = null;
  if (
    !deps.deferLedger &&
    !task.final &&
    deps.plan.multiStep &&
    !deps.signal.aborted
  ) {
    const reviewNotes = toolLog
      .map((tool) =>
        `${tool.name} ${tool.status}${tool.summary ? `: ${tool.summary}` : ""}`,
      )
      .join("\n");
    const reviewed = deps.steward
      ? await deps.steward.reviewStep({
          task,
          turn,
          ...(input.nextTask ? { nextTask: input.nextTask } : {}),
          findings: text || reviewNotes,
          sources: taskSources,
          sourceOffset: beforeSources,
          toolLog,
          ledger: deps.ledger,
          signal: deps.signal,
        })
      : { review: null, called: false };
    if (reviewed.called) modelCalls += 1;
    const recorded = recordStep(deps.ledger, {
      task,
      turn,
      review: reviewed.review,
      findings: text || reviewNotes,
      nextGoal: input.nextTask?.goal ?? null,
      sources: taskSources.length,
      tools: toolCalls,
      complete: adequate && text.trim().length > 0,
      decisionOnTask,
    });
    recordedFacts = recorded.step.facts.length;
    stepCommentary = recorded.commentary;
    deps.log(
      `steward turn=${turn} facts=${recordedFacts} onTask=${String(
        recorded.step.onTask,
      )} commentary=${stepCommentary ? "yes" : "no"}`,
    );
  }
  if (showTask) {
    deps.emit({
      type: "activity",
      id: `v12_task_${turn}`,
      kind: "task",
      label: taskLabel,
      status: text.trim() || taskSources.length > 0 ? "done" : "error",
      detail:
        task.kind === "research"
          ? `${taskSources.length} sources · ${recordedFacts} facts kept`
          : task.kind,
      turn,
      latencyMs: Date.now() - startedAt,
    });
  }


  return {
    task,
    text,
    sources: [...taskSources],
    complete: adequate && text.trim().length > 0,
    turns: rounds,
    toolCalls,
    modelCalls,
    decisionCalls,
  };
}
