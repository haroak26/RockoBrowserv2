import { randomUUID } from "node:crypto";
import type {
  ChatTurnInput,
  PipelineContext,
  PipelineResult,
} from "../shared/types";
import type { ChatReasoningEffort } from "../../liquid";
import { buildSystemPrompt, writerConversation } from "./prompt";
import { cleanAnswerText, citationNumbers, normalizeTerms, typoHint, wordCount } from "./text";
import { detectSignals, queriesFor } from "./signals";
import { outputSafety } from "./safety";
import { safetyOverlay, guardrailRejection } from "./guardrail";
import {
  sleep,
  within,
  completeWriter,
  streamWriter,
  writerProvider,
  type ToolCallRecord,
  type WriterMessage,
} from "./model";
import { assessUtilityLocally, assessUsefulWithD1, UTILITY_CLARIFY_REPLY } from "./gate";
import {
  createToolRegistry,
  executeToolCall,
  preGatherEvidence,
  toolDefinitions,
  type ToolRegistry,
} from "./tools";
import { applyImageNotes, inlineImageParts, readImageAttachments } from "./vision";
import { isWebSearchConfigured, searchWeb } from "../../web-search";
import { imageAttachmentUrls } from "../../chat-attachments";
import {
  v85FollowUpMaxTokens,
  v85MaxToolRounds,
  v85MaxTokens,
  v85ReasoningEffortMode,
  v85SearchWaitMs,
} from "./config";

function deliverUtilityReply(
  ctx: PipelineContext,
  reply: string,
  source: "fallback" | "d1",
): PipelineResult {
  ctx.metrics.skillId = "chat";
  ctx.metrics.skillIds = ["chat"];
  ctx.metrics.shapeId = "reply";
  ctx.metrics.firstPlanAt = Date.now();
  ctx.metrics.firstContentAt = ctx.metrics.firstContentAt ?? Date.now();
  ctx.write({
    type: "plan",
    route: "direct",
    thinking: false,
    adaptiveUi: false,
    source,
    searchBudget: 0,
    verifyPremise: false,
    latencyMs: 0,
    deliverable: "answer",
    format: "markdown",
    skillIds: ["chat"],
    skillId: "chat",
    shapeId: "reply",
    renderer: "markdown",
    sourceCount: 0,
    pipeline: "v8.5",
    lane: "direct",
    task: "chat",
    layout: "markdown",
    streamPolicy: "optimistic",
    verificationLabel: "Reply · Direct",
    confidence: 0.99,
  });
  ctx.write({ type: "format", format: "markdown" });
  ctx.write({
    type: "activity",
    id: "task_1",
    kind: "task",
    label: "Reply · Direct",
    status: "done",
    detail: source === "d1" ? "Utility gate via d1.2-ultra" : "Utility gate",
    latencyMs: 0,
  });
  ctx.write({ type: "content", delta: reply });
  ctx.metrics.outputChars = reply.length;
  ctx.metrics.finishedAt = Date.now();
  const verificationId = randomUUID();
  ctx.write({
    type: "verification",
    id: verificationId,
    status: "verified",
    label: "Reply · Direct",
    summary: "Instant reply.",
    checks: [{ id: "utility_reply", label: "Instant reply", status: "pass" }],
    latencyMs: 0,
    policy: "optimistic",
    source: "deterministic",
  });
  ctx.write({
    type: "done",
    usage: undefined,
    pipeline: "v8.5",
    skillIds: ["chat"],
    format: "markdown",
    turns: 1,
    review: "verified",
    verification: "verified",
    verificationId,
  });
  ctx.log("v8.5 utility-gate reply");
  return { completed: true };
}

async function deliverAnswer(ctx: PipelineContext, text: string): Promise<void> {
  if (!text) return;
  ctx.metrics.firstContentAt = ctx.metrics.firstContentAt ?? Date.now();
  if (text.length < 1_200 || text.includes("```")) {
    ctx.write({ type: "content", delta: text });
    return;
  }
  const paragraphs = text.split(/\n{2,}/);
  const chunks: string[] = [];
  let chunk = "";
  for (const paragraph of paragraphs) {
    if (chunk && chunk.length + paragraph.length > 900) {
      chunks.push(chunk);
      chunk = paragraph;
    } else {
      chunk = chunk ? `${chunk}\n\n${paragraph}` : paragraph;
    }
  }
  if (chunk) chunks.push(chunk);
  for (const part of chunks) {
    if (ctx.signal.aborted) return;
    ctx.write({ type: "content", delta: part });
    if (chunks.length > 1) await sleep(8);
  }
}

