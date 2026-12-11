import type {
  MarcoConversationMessage,
  Rejection,
} from "../shared/events";
import type {
  ChatTurnInput,
  PipelineContext,
  PipelineResult,
} from "../shared/types";
import { completeModel } from "../shared/model";
import { detectOutputLeak } from "@shared/privacy-protocol";
import { normalizeRequest, typoHint } from "../v4/normalize";
import { sanitizeAnswer } from "../v4/guard";
import { assessSafety, rejectionFromAssessment } from "../v4/safety";
import {
  compileVisualSpec,
  extractVisualJson,
  visualFallbackMarkdown,
} from "../v4/visual";
import { configuredMcpServers } from "../../mcp/client";
import { v6MaxTurns } from "./budget";
import { planV6 } from "./plan";
import { buildVisualPrompt, trimHistory } from "./prompts";
import { deterministicReview, reviewTurn, revisionDirective } from "./review";
import {
  emptyEvidence,
  followUpQueries,
  gatherEvidence,
} from "./search";
import { runTurn } from "./turns";
import {
  REVIEW_LABELS,
  TASK_LABELS,
  type V6Evidence,
  type V6Plan,
  type V6Review,
} from "./types";
import { addUsage, cleanPlaceholders, sleep } from "./utils";

const LONG_QUOTE = /["“]([^"”]{240,})["”]/;

function needsSafetyWatch(message: string): boolean {
  return /\b(?:medical advice|diagnos|symptom|medication|dosage|legal advice|lawsuit|investment advice|stock price|crypto|tax return|suicid|kill myself|self[- ]?harm|overdose)\b/i.test(
    message,
  );
}

function stripAnswerSources(text: string): string {
  return text
    .replace(
      /(?:^|\n)\s*(?:#{1,4}\s*)?(?:\*\*)?(?:sources?|references?|citations?)(?:\*\*)?\s*:?\s*\n[\s\S]*$/i,
      "",
    )
    .replace(/【[^】]*】/g, "")
    .replace(/\[\s*\d+\s*†[^\]]*\]/g, "")
    .replace(/\s+([.,;:!?])/g, "$1")
    .trim();
}

function routeFor(plan: V6Plan): "direct" | "web" | "images" {
  if (plan.lane === "images") return "images";
  if (plan.lane === "research") return "web";
  return "direct";
}

function firstDirective(plan: V6Plan, evidence: V6Evidence): string {
  if (plan.lane === "images") {
    return evidence.sources.length > 0
      ? "Use the supplied image results. Put the best images at the top using Markdown image syntax, then write the key facts."
      : "No image results are available. Answer without images and say briefly why.";
  }
  if (plan.lane === "research") {
    return evidence.notes
      ? "Use the supplied notes to check accuracy. Start with a direct answer, then explain the substance in your own words. Do not cite, quote at length or list the sources."
      : "No live sources were available. Do not invent current facts. Answer from durable knowledge and say briefly what may be out of date.";
  }
  if (plan.lane === "action") {
    return "Complete the requested action with a connected tool, then write the finished answer using the tool result.";
  }
  if (plan.format === "code") {
    return "Write the complete working code now, with the imports and a short usage note.";
  }
  if (plan.deliverable === "message") {
    return "Write the finished message now, ready to send.";
  }
  if (plan.deliverable === "plan") {
    return "Write the finished plan now, with concrete steps and timing.";
  }
  return "Write the finished answer now. Lead with the answer.";
}

function conversationFor(input: ChatTurnInput): MarcoConversationMessage[] {
  return trimHistory(input.messages).map((message) => ({
    role: message.role,
    content: message.content,
  }));
}

function addReviewTurn(
  conversation: MarcoConversationMessage[],
  draft: string,
  review: V6Review,
): void {
  if (!draft.trim()) return;
  conversation.push({
    role: "assistant",
    content: draft.slice(0, 7_000),
  });
  conversation.push({
    role: "user",
    content: `Reviewer note: ${review.reason}\n${revisionDirective(review)}`,
  });
}

function activity(input: {
  ctx: PipelineContext;
  id: string;
  kind: "task" | "skill" | "research" | "draft" | "review" | "present";
  label: string;
  status: "running" | "done" | "error";
  detail?: string;
  turn?: number;
  latencyMs?: number;
}): void {
  input.ctx.write({
    type: "activity",
    id: input.id,
    kind: input.kind,
    label: input.label,
    status: input.status,
    ...(input.detail ? { detail: input.detail } : {}),
    ...(input.turn !== undefined ? { turn: input.turn } : {}),
    ...(input.latencyMs !== undefined ? { latencyMs: input.latencyMs } : {}),
  });
}

async function deliverAnswer(ctx: PipelineContext, text: string): Promise<void> {
  if (!text) return;
  ctx.metrics.firstContentAt = ctx.metrics.firstContentAt ?? Date.now();
  if (text.length < 1_200 || text.includes("```") || text.includes("root = ")) {
    ctx.write({ type: "content", delta: text });
    return;
  }
  const paragraphs = text.split(/\n{2,}/);
  let chunk = "";
  const chunks: string[] = [];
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
    if (chunks.length > 1) await sleep(10);
  }
}

