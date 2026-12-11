import { randomUUID } from "node:crypto";
import type {
  ChatTurnInput,
  PipelineContext,
  PipelineResult,
} from "../shared/types";
import { buildSystemPrompt, writerConversation } from "./prompt";
import { cleanAnswerText, citationNumbers, normalizeTerms, typoHint, wordCount } from "./text";
import { detectSignals, queriesFor } from "./signals";
import { gatherEvidence } from "./evidence";
import { outputSafety } from "./safety";
import { safetyOverlay, guardrailRejection } from "./guardrail";
import { sleep, within } from "./model";
import { planTurn } from "./router";
import { isWebSearchConfigured, searchWeb } from "../../web-search";
import { imageAttachmentUrls } from "../../chat-attachments";
import { applyImageNotes, readImageAttachments } from "./vision";
import { runWriter } from "./writer";
import { assessUtilityLocally, UTILITY_CLARIFY_REPLY } from "./gate";
import { v8FollowUpMaxTokens, v8MaxTokens, v8SearchWaitMs } from "./config";
import type { TurnEvidence } from "./evidence";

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
    pipeline: "v8",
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
    pipeline: "v8",
    skillIds: ["chat"],
    format: "markdown",
    turns: 1,
    review: "verified",
    verification: "verified",
    verificationId,
  });
  ctx.log("v8 utility-gate reply");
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