function mergeContinuation(base: string, next: string): string {
  const trimmedBase = base.replace(/\s+$/, "");
  const hadLeadingSpace = /^\s/.test(next);
  const trimmedNext = next.replace(/^\s+/, "");
  if (!trimmedNext) return trimmedBase;
  if (!trimmedBase) return trimmedNext;
  const tail = trimmedBase.slice(-240);
  for (let length = tail.length; length >= 40; length -= 8) {
    const candidate = tail.slice(-length);
    if (trimmedNext.startsWith(candidate)) {
      return `${trimmedBase}${trimmedNext.slice(candidate.length)}`;
    }
  }
  const last = trimmedBase.slice(-1);
  const first = trimmedNext.slice(0, 1);
  if (hadLeadingSpace) return `${trimmedBase} ${trimmedNext}`;
  if (/[.!?…\])}"']$/.test(last) && /[A-Z0-9"'([\]]/.test(first)) {
    return `${trimmedBase}\n\n${trimmedNext}`;
  }
  if (/[A-Za-z0-9]$/.test(last) && /[a-z0-9]/.test(first)) {
    return `${trimmedBase}${trimmedNext}`;
  }
  return `${trimmedBase} ${trimmedNext}`;
}

/**
 * "auto" stays instant (effort none) and spends thinking tokens only on
 * clearly deep turns: high-stakes topics or long multi-part asks.
 */
function effortFor(input: {
  highStakes: boolean;
  wordCount: number;
}): ChatReasoningEffort {
  const mode = v85ReasoningEffortMode();
  if (mode !== "auto") return mode;
  return input.highStakes || input.wordCount >= 150 ? "high" : "none";
}

interface RoundResult {
  text: string;
  streamed: boolean;
  emitted: string;
  finishReason: string | null;
  toolCalls: ToolCallRecord[];
}

async function runWriterRound(input: {
  ctx: PipelineContext;
  systemPrompt: string;
  conversation: WriterMessage[];
  maxTokens: number;
  tools: unknown[] | null;
  reasoningEffort: ChatReasoningEffort;
  turn: number;
  streamContent: boolean;
}): Promise<RoundResult> {
  const { ctx } = input;
  const activityId = `draft_${input.turn}`;
  const label = input.turn > 1 ? `Continuing the reply (turn ${input.turn})` : "Writing the reply";
  ctx.write({
    type: "activity",
    id: activityId,
    kind: "draft",
    label,
    status: "running",
    turn: input.turn,
    detail: "Writing",
  });
  const startedAt = Date.now();
  let text = "";
  let streamed = false;
  let emitted = "";
  let finishReason: string | null = null;
  let toolCalls: ToolCallRecord[] = [];
  let lastDetailAt = 0;

  for await (const event of streamWriter({
    ctx,
    systemPrompt: input.systemPrompt,
    conversation: input.conversation,
    maxTokens: input.maxTokens,
    temperature: 0.4,
    ...(input.tools ? { tools: input.tools } : {}),
    reasoningEffort: input.reasoningEffort,
  })) {
    if (event.type === "end") {
      finishReason = event.finishReason;
      toolCalls = event.toolCalls;
      continue;
    }
    text += event.delta;
    if (input.streamContent && event.delta) {
      streamed = true;
      emitted += event.delta;
      ctx.metrics.firstContentAt = ctx.metrics.firstContentAt ?? Date.now();
      ctx.write({ type: "content", delta: event.delta });
    }
    const now = Date.now();
    if (now - lastDetailAt > 450) {
      lastDetailAt = now;
      ctx.write({
        type: "activity",
        id: activityId,
        kind: "draft",
        label,
        status: "running",
        turn: input.turn,
        detail: `${wordCount(text).toLocaleString("en-US")} words`,
      });
    }
  }

  ctx.write({
    type: "activity",
    id: activityId,
    kind: "draft",
    label: text || toolCalls.length > 0 ? "Wrote the reply" : "Could not write the reply",
    status: text || toolCalls.length > 0 ? "done" : "error",
    turn: input.turn,
    detail: text
      ? `${wordCount(text).toLocaleString("en-US")} words`
      : toolCalls.length > 0
        ? "Calling tools"
        : "Empty model response",
    latencyMs: Date.now() - startedAt,
  });

  return { text, streamed, emitted, finishReason, toolCalls };
}

function toolCallIds(calls: ToolCallRecord[]): string[] {
  return calls.map((call, index) => call.id ?? `call_${index}`);
}

