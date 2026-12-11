import type { MarcoConversationMessage, Rejection } from "../shared/events";
import type {
  ChatTurnInput,
  PipelineContext,
  PipelineResult,
} from "../shared/types";
import { completeModel } from "../shared/model";
import { detectOutputLeak } from "@shared/privacy-protocol";
import { normalizeRequest, typoHint } from "./normalize";
import { sanitizeAnswer } from "./guard";
import {
  buildRetryPrompt,
  buildToolFinalPrompt,
  buildToolPrompt,
  buildVisualPrompt,
  buildWriterPrompt,
  type V4PromptOptions,
} from "./prompts";
import {
  applyArbiter,
  planRoute,
  routeLocally,
  runArbiter,
} from "./router";
import { emptyEvidence, runResearch } from "./research";
import { runActionLoop } from "./actions";
import { v4History, v4MaxTokens, v4Thinking } from "./budget";
import {
  assessSafety,
  rejectionFromAssessment,
} from "./safety";
import { streamWriter, type WriterInput } from "./writer";
import {
  compileVisualSpec,
  extractVisualJson,
  visualFallbackMarkdown,
  VISUAL_JSON_PROMPT,
} from "./visual";
import type { V4Evidence, V4Plan } from "./types";

const V4_INPUT_PRICE = 0.08 / 1_000_000;
const V4_OUTPUT_PRICE = 0.2 / 1_000_000;
const LONG_QUOTE = /["“]([^"”]{240,})["”]/;
const MAX_VISUAL_REPAIR_TOKENS = 1_536;

function needsSafetyWatch(message: string): boolean {
  return /\b(?:medical advice|diagnos|symptom|medication|dosage|legal advice|lawsuit|investment advice|stock price|crypto|tax return|suicid|kill myself|self[- ]?harm|overdose)\b/i.test(
    message,
  );
}

function usageNumber(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

function addUsage(ctx: PipelineContext, usage: unknown): void {
  if (!usage || typeof usage !== "object") return;
  const record = usage as Record<string, unknown>;
  const prompt = usageNumber(
    record.prompt_tokens ?? record.promptTokens ?? record.input_tokens,
  );
  const completion = usageNumber(
    record.completion_tokens ?? record.completionTokens ?? record.output_tokens,
  );
  ctx.metrics.promptTokens += prompt;
  ctx.metrics.completionTokens += completion;
  ctx.metrics.totalTokens +=
    usageNumber(record.total_tokens ?? record.totalTokens) || prompt + completion;
  const explicitCost =
    record.cost !== undefined ||
    record.cost_usd !== undefined ||
    record.costUsd !== undefined;
  ctx.metrics.costUsd += explicitCost
    ? usageNumber(record.cost ?? record.cost_usd ?? record.costUsd)
    : prompt * V4_INPUT_PRICE + completion * V4_OUTPUT_PRICE;
}

async function deliverOnce(
  ctx: PipelineContext,
  text: string,
): Promise<void> {
  if (!text) return;
  ctx.metrics.firstContentAt = ctx.metrics.firstContentAt ?? Date.now();
  if (text.length < 1_200 || text.includes("```")) {
    ctx.write({ type: "content", delta: text });
    return;
  }
  const paragraphs = text.split(/\n{2,}/);
  let chunk = "";
  const chunks: string[] = [];
  for (const paragraph of paragraphs) {
    if (chunk && chunk.length + paragraph.length > 1_200) {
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
    if (chunks.length > 1) {
      await new Promise((resolve) => setTimeout(resolve, 6));
    }
  }
}

function promptOptions(
  plan: V4Plan,
  evidence: V4Evidence,
  input: ChatTurnInput,
  corrections: string,
): V4PromptOptions {
  return {
    plan,
    skill: plan.skill,
    evidence,
    route: planRoute(plan),
    userName: input.userName,
    corrections,
    maxTokens: v4MaxTokens(plan),
  };
}

function chunked(text: string): string {
  return sanitizeAnswer(text, "markdown").text;
}

export async function runV4Pipeline(
  input: ChatTurnInput,
  ctx: PipelineContext,
): Promise<PipelineResult> {
  const latest = input.messages[input.messages.length - 1];
  if (!latest || latest.role !== "user") return { completed: false };

  const normalized = normalizeRequest(latest.content);
  const corrections = typoHint(normalized.corrections);
  const priorMessages = input.messages.slice(0, -1);
  let plan = routeLocally({
    message: normalized.text,
    history: priorMessages.map((message) => ({
      role: message.role,
      content: message.content,
    })),
  });
  plan.thinking = v4Thinking(plan);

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

  if (plan.ambiguous) {
    const arbiter = await runArbiter({
      message: normalized.text,
      history: priorMessages.map((message) => ({
        role: message.role,
        content: message.content,
      })),
      plan,
      signal: ctx.signal,
    });
    if (arbiter) {
      ctx.metrics.decisionCalls += 1;
      addUsage(ctx, arbiter.usage);
      plan = applyArbiter(plan, arbiter, normalized.text);
      plan.thinking = v4Thinking(plan);
    }
  }

  if (ctx.signal.aborted) return { completed: false };

  ctx.metrics.skillIds = [plan.skill.id];
  ctx.metrics.format = plan.format;
  ctx.metrics.firstPlanAt = Date.now();
  ctx.write({
    type: "plan",
    route: planRoute(plan),
    thinking: plan.thinking,
    adaptiveUi: plan.format === "visual",
    source: plan.source === "d1" ? "d1" : "fallback",
    searchBudget: plan.needsSearch ? 2 : 0,
    verifyPremise: false,
    latencyMs: Date.now() - ctx.metrics.startedAt,
    deliverable: plan.deliverable,
    format: plan.format,
    skillIds: ctx.metrics.skillIds,
    pipeline: "v4",
    lane: plan.lane,
  });
  ctx.write({ type: "format", format: plan.format });

  let evidence: V4Evidence = emptyEvidence();
  if (plan.needsSearch && plan.lane !== "action") {
    ctx.write({
      type: "phase",
      phase: "working",
      label: plan.lane === "images" ? "Finding the right images" : "Searching the web",
    });
    evidence = await runResearch({
      message: normalized.text,
      plan,
      route: planRoute(plan),
      ctx,
    });
    if (ctx.signal.aborted) return { completed: false };
  }

  const deep = plan.lane !== "direct" || plan.format !== "markdown";
  const conversation: MarcoConversationMessage[] = v4History(input.messages, deep).map(
    (message) => ({
      role: message.role,
      content: message.content,
    }),
  );
  if (safetyWatch) await safetyWatch;
  if (safetyRejection) return { rejection: safetyRejection };
  if (ctx.signal.aborted) return { completed: false };
  for (const notice of notices) ctx.write({ type: "notice", text: notice });

  const baseOptions = promptOptions(plan, evidence, input, corrections);
  let finalText = "";
  let emitted = false;
  let finishReason: string | null = null;
  let outputBlocked = false;

  try {
    if (plan.format === "visual") {
      ctx.write({ type: "phase", phase: "working", label: "Building the visual" });
      ctx.metrics.modelCalls += 1;
      const visual = await completeModel(conversation, ctx.signal, {
        systemPrompt: buildVisualPrompt(baseOptions),
        thinking: false,
        maxTokens: Math.min(baseOptions.maxTokens, MAX_VISUAL_REPAIR_TOKENS),
        temperature: 0.2,
      });
      addUsage(ctx, visual.usage);
      finishReason = visual.finishReason;
      let spec = extractVisualJson(visual.content);
      let compiled = spec ? compileVisualSpec(spec) : null;

      if (!compiled?.ok) {
        ctx.metrics.modelCalls += 1;
        ctx.metrics.retries += 1;
        const repair = await completeModel(
          [
            ...conversation,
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
            systemPrompt: `${buildVisualPrompt(baseOptions)} ${VISUAL_JSON_PROMPT}`,
            thinking: false,
            maxTokens: Math.min(baseOptions.maxTokens, MAX_VISUAL_REPAIR_TOKENS),
            temperature: 0.1,
          },
        );
        addUsage(ctx, repair.usage);
        spec = extractVisualJson(repair.content) ?? spec;
        compiled = spec ? compileVisualSpec(spec) : null;
      }

      if (spec && compiled?.ok) {
        finalText = compiled.source;
      } else if (spec) {
        ctx.metrics.format = "markdown";
        ctx.write({ type: "format", format: "markdown" });
        finalText = visualFallbackMarkdown(spec, plan.deliverable);
      } else {
        ctx.metrics.fallbackReasons.push("visual-json-invalid");
        ctx.metrics.format = "markdown";
        ctx.write({ type: "format", format: "markdown" });
        ctx.metrics.modelCalls += 1;
        const fallback = await completeModel(conversation, ctx.signal, {
          systemPrompt: `${buildWriterPrompt(
            baseOptions,
          )} The visual builder failed. Answer in Markdown with a compact table instead of a visual.`,
          thinking: false,
          maxTokens: Math.min(baseOptions.maxTokens, 2_048),
          temperature: 0.4,
        });
        addUsage(ctx, fallback.usage);
        finalText = chunked(fallback.content);
      }
      await deliverOnce(ctx, finalText);
      emitted = Boolean(finalText);
    } else {
      let writerPrompt = buildWriterPrompt(baseOptions);
      let toolContextUsed = false;
      if (plan.lane === "action") {
        ctx.write({ type: "phase", phase: "working", label: "Using the connected tools" });
        const action = await runActionLoop({
          conversation,
          systemPrompt: buildToolPrompt(baseOptions),
          ctx,
          addUsage: (usage) => addUsage(ctx, usage),
        });
        toolContextUsed = action.toolContextUsed;
        writerPrompt = toolContextUsed
          ? buildToolFinalPrompt(baseOptions)
          : buildWriterPrompt(baseOptions);
      }

      ctx.write({
        type: "phase",
        phase: "working",
        label: plan.format === "code" ? "Writing the code" : "Writing the answer",
      });
      const writerInput: WriterInput = { ...baseOptions, prompt: writerPrompt };
      const streamed = await streamWriter(
        conversation,
        writerInput,
        ctx,
        (usage) => addUsage(ctx, usage),
      );
      finalText = streamed.text;
      emitted = streamed.emitted;
      finishReason = streamed.finishReason;
      outputBlocked = streamed.blocked;
      if (outputBlocked) return { blocked: true };
      if (ctx.signal.aborted) return { completed: false };

      if (!finalText.trim()) {
        ctx.metrics.modelCalls += 1;
        ctx.metrics.retries += 1;
        const retryConversation = [...conversation];
        if (streamed.reasoning.trim()) {
          retryConversation.push({
            role: "assistant",
            content: streamed.reasoning.slice(-3_000),
          });
        }
        const retry = await completeModel(retryConversation, ctx.signal, {
          systemPrompt: buildRetryPrompt(baseOptions),
          thinking: false,
          maxTokens: baseOptions.maxTokens,
          temperature: 0.3,
        });
        addUsage(ctx, retry.usage);
        finishReason = retry.finishReason ?? finishReason;
        if (retry.content.trim()) {
          finalText = chunked(retry.content);
          await deliverOnce(ctx, finalText);
          emitted = true;
        }
      }
    }

    if (ctx.signal.aborted) return { completed: false };
    if (!finalText.trim()) {
      finalText = "I couldn't produce a usable answer. Please try again.";
      ctx.metrics.fallbackReasons.push("empty-answer");
      if (!emitted) await deliverOnce(ctx, finalText);
    }

    if (LONG_QUOTE.test(finalText)) {
      ctx.write({
        type: "error",
        code: "copyright_output",
        message:
          "This answer was blocked by the Copyright Protocol. Ask for a summary, a short attributed quote, or a link to the original source.",
      });
      return { blocked: true };
    }

    if (detectOutputLeak(finalText)) {
      ctx.write({
        type: "error",
        code: "output_safety",
        message: "This response was blocked by the Output Safety Protocol.",
      });
      return { blocked: true };
    }

    ctx.metrics.firstContentAt = ctx.metrics.firstContentAt ?? Date.now();
    ctx.metrics.outputChars = finalText.length;
    ctx.metrics.finishReason = finishReason;
    ctx.metrics.finishedAt = Date.now();
    ctx.log(
      `v4 lane=${plan.lane} skill=${plan.skill.id} source=${plan.source} search=${
        evidence.queries.length
      } ttft=${(ctx.metrics.firstContentAt - ctx.metrics.startedAt).toFixed(0)}ms total=${(
        ctx.metrics.finishedAt - ctx.metrics.startedAt
      ).toFixed(0)}ms`,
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
      pipeline: "v4",
      skillIds: ctx.metrics.skillIds,
      format: ctx.metrics.format,
    });
    return { completed: true };
  } catch (error) {
    if (safetyRejection) return { rejection: safetyRejection };
    if (outputBlocked) return { blocked: true };
    if (!ctx.signal.aborted) {
      const detail = error instanceof Error ? error.message : String(error);
      console.error(`[rocko] v4 writer failed: ${detail}`);
      ctx.write({
        type: "error",
        message:
          error instanceof Error && error.name === "AbortError"
            ? "Rocko took too long to reply. Please try again."
            : "Rocko couldn't reply right now. Please try again.",
      });
    }
    return { completed: false };
  }
}