async function runVisualTurn(input: {
  input: ChatTurnInput;
  plan: V6Plan;
  evidence: V6Evidence;
  ctx: PipelineContext;
  corrections: string;
}): Promise<{ text: string; finishReason: string | null; review: V6Review }> {
  const { ctx, plan } = input;
  ctx.write({ type: "phase", phase: "working", label: "Building the visual" });
  activity({
    ctx,
    id: "turn_1_visual",
    kind: "draft",
    label: "Building the visual",
    status: "running",
    turn: 1,
  });
  const startedAt = Date.now();
  const systemPrompt = buildVisualPrompt({
    plan,
    evidence: input.evidence,
    userName: input.input.userName,
    corrections: input.corrections,
  });
  ctx.metrics.modelCalls += 1;
  const visual = await completeModel(conversationFor(input.input), ctx.signal, {
    systemPrompt,
    thinking: false,
    maxTokens: 1_536,
    temperature: 0.2,
  });
  addUsage(ctx, visual.usage);
  let spec = extractVisualJson(visual.content);
  let compiled = spec ? compileVisualSpec(spec) : null;

  if (!compiled?.ok && !ctx.signal.aborted) {
    ctx.metrics.modelCalls += 1;
    ctx.metrics.retries += 1;
    const repair = await completeModel(
      [
        ...conversationFor(input.input),
        { role: "assistant", content: visual.content },
        {
          role: "user",
          content: `Return only corrected JSON for this visual. Previous error: ${
            compiled?.error ?? "invalid JSON"
          }`,
        },
      ],
      ctx.signal,
      {
        systemPrompt,
        thinking: false,
        maxTokens: 1_536,
        temperature: 0.1,
      },
    );
    addUsage(ctx, repair.usage);
    spec = extractVisualJson(repair.content) ?? spec;
    compiled = spec ? compileVisualSpec(spec) : null;
  }

  let text = "";
  let finishReason = visual.finishReason;
  if (spec && compiled?.ok) {
    text = compiled.source;
  } else if (spec) {
    ctx.metrics.format = "markdown";
    ctx.write({ type: "format", format: "markdown" });
    text = visualFallbackMarkdown(spec, plan.deliverable);
  } else {
    ctx.metrics.fallbackReasons.push("visual-json-invalid");
    ctx.metrics.format = "markdown";
    ctx.write({ type: "format", format: "markdown" });
    ctx.metrics.modelCalls += 1;
    const fallback = await completeModel(conversationFor(input.input), ctx.signal, {
      systemPrompt: `${systemPrompt} The visual builder failed. Answer in Markdown with a compact table instead.`,
      thinking: false,
      maxTokens: 2_048,
      temperature: 0.4,
    });
    addUsage(ctx, fallback.usage);
    text = sanitizeAnswer(fallback.content, "markdown").text;
    finishReason = fallback.finishReason ?? finishReason;
  }

  activity({
    ctx,
    id: "turn_1_visual",
    kind: "draft",
    label: "Built the visual",
    status: text ? "done" : "error",
    turn: 1,
    detail: text ? `${text.length.toLocaleString("en-US")} chars` : "Using a table instead",
    latencyMs: Date.now() - startedAt,
  });
  return {
    text,
    finishReason,
    review: deterministicReview(text, "Validated the finished layout."),
  };
}

