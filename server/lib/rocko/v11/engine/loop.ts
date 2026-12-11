import {
  buildAgentSystem,
  buildDirectSystem,
  CONTINUE_INSTRUCTION,
  evidenceInstruction,
  HONESTY_ADDENDUM,
  repairInstruction,
} from "../prompts";
import {
  classifyRequest,
  deriveTasks,
  heuristicDepth,
  heuristicMode,
  isChatOnly,
  isLowSignal,
  mentionsMcp,
  needsFreshFacts,
  needsMicroBrief,
} from "./classify";
import { applyCorrections, cleanAnswer, mergeContinuation } from "./hygiene";
import type {
  Correction,
  SourceRef,
  ToolOutcome,
  ToolRunContext,
  ToolSpec,
  TurnDeps,
  TurnDepth,
  TurnEvent,
  TurnMessage,
  TurnMicroBrief,
  TurnMode,
  TurnModelDelta,
  TurnPlan,
  TurnRequest,
  TurnResult,
  TurnToolCall,
} from "./types";
import { isTurnAborted, TurnAbortedError } from "./types";

interface CollectedRound {
  text: string;
  finishReason: string | null;
  calls: TurnToolCall[];
}

type RoundStreamMode = "commentary" | "final" | "silent";

interface ToolCallParts {
  id?: string;
  name?: string;
  arguments: string;
  order: number;
}

