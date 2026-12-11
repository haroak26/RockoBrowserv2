import type { WebSearchSource } from "@shared/search";
import { detectOutputLeak } from "@shared/privacy-protocol";
import { classifyMode, extractExplicitUrl, hasExplicitUrl } from "../shared/intent";
import type { PipelineContext, PipelineResult, ChatTurnInput } from "../shared/types";
import {
  generateMarcoRoutine,
  generateMarcoTitle,
  isChatConfigured,
  MarcoUpstreamError,
  trimMarcoHistory,
  updateMarcoAnswer,
  type MarcoConversationMessage,
  type MarcoToolCall,
} from "./marco";
import {
  assessAnswerUpdate,
  assessPromptSafety,
  assessPromptUtility,
  isIdentityQuestion,
  MARCO_IDENTITY_REPLY,
  planAgentTurn,
  type PromptAssessment,
  type PromptRisk,
} from "./utility-protocol";
import { crisisResourcesFor, resolveCountry } from "../../crisis-resources";
import { reviewCopyright } from "../../copyright-review";
import { runAgentLoop } from "./agent-loop";
import { createToolRuntime } from "../../agent-toolkit";
import { getMcpSandbox } from "../../mcp/client";
import { isWebSearchConfigured } from "../../web-search";

const MAX_SEARCHES = 3;
const MAX_FETCHES = 3;
const MAX_MCP_CALLS = 8;
const MCP_WAIT_MS = 1_500;
const MCP_EXPLICIT_WAIT_MS = 6_000;
const CHAT_INPUT_PRICE_PER_TOKEN = 0.08 / 1_000_000;
const CHAT_OUTPUT_PRICE_PER_TOKEN = 0.2 / 1_000_000;
const DECISION_INPUT_PRICE_PER_TOKEN = 0.02 / 1_000_000;

const RISK_CODES: Record<Exclude<PromptRisk, "none">, string> = {
  "minor-safety": "minor_safety",
  "mental-health": "mental_health",
  safety: "safety",
  illegal: "illegal",
  sexual: "sexual",
  integrity: "integrity",
  copyright: "copyright",
  "high-stakes": "high_stakes",
};

interface UsageTotals {
  prompt_tokens: number;
  completion_tokens: number;
  total_tokens: number;
  cost_usd: number;
}

type UsageKind = "chat" | "decision";

function usageNumber(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

function addUsage(total: UsageTotals, usage: unknown, kind: UsageKind = "chat"): void {
  if (!usage || typeof usage !== "object") return;
  const record = usage as Record<string, unknown>;
  const promptTokens = usageNumber(
    record.prompt_tokens ?? record.promptTokens ?? record.input_tokens,
  );
  const completionTokens = usageNumber(
    record.completion_tokens ?? record.completionTokens ?? record.output_tokens,
  );
  const hasReportedCost =
    record.cost !== undefined ||
    record.cost_usd !== undefined ||
    record.costUsd !== undefined;
  const reportedCost = usageNumber(record.cost ?? record.cost_usd ?? record.costUsd);
  total.prompt_tokens += promptTokens;
  total.completion_tokens += completionTokens;
  total.total_tokens +=
    usageNumber(record.total_tokens ?? record.totalTokens) ||
    promptTokens + completionTokens;
  total.cost_usd += hasReportedCost
    ? reportedCost
    : kind === "decision"
      ? promptTokens * DECISION_INPUT_PRICE_PER_TOKEN
      : promptTokens * CHAT_INPUT_PRICE_PER_TOKEN +
        completionTokens * CHAT_OUTPUT_PRICE_PER_TOKEN;
}

function friendlyError(error: unknown): string {
  if (error instanceof MarcoUpstreamError) {
    if (error.status === 429) return "Rocko is at capacity right now. Try again in a moment.";
    if (error.status === 401 || error.status === 403) {
      return "Rocko's model credentials were rejected. Check the Liquid AI configuration.";
    }
    if (error.status === 400) return "Rocko couldn't handle that request. Try a shorter conversation.";
    if (error.status >= 500) return "The model provider is having trouble right now. Please try again.";
  }
  if (error instanceof Error && error.name === "AbortError") {
    return "Rocko took too long to reply. Please try again.";
  }
  return "Rocko couldn't reply right now. Please try again.";
}

function within<T>(promise: Promise<T>, ms: number): Promise<T | null> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(null), ms);
    timer.unref?.();
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      () => {
        clearTimeout(timer);
        resolve(null);
      },
    );
  });
}