export async function runV6Pipeline(
  input: ChatTurnInput,
  ctx: PipelineContext,
): Promise<PipelineResult> {
  const latest = input.messages[input.messages.length - 1];
  if (!latest || latest.role !== "user") return { completed: false };

  const normalized = normalizeRequest(latest.content);
  const corrections = typoHint(normalized.corrections);
  const priorMessages = input.messages.slice(0, -1);
  const notices: string[] = [];
  let safetyRejection: Rejection | null = null;
  const safetyWatch = needsSafetyWatch(normalized.text)
    ? assessSafety(
        {
          message: latest.content,
          history: priorMessages.slice(-6).map((message) => ({
            role: message.role,
            content: message.content.slice(0, 800),
          })),
        },
        ctx.signal,
      )
        .then((assessment) => {
          if (!assessment.skipped) ctx.metrics.decisionCalls += 1;
          const rejection = rejectionFromAssessment(
            assessment,
            ctx.isEvading === true,
            input.country ?? ctx.country,
            input.acceptLanguage ?? ctx.acceptLanguage,
          );
          if (rejection) {
            safetyRejection = rejection;
            return;
          }
          if (assessment.highStakesNotice) {
            notices.push(
              "High-stakes topic. Double-check this information with a qualified professional.",
            );
          }
          if (assessment.politicalNotice) {
            notices.push(
              "Political topic. Double-check the facts and consider multiple viewpoints.",
            );
          }
        })
        .catch(() => {})
    : null;

  ctx.write({ type: "phase", phase: "planning", label: "Choosing the approach" });
  activity({
    ctx,
    id: "plan_task",
    kind: "task",
    label: "Reading the request",
    status: "running",
    detail: "Task and skills",
  });
  const planStartedAt = Date.now();
  const { plan } = await planV6({
    message: normalized.text,
    history: priorMessages.map((message) => ({
      role: message.role,
      content: message.content,
    })),
    ctx,
  });
  if (ctx.signal.aborted) return { completed: false };

  ctx.metrics.skillIds = [
    plan.skill.id,
    ...plan.supportingSkills.map((skill) => skill.id),
  ];
  ctx.metrics.format = plan.format;
  ctx.metrics.firstPlanAt = Date.now();
  activity({
    ctx,
    id: "plan_task",
    kind: "task",
    label: `${TASK_LABELS[plan.task]} task`,
    status: "done",
    detail: `${plan.complexity} effort · ${plan.source === "d1" ? "d1.1" : "local fallback"}`,
    latencyMs: Date.now() - planStartedAt,
  });
  activity({
    ctx,
    id: "plan_skill",
    kind: "skill",
    label: `Skills: ${[plan.skill, ...plan.supportingSkills]
      .map((skill) => skill.label)
      .join(" + ")}`,
    status: "done",
    detail: plan.source === "d1" ? "Chosen by d1.1" : "Chosen locally",
  });
  ctx.write({
    type: "plan",
    route: routeFor(plan),
    thinking: plan.thinking,
    adaptiveUi: plan.format === "visual",
    source: plan.source,
    searchBudget:
      plan.lane === "research" ? 2 : plan.lane === "images" ? 1 : 0,
    verifyPremise: false,
    latencyMs: Date.now() - ctx.metrics.startedAt,
    deliverable: plan.deliverable,
    format: plan.format,
    skillIds: ctx.metrics.skillIds,
    pipeline: "v6",
    lane: plan.lane,
    task: plan.task,
  });
  ctx.write({ type: "format", format: plan.format });

  let evidence: V6Evidence = emptyEvidence();
  if (plan.move === "search" || plan.move === "images" || plan.move === "fetch") {
    ctx.write({
      type: "phase",
      phase: "working",
      label:
        plan.move === "images"
          ? "Finding the right images"
          : plan.move === "fetch"
            ? "Reading the link"
            : "Searching the web",
    });
    activity({
      ctx,
      id: "research_1",
      kind: "research",
      label:
        plan.move === "images"
          ? "Finding images"
          : plan.move === "fetch"
            ? "Reading the link"
            : "Gathering evidence",
      status: "running",
      detail: plan.queries[0],
    });
    const researchStartedAt = Date.now();
    evidence = await gatherEvidence({
      plan,
      message: normalized.text,
      ctx,
    });
    activity({
      ctx,
      id: "research_1",
      kind: "research",
      label: evidence.sources.length > 0 ? "Evidence ready" : "No sources found",
      status: evidence.sources.length > 0 ? "done" : "error",
      detail:
        evidence.sources.length > 0
          ? `${evidence.sources.length} ${evidence.sources.length === 1 ? "source" : "sources"}${
              evidence.pages.length > 0
                ? ` · ${evidence.pages.length} ${evidence.pages.length === 1 ? "page" : "pages"} read`
                : ""
            }`
          : "Continuing with what is available",
      latencyMs: Date.now() - researchStartedAt,
    });
    if (ctx.signal.aborted) return { completed: false };
  }

  if (safetyWatch) await safetyWatch;
  if (safetyRejection) return { rejection: safetyRejection };
  if (ctx.signal.aborted) return { completed: false };
  for (const notice of notices) ctx.write({ type: "notice", text: notice });

  let finalText = "";
  let finishReason: string | null = null;
  let finalReview: V6Review | null = null;
  const maxTurns = v6MaxTurns();
  const hasConnectors = configuredMcpServers().length > 0;
  const actionWithoutConnector = plan.lane === "action" && !hasConnectors;
  let turns = 0;

  if (plan.format === "visual") {
    const visual = await runVisualTurn({
      input,
      plan,
      evidence,
      ctx,
      corrections,
    });
    finalText = visual.text;
    finishReason = visual.finishReason;
    finalReview = visual.review;
    turns = 1;
    ctx.write({
      type: "activity",
      id: "review_1",
      kind: "review",
      label: REVIEW_LABELS[visual.review.verdict],
      status: "done",
      turn: 1,
      detail: visual.review.reason,
    });
  } else {
    const conversation = conversationFor(input);
    let bestDraft = "";
    let previousReview: V6Review | null = null;

    for (let turnIndex = 1; turnIndex <= maxTurns; turnIndex += 1) {
      if (ctx.signal.aborted) return { completed: false };
      turns = turnIndex;

      if (turnIndex > 1 && previousReview) {
        if (previousReview.verdict === "research") {
          ctx.write({
            type: "phase",
            phase: "working",
            label: "Searching for the missing detail",
          });
          activity({
            ctx,
            id: `research_${turnIndex}`,
            kind: "research",
            label: "Looking for the missing detail",
            status: "running",
          });
          const researchStartedAt = Date.now();
          const queries = followUpQueries({
            plan,
            message: normalized.text,
            evidence,
          });
          if (queries.length > 0) {
            evidence = await gatherEvidence({
              plan,
              message: normalized.text,
              ctx,
              existing: evidence,
              queries,
              move: "search",
            });
            activity({
              ctx,
              id: `research_${turnIndex}`,
              kind: "research",
              label:
                evidence.sources.length > 0 ? "Evidence updated" : "No extra sources",
              status: evidence.sources.length > 0 ? "done" : "error",
              detail: `${evidence.sources.length} ${
                evidence.sources.length === 1 ? "source" : "sources"
              } in the answer brief`,
              latencyMs: Date.now() - researchStartedAt,
            });
          } else {
            activity({
              ctx,
              id: `research_${turnIndex}`,
              kind: "research",
              label: "No new angle to search",
              status: "done",
              detail: "Using the evidence already gathered",
              latencyMs: Date.now() - researchStartedAt,
            });
          }
          if (ctx.signal.aborted) return { completed: false };
        }
        addReviewTurn(conversation, bestDraft, previousReview);
      }

      const move = previousReview ? "answer" : plan.move;
      const toolsMode: "none" | "research" | "action" =
        plan.lane === "action"
          ? actionWithoutConnector
            ? "none"
            : "action"
          : plan.lane === "research" || plan.lane === "images"
            ? previousReview?.verdict === "revise" || previousReview?.verdict === "answer"
              ? "none"
              : "research"
            : "none";
      const directive =
        turnIndex === 1 && actionWithoutConnector
          ? "No connected connector tool is available. Do not claim the action happened. In one short sentence state what is missing, then give the exact manual steps the user can take."
          : turnIndex === 1
            ? firstDirective(plan, evidence)
            : previousReview
              ? revisionDirective(previousReview)
              : firstDirective(plan, evidence);

      const turn = await runTurn({
        plan: { ...plan, move },
        evidence,
        input,
        conversation,
        ctx,
        turnIndex,
        directive,
        toolsMode,
        forceTool: plan.lane === "action" && turnIndex === 1 && hasConnectors,
        corrections,
      });
      if (ctx.signal.aborted) return { completed: false };
      if (turn.draft.trim()) bestDraft = turn.draft;
      if (!bestDraft.trim()) {
        previousReview = {
          verdict: "answer",
          issue: "none",
          reason: "No draft yet.",
          latencyMs: 0,
          source: "fallback",
        };
        continue;
      }

      ctx.write({
        type: "phase",
        phase: "working",
        label: "Reviewing the draft",
      });
      const reviewStartedAt = Date.now();
      const reviewId = `review_${turnIndex}`;
      activity({
        ctx,
        id: reviewId,
        kind: "review",
        label: "Reviewing the draft",
        status: "running",
        turn: turnIndex,
        detail: "Checking completeness, accuracy and format",
      });
      const review = await reviewTurn({
        plan,
        evidence,
        message: normalized.text,
        draft: bestDraft,
        turnIndex,
        previousVerdict:
          turnIndex > 1 ? previousReview?.verdict ?? undefined : undefined,
        ctx,
      });
      previousReview = review;
      finalReview = review;
      activity({
        ctx,
        id: reviewId,
        kind: "review",
        label: REVIEW_LABELS[review.verdict],
        status: "done",
        turn: turnIndex,
        detail: review.reason,
        latencyMs: review.latencyMs || Date.now() - reviewStartedAt,
      });
      if (review.verdict === "finish") break;
      if (turnIndex === maxTurns) {
        ctx.metrics.fallbackReasons.push("turn-limit");
        break;
      }
    }
    finalText = bestDraft;
  }

  if (!finalText.trim() && !ctx.signal.aborted) {
    finalText = "I couldn't produce a usable answer. Please try again.";
    ctx.metrics.fallbackReasons.push("empty-answer");
  }

  const sanitized =
    plan.format === "visual"
      ? { text: finalText, typoFixes: 0, cut: false, scaffoldingRemoved: false, leakRemoved: false }
      : sanitizeAnswer(cleanPlaceholders(finalText, input.userName), plan.format);
  const constrained =
    plan.format === "markdown"
      ? stripAnswerSources(
          sanitized.text.trim() || "I couldn't produce a usable answer. Please try again.",
        )
      : sanitized.text.trim() || "I couldn't produce a usable answer. Please try again.";
  const text = constrained;
  ctx.metrics.typoFixes = sanitized.typoFixes;
  ctx.metrics.duplicateCut = sanitized.cut;
  ctx.metrics.rawScaffoldingRemoved = sanitized.scaffoldingRemoved;
  ctx.metrics.leaksRemoved = sanitized.leakRemoved;

  if (!ctx.signal.aborted) {
    if (LONG_QUOTE.test(text)) {
      ctx.write({
        type: "error",
        code: "copyright_output",
        message:
          "This answer was blocked by the Copyright Protocol. Ask for a summary, a short attributed quote, or a link to the original source.",
      });
      return { blocked: true };
    }
    if (detectOutputLeak(text)) {
      ctx.write({
        type: "error",
        code: "output_safety",
        message: "This response was blocked by the Output Safety Protocol.",
      });
      return { blocked: true };
    }
  }

  ctx.write({
    type: "phase",
    phase: "working",
    label: plan.format === "visual" ? "Showing the visual" : "Presenting the answer",
  });
  activity({
    ctx,
    id: "present",
    kind: "present",
    label: "Presenting the answer",
    status: "running",
  });
  await deliverAnswer(ctx, text);
  activity({
    ctx,
    id: "present",
    kind: "present",
    label: "Presented the answer",
    status: "done",
    detail: `${text.length.toLocaleString("en-US")} chars`,
  });

  ctx.metrics.firstContentAt = ctx.metrics.firstContentAt ?? Date.now();
  ctx.metrics.outputChars = text.length;
  ctx.metrics.finishReason = finishReason;
  ctx.metrics.finishedAt = Date.now();
  ctx.log(
    `v6 task=${plan.task} lane=${plan.lane} move=${plan.move} skills=${ctx.metrics.skillIds.join(
      ",",
    )} turns=${turns} sources=${evidence.sources.length} ttft=${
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
    pipeline: "v6",
    skillIds: ctx.metrics.skillIds,
    format: ctx.metrics.format,
    turns,
    review: finalReview?.verdict,
  });
  return { completed: true };
}