function abortIfNeeded(signal: AbortSignal): void {
  if (signal.aborted) throw new TurnAbortedError();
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

function parseArguments(raw: string): {
  args: Record<string, unknown>;
  error: string | null;
} {
  if (!raw || !raw.trim()) return { args: {}, error: null };
  try {
    const parsed: unknown = JSON.parse(raw);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return { args: parsed as Record<string, unknown>, error: null };
    }
    return { args: {}, error: "arguments must be a JSON object" };
  } catch (error) {
    return {
      args: {},
      error: error instanceof Error ? error.message : String(error),
    };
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

function dedupeSources(sources: SourceRef[]): SourceRef[] {
  const seen = new Set<string>();
  const unique: SourceRef[] = [];
  for (const source of sources) {
    if (!source.url || seen.has(source.url)) continue;
    seen.add(source.url);
    unique.push(source);
  }
  return unique;
}

function sourcesBlock(sources: SourceRef[]): string {
  return dedupeSources(sources)
    .slice(0, 8)
    .map(
      (source, index) =>
        `[${index + 1}] ${source.title}\n${source.url}\n${(source.excerpt ?? "").slice(0, 400)}`,
    )
    .join("\n\n");
}

function historyMessages(
  prior: { role: "user" | "assistant"; content: string }[],
  cap: number,
): TurnMessage[] {  const selected: TurnMessage[] = [];
  let total = 0;
  for (let index = prior.length - 1; index >= 0; index -= 1) {
    const entry = prior[index];
    if (!entry) continue;
    const content = entry.content.trim();
    if (!content) continue;
    const remaining = cap - total;
    if (remaining <= 0) break;
    const slice = content.length > remaining ? content.slice(-remaining) : content;
    selected.unshift({ role: entry.role, content: slice });
    total += slice.length;
  }
  return selected;
}

function correctionList(known: Correction[], micro: TurnMicroBrief | null): Correction[] {
  return [...known, ...(micro?.corrections ?? [])];
}

function userTurnContent(request: TurnRequest): string | unknown[] {
  const text = request.attachmentText
    ? `${request.latest}\n\n${request.attachmentText}`
    : request.latest;
  if (!request.attachmentParts || request.attachmentParts.length === 0) return text;
  return [{ type: "text", text }, ...request.attachmentParts];
}

export async function runTurn(deps: TurnDeps, request: TurnRequest): Promise<TurnResult> {
  const startedAt = Date.now();
  const { emit, signal, decisions, model, tools, budget } = deps;
  const latest = request.latest.trim();
  const words = latest.split(/\s+/).filter(Boolean).length;
  const classified = classifyRequest(latest);
  const correctionSource = `${request.raw ?? ""}\n${latest}`;

  const microNeeded =
    deps.decisionsEnabled && needsMicroBrief({ text: latest, classified, words });
  const briefMessage = request.attachmentText
    ? `${latest}\n\n${request.attachmentText.slice(0, 3_000)}`
    : latest;
  const microPromise: Promise<TurnMicroBrief | null> = microNeeded
    ? decisions.brief({ message: briefMessage, signal }).catch(() => null)
    : Promise.resolve(null);

  let mode: TurnMode;
  let depth: TurnDepth;
  let source: "d1" | "fallback" = "fallback";
  let decisionLatencyMs = 0;
  let confidence: string | null = null;
  let decisionCalls = microNeeded ? 1 : 0;
  let routeUseful: boolean | null = null;

  const overrideMode = request.modeOverride ?? null;
  const overrideDepth = request.depthOverride ?? null;

  if (request.researchMode) {
    mode = "agentic";
    depth = overrideDepth ?? "thorough";
  } else if (overrideMode) {
    mode = overrideMode;
    depth = overrideDepth ?? heuristicDepth(latest);
  } else if (classified) {
    mode = classified;
    depth = overrideDepth ?? heuristicDepth(latest);
  } else if (!deps.decisionsEnabled) {
    mode = heuristicMode(latest);
    depth = overrideDepth ?? heuristicDepth(latest);
  } else {
    decisionCalls += 1;
    const route = await decisions.route({
      message: latest,
      prior: request.prior,
      today: request.today,
      newChat: request.prior.length === 0,
      signal,
    });
    abortIfNeeded(signal);
    if (route) {
      routeUseful = route.useful;
      mode = route.mode;
      depth = overrideDepth ?? route.depth;
      source = "d1";
      decisionLatencyMs = route.latencyMs;
      confidence = route.confidence;
      deps.log(
        `route useful=${route.useful} mode=${route.mode} depth=${route.depth} (${route.latencyMs}ms)`,
      );
    } else {
      mode = heuristicMode(latest);
      depth = overrideDepth ?? heuristicDepth(latest);
      deps.log("route decision unavailable; using local heuristics");
    }
  }

  // The utility decision is the spend gate: when it judges a message not
  // worth answering, reply cheaply instead of calling the writer. If the
  // decision service is down, block obvious stray input on a new chat only.
  const strayInput =
    routeUseful === null &&
    request.prior.length === 0 &&
    !request.attachmentText &&
    !request.attachmentParts?.length &&
    isLowSignal(latest);
  const plan: TurnPlan = {
    mode,
    depth,
    source,
    task: latest.slice(0, 70) || "chat",
    decisionLatencyMs,
    searchBudget: mode === "agentic" ? budget.maxSearches : 0,
    corrections: [],
    tasks: [],
  };
  const hasAttachments = Boolean(
    request.attachmentText || request.attachmentParts?.length,
  );
  if (!hasAttachments && (routeUseful === false || strayInput)) {
    emit({ type: "plan", plan: { ...plan, mode: "direct", depth: "concise", searchBudget: 0 } });
    emit({
      type: "replace",
      text:
        "I’m not sure what you’re asking for yet. Add a little detail about what you’d like help with and I’ll take it from there.",
      final: true,
    });
    return {
      text:
        "I’m not sure what you’re asking for yet. Add a little detail about what you’d like help with and I’ll take it from there.",
      mode: "direct",
      depth: "concise",
      turns: 0,
      modelCalls: 0,
      decisionCalls,
      toolCalls: 0,
      searchCount: 0,
      pageCount: 0,
      sources: [],
      correctionsApplied: 0,
      tasks: [],
      complete: true,
      repaired: false,
      finishReason: "stop",
      durationMs: Date.now() - startedAt,
      plan: { ...plan, mode: "direct", depth: "concise", searchBudget: 0 },
    };
  }
  emit({ type: "plan", plan });
  emit({
    type: "phase",
    label: mode === "agentic" ? "Working through it" : "Writing the answer",
  });
  if (source === "d1" && confidence) {
    emit({
      type: "reasoning",
      delta: `Decision: ${mode}, ${depth}${confidence ? ` (${confidence})` : ""}.\n`,
      turn: 1,
    });
  }

  let modelCalls = 0;
  let toolCalls = 0;

  if (mode === "direct") {
    const system = buildDirectSystem({
      depth,
      today: request.today,
      corrections: [],
      hasAttachments: Boolean(request.attachmentParts?.length || request.attachmentText),
      ...(request.connectors ? { connectors: request.connectors } : {}),
      ...(request.skills ? { skills: request.skills } : {}),
    });
    const messages: TurnMessage[] = [
      { role: "system", content: system },
      ...historyMessages(request.prior, deps.historyChars),
      { role: "user", content: userTurnContent(request) },
    ];
    let text = "";
    let finishReason: string | null = null;
    modelCalls += 1;
    for (let attempt = 1; attempt <= 2; attempt += 1) {
      try {
        for await (const delta of model.stream({
          messages,
          maxTokens: budget.maxDirectTokens,
          temperature: deps.temperature,
          reasoningEffort: "none",
          signal,
        })) {
          abortIfNeeded(signal);
          if (delta.usage) emit({ type: "usage", usage: delta.usage });
          if (delta.finishReason) finishReason = delta.finishReason;
          if (delta.content) {
            text += delta.content;
            emit({ type: "content", delta: delta.content });
          }
        }
        break;
      } catch (error) {
        if (isTurnAborted(error, signal)) throw error;
        const message = error instanceof Error ? error.message : String(error);
        if (text.length > 0) {
          deps.log(`direct stream interrupted after content; recovering: ${message}`);
          finishReason = "length";
          break;
        }
        if (attempt === 2) throw error;
        deps.log(`direct round retry: ${message}`);
        await new Promise((resolve) => setTimeout(resolve, 120));
      }
    }
    const streamedText = text;
    const continued = await continueIfTruncated({
      model,
      messages,
      text,
      finishReason,
      maxTokens: budget.maxDirectTokens,
      temperature: deps.temperature,
      signal,
      emit,
      onDelta: (delta) => emit({ type: "content", delta }),
      onModelCall: () => {
        modelCalls += 1;
      },
    });
    text = continued.text;

    if (!text.trim() && !isChatOnly(latest)) {
      // A silent direct lane should not dead-end the turn; fall to the loop.
      mode = "agentic";
    } else {
      const micro = await microPromise;
      const corrections = correctionList(deps.knownCorrections ?? [], micro);
      const finalText = cleanAnswer(text);
      const corrected = applyCorrections(finalText, corrections, correctionSource);
      const answer = corrected.text || finalText;
      if (answer !== streamedText) emit({ type: "replace", text: answer, final: true });
      return {
        text: answer,
        mode: "direct" as TurnMode,
        depth,
        turns: 0,
        modelCalls,
        decisionCalls,
        toolCalls: 0,
        searchCount: 0,
        pageCount: 0,
        sources: [],
        correctionsApplied: corrected.applied,
        tasks: micro?.tasks ?? [],
        complete: true,
        repaired: false,
        finishReason,
        durationMs: Date.now() - startedAt,
        plan: { ...plan, corrections, tasks: micro?.tasks ?? [] },
      };
    }
  }

  emit({ type: "phase", label: "Working through it" });
  const micro = await microPromise;
  abortIfNeeded(signal);
  const corrections = correctionList(deps.knownCorrections ?? [], micro);
  const tasks = micro?.tasks ?? deriveTasks(latest);

  await tools.prepare?.({
    signal,
    objective: latest,
    mcpWanted: mentionsMcp(latest),
    hasConnectors: Boolean(request.connectors?.length),
    log: deps.log,
  });
  abortIfNeeded(signal);
  const specs = tools.specs();
  const specsPayload = toolPayload(specs);
  const hasSearch = specs.some((spec) => spec.name === "web_search");
  const mcpTools = specs
    .filter((spec) => spec.category === "mcp")
    .map((spec) => spec.name);

  const system = buildAgentSystem({
    depth,
    today: request.today,
    tasks,
    corrections,
    hasSearch,
    hasAttachments: Boolean(request.attachmentParts?.length || request.attachmentText),
    ...(request.connectors ? { connectors: request.connectors } : {}),
    ...(request.skills ? { skills: request.skills } : {}),
    ...(mcpTools.length > 0 ? { mcpTools } : {}),
    ...(request.researchMode ? { researchMode: true } : {}),
  });
  const messages: TurnMessage[] = [
    { role: "system", content: system },
    ...historyMessages(request.prior, deps.historyChars),
    { role: "user", content: userTurnContent(request) },
  ];

  let turns = 0;
  let searchCount = 0;
  let pageCount = 0;
  let finishReason: string | null = null;
  let candidate = "";
  let candidateFinish: string | null = null;
  let candidateTurn: number | undefined;
  let lastStreamedSegment = "";
  let finalStreamText = "";
  let finalContentStreamed = false;
  let nudges = 0;
  let repaired = false;
  let complete = true;
  let evidenceBlocked = false;
  let evidenceAttempted = false;
  let reflected = false;

  const toolContext: ToolRunContext = {
    signal,
    objective: latest,
    emit,
    nextId: (() => {
      let counter = 0;
      return () => `v11_tool_${++counter}`;
    })(),
    sources: [],
    pages: [],
    seenQueries: new Set<string>(),
    seenPages: new Set<string>(),
    log: deps.log,
  };

  const collectRound = async (
    streamMode: RoundStreamMode,
    includeToolsOverride?: boolean,
    resetTurn?: number,
  ): Promise<CollectedRound> => {
    turns += 1;
    const roundTurn = turns;
    modelCalls += 1;
    const includeTools =
      includeToolsOverride ??
      (specsPayload.length > 0 &&
        toolCalls < budget.maxTools &&
        turns < budget.maxTurns);
    let finalStarted = false;

    for (let attempt = 1; attempt <= 2; attempt += 1) {
      const store = new Map<number, ToolCallParts>();
      let text = "";
      let roundFinish: string | null = null;
      let sawContent = false;
      try {
        for await (const delta of model.stream({
          messages,
          ...(includeTools
            ? { tools: specsPayload, toolChoice: "auto" as const }
            : {}),
          maxTokens: budget.maxAnswerTokens,
          temperature: deps.temperature,
          reasoningEffort:
            streamMode === "silent" ? "none" : deps.reasoningEffort ?? "high",
          signal,
        })) {
          abortIfNeeded(signal);
          if (delta.usage) emit({ type: "usage", usage: delta.usage });
          if (delta.finishReason) roundFinish = delta.finishReason;
          if (delta.reasoning && streamMode !== "silent") {
            emit({ type: "reasoning", delta: delta.reasoning, turn: roundTurn });
          }
          if (delta.content) {
            text += delta.content;
            sawContent = true;
            if (streamMode === "commentary") {
              emit({
                type: "commentary_delta",
                delta: delta.content,
                turn: roundTurn,
              });
            } else if (streamMode === "final") {
              if (!finalStarted) {
                finalStarted = true;
                finalStreamText = "";
                finalContentStreamed = true;
                emit({ type: "answer_reset", ...(resetTurn ? { turn: resetTurn } : {}) });
              }
              finalStreamText += delta.content;
              emit({ type: "content", delta: delta.content });
            }
          }
          if (delta.toolCalls) mergeToolDeltas(store, delta.toolCalls);
        }
        const calls: TurnToolCall[] = [...store.entries()]
          .sort(([left], [right]) => left - right)
          .flatMap(([index, call]) => {
            if (!call.name) return [];
            return [
              {
                id: call.id || `toolu_v11_${index}_${Date.now()}`,
                name: call.name,
                arguments: call.arguments,
              },
            ];
          });
        return { text, finishReason: roundFinish, calls };
      } catch (error) {
        if (isTurnAborted(error, signal)) throw error;
        const message = error instanceof Error ? error.message : String(error);
        if (sawContent) {
          deps.log(`model round interrupted after content; recovering: ${message}`);
          return { text, finishReason: "length", calls: [] };
        }
        if (attempt === 2) {
          deps.log(`model round failed after ${attempt} attempt(s): ${message}`);
          throw error;
        }
        deps.log(`model round retry: ${message}`);
        await new Promise((resolve) => setTimeout(resolve, 120));
      }
    }
    throw new Error("The model did not return a response.");
  };

  const executeToolCalls = async (round: CollectedRound): Promise<void> => {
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
        if (call.name === "web_search") searchCount += 1;
        if (call.name === "read_page") pageCount += 1;
        const parsed = parseArguments(call.arguments);
        if (parsed.error !== null) {
          const id = toolContext.nextId();
          toolContext.emit({
            type: "tool_started",
            id,
            name: call.name,
            label: call.name,
          });
          toolContext.emit({
            type: "tool_result",
            id,
            status: "error",
            summary: "Invalid tool arguments",
          });
          return {
            ok: false,
            content: `Your "${call.name}" call had invalid JSON arguments (${parsed.error}). Re-emit the same call with valid JSON.`,
            summary: "Invalid tool arguments",
          };
        }
        try {
          return await tools.execute(call.name, parsed.args, toolContext);
        } catch (error) {
          if (isTurnAborted(error, signal)) throw error;
          const message = error instanceof Error ? error.message : String(error);
          return {
            ok: false,
            content: `Tool ${call.name} failed: ${message.slice(0, 200)}`,
            summary: "Tool failed",
          };
        }
      }),
    );
    for (let index = 0; index < round.calls.length; index += 1) {
      const call = round.calls[index];
      const outcome = outcomes[index];
      messages.push({
        role: "tool",
        tool_call_id: call?.id ?? "",
        content: outcome?.content ?? "The tool produced no output.",
      });
    }
  };

  /**
   * Run repair/revision rounds while streaming the replacement answer. The
   * old draft is cleared with `answer_reset` the moment the replacement
   * starts, so the user never waits for a full rewrite and then sees it
   * dumped in one fast blob.
   */
  const runStreamingRewrite = async (
    maxRounds: number,
    resetTurn?: number,
  ): Promise<{ text: string; finishReason: string | null }> => {
    let text = "";
    let finish: string | null = null;
    for (let round = 0; round < maxRounds; round += 1) {
      if (turns >= budget.maxTurns + 2) break;
      let result: CollectedRound;
      try {
        result = await collectRound("final", false, resetTurn);
      } catch (error) {
        if (isTurnAborted(error, signal)) throw error;
        const message = error instanceof Error ? error.message : String(error);
        deps.log(`rewrite round failed: ${message}`);
        break;
      }
      finish = result.finishReason ?? finish;
      if (result.calls.length === 0) {
        text = result.text;
        break;
      }
      await executeToolCalls(result);
    }
    return { text, finishReason: finish };
  };

  /**
   * One deliberate reasoning step after evidence arrives. This is the second
   * chain of thought in a research turn: search, commentary, analysis of the
   * evidence, then the answer. It is stored in the model history so the
   * writer can use it, but it is never shown as the final answer.
   */
  const reflectOnEvidence = async (): Promise<void> => {
    reflected = true;
    emit({ type: "phase", label: "Weighing the evidence" });
    modelCalls += 1;
    const reflectionMessages: TurnMessage[] = [
      ...messages,
      {
        role: "user",
        content: [
          "Before writing the answer, think through the evidence above.",
          "In 2 to 4 short sentences, state what the evidence establishes, what is missing or conflicting, and how you will structure the answer.",
          "Do not write the final answer. Do not repeat source text. Return only this analysis.",
        ].join(" "),
      },
    ];
    let reflection = "";
    try {
      for await (const delta of model.stream({
        messages: reflectionMessages,
        maxTokens: Math.min(budget.maxAnswerTokens, 700),
        temperature: 0.25,
        reasoningEffort: "none",
        signal,
      })) {
        abortIfNeeded(signal);
        if (delta.usage) emit({ type: "usage", usage: delta.usage });
        if (delta.content) {
          reflection += delta.content;
          emit({ type: "reasoning", delta: delta.content, turn: turns + 1 });
        }
      }
    } catch (error) {
      if (isTurnAborted(error, signal)) throw error;
      const message = error instanceof Error ? error.message : String(error);
      deps.log(`evidence reflection failed: ${message}`);
      return;
    }
    if (!reflection.trim()) return;
    messages.push({ role: "assistant", content: reflection.trim() });
    messages.push({
      role: "user",
      content:
        "Now write the complete final answer using the evidence and your analysis. Cite sources inline as [n]. Return only the final answer.",
    });
  };

  // Main loop: model -> tool calls -> results -> model, until a final answer.
  let degraded = false;
  try {
    while (turns < budget.maxTurns) {
      const round = await collectRound("commentary");
      abortIfNeeded(signal);
      if (round.finishReason) finishReason = round.finishReason;
      if (round.text.trim()) {
        lastStreamedSegment = round.text;
        emit({
          type: "commentary_meta",
          turn: turns,
          hasTools: round.calls.length > 0,
        });
      }

      if (round.calls.length === 0) {
        if (round.text.trim()) {
          candidate = round.text;
          candidateFinish = round.finishReason;
          candidateTurn = turns;
          break;
        }
        if (nudges < 1) {
          nudges += 1;
          messages.push({
            role: "user",
            content:
              "You stopped without an answer. Either call the tool you still need or write the final answer now.",
          });
          continue;
        }
        break;
      }
      await executeToolCalls(round);
      if (
        !reflected &&
        (needsFreshFacts(latest) || request.researchMode === true) &&
        (toolContext.sources.length > 0 || toolContext.pages.length > 0) &&
        turns < budget.maxTurns
      ) {
        await reflectOnEvidence();
        abortIfNeeded(signal);
      }
    }
  } catch (error) {
    if (isTurnAborted(error, signal)) throw error;
    degraded = true;
    const message = error instanceof Error ? error.message : String(error);
    deps.log(`agent loop degraded: ${message}`);
  }

  // Out of rounds or a failed round: force a final answer.
  if (!candidate.trim()) {
    if (turns >= budget.maxTurns) {
      messages.push({
        role: "user",
        content:
          "You are out of tool budget. Write the final answer now with the evidence you have, and state plainly anything you could not verify.",
      });
    }
    try {
      const finalRound = await collectRound("final");
      finishReason = finalRound.finishReason ?? finishReason;
      if (finalRound.calls.length > 0) await executeToolCalls(finalRound);
      candidate = finalRound.text || candidate;
      candidateFinish = finalRound.finishReason;
      candidateTurn = turns;
    } catch (error) {
      if (isTurnAborted(error, signal)) throw error;
      degraded = true;
      const message = error instanceof Error ? error.message : String(error);
      deps.log(`final round failed; trying a plain completion: ${message}`);
      modelCalls += 1;
      const completion = await model.complete({
        messages: [
          ...messages,
          {
            role: "user",
            content:
              "Write the final answer now in Markdown using the evidence and results above. State plainly anything that could not be verified.",
          },
        ],
        maxTokens: budget.maxAnswerTokens,
        temperature: deps.temperature,
        reasoningEffort: "none",
        signal,
      });
      if (completion.usage) emit({ type: "usage", usage: completion.usage });
      candidate = completion.content;
      candidateFinish = completion.finishReason;
    }
  }

  // Evidence guard: fresh-fact turns need at least one real source.
  const needsEvidence = needsFreshFacts(latest) || request.researchMode === true;
  if (
    needsEvidence &&
    hasSearch &&
    toolContext.sources.length === 0 &&
    !evidenceAttempted &&
    budget.maxSearches > 0
  ) {
    evidenceAttempted = true;
    emit({ type: "phase", label: "Checking sources" });
    const forced = await tools.execute(
      "web_search",
      { query: latest.replace(/\s+/g, " ").slice(0, 180) },
      toolContext,
    );
    abortIfNeeded(signal);
    searchCount += 1;
    if (toolContext.sources.length > 0 && candidate.trim()) {
      messages.push({ role: "assistant", content: candidate });
      messages.push({
        role: "user",
        content: evidenceInstruction(sourcesBlock(toolContext.sources)),
      });
      emit({ type: "phase", label: "Revising with sources" });
      const revision = await runStreamingRewrite(2, candidateTurn);
      if (revision.text.trim()) {
        candidate = revision.text;
        candidateFinish = revision.finishReason;
        candidateTurn = turns;
        repaired = true;
      } else {
        emit({
          type: "replace",
          text: cleanAnswer(candidate),
          final: true,
          ...(candidateTurn ? { turn: candidateTurn } : {}),
        });
      }
    } else if (!forced.ok && !forced.content.toLowerCase().includes("configured")) {
      deps.log(`evidence guard: ${forced.summary ?? "no sources"}`);
    }
  }

  if (needsEvidence && toolContext.sources.length === 0) {
    evidenceBlocked = true;
  }

  if (evidenceBlocked && candidate.trim()) {
    const systemMessage = messages[0];
    if (systemMessage?.role === "system" && typeof systemMessage.content === "string") {
      if (!systemMessage.content.includes("EVIDENCE STATUS")) {
        messages[0] = {
          role: "system",
          content: `${systemMessage.content}\n\n${HONESTY_ADDENDUM}`,
        };
      }
    }
    messages.push({ role: "assistant", content: candidate });
    messages.push({
      role: "user",
      content:
        "Rewrite the answer. No live evidence is available, so remove any unverified current specifics and say plainly what could not be verified. Return the complete answer only.",
    });
    const honest = await runStreamingRewrite(2, candidateTurn);
    if (honest.text.trim()) {
      candidate = honest.text;
      candidateFinish = honest.finishReason;
      candidateTurn = turns;
      repaired = true;
    } else {
      emit({
        type: "replace",
        text: cleanAnswer(candidate),
        final: true,
        ...(candidateTurn ? { turn: candidateTurn } : {}),
      });
    }
    emit({
      type: "notice",
      text: "No live sources were available, so current specifics could not be verified.",
    });
  }

  // Completeness gate: only for real multi-part turns with usable evidence.
  if (!evidenceBlocked && tasks.length >= 2 && candidate.trim()) {
    decisionCalls += 1;
    const verdict = await decisions.completeness({
      message: latest,
      tasks,
      answer: candidate,
      signal,
    });
    abortIfNeeded(signal);
    if (verdict) complete = verdict.complete;
    if (verdict && !verdict.complete) {
      emit({ type: "phase", label: "Checking completeness" });
      messages.push({ role: "assistant", content: candidate });
      messages.push({ role: "user", content: repairInstruction(tasks) });
      const repair = await runStreamingRewrite(3, candidateTurn);
      if (repair.text.trim()) {
        candidate = repair.text;
        candidateFinish = repair.finishReason;
        candidateTurn = turns;
        repaired = true;
        complete = true;
        decisionCalls += 1;
        const recheck = await decisions.completeness({
          message: latest,
          tasks,
          answer: candidate,
          signal,
        });
        abortIfNeeded(signal);
        if (recheck) complete = recheck.complete;
      } else {
        emit({
          type: "replace",
          text: cleanAnswer(candidate),
          final: true,
          ...(candidateTurn ? { turn: candidateTurn } : {}),
        });
      }
    }
  }

  const continued = await continueIfTruncated({
    model,
    messages,
    text: candidate,
    finishReason: candidateFinish,
    maxTokens: budget.maxAnswerTokens,
    temperature: 0.3,
    signal,
    emit,
    onDelta: (delta) =>
      emit({
        type: "commentary_delta",
        delta,
        ...(candidateTurn ? { turn: candidateTurn } : {}),
      }),
    onModelCall: () => {
      modelCalls += 1;
    },
  });
  const continuedChanged = continued.text !== candidate;
  if (continuedChanged) {
    candidate = continued.text;
    finishReason = continued.finishReason ?? finishReason;
  }

  let answer = cleanAnswer(candidate);
  if (!answer) {
    throw new Error("The agent produced no answer.");
  }
  const corrected = applyCorrections(answer, corrections, correctionSource);
  answer = corrected.text || answer;

  const streamedAnswer = cleanAnswer(lastStreamedSegment);
  const streamedFinal = cleanAnswer(finalStreamText);
  if (finalContentStreamed) {
    if (streamedFinal !== answer) {
      emit({ type: "replace", text: answer, final: true });
    }
  } else if (!continuedChanged && streamedAnswer && streamedAnswer === answer) {
    emit({
      type: "promote_commentary",
      text: answer,
      ...(candidateTurn ? { turn: candidateTurn } : {}),
    });
  } else {
    emit({
      type: "replace",
      text: answer,
      final: true,
      ...(candidateTurn ? { turn: candidateTurn } : {}),
    });
  }

  const sources = dedupeSources(toolContext.sources);
  if (degraded) deps.log("completed in degraded mode after a model error");
  return {
    text: answer,
    mode: "agentic",
    depth,
    turns,
    modelCalls,
    decisionCalls,
    toolCalls,
    searchCount,
    pageCount,
    sources,
    correctionsApplied: corrected.applied,
    tasks,
    complete: evidenceBlocked ? false : complete,
    repaired,
    finishReason: candidateFinish ?? finishReason,
    durationMs: Date.now() - startedAt,
    plan: { ...plan, corrections, tasks },
  };
}