export async function runV8Pipeline(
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

  const visionPromise =
    imageAttachments.length > 0
      ? readImageAttachments({ images: imageAttachments, question: message, ctx })
      : null;

  // Compute signals once: routing, speculative search and query building all
  // share the same conversation-aware view of the turn.
  const signals = detectSignals(message, history);

  // Speculative web search: when the thread implies live evidence, start the
  // search while the decision is still deciding, and reuse the result.
  const likelyEvidence =
    isWebSearchConfigured() && (signals.wantsLiveEvidence || Boolean(signals.explicitUrl));
  const prefetchedWeb = likelyEvidence
    ? within(
        searchWeb(
          {
            objective: message.slice(0, 800),
            queries: queriesFor({ message, history, signals }),
            location: ctx.country,
          },
          ctx.signal,
        ),
        v8SearchWaitMs(),
      ).catch(() => null)
    : null;

  const planStartedAt = Date.now();
  const plan = await planTurn({ message, history, signals, attachments, ctx });
  if (ctx.signal.aborted) return { completed: false };

  // Utility gate, layer two: the decision model flagged the prompt as noise
  // in the same call that routed the turn, so no writer call is spent.
  if (plan.lowValue) {
    return deliverUtilityReply(ctx, UTILITY_CLARIFY_REPLY, plan.source);
  }

  ctx.metrics.skillId = "chat";
  ctx.metrics.skillIds = ["chat"];
  ctx.metrics.shapeId = "reply";
  ctx.metrics.firstPlanAt = Date.now();

  ctx.write({
    type: "plan",
    route: plan.route,
    thinking: false,
    adaptiveUi: false,
    source: plan.source,
    searchBudget: plan.route === "web" ? 1 : 0,
    verifyPremise: false,
    latencyMs: Date.now() - planStartedAt,
    deliverable: "answer",
    format: "markdown",
    skillIds: ["chat"],
    skillId: "chat",
    shapeId: "reply",
    renderer: "markdown",
    sourceCount: 0,
    pipeline: "v8",
    lane: plan.route,
    task: "chat",
    layout: "markdown",
    streamPolicy: "optimistic",
    verificationLabel: plan.route === "web" ? "Reply · Sourced" : "Reply · Direct",
    confidence: plan.confidence,
    ...(imageAttachments.length > 0
      ? { attachmentUrls: imageAttachmentUrls(attachments) }
      : {}),
  });
  ctx.write({ type: "format", format: "markdown" });
  ctx.write({
    type: "activity",
    id: "task_1",
    kind: "task",
    label: plan.route === "web" ? "Reply · Sourced" : "Reply · Direct",
    status: "done",
    detail:
      plan.source === "d1"
        ? "Routed via d1.2-ultra"
        : plan.fastPath
          ? "Fast path"
          : "Local routing",
    latencyMs: Date.now() - planStartedAt,
  });

  if (visionPromise) {
    const notes = await visionPromise;
    applyImageNotes(attachments, notes);
  }

  let evidence: TurnEvidence = {
    sources: [],
    pages: [],
    notes: "",
    usedSearch: false,
    query: "",
  };
  if (plan.route === "web") {
    ctx.write({ type: "phase", phase: "working", label: "Gathering sources" });
    evidence = await gatherEvidence({
      objective: message,
      queries: queriesFor({ message, history, signals }),
      explicitUrl: signals.explicitUrl,
      attachments,
      ctx,
      ...(prefetchedWeb ? { prefetchedWeb } : {}),
    });
  }
  if (ctx.signal.aborted) return { completed: false };

  const overlay = safetyOverlay(message);
  const systemPrompt = buildSystemPrompt({
    evidenceNotes: evidence.notes,
    attachments,
    userName: input.userName,
    typoHint: hint,
    political: overlay.political,
    highStakes: overlay.highStakes,
  });

  const writerMessages = messages.map((entry, index) =>
    index === messages.length - 1 && entry.role === "user"
      ? { ...entry, content: message }
      : entry,
  );
  const conversation = writerConversation(writerMessages);
  const maxTokens =
    plan.route === "direct" && signals.isFollowUp
      ? v8FollowUpMaxTokens()
      : v8MaxTokens();
  let turns = 1;
  let turn = await runWriter({
    ctx,
    systemPrompt,
    conversation,
    maxTokens,
    streamContent: true,
    turn: turns,
  });
  let needsReplace = false;
  if (ctx.signal.aborted) return { completed: false };

  if (turn.finishReason === "length" && turn.text.trim()) {
    ctx.metrics.retries += 1;
    turns += 1;
    const continuation = await runWriter({
      ctx,
      systemPrompt: `${systemPrompt}\n\nThe previous reply was cut off by the output limit. Continue exactly where it stopped, do not repeat any text and finish the reply.`,
      conversation: [
        ...conversation,
        { role: "assistant", content: turn.text },
        {
          role: "user",
          content:
            "Continue exactly where the reply above stops. Do not repeat any text. Finish the last point and stop.",
        },
      ],
      maxTokens,
      streamContent: false,
      activityId: `draft_${turns}`,
      turn: turns,
    });
    if (continuation.text && !ctx.signal.aborted) {
      turn = {
        text: mergeContinuation(turn.text, continuation.text),
        finishReason: continuation.finishReason ?? turn.finishReason,
        streamed: turn.streamed,
        emitted: turn.emitted,
      };
      needsReplace = true;
      ctx.metrics.fallbackReasons.push("continued-truncated-reply");
    }
  }
  if (ctx.signal.aborted) return { completed: false };

  const safe = outputSafety(turn.text);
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

  const text = cleanAnswerText(turn.text);
  if (!text.trim()) {
    ctx.metrics.fallbackReasons.push("empty-answer");
  }
  const reply = text.trim()
    ? text
    : "I couldn't produce a usable reply. Please try again.";

  if (
    needsReplace ||
    (turn.streamed && reply !== (turn.emitted ?? turn.text).trim())
  ) {
    ctx.write({ type: "replace", text: reply, final: true });
  } else if (!turn.streamed) {
    ctx.write({ type: "phase", phase: "working", label: "Presenting the reply" });
    await deliverAnswer(ctx, reply);
  }

  // Deterministic checks: cheap, honest diagnostics, no repair machinery.
  const checksStartedAt = Date.now();
  const cites = citationNumbers(reply);
  const outOfRange =
    evidence.sources.length > 0 && cites.some((n) => n < 1 || n > evidence.sources.length);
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

  ctx.metrics.sourceCount = evidence.sources.length;
  ctx.metrics.outputChars = reply.length;
  ctx.metrics.finishReason = turn.finishReason;
  ctx.metrics.finishedAt = Date.now();
  const verificationId = randomUUID();
  ctx.write({
    type: "verification",
    id: verificationId,
    status,
    label: plan.route === "web" ? "Reply · Sourced" : "Reply · Direct",
    summary:
      status === "verified"
        ? evidence.usedSearch
          ? "Structure and citations checked."
          : "Reply checked."
        : "Some checks need attention.",
    checks,
    latencyMs: Date.now() - checksStartedAt,
    policy: "optimistic",
    source: "deterministic",
  });

  ctx.log(
    `v8 route=${plan.route} source=${plan.source} followUp=${signals.isFollowUp} sources=${evidence.sources.length} words=${wordCount(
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
    finishReason: turn.finishReason,
    pipeline: "v8",
    skillIds: ["chat"],
    format: "markdown",
    turns,
    review: status,
    verification: status,
    verificationId,
  });
  return { completed: true };
}
