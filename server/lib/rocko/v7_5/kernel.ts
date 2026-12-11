import { randomUUID } from "node:crypto";
import type {
  ChatTurnInput,
  PipelineContext,
  PipelineResult,
} from "../shared/types";
import { buildWriterPrompt, writerConversation } from "./brief";
import { checkStatus, runChecks } from "./checks";
import { detectSignals, isFastPath, queriesFor } from "./signals";
import { gatherEvidence } from "./evidence";
import { finalizeAnswer } from "./finalize";
import { guardrailRejection } from "./guardrails";
import { addUsage, sleep, within } from "./model";
import { planV75 } from "./planner";
import { outputSafety } from "./safety";
import { getSkill, prepareSkill } from "./skills";
import { v75RepairOnFailures, v75SearchWaitMs } from "./config";
import { isWebSearchConfigured, searchWeb } from "../../web-search";
import { imageAttachmentUrls } from "../../chat-attachments";
import { applyImageNotes, readImageAttachments } from "./vision";
import { runWriter } from "./writer";
import { normalizeTerms, typoHint, wordCount } from "./text";
import {
  assessUtilityLocally,
  UTILITY_CLARIFY_REPLY,
} from "./utility-gate";
import type { V75Check, V75Evidence, V75Plan } from "./types";

function routeFor(plan: V75Plan): "direct" | "web" | "images" {
  if (plan.evidenceNeed === "web+images") return "images";
  if (plan.evidenceNeed === "web") return "web";
  return "direct";
}

/**
 * Instant deterministic reply for noise, greetings and identity questions.
 * No planner, no search, no writer call: the cheapest possible turn.
 */
async function deliverUtilityReply(
  ctx: PipelineContext,
  reply: string,
  source: "fallback" | "d1",
): Promise<PipelineResult> {
  ctx.metrics.skillId = "answer";
  ctx.metrics.skillIds = ["answer"];
  ctx.metrics.shapeId = "direct";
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
    skillIds: ["answer"],
    skillId: "answer",
    shapeId: "direct",
    renderer: "markdown",
    sourceCount: 0,
    pipeline: "v7.5",
    lane: "direct",
    task: "answer",
    layout: "markdown",
    streamPolicy: "optimistic",
    verificationLabel: "Answer · Direct",
    confidence: 0.99,
  });
  ctx.write({ type: "format", format: "markdown" });
  ctx.write({
    type: "activity",
    id: "task_1",
    kind: "task",
    label: "Answer · Direct",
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
    label: "Answer · Direct",
    summary: "Instant reply.",
    checks: [
      { id: "utility_reply", label: "Instant reply", status: "pass" },
    ],
    latencyMs: 0,
    policy: "optimistic",
    source: "deterministic",
  });
  ctx.write({
    type: "done",
    usage: undefined,
    pipeline: "v7.5",
    skillIds: ["answer"],
    format: "markdown",
    turns: 1,
    review: "verified",
    verification: "verified",
    verificationId,
  });
  ctx.log("v7.5 utility-gate reply");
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

function verificationEvent(input: {
  id: string;
  plan: V75Plan;
  checks: V75Check[];
  status: "verified" | "partial" | "failed";
  latencyMs: number;
}) {
  return {
    type: "verification" as const,
    id: input.id,
    status: input.status,
    label: input.plan.presentation.label,
    summary:
      input.status === "verified"
        ? "Structure and citations checked."
        : input.status === "partial"
          ? "Some checks need attention."
          : "The answer did not pass the checks.",
    checks: input.checks.map((check) => ({
      id: check.id,
      label: check.label,
      status: check.status,
      ...(check.detail ? { detail: check.detail } : {}),
    })),
    latencyMs: input.latencyMs,
    policy: "optimistic" as const,
    source: "deterministic" as const,
  };
}

