import { randomUUID } from "node:crypto";
import type {
  MarcoConversationMessage,
  Rejection,
} from "../shared/events";
import type {
  ChatAttachment,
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
import {
  extractRemoteImageUrls,
  imageAttachmentUrls,
} from "../../chat-attachments";
import { addUsage, cleanPlaceholders, sleep } from "../v6/utils";
import { planV7 } from "./plan";
import {
  buildClarifyPrompt,
  buildVisualPrompt,
  trimHistory,
} from "./prompts";
import {
  addAttachmentEvidence,
  emptyEvidence,
  gatherEvidenceV7,
} from "./evidence";
import { runTurnV7 } from "./turns";
import { analyzeImageAttachments, readImageAttachments } from "./vision";
import { runVerificationV7 } from "./verify";
import { looksLikeReasoning, stripReasoningPreamble } from "./reasoning";
import { repairReasoningAnswerV7 } from "./repair";
import { rememberTurnContext } from "./context-cache";
import {
  TASK_LABELS,
  type V7Evidence,
  type V7Plan,
  type V7Verification,
} from "./types";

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

function routeFor(plan: V7Plan): "direct" | "web" | "images" {
  if (plan.contract.lane === "images") return "images";
  if (plan.contract.lane === "research") return "web";
  return "direct";
}

function searchBudgetFor(plan: V7Plan): number {
  if (plan.contract.evidence.actions.includes("search")) return 2;
  if (plan.contract.evidence.actions.includes("images")) return 1;
  return 0;
}

function firstDirective(plan: V7Plan, evidence: V7Evidence): string {
  if (plan.contract.lane === "images") {
    return evidence.sources.length > 0
      ? "Use the supplied image results. Put the best images at the top using Markdown image syntax, then write the key facts."
      : "No image results are available. Answer without images and say briefly why.";
  }
  if (plan.layout === "fact_file") {
    return evidence.notes
      ? "Write the finished fact file now. Use the assigned variant, put one supplied image after the identity line, add the key facts table, the sections and the last-updated line. Do not add a Sources section."
      : "No live sources were available. Write the fact file from durable knowledge, omit invented images and dates, and say briefly what may be out of date.";
  }
  if (plan.task === "attachment_analysis") {
    return "Answer the user's request about the attached file or image. Use only the supplied attachment text or visible image content. Do not invent details.";
  }
  if (plan.contract.lane === "research") {
    return evidence.notes
      ? "Use the supplied notes to check accuracy. Start with a direct answer, then explain the substance in your own words. Do not cite, quote at length or list the sources."
      : "No live sources were available. Do not invent current facts. Answer from durable knowledge and say briefly what may be out of date.";
  }
  if (plan.contract.lane === "action") {
    return "Complete the requested action with a connected tool, then write the finished answer using the tool result.";
  }
  if (plan.layout === "code") {
    return "Write the complete working code now, with the imports and a short usage note.";
  }
  if (plan.layout === "message") {
    return "Write the finished message now, ready to send.";
  }
  if (plan.layout === "table") {
    return "Write the finished comparison now, with a compact table and a clear recommendation.";
  }
  return "Write the finished answer now. Lead with the answer.";
}

function conversationFor(input: ChatTurnInput): MarcoConversationMessage[] {
  return trimHistory(input.messages).map((message) => ({
    role: message.role,
    content: message.content,
  }));
}

function activity(input: {
  ctx: PipelineContext;
  id: string;
  kind: "task" | "skill" | "research" | "draft" | "review" | "present" | "verify";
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

async function runClarify(input: {
  input: ChatTurnInput;
  plan: V7Plan;
  ctx: PipelineContext;
}): Promise<PipelineResult> {
  const { ctx, plan } = input;
  ctx.write({ type: "phase", phase: "working", label: "Checking the request" });
  ctx.metrics.modelCalls += 1;
  const result = await completeModel(conversationFor(input.input), ctx.signal, {
    systemPrompt: buildClarifyPrompt({ plan, userName: input.input.userName }),
    thinking: false,
    maxTokens: 220,
    temperature: 0.3,
  });
  addUsage(ctx, result.usage);
  const text = result.content.trim();
  if (!text) {
    ctx.metrics.fallbackReasons.push("clarify-empty");
    return { completed: false };
  }
  await deliverAnswer(ctx, text);
  ctx.write({
    type: "verification",
    id: randomUUID(),
    status: "verified",
    label: "Clarification",
    summary: "Asked one short clarifying question.",
    checks: [
      {
        id: "clarify",
        label: "Clarification",
        status: "pass",
        detail: "The request needed one missing detail.",
      },
    ],
    latencyMs: 0,
    policy: "optimistic",
    source: "deterministic",
  });
  ctx.metrics.outputChars = text.length;
  ctx.metrics.finishedAt = Date.now();
  ctx.write({
    type: "done",
    finishReason: result.finishReason,
    pipeline: "v7",
    skillIds: ctx.metrics.skillIds,
    format: ctx.metrics.format,
    turns: 0,
    review: "verified",
    verification: "verified",
  });
  return { completed: true };
}

async function runVisualTurnV7(input: {
  input: ChatTurnInput;
  plan: V7Plan;
  evidence: V7Evidence;
  attachments?: ChatAttachment[];
  ctx: PipelineContext;
  corrections: string;
}): Promise<{ text: string; finishReason: string | null }> {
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
    attachments: input.attachments,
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
    label: text ? "Built the visual" : "Using a table instead",
    status: text ? "done" : "error",
    turn: 1,
    detail: text ? `${text.length.toLocaleString("en-US")} chars` : undefined,
    latencyMs: Date.now() - startedAt,
  });
  return { text, finishReason };
}

function verificationEvent(verification: V7Verification, verificationId: string) {
  return {
    type: "verification" as const,
    id: verificationId,
    status: verification.status,
    label: verification.label,
    summary: verification.summary,
    checks: verification.checks,
    latencyMs: verification.latencyMs,
    policy: verification.policy,
    source: verification.source,
  };
}

export async function runV7Pipeline(
  input: ChatTurnInput,
  ctx: PipelineContext,
): Promise<PipelineResult> {
  const latest = input.messages[input.messages.length - 1];
  if (!latest || latest.role !== "user") return { completed: false };

  const normalized = normalizeRequest(latest.content);
  const corrections = typoHint(normalized.corrections);
  const priorMessages = input.messages.slice(0, -1);
  const notices: string[] = [];
  const attachments: ChatAttachment[] = [...(input.attachments ?? [])];
  for (const [index, url] of extractRemoteImageUrls(normalized.text).entries()) {
    if (attachments.some((attachment) => attachment.url === url)) continue;
    attachments.push({
      id: `remote-image-${index}`,
      name: `Linked image ${index + 1}`,
      type: "image/*",
      size: 0,
      kind: "image",
      url,
    });
  }
  const imageAttachments = attachments.filter(
    (attachment) => attachment.kind === "image",
  );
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
    detail: "Task, sensitivity and skills",
  });
  const planStartedAt = Date.now();
  const { plan } = await planV7({
    message: normalized.text,
    history: priorMessages.map((message) => ({
      role: message.role,
      content: message.content,
    })),
    attachments,
    ctx,
  });
  if (ctx.signal.aborted) return { completed: false };

  ctx.metrics.skillIds = plan.skills.map((skill) => skill.id);
  ctx.metrics.format = plan.format;
  ctx.metrics.firstPlanAt = Date.now();
  const taskLabel = plan.sensitivities.includes("political")
    ? "Political"
    : plan.sensitivities.includes("high_stakes")
      ? "High-stakes"
      : TASK_LABELS[plan.task];
  activity({
    ctx,
    id: "plan_task",
    kind: "task",
    label: `${taskLabel} Task`,
    status: "done",
    detail: `${plan.complexity} effort · ${
      plan.source === "d1" ? "d1.2-ultra" : "local fallback"
    }`,
    latencyMs: Date.now() - planStartedAt,
  });
  activity({
    ctx,
    id: "plan_skill",
    kind: "skill",
    label: `Skills: ${plan.skills.map((skill) => skill.label).join(" + ")}`,
    status: "done",
    detail: `${plan.layout} · ${plan.contract.streamPolicy} verification`,
  });
  ctx.write({
    type: "plan",
    route: routeFor(plan),
    thinking: plan.contract.writer.thinking,
    adaptiveUi: plan.layout === "visual",
    source: plan.source,
    searchBudget: searchBudgetFor(plan),
    verifyPremise: false,
    latencyMs: Date.now() - ctx.metrics.startedAt,
    deliverable: plan.deliverable,
    format: plan.format,
    skillIds: ctx.metrics.skillIds,
    pipeline: "v7",
    lane: plan.contract.lane,
    task: plan.task,
    layout: plan.layout,
    streamPolicy: plan.contract.streamPolicy,
    verificationLabel: plan.contract.verification.label,
    confidence: plan.confidence,
    ...(imageAttachments.length > 0
      ? { attachmentUrls: imageAttachmentUrls(attachments) }
      : {}),
  });
  ctx.write({ type: "format", format: plan.format });

  if (safetyWatch) await safetyWatch;
  if (safetyRejection) return { rejection: safetyRejection };
  if (ctx.signal.aborted) return { completed: false };
  if (
    plan.sensitivities.includes("political") &&
    !notices.some((notice) => /political/i.test(notice))
  ) {
    notices.push(
      "Political topic. This answer is checked for balance and multiple perspectives; verify important claims against the sources.",
    );
  }
  if (
    plan.sensitivities.includes("high_stakes") &&
    !notices.some((notice) => /high-stakes/i.test(notice))
  ) {
    notices.push(
      "High-stakes topic. This is general information, not professional advice; check it with a qualified professional.",
    );
  }
  for (const notice of notices) ctx.write({ type: "notice", text: notice });

  if (plan.needsClarification && plan.contract.missingSlots.length > 0) {
    return runClarify({ input, plan, ctx });
  }

  const visionPromise =
    imageAttachments.length > 0 && plan.task !== "attachment_analysis"
      ? readImageAttachments({
          images: imageAttachments,
          question: normalized.text,
          ctx,
        })
      : null;

  let evidence: V7Evidence = emptyEvidence();
  if (plan.contract.evidence.actions.length > 0) {
    ctx.write({
      type: "phase",
      phase: "working",
      label: plan.contract.evidence.actions.includes("images")
        ? plan.contract.lane === "research"
          ? "Gathering sources and images"
          : "Finding the right images"
        : plan.contract.move === "fetch"
          ? "Reading the link"
          : "Searching the web",
    });
    activity({
      ctx,
      id: "research_1",
      kind: "research",
      label:
        plan.contract.evidence.actions.includes("images") &&
        plan.contract.evidence.actions.includes("search")
          ? "Gathering evidence and images"
          : plan.contract.evidence.actions.includes("images")
            ? "Finding images"
            : plan.contract.move === "fetch"
              ? "Reading the link"
              : "Gathering evidence",
      status: "running",
      detail: plan.queries[0],
    });
    const researchStartedAt = Date.now();
    evidence = await gatherEvidenceV7({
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
          ? `${evidence.sources.length} ${
              evidence.sources.length === 1 ? "source" : "sources"
            }${
              evidence.pages.length > 0
                ? ` · ${evidence.pages.length} ${
                    evidence.pages.length === 1 ? "page" : "pages"
                  } read`
                : ""
            }`
          : "Continuing with what is available",
      latencyMs: Date.now() - researchStartedAt,
    });
    if (ctx.signal.aborted) return { completed: false };
  }

  if (visionPromise) {
    const notes = await visionPromise;
    if (notes) {
      for (const attachment of imageAttachments) {
        attachment.notes = notes;
      }
    }
  }

  const verificationId = randomUUID();
  ctx.write({
    type: "verification",
    id: verificationId,
    status: "pending",
    label: plan.contract.verification.label,
    summary:
      plan.contract.streamPolicy === "guarded"
        ? "The draft is visible while the careful check runs."
        : "Checking the answer before marking it verified.",
    checks: [],
    latencyMs: 0,
    policy: plan.contract.streamPolicy,
    source: "deterministic",
  });

  let attachmentAnalysis: string | null = null;
  if (plan.task === "attachment_analysis" && imageAttachments.length > 0) {
    ctx.write({
      type: "phase",
      phase: "working",
      label: "Analyzing the attachment",
    });
    const analysisStartedAt = Date.now();
    activity({
      ctx,
      id: "attachment_analysis",
      kind: "draft",
      label: "Analyzing the attachment",
      status: "running",
      detail: "Vision model · lfm3-vl-2b",
    });
    attachmentAnalysis = await analyzeImageAttachments({
      images: imageAttachments,
      files: attachments.filter((attachment) => attachment.kind === "file"),
      question: normalized.text,
      ctx,
    });
    if (attachmentAnalysis) {
      for (const attachment of imageAttachments) {
        attachment.notes = attachmentAnalysis.slice(0, 2_000);
      }
      activity({
        ctx,
        id: "attachment_analysis",
        kind: "draft",
        label: "Analyzed the attachment",
        status: "done",
        detail: `${attachmentAnalysis.length.toLocaleString("en-US")} chars`,
        latencyMs: Date.now() - analysisStartedAt,
      });
    } else {
      activity({
        ctx,
        id: "attachment_analysis",
        kind: "draft",
        label: "Could not read the attachment",
        status: "error",
        detail: "Falling back to the text writer",
        latencyMs: Date.now() - analysisStartedAt,
      });
    }
  }
  evidence = addAttachmentEvidence(evidence, attachments);

  const hasConnectors = configuredMcpServers().length > 0;
  const actionWithoutConnector =
    plan.contract.lane === "action" && !hasConnectors;
  const toolsMode = actionWithoutConnector
    ? "none"
    : plan.contract.toolPolicy.mode === "research" && evidence.sources.length > 0
      ? "none"
      : plan.contract.toolPolicy.mode;

  let finalText = "";
  let finishReason: string | null = null;
  let streamed = false;
  let toolUsed = false;
  const turns = 1;

  if (attachmentAnalysis) {
    finalText = attachmentAnalysis;
    finishReason = null;
    streamed = false;
  } else if (plan.layout === "visual") {
    const visual = await runVisualTurnV7({
      input,
      plan,
      evidence,
      attachments,
      ctx,
      corrections,
    });
    finalText = visual.text;
    finishReason = visual.finishReason;
  } else {
    const directive =
      actionWithoutConnector
        ? "No connected connector tool is available. Do not claim the action happened. In one short sentence state what is missing, then give the exact manual steps the user can take."
        : firstDirective(plan, evidence);
    const turn = await runTurnV7({
      plan,
      evidence,
      attachments,
      input,
      conversation: conversationFor(input),
      ctx,
      turnIndex: 1,
      directive,
      toolsMode,
      forceTool: plan.contract.lane === "action" && hasConnectors,
      corrections,
      streamContent: true,
    });
    if (ctx.signal.aborted) return { completed: false };
    finalText = turn.draft;
    finishReason = turn.finishReason;
    streamed = turn.streamed;
    toolUsed = turn.toolUsed;
  }

  if (!finalText.trim() && !ctx.signal.aborted) {
    finalText = "I couldn't produce a usable answer. Please try again.";
    ctx.metrics.fallbackReasons.push("empty-answer");
  }

  const sanitized =
    plan.layout === "visual"
      ? {
          text: finalText,
          typoFixes: 0,
          cut: false,
          scaffoldingRemoved: false,
          leakRemoved: false,
        }
      : sanitizeAnswer(cleanPlaceholders(finalText, input.userName), plan.format);
  const constrained =
    plan.format === "markdown"
      ? stripAnswerSources(
          sanitized.text.trim() ||
            "I couldn't produce a usable answer. Please try again.",
        )
      : sanitized.text.trim() ||
        "I couldn't produce a usable answer. Please try again.";
  let text = constrained;
  ctx.metrics.typoFixes = sanitized.typoFixes;
  ctx.metrics.duplicateCut = sanitized.cut;
  ctx.metrics.rawScaffoldingRemoved = sanitized.scaffoldingRemoved;
  ctx.metrics.leaksRemoved = sanitized.leakRemoved;

  const cleanRepairedText = (raw: string): string => {
    const cleaned = sanitizeAnswer(
      cleanPlaceholders(raw, input.userName),
      plan.format,
    ).text.trim();
    return plan.format === "markdown" ? stripAnswerSources(cleaned) : cleaned;
  };

  let reasoningRepairAttempted = false;
  if (!streamed && !ctx.signal.aborted && plan.layout !== "visual") {
    const opening = looksLikeReasoning(text, {
      task: plan.task,
      layout: plan.layout,
    });
    if (opening.detected) {
      ctx.metrics.fallbackReasons.push("reasoning-leak-detected");
      const repaired = await repairReasoningAnswerV7({
        plan,
        evidence,
        draft: text,
        message: normalized.text,
        ctx,
      });
      reasoningRepairAttempted = true;
      let candidate = repaired ? cleanRepairedText(repaired) : "";
      if (
        candidate &&
        looksLikeReasoning(candidate, {
          task: plan.task,
          layout: plan.layout,
        }).detected
      ) {
        candidate = stripReasoningPreamble(candidate, {
          task: plan.task,
          layout: plan.layout,
        });
      }
      if (candidate.trim()) {
        text = candidate.trim();
        ctx.metrics.fallbackReasons.push("reasoning-leak-repaired");
      } else {
        text = "I couldn't produce a usable answer. Please try again.";
        ctx.metrics.fallbackReasons.push("reasoning-repair-failed");
      }
    }
  }

  if (!ctx.signal.aborted) {
    if (LONG_QUOTE.test(text)) {
      ctx.write({
        type: "verification",
        id: verificationId,
        status: "failed",
        label: "Output safety",
        summary: "The answer contains a long quotation and was blocked.",
        checks: [
          {
            id: "copyright_output",
            label: "Copyright",
            status: "fail",
            detail: "The answer contains a long quotation.",
          },
        ],
        latencyMs: 0,
        policy: plan.contract.streamPolicy,
        source: "deterministic",
      });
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
        type: "verification",
        id: verificationId,
        status: "failed",
        label: "Output safety",
        summary: "The answer was blocked by the output safety protocol.",
        checks: [
          {
            id: "output_safety",
            label: "Output safety",
            status: "fail",
            detail: "The answer contained protected output.",
          },
        ],
        latencyMs: 0,
        policy: plan.contract.streamPolicy,
        source: "deterministic",
      });
      ctx.write({
        type: "error",
        code: "output_safety",
        message: "This response was blocked by the Output Safety Protocol.",
      });
      return { blocked: true };
    }
  }

  if (streamed && text && text !== finalText.trim()) {
    ctx.write({ type: "replace", text, final: true });
  }

  if (!streamed) {
    ctx.write({
      type: "phase",
      phase: "working",
      label: "Presenting the answer",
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
  }

  ctx.write({ type: "phase", phase: "working", label: "Verifying the answer" });
  const verifyStartedAt = Date.now();
  activity({
    ctx,
    id: "verify_1",
    kind: "verify",
    label: plan.contract.streamPolicy === "guarded" ? `Checking ${plan.contract.verification.label}` : "Verifying the answer",
    status: "running",
    detail: plan.contract.verification.checks.join(", "),
  });
  let verification = await runVerificationV7({
    id: verificationId,
    plan,
    evidence,
    draft: text,
    message: normalized.text,
    attachments,
    ctx,
    toolUsed,
    toolAvailable: hasConnectors,
  });

  const hasReasoningFailure = (result: V7Verification): boolean =>
    result.checks.some(
      (entry) =>
        (entry.id === "reads_as_reasoning" || entry.id === "draft_kind") &&
        entry.status === "fail",
    );

  if (!ctx.signal.aborted && plan.layout !== "visual" && hasReasoningFailure(verification)) {
    ctx.metrics.fallbackReasons.push("reasoning-leak-detected");
    let candidate = "";
    if (!reasoningRepairAttempted) {
      const repaired = await repairReasoningAnswerV7({
        plan,
        evidence,
        draft: text,
        message: normalized.text,
        ctx,
      });
      reasoningRepairAttempted = true;
      if (repaired) {
        candidate = cleanRepairedText(repaired);
        if (
          candidate &&
          looksLikeReasoning(candidate, {
            task: plan.task,
            layout: plan.layout,
          }).detected
        ) {
          candidate = stripReasoningPreamble(candidate, {
            task: plan.task,
            layout: plan.layout,
          });
        }
      }
    }
    if (!candidate.trim()) {
      candidate = stripReasoningPreamble(text, {
        task: plan.task,
        layout: plan.layout,
      });
    }
    if (candidate.trim()) {
      if (candidate.trim() !== text) {
        text = candidate.trim();
        ctx.write({ type: "replace", text, final: true });
        ctx.metrics.fallbackReasons.push("reasoning-leak-repaired");
      }
      verification = await runVerificationV7({
        id: verificationId,
        plan,
        evidence,
        draft: text,
        message: normalized.text,
        attachments,
        ctx,
        toolUsed,
        toolAvailable: hasConnectors,
      });
      if (hasReasoningFailure(verification)) {
        text = "I couldn't produce a usable answer. Please try again.";
        ctx.write({ type: "replace", text, final: true });
        ctx.metrics.fallbackReasons.push("reasoning-repair-failed");
      }
    } else {
      text = "I couldn't produce a usable answer. Please try again.";
      ctx.write({ type: "replace", text, final: true });
      ctx.metrics.fallbackReasons.push("reasoning-repair-failed");
    }
  }

  rememberTurnContext(verificationId, {
    plan,
    evidence,
    draft: text,
    verification,
    message: normalized.text,
    toolUsed,
    toolAvailable: hasConnectors,
    createdAt: Date.now(),
  });
  activity({
    ctx,
    id: "verify_1",
    kind: "verify",
    label:
      verification.status === "verified"
        ? `${verification.label} verified`
        : verification.status === "failed"
          ? `${verification.label} failed`
          : `${verification.label} ${verification.status}`,
    status: verification.status === "failed" ? "error" : "done",
    detail: verification.summary,
    latencyMs: Date.now() - verifyStartedAt,
  });
  ctx.write(verificationEvent(verification, verificationId));

  ctx.metrics.firstContentAt = ctx.metrics.firstContentAt ?? Date.now();
  ctx.metrics.outputChars = text.length;
  ctx.metrics.finishReason = finishReason;
  ctx.metrics.finishedAt = Date.now();
  ctx.log(
    `v7.5 task=${plan.task} sensitivities=${plan.sensitivities.join(",") || "none"} layout=${
      plan.layout
    } skills=${plan.skills.map((skill) => skill.id).join(",")} stream=${
      plan.contract.streamPolicy
    } turns=${turns} sources=${evidence.sources.length} attachments=${
      attachments.length
    } verification=${verification.status} ttft=${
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
    pipeline: "v7",
    skillIds: ctx.metrics.skillIds,
    format: ctx.metrics.format,
    turns,
    review: verification.status,
    verification: verification.status,
    verificationId,
  });
  return { completed: true };
}