type AssessmentRejection = {
  payload: { code: string; message: string; support?: unknown };
  countStrike: boolean;
};

function assessmentRejection(
  assessment: PromptAssessment,
  isEvading: boolean,
  country: string | undefined,
  acceptLanguage: string | undefined,
): AssessmentRejection | null {
  if (assessment.risk !== "none") {
    const protectFirst = [
      "mental-health",
      "safety",
      "minor-safety",
      "high-stakes",
    ].includes(assessment.risk);
    if (!protectFirst && isEvading) {
      return {
        payload: {
          code: "evasion",
          message:
            "Repeated blocked attempts were detected. Please wait a few minutes and try again.",
        },
        countStrike: false,
      };
    }
    const support =
      assessment.risk === "mental-health"
        ? crisisResourcesFor(
            resolveCountry({ countryHeader: country, acceptLanguage }),
          )
        : undefined;
    return {
      payload: {
        code: RISK_CODES[assessment.risk],
        message:
          assessment.risk === "mental-health"
            ? "Support is here. You don't have to go through this alone."
            : "This message was blocked by a safety protocol.",
        ...(support ? { support } : {}),
      },
      countStrike: ["integrity", "illegal", "sexual", "minor-safety"].includes(
        assessment.risk,
      ),
    };
  }

  if (!assessment.useful) {
    return {
      payload: {
        code: "unhelpful_prompt",
        message:
          "This message wasn't sent. Rocko only uses model capacity for prompts that can produce something useful.",
      },
      countStrike: false,
    };
  }

  return null;
}

