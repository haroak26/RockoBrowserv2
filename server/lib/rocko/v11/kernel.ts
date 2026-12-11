import type { WebSearchSource } from "@shared/search";
import { fixTypos, normalizeTerms } from "@shared/typos";
import { completeChat, liquidConfig, mistralConfig } from "../../liquid";
import { assertPublicUrl } from "../../agent-tools";
import { buildAttachmentBlock, extractRemoteImageUrls } from "../../chat-attachments";
import { addUsage } from "../v8_5/model";
import type {
  ChatAttachment,
  PipelineContext,
  PipelineResult,
  ChatTurnInput,
} from "../shared/types";
import {
  v11AnswerMaxTokens,
  v11BriefTimeoutMs,
  v11Debug,
  v11DecisionTimeoutMs,
  v11DecisionsEnabled,
  v11DepthOverride,
  v11DirectMaxTokens,
  v11FallbackModel,
  v11HistoryChars,
  v11MaxTurns,
  v11ModeOverride,
  v11Model,
  v11PageBudget,
  v11PlannedTools,
  v11ReasoningEffort,
  v11SearchBudget,
  v11Temperature,
  v11ToolBudget,
} from "./config";
import { createTurnDecisionClient } from "./engine/decisions";
import { applyCorrections, cleanAnswer } from "./engine/hygiene";
import { runTurn } from "./engine/loop";
import { createMistralModelClient } from "./engine/model";
import { createDefaultToolRegistry } from "./engine/tools";
import { inlineCompressedImages } from "./media";
import { applyImageNotes, readImageAttachments } from "../v8_5/vision";
import { buildDirectSystem } from "./prompts";
import type {
  SourceRef,
  TurnDeps,
  TurnEvent,
  TurnRequest,
  TurnResult,
} from "./engine/types";
import { isTurnAborted } from "./engine/types";

function toWireSource(source: SourceRef): WebSearchSource {
  return {
    title: source.title || source.url,
    url: source.url,
    publishDate: source.publishDate ?? null,
    excerpt: source.excerpt ?? "",
  };
}

// A deterministic provider billing failure should not cost every turn two
// failed model rounds. Remember it briefly and go straight to the fallback.
const MISTRAL_COOLDOWN_MS = 10 * 60_000;
let mistralBlockedUntil = 0;

function isBillingFailure(detail: string): boolean {
  return /billing_no_api_budget_configured|need a subscription to access this api|status 402/i.test(
    detail,
  );
}

/** Test hook: clear the Mistral billing cooldown between scenarios. */
export function resetV11CircuitBreaker(): void {
  mistralBlockedUntil = 0;
}

function logLine(result: TurnResult, ctx: PipelineContext): string {
  const ttft = (ctx.metrics.firstContentAt ?? Date.now()) - ctx.metrics.startedAt;
  return [
    "v11",
    `lane=${result.mode}`,
    `depth=${result.depth}`,
    `turns=${result.turns}`,
    `decisions=${result.decisionCalls}`,
    `tools=${result.toolCalls}`,
    `searches=${result.searchCount}`,
    `sources=${result.sources.length}`,
    `fixes=${result.correctionsApplied}`,
    `complete=${result.complete}`,
    `ttft=${ttft}ms`,
    `total=${result.durationMs}ms`,
  ].join(" ");
}