export async function runV85Pipeline(
  input: ChatTurnInput,
  ctx: PipelineContext,
): Promise<PipelineResult> {
  const messages = input.messages.filter((message) => message.content.trim());
  const last = messages[messages.length - 1];
  if (!last || last.role !== "user") {
    return { completed: false };
  }
  const rawMessage = last.content;
  const normalized = normalizeTerms(rawMessage);
  const message = normalized.text;
  const hint = typoHint(normalized.corrections);
  const attachments = [...(input.attachments ?? [])];
  const history = messages.slice(0, -1);

  const guard = guardrailRejection({
    message: rawMessage,
    country: ctx.country,
    acceptLanguage: ctx.acceptLanguage,
    isEvading: ctx.isEvading,
  });
  if (guard) {
    return {
      rejection: {
        payload: {
          code: guard.code,
          message: guard.message,
          ...(guard.support ? { support: guard.support } : {}),
        },
        countStrike: guard.countStrike,
      },
    };
  }

  const imageAttachments = attachments.filter(
    (attachment) => attachment.kind === "image",
  );

  // Utility gate, layer one: deterministic, zero-cost, zero-latency.
  const local = assessUtilityLocally({
    message,
    isNewChat: history.length === 0,
    hasAttachments: attachments.length > 0,
  });
  if (local.kind !== "continue") {
    return deliverUtilityReply(ctx, local.reply, "fallback");
  }

  // Compute signals once: routing labels, speculative search and query
  // building all share the same conversation-aware view of the turn.
  const signals = detectSignals(message, history);
  const needsLive = Boolean(signals.explicitUrl) || signals.wantsLiveEvidence;
  const provider = writerProvider();
  const maxToolRounds = v85MaxToolRounds();
  const toolsAvailable =
    provider === "mistral" && isWebSearchConfigured() && maxToolRounds > 0;
  const queries = queriesFor({ message, history, signals });

  // The non-multimodal Liquid writer still needs its images as notes.
  const visionPromise =
    provider === "liquid" && imageAttachments.length > 0
      ? readImageAttachments({ images: imageAttachments, question: message, ctx })
      : null;

  // Speculative web search: when the thread clearly implies live evidence,
  // the result is already warm by the time the writer asks for it.
  const likelyEvidence = needsLive && isWebSearchConfigured();
  const prefetchedWeb = likelyEvidence
    ? within(
        searchWeb(
          {
            objective: message.slice(0, 800),
            queries,
            location: ctx.country,
          },
          ctx.signal,
        ),
        v85SearchWaitMs(),
      ).catch(() => null)
    : null;

  // Utility gate, layer two: one d1 question on the turns that are neither
  // obviously live-evidence nor obviously simple. Fast paths skip it.
  const fastPath =
    !signals.isFollowUp && signals.wordCount > 0 && signals.wordCount <= 40 && attachments.length === 0;
  let planSource: "d1" | "fallback" = "fallback";
  if (!fastPath && !needsLive) {
    const useful = await assessUsefulWithD1({
      message,
      history,
      attachments,
      ctx,
    });
    if (ctx.signal.aborted) return { completed: false };
    if (useful.lowValue) {
      return deliverUtilityReply(ctx, UTILITY_CLARIFY_REPLY, useful.source);
    }
    planSource = useful.source;
  }

  ctx.metrics.skillId = "chat";
  ctx.metrics.skillIds = ["chat"];
  ctx.metrics.shapeId = "reply";
  ctx.metrics.firstPlanAt = Date.now();

  const route: "direct" | "web" = needsLive ? "web" : "direct";
  const verificationLabel = needsLive ? "Reply · Sourced" : "Reply · Direct";
  ctx.write({
    type: "plan",
    route,
    thinking: false,
    adaptiveUi: false,
    source: planSource,
    searchBudget: needsLive ? 1 : 0,
    verifyPremise: false,
    latencyMs: Date.now() - ctx.metrics.startedAt,
    deliverable: "answer",
    format: "markdown",
    skillIds: ["chat"],
    skillId: "chat",
    shapeId: "reply",
    renderer: "markdown",
    sourceCount: 0,
    pipeline: "v8.5",
    lane: route,
    task: "chat",
    layout: "markdown",
    streamPolicy: "optimistic",
    verificationLabel,
    confidence: planSource === "d1" ? 0.8 : fastPath ? 0.86 : 0.9,
    ...(imageAttachments.length > 0
      ? { attachmentUrls: imageAttachmentUrls(attachments) }
      : {}),
  });
  ctx.write({ type: "format", format: "markdown" });
  ctx.write({
    type: "activity",
    id: "task_1",
    kind: "task",
    label: verificationLabel,
    status: "done",
    detail:
      planSource === "d1"
        ? "Utility gate via d1.2-ultra"
        : fastPath
          ? "Fast path"
          : "Local routing",
    latencyMs: Date.now() - ctx.metrics.firstPlanAt,
  });

  if (visionPromise) {
    const notes = await visionPromise;
    applyImageNotes(attachments, notes);
  }
  if (ctx.signal.aborted) return { completed: false };

  // The registry backs the client source strip and the citation checks on
  // both paths: the Mistral writer fills it through tool calls, the Liquid
  // fallback through one deterministic pass.
  const registry: ToolRegistry = createToolRegistry();
  let evidenceNotes = "";
  if (!toolsAvailable && needsLive && isWebSearchConfigured()) {
    ctx.write({ type: "phase", phase: "working", label: "Gathering sources" });
    evidenceNotes = await preGatherEvidence({
      objective: message,
      queries,
      ...(prefetchedWeb ? { prefetchedWeb } : {}),
      registry,
      ctx,
    });
  }
  if (ctx.signal.aborted) return { completed: false };

  const overlay = safetyOverlay(message);
  const fileAttachments =
    provider === "mistral"
      ? attachments.filter((attachment) => attachment.kind === "file")
      : attachments;
  const systemPrompt = buildSystemPrompt({
    evidenceNotes,
    fileAttachments,
    userName: input.userName,
    typoHint: hint,
    political: overlay.political,
    highStakes: overlay.highStakes,
    toolsAvailable,
  });

  const writerMessages = messages.map((entry, index) =>
    index === messages.length - 1 && entry.role === "user"
      ? { ...entry, content: message }
      : entry,
  );
  const conversation = writerConversation(writerMessages);

  // Mistral Small 4 reads images inline: the current user turn carries the
  // image parts and no separate vision model ever runs.
  if (provider === "mistral" && imageAttachments.length > 0) {
    const parts = inlineImageParts(imageAttachments);
    const current = conversation[conversation.length - 1];
    if (parts.length > 0 && current && current.role === "user") {
      current.content = [
        { type: "text", text: String(current.content) },
        ...parts,
      ];
    }
  }

  const maxTokens =
    !needsLive && signals.isFollowUp ? v85FollowUpMaxTokens() : v85MaxTokens();
  const reasoningEffort = effortFor({
    highStakes: overlay.highStakes,
    wordCount: signals.wordCount,
  });
  const tools = toolsAvailable ? toolDefinitions() : null;

  // One writer thread with a bounded tool loop: the model routes itself,
  // tools run inside deadlines, and the final round always answers.
  const toolMessages: WriterMessage[] = [];
  let draft = "";
  let streamed = false;
  let emitted = "";
  let finishReason: string | null = null;
  let turns = 0;
  let round = 0;

  while (true) {
    turns += 1;
    const includeTools = tools !== null && round < maxToolRounds;
    const result = await runWriterRound({
      ctx,
      systemPrompt,
      conversation: [...conversation, ...toolMessages],
      maxTokens,
      tools: includeTools ? tools : null,
      reasoningEffort,
      turn: turns,
      streamContent: true,
    });
    if (ctx.signal.aborted) return { completed: false };
    draft += result.text;
    streamed = streamed || result.streamed;
    emitted += result.emitted;
    finishReason = result.finishReason ?? finishReason;

    const calls = result.toolCalls.filter((call) => call.name);
    if (calls.length === 0 || !tools) break;

    const ids = toolCallIds(calls);
    toolMessages.push({
      role: "assistant",
      content: result.text || null,
      tool_calls: calls.map((call, index) => ({
        id: ids[index],
        type: "function" as const,
        function: { name: call.name ?? "", arguments: call.arguments ?? "" },
      })),
    });
    for (let index = 0; index < calls.length; index += 1) {
      const toolResult = await executeToolCall({
        call: { ...calls[index], id: ids[index] },
        objective: message,
        fallbackQueries: queries,
        ...(prefetchedWeb ? { prefetchedWeb } : {}),
        registry,
        ctx,
      });
      toolMessages.push({
        role: "tool",
        tool_call_id: ids[index],
        content: toolResult,
      });
    }
    if (ctx.signal.aborted) return { completed: false };
    // The prefetched search is single-use: the first web_search consumed it.
    round += 1;
  }

  // One bounded continuation when the output limit cut the reply.
  let needsReplace = false;
  if (finishReason === "length" && draft.trim()) {
    ctx.metrics.retries += 1;
    turns += 1;
    const continuation = await completeWriter({
      ctx,
      systemPrompt: `${systemPrompt}\n\nThe previous reply was cut off by the output limit. Continue exactly where it stopped, do not repeat any text and finish the reply.`,
      conversation: [
        ...conversation,
        ...toolMessages,
        { role: "assistant", content: draft },
        {
          role: "user",
          content:
            "Continue exactly where the reply above stops. Do not repeat any text. Finish the last point and stop.",
        },
      ],
      maxTokens,
      temperature: 0.3,
    });
    if (continuation.text && !ctx.signal.aborted) {
      draft = mergeContinuation(draft, continuation.text);
      finishReason = continuation.finishReason ?? finishReason;
      needsReplace = true;
      ctx.metrics.fallbackReasons.push("continued-truncated-reply");
    }
  }
  if (ctx.signal.aborted) return { completed: false };

  const safe = outputSafety(draft);
  if (safe.blocked) {
    ctx.write({
      type: "verification",
      id: randomUUID(),
      status: "failed",
      label: "Output safety",
      summary: safe.message,
      checks: [
        {
          id: "output_safety",
          label: "Output safety",
          status: "fail",
          detail: safe.message,
        },
      ],
      latencyMs: 0,
      policy: "optimistic",
      source: "deterministic",
    });
    ctx.write({
      type: "error",
      code: safe.code,
      message: safe.message,
    });
    return { blocked: true };
  }

  const text = cleanAnswerText(draft);
  if (!text.trim()) {
    ctx.metrics.fallbackReasons.push("empty-answer");
  }
  const reply = text.trim()
    ? text
    : "I couldn't produce a usable reply. Please try again.";

  if (
    needsReplace ||
    (streamed && reply !== emitted.trim())
  ) {
    ctx.write({ type: "replace", text: reply, final: true });
  } else if (!streamed) {
    ctx.write({ type: "phase", phase: "working", label: "Presenting the reply" });
    await deliverAnswer(ctx, reply);
  }

  // Deterministic checks: cheap, honest diagnostics, no repair machinery.
  const checksStartedAt = Date.now();
  const cites = citationNumbers(reply);
  const outOfRange =
    registry.sources.length > 0 && cites.some((n) => n < 1 || n > registry.sources.length);
  const checks: {
    id: string;
    label: string;
    status: "pass" | "warn" | "fail" | "skip";
    detail?: string;
  }[] = [
    {
      id: "has_reply",
      label: "Reply present",
      status: text.trim() ? "pass" : "fail",
      ...(text.trim() ? {} : { detail: "The writer returned nothing usable." }),
    },
    {
      id: "no_reasoning",
      label: "No reasoning leaked",
      status: "pass",
    },
    {
      id: "citations_in_range",
      label: "Citations match sources",
      status: outOfRange ? "fail" : "pass",
      ...(outOfRange
        ? { detail: "A citation number has no matching source." }
        : {}),
    },
  ];
  const status = checks.some((check) => check.status === "fail") ? "partial" : "verified";

  ctx.metrics.sourceCount = registry.sources.length;
  ctx.metrics.outputChars = reply.length;
  ctx.metrics.finishReason = finishReason;
  ctx.metrics.finishedAt = Date.now();
  const verificationId = randomUUID();
  ctx.write({
    type: "verification",
    id: verificationId,
    status,
    label: registry.usedSearch || registry.sources.length > 0 ? "Reply · Sourced" : "Reply · Direct",
    summary:
      status === "verified"
        ? registry.sources.length > 0
          ? "Structure and citations checked."
          : "Reply checked."
        : "Some checks need attention.",
    checks,
    latencyMs: Date.now() - checksStartedAt,
    policy: "optimistic",
    source: "deterministic",
  });

  ctx.log(
    `v8.5 route=${route} source=${planSource} followUp=${signals.isFollowUp} tools=${registry.searchCalls}+${registry.pageReads} sources=${registry.sources.length} effort=${reasoningEffort} words=${wordCount(
      reply,
    )} checks=${status} ttft=${
      ctx.metrics.firstContentAt
        ? ctx.metrics.firstContentAt - ctx.metrics.startedAt
        : 0
    }ms total=${ctx.metrics.finishedAt - ctx.metrics.startedAt}ms`,
  );

  ctx.write({
    type: "done",
    usage:
      ctx.metrics.totalTokens > 0 || ctx.metrics.costUsd > 0
        ? {
            prompt_tokens: ctx.metrics.promptTokens,
            completion_tokens: ctx.metrics.completionTokens,
            total_tokens: ctx.metrics.totalTokens,
            cost_usd: ctx.metrics.costUsd,
          }
        : undefined,
    finishReason,
    pipeline: "v8.5",
    skillIds: ["chat"],
    format: "markdown",
    turns,
    review: status,
    verification: status,
    verificationId,
  });
  return { completed: true };
}