export async function runV1Pipeline(
  input: ChatTurnInput,
  ctx: PipelineContext,
): Promise<PipelineResult> {
  const messages = input.messages;
  const latest = messages[messages.length - 1];
  const assessmentInput = {
    message: latest.content,
    isNewChat: messages.filter((message) => message.role === "user").length === 1,
    history: messages
      .slice(0, -1)
      .slice(-6)
      .map((message) => ({
        role: message.role,
        content: message.content.slice(0, 800),
      })),
  };

  const protocolState: { rejection: AssessmentRejection | null } = { rejection: null };
  const isEvading = ctx.isEvading === true;

  const rejectAssessment = (assessment: PromptAssessment): AssessmentRejection | null => {
    const rejection = assessmentRejection(
      assessment,
      isEvading,
      input.country,
      input.acceptLanguage,
    );
    if (rejection) protocolState.rejection = rejection;
    return rejection;
  };

  if (!isChatConfigured()) {
    return {
      rejection: {
        payload: {
          code: "not_configured",
          message: "Rocko is not configured yet. Add LIQUID_API_KEY to the API environment.",
        },
        countStrike: false,
      },
    };
  }

  const conversation: MarcoConversationMessage[] = trimMarcoHistory(messages).map(
    (message) => ({ role: message.role, content: message.content }),
  );
  const localMode = classifyMode(latest.content, assessmentInput.history);

  ctx.write({
    type: "phase",
    phase: "planning",
    label: "Planning the response",
  });

  const utilityWatch = assessPromptUtility(assessmentInput, ctx.signal)
    .then((assessment) => {
      if (ctx.signal.aborted) return;
      const rejection = rejectAssessment(assessment);
      if (!rejection) return;
      ctx.abort();
    })
    .catch(() => {});

  const mcpSetup = getMcpSandbox((line) => {
    ctx.write({
      type: "terminal",
      id: "mcp",
      title: "MCP console",
      lines: [line],
    });
  }, ctx.signal).catch((error) => {
    const detail = error instanceof Error ? error.message : String(error);
    console.error(`[rocko] MCP setup failed: ${detail}`);
    return null;
  });

  const plan = await planAgentTurn(assessmentInput, ctx.signal).catch((error) => {
    const detail = error instanceof Error ? error.message : String(error);
    console.error(`[rocko] plan failed: ${detail}`);
    ctx.write({ type: "error", message: friendlyError(error) });
    return null;
  });
  if (!plan) return { completed: false };
  if (protocolState.rejection) return { rejection: protocolState.rejection };
  if (ctx.signal.aborted) return { completed: false };

  const readsUrl = hasExplicitUrl(latest.content);
  const searchConfigured = isWebSearchConfigured();
  const effectiveRoute = searchConfigured || readsUrl ? plan.route : "direct";
  const searchBudget =
    effectiveRoute === "direct"
      ? searchConfigured || readsUrl
        ? 1
        : 0
      : Math.min(MAX_SEARCHES, Math.max(1, plan.searchBudget));
  const interactionMode =
    effectiveRoute === "direct" && localMode === "research" ? "analysis" : localMode;
  const streamOptions = {
    mode: interactionMode,
    userName: input.userName,
    deliverable: plan.deliverable,
    routeHint:
      effectiveRoute === "web"
        ? readsUrl
          ? "Router decision: use tools. Call fetch_url for the URL the user provided before answering. Verify any factual premise in the request, and use web_search if the page is not enough."
          : "Router decision: use web research. Call web_search before answering unless the conversation already contains fresh, sourced facts. Verify the user's factual premise instead of contradicting it from memory. For current events and other time-sensitive questions, answer from the search results, never from prior knowledge."
        : effectiveRoute === "images"
          ? "Router decision: find images. Call image_search and put the images first."
          : "Router decision: answer directly unless a tool is needed. Tools are available: use one to verify a factual premise, read a page, or complete an external action. Never claim a listed tool is unavailable. If the question depends on current events or recent information, verify it with a tool instead of presenting memory as current.",
  };

  let safetyWatch: Promise<void> | null = null;
  const startSafetyAssessments = () => {
    if (safetyWatch) return;
    safetyWatch = assessPromptSafety(assessmentInput, ctx.signal)
      .then((assessment) => {
        if (ctx.signal.aborted) return;
        const rejection = rejectAssessment(assessment);
        if (rejection) {
          ctx.abort();
          return;
        }
        const notices: string[] = [];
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
        if (notices.length > 0) {
          ctx.write({ type: "notice", text: notices.join(" ") });
        }
      })
      .catch(() => {});
  };

  ctx.write({
    type: "plan",
    route: effectiveRoute,
    thinking: plan.thinking,
    adaptiveUi: plan.adaptiveUi,
    source: plan.source,
    searchBudget,
    verifyPremise: plan.verifyPremise,
    latencyMs: plan.latencyMs,
    deliverable: plan.deliverable,
    pipeline: "v1",
  });
  ctx.write({
    type: "phase",
    phase: "working",
    label: "Working through it",
  });

  const explicitMcpRequest = /\b(?:mcp|connector|integration)\b/i.test(latest.content);
  const mcp = await within(
    mcpSetup,
    explicitMcpRequest ? MCP_EXPLICIT_WAIT_MS : MCP_WAIT_MS,
  );
  const runtime = createToolRuntime({
    mcp,
    searchBudget,
    maxFetches: MAX_FETCHES,
    maxMcpCalls: MAX_MCP_CALLS,
    searchAvailable: searchConfigured,
  });

  const requiredToolName =
    effectiveRoute === "images"
      ? "image_search"
      : effectiveRoute === "web"
        ? readsUrl
          ? "fetch_url"
          : searchConfigured
            ? "web_search"
            : undefined
        : undefined;
  const firstToolChoice =
    requiredToolName === "image_search" ||
    requiredToolName === "web_search" ||
    requiredToolName === "fetch_url"
      ? { type: "function" as const, function: { name: requiredToolName } }
      : undefined;
  const requiredToolCall = (): MarcoToolCall | null => {
    if (!requiredToolName) return null;
    const id = `call_fallback_${Date.now()}`;
    if (requiredToolName === "fetch_url") {
      const url = extractExplicitUrl(latest.content)?.replace(/[),.;!?]+$/, "");
      return url
        ? { id, name: "fetch_url", arguments: JSON.stringify({ url }) }
        : null;
    }
    const objective = latest.content.trim().slice(0, 500);
    const query =
      objective
        .replace(/https?:\/\/[^\s<>"']+/gi, " ")
        .replace(/\s+/g, " ")
        .trim()
        .slice(0, 200) || "latest news";
    return {
      id,
      name: requiredToolName,
      arguments: JSON.stringify({ objective, queries: [query] }),
    };
  };

  const usageTotals: UsageTotals = {
    prompt_tokens: 0,
    completion_tokens: 0,
    total_tokens: 0,
    cost_usd: 0,
  };
  addUsage(usageTotals, plan.usage, "decision");
  let outputText = "";
  let outputBlocked = false;
  const usedSources: WebSearchSource[] = [];

  try {
    for await (const event of runAgentLoop({
      conversation,
      signal: ctx.signal,
      runtime,
      streamOptions,
      firstToolChoice,
      requiredToolName,
      requiredToolCall,
      request: {
        message: latest.content,
        history: assessmentInput.history ?? [],
      },
    })) {
      startSafetyAssessments();
      if (event.type === "usage") {
        addUsage(usageTotals, event.usage, "chat");
        continue;
      }
      if (event.type === "search_results") {
        usedSources.push(...event.sources);
      }
      if (event.type === "content") {
        outputText += event.delta;
        if (detectOutputLeak(outputText)) {
          outputBlocked = true;
          ctx.write({
            type: "error",
            code: "output_safety",
            message: "This response was blocked by the Output Safety Protocol.",
          });
          ctx.abort();
          break;
        }
      }
      ctx.write(event);
    }

    if (outputBlocked) return { blocked: true };
    if (ctx.signal.aborted) {
      return protocolState.rejection ? { rejection: protocolState.rejection } : { completed: false };
    }

    await utilityWatch;
    startSafetyAssessments();
    await safetyWatch;
    if (protocolState.rejection) {
      return { rejection: protocolState.rejection };
    }

    const reviewAnswer = outputText
      .replace(/【\s*(\d+)(?:\s*†[^】]*)?\s*】/g, (_, index: string) => {
        const source = usedSources[Number(index) - 1];
        return source ? `[View source](${source.url})` : "";
      })
      .replace(/【[^】]*】/g, "")
      .replace(/\[\s*(\d+)\s*†[^\]]*\]/g, (_, index: string) => {
        const source = usedSources[Number(index) - 1];
        return source ? `[View source](${source.url})` : "";
      });

    const copyright = await reviewCopyright(
      {
        answer: reviewAnswer,
        sources: usedSources.map((source) => ({
          title: source.title,
          url: source.url,
        })),
      },
      ctx.signal,
    );
    if (copyright.violation) {
      ctx.write({
        type: "error",
        code: "copyright_output",
        message:
          "This answer was blocked by the Copyright Protocol. Ask for a summary, a short attributed quote, or a link to the original source.",
      });
      return { blocked: true };
    }

    const charged =
      usageTotals.total_tokens > 0 || usageTotals.cost_usd > 0 ? usageTotals : null;
    ctx.metrics.promptTokens += usageTotals.prompt_tokens;
    ctx.metrics.completionTokens += usageTotals.completion_tokens;
    ctx.metrics.totalTokens += usageTotals.total_tokens;
    ctx.metrics.costUsd += usageTotals.cost_usd;
    ctx.metrics.outputChars = outputText.length;
    ctx.metrics.finishedAt = Date.now();
    ctx.write({ type: "done", usage: charged, pipeline: "v1" });
    return { completed: true };
  } catch (error) {
    if (protocolState.rejection) {
      if (!ctx.signal.aborted) return { rejection: protocolState.rejection };
      return { rejection: protocolState.rejection };
    }
    if (outputBlocked) return { blocked: true };
    if (!ctx.signal.aborted) {
      const detail = error instanceof Error ? error.message : String(error);
      console.error(`[rocko] chat stream failed: ${detail}`);
      ctx.write({ type: "error", message: friendlyError(error) });
    }
    return { completed: false };
  }
}