export async function runV11Pipeline(
  input: ChatTurnInput,
  ctx: PipelineContext,
): Promise<PipelineResult> {
  const startedAt = Date.now();
  const rawLatest = (input.messages[input.messages.length - 1]?.content ?? "").trim();
  const { text: latest, corrections: dictionaryCorrections } = normalizeTerms(rawLatest);
  const prior = input.messages.slice(0, -1).map((message) => ({
    role: message.role,
    content: fixTypos(message.content),
  }));

  if (!mistralConfig()) {
    ctx.write({
      type: "error",
      message: "Mistral Small 4 is not configured for v11. Add MISTRAL_API_KEY.",
    });
    return { completed: false };
  }

  const emit = (event: TurnEvent): void => {
    switch (event.type) {
      case "plan":
        ctx.metrics.firstPlanAt ??= Date.now();
        ctx.write({
          type: "plan",
          route: event.plan.mode === "agentic" ? "web" : "direct",
          thinking: event.plan.mode === "agentic",
          adaptiveUi: false,
          source: event.plan.source,
          searchBudget: event.plan.searchBudget,
          verifyPremise: false,
          latencyMs: event.plan.decisionLatencyMs,
          deliverable: "answer",
          format: "markdown",
          pipeline: "v11",
          lane: event.plan.mode,
          task: event.plan.task,
          streamPolicy: "optimistic",
        });
        break;
      case "phase":
        ctx.write({ type: "phase", phase: "working", label: event.label });
        break;
      case "reasoning":
        ctx.write({
          type: "reasoning",
          delta: event.delta,
          ...(event.turn ? { turn: event.turn } : {}),
        });
        break;
      case "commentary":
        ctx.write({
          type: "commentary",
          text: event.text,
          ...(event.turn ? { turn: event.turn } : {}),
        });
        break;
      case "commentary_delta":
        ctx.metrics.firstContentAt ??= Date.now();
        ctx.write({
          type: "commentary_delta",
          delta: event.delta,
          ...(event.turn ? { turn: event.turn } : {}),
        });
        break;
      case "commentary_meta":
        ctx.write({
          type: "commentary_meta",
          turn: event.turn,
          hasTools: event.hasTools,
        });
        break;
      case "promote_commentary":
        ctx.write({
          type: "promote_commentary",
          text: event.text,
          ...(event.turn ? { turn: event.turn } : {}),
        });
        break;
      case "answer_reset":
        ctx.write({ type: "answer_reset", ...(event.turn ? { turn: event.turn } : {}) });
        break;
      case "content":
        ctx.metrics.firstContentAt ??= Date.now();
        ctx.write({ type: "content", delta: event.delta });
        break;
      case "replace":
        ctx.write({
          type: "replace",
          text: event.text,
          final: event.final ?? true,
          ...(event.turn ? { turn: event.turn } : {}),
        });
        break;
      case "search_started":
        ctx.write({
          type: "search_started",
          id: event.id,
          query: event.query,
          kind: "web",
        });
        break;
      case "search_results":
        ctx.write({
          type: "search_results",
          id: event.id,
          query: event.query,
          kind: "web",
          sources: event.sources.map(toWireSource),
        });
        break;
      case "search_error":
        ctx.write({
          type: "search_error",
          id: event.id,
          query: event.query,
          kind: "web",
          message: event.message,
        });
        break;
      case "tool_started":
        ctx.write({
          type: "tool_started",
          id: event.id,
          name: event.name,
          label: event.label,
          ...(event.doneLabel ? { doneLabel: event.doneLabel } : {}),
          ...(event.chain ? { chain: event.chain } : {}),
          ...(event.kind ? { kind: event.kind } : {}),
        });
        break;
      case "tool_result":
        ctx.write({
          type: "tool_result",
          id: event.id,
          status: event.status,
          ...(event.summary ? { summary: event.summary } : {}),
        });
        break;
      case "terminal":
        ctx.write({
          type: "terminal",
          id: event.id,
          title: event.title,
          lines: event.lines,
        });
        break;
      case "usage":
        addUsage(ctx, event.usage);
        break;
      case "notice":
        ctx.write({ type: "notice", text: event.text });
        break;
      default:
        break;
    }
  };

  const model = createMistralModelClient(v11Model());
  const decisions = createTurnDecisionClient({
    routeTimeoutMs: v11DecisionTimeoutMs(),
    briefTimeoutMs: v11BriefTimeoutMs(),
    completenessTimeoutMs: v11DecisionTimeoutMs(),
    onUsage: (usage) => addUsage(ctx, usage),
  });
  const attachments = input.attachments ?? [];
  const fileAttachments = attachments.filter(
    (attachment) => attachment.kind === "file",
  );
  const attachedImages = attachments.filter(
    (attachment) => attachment.kind === "image",
  );
  const attachedUrls = new Set(attachedImages.map((attachment) => attachment.url));
  const linkedImages: ChatAttachment[] = extractRemoteImageUrls(rawLatest)
    .filter((url) => !attachedUrls.has(url))
    .slice(0, 4)
    .map((url, index) => ({
      id: `linked-image-${index}`,
      name: `linked image ${index + 1}`,
      type: "image/*",
      size: 0,
      kind: "image" as const,
      url,
    }));
  const linkedUrls = new Set(linkedImages.map((attachment) => attachment.url));
  const imageAttachments = [...attachedImages, ...linkedImages];
  let attachmentParts: unknown[] = [];
  let attachmentText = buildAttachmentBlock(fileAttachments);
  let skippedImages: string[] = [];
  if (imageAttachments.length > 0) {
    ctx.write({ type: "phase", phase: "working", label: "Reading attachments" });
    // Run the image reader and the native image inliner in parallel. The
    // reader gives a text-only writer real image notes even if the writer's
    // own provider rejects inline image parts.
    const visionPromise = liquidConfig()
      ? readImageAttachments({
          images: imageAttachments,
          question: latest,
          ctx,
        }).catch(() => null)
      : Promise.resolve(null);
    try {
      const media = await inlineCompressedImages(
        imageAttachments,
        ctx.signal,
        async (url) => {
          if (linkedUrls.has(url)) await assertPublicUrl(new URL(url));
        },
      );
      attachmentParts = media.parts;
      skippedImages = media.skipped;
      if (media.skipped.length > 0) {
        ctx.log(`v11 images skipped: ${media.skipped.join(", ")}`);
      }
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      ctx.log(`v11 attachment images failed: ${detail}`);
    }
    const notes = await visionPromise;
    if (notes) applyImageNotes(imageAttachments, notes);
    attachmentText = buildAttachmentBlock([...fileAttachments, ...imageAttachments]);
    if (!notes && skippedImages.length > 0) {
      attachmentText = [
        attachmentText,
        `These images could not be read automatically: ${skippedImages.join(
          ", ",
        )}. Say that those specific images were unreadable and ask for a PNG or JPEG re-upload; never claim that you cannot analyse images in general.`,
      ]
        .filter(Boolean)
        .join("\n\n");
    }
  }


  const tools = createDefaultToolRegistry({
    searchBudget: v11SearchBudget(),
    pageBudget: v11PageBudget(),
    toolBudget: v11ToolBudget(),
    plannedTools: v11PlannedTools(),
    location: input.country ?? null,
    sandboxKey: input.sandboxKey || input.clientKey,
    attachmentTexts: fileAttachments
      .filter((attachment) => Boolean(attachment.text?.trim()))
      .map((attachment) => ({
        name: attachment.name,
        text: attachment.text ?? "",
      })),
  });
  const deps: TurnDeps = {
    model,
    decisions,
    tools,
    emit,
    signal: ctx.signal,
    budget: {
      maxTurns: v11MaxTurns(),
      maxSearches: v11SearchBudget(),
      maxPageReads: v11PageBudget(),
      maxTools: v11ToolBudget(),
      maxDirectTokens: v11DirectMaxTokens(),
      maxAnswerTokens: v11AnswerMaxTokens(),
    },
    temperature: v11Temperature(),
    reasoningEffort: v11ReasoningEffort(),
    decisionsEnabled: v11DecisionsEnabled(),
    historyChars: v11HistoryChars(),
    knownCorrections: dictionaryCorrections,
    log: (line) => ctx.log(`v11 ${line}`),
  };

  const request: TurnRequest = {
    latest,
    raw: rawLatest,
    ...(attachmentText ? { attachmentText } : {}),
    ...(attachmentParts.length > 0 ? { attachmentParts } : {}),
    prior,
    ...(input.connectors && input.connectors.length > 0
      ? { connectors: input.connectors }
      : {}),
    ...(input.skills && input.skills.length > 0 ? { skills: input.skills } : {}),
    ...(input.researchMode ? { researchMode: true } : {}),
    modeOverride: v11ModeOverride(),
    depthOverride: v11DepthOverride(),
    today: new Date().toISOString().slice(0, 10),
  };

  ctx.write({ type: "phase", phase: "working", label: "Reading the request" });

  /**
   * Last-resort writer. If the Mistral turn fails after retries (provider
   * outage, quota, a rejected tool call) finish the answer on the Liquid
   * writer instead of surfacing a dead-end error to the user.
   */
  const recoverTurn = async (reason: string): Promise<TurnResult | null> => {
    if (!liquidConfig() || ctx.signal.aborted) return null;
    ctx.log(`v11 fallback writer: ${reason}`);
    try {
      ctx.write({ type: "phase", phase: "working", label: "Finishing the answer" });
      const completion = await completeChat({
        model: v11FallbackModel(),
        provider: "liquid",
        messages: [
          {
            role: "system",
            content: buildDirectSystem({
              depth: "concise",
              today: request.today,
              corrections: dictionaryCorrections,
              hasAttachments: Boolean(attachmentText || attachmentParts.length),
              ...(input.connectors ? { connectors: input.connectors } : {}),
              ...(input.skills ? { skills: input.skills } : {}),
            }),
          },
          ...prior.slice(-6).map((message) => ({
            role: message.role,
            content: message.content.slice(0, 2_000),
          })),
          {
            role: "user",
            content: attachmentText ? `${latest}\n\n${attachmentText}` : latest,
          },
        ],
        maxTokens: Math.min(v11AnswerMaxTokens(), 3_000),
        temperature: deps.temperature,
        thinking: false,
        repetitionPenalty: 1.04,
        signal: ctx.signal,
      });
      if (completion.usage) addUsage(ctx, completion.usage);
      const clean = cleanAnswer(completion.content);
      if (!clean) return null;
      const corrected = applyCorrections(
        clean,
        dictionaryCorrections,
        `${rawLatest}\n${latest}`,
      );
      const text = corrected.text || clean;
      emit({ type: "replace", text, final: true });
      return {
        text,
        mode: "direct",
        depth: "concise",
        turns: 0,
        modelCalls: 1,
        decisionCalls: 0,
        toolCalls: 0,
        searchCount: 0,
        pageCount: 0,
        sources: [],
        correctionsApplied: corrected.applied,
        tasks: [],
        complete: true,
        repaired: true,
        finishReason: completion.finishReason,
        durationMs: Date.now() - startedAt,
        plan: {
          mode: "direct",
          depth: "concise",
          source: "fallback",
          task: latest.slice(0, 70) || "chat",
          decisionLatencyMs: 0,
          searchBudget: 0,
          corrections: dictionaryCorrections,
          tasks: [],
        },
      };
    } catch (error) {
      if (isTurnAborted(error, ctx.signal)) return null;
      const detail = error instanceof Error ? error.message : String(error);
      ctx.log(`v11 fallback writer failed: ${detail}`);
      return null;
    }
  };

  let result: TurnResult | null = null;
  if (Date.now() < mistralBlockedUntil) {
    result = await recoverTurn("Mistral API still billing-blocked");
  }
  if (!result) {
    try {
      result = await runTurn(deps, request);
      mistralBlockedUntil = 0;
    } catch (error) {
      if (isTurnAborted(error, ctx.signal)) return { completed: false };
      const detail = error instanceof Error ? error.message : String(error);
      ctx.metrics.fallbackReasons.push("v11-error");
      if (isBillingFailure(detail)) mistralBlockedUntil = Date.now() + MISTRAL_COOLDOWN_MS;
      ctx.log(`v11 failed: ${detail}`);
      result = await recoverTurn(detail);
      if (!result) {
        ctx.write({
          type: "error",
          message: "The agent could not complete this turn. Please try again.",
        });
        return { completed: false };
      }
    }
  }
  if (ctx.signal.aborted) return { completed: false };

  let reply = result.text.trim();
  if (!reply) {
    const recovered = await recoverTurn("empty answer");
    if (!recovered) {
      ctx.write({
        type: "error",
        message: "The agent could not complete this turn. Please try again.",
      });
      return { completed: false };
    }
    result = recovered;
    reply = result.text.trim();
  }

  ctx.metrics.skillIds = ["rocko-v11"];
  ctx.metrics.skillId = "rocko-v11";
  ctx.metrics.firstContentAt ??= Date.now();
  ctx.metrics.finishedAt = Date.now();
  ctx.metrics.outputChars = reply.length;
  ctx.metrics.toolCalls = result.toolCalls;
  ctx.metrics.modelCalls = result.modelCalls;
  ctx.metrics.decisionCalls = result.decisionCalls;
  ctx.metrics.sourceCount = result.sources.length;
  ctx.metrics.typoFixes = result.correctionsApplied;
  ctx.metrics.finishReason = "stop";

  // Mistral streaming does not return usage unless asked; estimate the
  // writer tokens so the done event always carries a usable report.
  if (ctx.metrics.completionTokens === 0) {
    const inputChars = input.messages.reduce(
      (sum, message) => sum + message.content.length,
      0,
    );
    const writerPrompt = Math.ceil(inputChars / 4) + 600;
    const writerCompletion = Math.ceil(reply.length / 4);
    ctx.metrics.promptTokens += writerPrompt;
    ctx.metrics.completionTokens = writerCompletion;
    ctx.metrics.totalTokens =
      ctx.metrics.promptTokens + ctx.metrics.completionTokens;
    const inPrice = Number.parseFloat(
      process.env.ROCKO_PRICE_INPUT_PER_MTOK ?? "0.165",
    );
    const outPrice = Number.parseFloat(
      process.env.ROCKO_PRICE_OUTPUT_PER_MTOK ?? "0.66",
    );
    ctx.metrics.costUsd +=
      (writerPrompt / 1_000_000) * inPrice +
      (writerCompletion / 1_000_000) * outPrice;
  }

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
    finishReason: "stop",
    pipeline: "v11",
    skillIds: ["rocko-v11"],
    format: "markdown",
    turns: result.turns,
    durationMs: result.durationMs,
  });

  ctx.log(logLine(result, ctx));
  if (v11Debug()) {
    ctx.log(
      `v11 plan=${JSON.stringify({
        mode: result.plan.mode,
        depth: result.plan.depth,
        source: result.plan.source,
        tasks: result.tasks,
        corrections: result.plan.corrections,
      })}`,
    );
  }

  return { completed: true };
}