export async function runV75Pipeline(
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

  // Compute signals once, then use them everywhere: planner routing,
  // speculative search and evidence gathering all share the same view.
  const signals = detectSignals(message, history);
  const fast = isFastPath({
    message,
    signals,
    attachmentCount: attachments.length,
  });

  // Speculative web search: when signals strongly imply live evidence, start
  // the search while the planner is still deciding, and reuse the result.
  const likelyEvidence =
    !fast &&
    isWebSearchConfigured() &&
    (signals.timeSensitive ||
      signals.explicitUrl ||
      signals.researchRequest ||
      signals.factFileRequest ||
      signals.entitySubject);
  const prefetchedWeb = likelyEvidence
    ? within(
        searchWeb(
          {
            objective: message.slice(0, 800),
            queries: queriesFor(message, signals),
            location: ctx.country,
          },
          ctx.signal,
        ),
        v75SearchWaitMs(),
      ).catch(() => null)
    : null;

  const planStartedAt = Date.now();
  const plan = await planV75({
    message,
    history,
    attachments,
    ctx,
    signals,
    fast,
  });
  if (ctx.signal.aborted) return { completed: false };

  // Utility gate, layer two: the decision model flagged the prompt as noise
  // in the same call that planned the turn, so no writer call is spent.
  if (plan.lowValue) {
    return deliverUtilityReply(ctx, UTILITY_CLARIFY_REPLY, plan.source);
  }

  ctx.metrics.skillId = plan.skillId;
  ctx.metrics.skillIds = [plan.skillId];
  ctx.metrics.shapeId = plan.shape.id;
  ctx.metrics.firstPlanAt = Date.now();

  ctx.write({
    type: "plan",
    route: routeFor(plan),
    thinking: false,
    adaptiveUi: false,
    source: plan.source,
    searchBudget: plan.evidenceNeed === "none" ? 0 : 1,
    verifyPremise: false,
    latencyMs: Date.now() - planStartedAt,
    deliverable: plan.shape.deliverable,
    format: "markdown",
    skillIds: [plan.skillId],
    skillId: plan.skillId,
    shapeId: plan.shape.id,
    renderer: plan.presentation.renderer,
    sourceCount: 0,
    pipeline: "v7.5",
    lane: plan.evidenceNeed === "none" ? "direct" : "research",
    task: plan.skillId,
    layout: plan.presentation.renderer,
    streamPolicy: "optimistic",
    verificationLabel: plan.presentation.label,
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
    label: `${plan.skill.label} · ${plan.shape.label}`,
    status: "done",
    detail:
      plan.source === "d1"
        ? `${plan.skill.label} via d1.2-ultra`
        : plan.fastPath
          ? "Fast path"
          : "Local fallback",
    latencyMs: Date.now() - planStartedAt,
  });

  if (visionPromise) {
    const notes = await visionPromise;
    applyImageNotes(attachments, notes);
  }

  let evidence: V75Evidence = {
    sources: [],
    pages: [],
    images: [],
    notes: "",
    usedSearch: false,
    usedImages: false,
    query: "",
  };
  if (plan.evidenceNeed !== "none" || attachments.length > 0) {
    ctx.write({
      type: "phase",
      phase: "working",
      label:
        plan.evidenceNeed === "none"
          ? "Reading the attachments"
          : "Gathering sources",
    });
    evidence = await gatherEvidence({
      plan,
      signals,
      attachments,
      ctx,
      ...(prefetchedWeb ? { prefetchedWeb } : {}),
    });
  }
  if (ctx.signal.aborted) return { completed: false };

  const skill = getSkill(plan.skillId);
  if (!skill) {
    ctx.write({ type: "error", message: "Rocko could not choose a skill." });
    return { completed: false };
  }

  const workspace = await prepareSkill(skill, {
    message,
    history,
    attachments,
    plan,
    evidence,
    constraints: plan.constraints,
    signal: ctx.signal,
    log: (line) => ctx.log(`v7.5 ${line}`),
    onUsage: (usage) => addUsage(ctx, usage),
    onDecision: () => {
      ctx.metrics.decisionCalls += 1;
    },
    onModelCall: () => {
      ctx.metrics.modelCalls += 1;
    },
  });
  if (ctx.signal.aborted) return { completed: false };

  const systemPrompt = buildWriterPrompt({
    plan,
    evidence,
    workspace,
    attachments,
    userName: input.userName,
    skillBrief: skill.brief(workspace),
    typoHint: hint,
  });

  const writerMessages = messages.map((entry, index) =>
    index === messages.length - 1 && entry.role === "user"
      ? { ...entry, content: message }
      : entry,
  );
  const conversation = writerConversation(writerMessages, input.userName);
  let turns = 1;
  let turn = await runWriter({
    ctx,
    plan,
    systemPrompt,
    conversation,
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
      plan,
      systemPrompt: `${systemPrompt}\n\nThe previous draft was cut off by the output limit. Continue exactly where it stopped, do not repeat any text and finish the answer.`,
      conversation: [
        ...conversation,
        { role: "assistant", content: turn.text },
        {
          role: "user",
          content:
            "Continue exactly where the draft above stops. Do not repeat any text. Finish the last section and stop.",
        },
      ],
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
      ctx.metrics.fallbackReasons.push("continued-truncated-answer");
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

  const finalized = finalizeAnswer({
    plan,
    workspace,
    draft: turn.text,
    userName: input.userName,
  });
  let text = finalized.text;
  if (!text.trim()) {
    text = "I couldn't produce a usable answer. Please try again.";
    ctx.metrics.fallbackReasons.push("empty-answer");
  }

  let checksStartedAt = Date.now();
  let checks = runChecks(text, plan, workspace);
  let status = checkStatus(checks);
  let repaired = false;
  const hasWorkingMaterial =
    workspace.points.length > 0 ||
    workspace.facts.length > 0 ||
    workspace.notes.length > 0 ||
    evidence.notes.trim().length > 0;
  if (
    status === "failed" &&
    turns < 3 &&
    hasWorkingMaterial &&
    v75RepairOnFailures() &&
    !ctx.signal.aborted
  ) {
    const failures = checks.filter((check) => check.status === "fail");
    ctx.metrics.retries += 1;
    turns += 1;
    const repairedTurn = await runWriter({
      ctx,
      plan,
      systemPrompt: [
        systemPrompt,
        "Your previous answer failed these required checks:",
        ...failures.map((check) => `- ${check.label}: ${check.detail ?? ""}`),
        "Rewrite the complete answer so every check passes. Keep the parts that were already correct. Return only the finished answer.",
      ].join("\n\n"),
      conversation: [
        ...conversation,
        { role: "assistant", content: text },
        {
          role: "user",
          content:
            "Fix the failing checks and return the complete corrected answer now.",
        },
      ],
      streamContent: false,
      activityId: `draft_${turns}`,
      turn: turns,
    });
    if (ctx.signal.aborted) return { completed: false };
    const refinalized = repairedTurn.text.trim()
      ? finalizeAnswer({
          plan,
          workspace,
          draft: repairedTurn.text,
          userName: input.userName,
        })
      : { text: "", changed: false };
    if (refinalized.text.trim()) {
      checksStartedAt = Date.now();
      const rechecks = runChecks(refinalized.text, plan, workspace);
      if (checkStatus(rechecks) !== "failed") {
        text = refinalized.text;
        checks = rechecks;
        status = checkStatus(rechecks);
        repaired = true;
        ctx.metrics.fallbackReasons.push("repaired-failed-checks");
      }
    }
  }
  if (ctx.signal.aborted) return { completed: false };

  if (
    needsReplace ||
    repaired ||
    (turn.streamed && text !== (turn.emitted ?? turn.text).trim())
  ) {
    ctx.write({ type: "replace", text, final: true });
  } else if (!turn.streamed) {
    ctx.write({ type: "phase", phase: "working", label: "Presenting the answer" });
    await deliverAnswer(ctx, text);
  }

  ctx.metrics.sourceCount = evidence.sources.length;
  ctx.metrics.outputChars = text.length;
  ctx.metrics.finishReason = turn.finishReason;
  ctx.metrics.finishedAt = Date.now();
  const verificationId = randomUUID();
  ctx.write(
    verificationEvent({
      id: verificationId,
      plan,
      checks,
      status,
      latencyMs: Date.now() - checksStartedAt,
    }),
  );

  ctx.log(
    `v7.5 skill=${plan.skillId} shape=${plan.shape.id} source=${plan.source} sources=${evidence.sources.length} words=${wordCount(
      text,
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
    pipeline: "v7.5",
    skillIds: [plan.skillId],
    format: "markdown",
    turns,
    review: status,
    verification: status,
    verificationId,
  });
  return { completed: true };
}