async function continueIfTruncated(input: {
  model: TurnDeps["model"];
  messages: TurnMessage[];
  text: string;
  finishReason: string | null;
  maxTokens: number;
  temperature: number;
  signal: AbortSignal;
  emit: (event: TurnEvent) => void;
  onDelta?: (delta: string) => void;
  onModelCall: () => void;
}): Promise<{ text: string; finishReason: string | null }> {
  let text = input.text;
  let finishReason = input.finishReason;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    if (finishReason !== "length" || !text.trim() || input.signal.aborted) break;
    input.onModelCall();
    try {
      let continuation = "";
      for await (const delta of input.model.stream({
        messages: [
          ...input.messages,
          { role: "assistant", content: text },
          { role: "user", content: CONTINUE_INSTRUCTION },
        ],
        maxTokens: input.maxTokens,
        temperature: input.temperature,
        reasoningEffort: "none",
        signal: input.signal,
      })) {
        if (delta.usage) input.emit({ type: "usage", usage: delta.usage });
        if (delta.finishReason) finishReason = delta.finishReason;
        if (delta.content) {
          continuation += delta.content;
          input.onDelta?.(delta.content);
        }
      }
      if (continuation.trim()) {
        text = mergeContinuation(text, continuation);
      }
    } catch {
      break;
    }
  }
  return { text, finishReason };
}
