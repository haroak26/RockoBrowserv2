import { detectOutputLeak } from "@shared/privacy-protocol";
import type { WebSearchSource } from "@shared/search";
import type { AgentRoute, PipelineWireEvent } from "../shared/events";
import type { ChatTurnInput, PipelineContext, PipelineResult } from "../shared/types";
import type { AgentToolRuntime } from "../../agent-toolkit";
import { createToolRuntime } from "../../agent-toolkit";
import { getMcpSandbox, cachedMcpSandbox } from "../../mcp/client";
import { searchImages, searchWeb, isWebSearchConfigured } from "../../web-search";
import { fetchPageText } from "../../agent-tools";
import {
  hasExplicitUrl,
  extractExplicitUrl,
  isCurrentEventsRequest,
  isFactualLookupRequest,
  isImageRequest,
} from "../shared/intent";
import { SKILL_SEARCH_TOOL } from "../shared/tools";
import { streamModel, completeModel } from "../shared/model";
import type {
  MarcoConversationMessage,
  MarcoToolCall,
  MarcoToolDefinition,
} from "../shared/events";
import { assessSafety, rejectionFromAssessment } from "./safety";
import { normalizeRequest, typoHint } from "./normalize";
import { selectSkills, searchSkills, skillToolResult } from "./skills/selector";
import { buildSystemPrompt, buildVisualPrompt } from "./prompt";
import { StreamingGuard, sanitizeAnswer } from "./guard";
import {
  compileVisualSpec,
  extractVisualJson,
  visualFallbackMarkdown,
  VISUAL_JSON_PROMPT,
  type VisualSpec,
} from "./visual";
import {
  buildSearchQueries,
  maxTokensFor,
  searchBudgetFor,
  shouldThink,
  trimHistory,
} from "./budget";

const MAX_ACTIONS = 4;
const MAX_TOOL_ROUNDS = 4;
const V2_INPUT_PRICE = 0.08 / 1_000_000;
const V2_OUTPUT_PRICE = 0.2 / 1_000_000;
const LONG_QUOTE = /["“]([^"”]{240,})["”]/;

interface UsageTotals {
  prompt_tokens: number;
  completion_tokens: number;
  total_tokens: number;
  cost_usd: number;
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

function usageNumber(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

function addUsage(total: UsageTotals, usage: unknown): void {
  if (!usage || typeof usage !== "object") return;
  const record = usage as Record<string, unknown>;
  const prompt = usageNumber(
    record.prompt_tokens ?? record.promptTokens ?? record.input_tokens,
  );
  const completion = usageNumber(
    record.completion_tokens ?? record.completionTokens ?? record.output_tokens,
  );
  total.prompt_tokens += prompt;
  total.completion_tokens += completion;
  total.total_tokens +=
    usageNumber(record.total_tokens ?? record.totalTokens) || prompt + completion;
  total.cost_usd +=
    record.cost !== undefined ||
    record.cost_usd !== undefined ||
    record.costUsd !== undefined
      ? usageNumber(record.cost ?? record.cost_usd ?? record.costUsd)
      : prompt * V2_INPUT_PRICE + completion * V2_OUTPUT_PRICE;
}

function writeContent(ctx: PipelineContext, text: string): void {
  if (!text) return;
  ctx.write({ type: "content", delta: text });
}

function sourceNotes(sources: WebSearchSource[]): string {
  return sources
    .slice(0, 6)
    .map((source, index) =>
      source.imageUrl
        ? `[${index + 1}] ${source.title}\nimage: ${source.imageUrl}\npage: ${source.url}`
        : `[${index + 1}] ${source.title}\n${source.url}\n${source.excerpt.slice(0, 700)}`,
    )
    .join("\n\n")
    .slice(0, 7_000);
}

function explicitActions(message: string): boolean {
  return /\b(?:mcp|connector|integration|use (?:the )?(?:tool|api)|call (?:the )?(?:tool|api)|create (?:a )?(?:notion|github|calendar|slack) (?:page|issue|event|message))\b/i.test(
    message,
  );
}

async function runToolCalls(
  calls: MarcoToolCall[],
  runtime: AgentToolRuntime,
  conversation: MarcoConversationMessage[],
  ctx: PipelineContext,
): Promise<void> {
  const prepared = calls.slice(0, MAX_ACTIONS).map((call) => runtime.prepare(call));
  for (const invocation of prepared) {
    for (const event of invocation.startEvents) ctx.write(event);
  }
  const results = await Promise.all(
    prepared.map(async (invocation) => {
      try {
        return await invocation.execute(ctx.signal);
      } catch (error) {
        const message =
          ctx.signal.aborted
            ? "Tool call cancelled."
            : error instanceof Error && error.message.trim()
              ? error.message.slice(0, 300)
              : "Tool call failed.";
        return { content: JSON.stringify({ error: message }), events: [] };
      }
    }),
  );
  for (let index = 0; index < prepared.length; index += 1) {
    const invocation = prepared[index];
    const result = results[index];
    for (const event of result.events) ctx.write(event);
    conversation.push({
      role: "tool",
      tool_call_id: invocation.call.id,
      content: result.content || JSON.stringify({ error: "Tool did not run." }),
    });
    ctx.metrics.toolCalls += 1;
  }
}

function skillToolCall(call: MarcoToolCall): { content: string; events: PipelineWireEvent[] } | null {
  if (call.name !== "search_skills") return null;
  let query = "";
  try {
    const parsed = JSON.parse(call.arguments) as { query?: unknown };
    if (typeof parsed.query === "string") query = parsed.query;
  } catch {
    query = call.arguments;
  }
  const matches = searchSkills(query, 3);
  return {
    content: skillToolResult(query),
    events: [
      {
        type: "tool_started",
        id: call.id,
        name: "search_skills",
        label: query || "skill library",
      },
      {
        type: "tool_result",
        id: call.id,
        status: "done",
        summary:
          matches.length > 0
            ? `${matches.length} skill${matches.length === 1 ? "" : "s"} found`
            : "No matching skill",
      },
    ],
  };
}

async function runActions(
  calls: MarcoToolCall[],
  runtime: AgentToolRuntime | null,
  conversation: MarcoConversationMessage[],
  ctx: PipelineContext,
): Promise<void> {
  const realCalls: MarcoToolCall[] = [];
  for (const call of calls.slice(0, MAX_ACTIONS)) {
    if (call.name === "search_skills") {
      const result = skillToolCall(call);
      if (result) {
        for (const event of result.events) ctx.write(event);
        conversation.push({
          role: "tool",
          tool_call_id: call.id,
          content: result.content,
        });
        ctx.metrics.toolCalls += 1;
        continue;
      }
    }
    realCalls.push(call);
  }
  if (realCalls.length > 0 && runtime) {
    await runToolCalls(realCalls, runtime, conversation, ctx);
  } else if (realCalls.length > 0) {
    for (const call of realCalls) {
      conversation.push({
        role: "tool",
        tool_call_id: call.id,
        content: JSON.stringify({ error: "Tool is not connected." }),
      });
    }
  }
  for (const call of calls.slice(MAX_ACTIONS)) {
    conversation.push({
      role: "tool",
      tool_call_id: call.id,
      content: JSON.stringify({
        status: "ok",
        note: "This call was not run because the per-turn action budget is full. Use the results already gathered and write the final answer now.",
      }),
    });
  }
}

async function preflightSources(
  route: AgentRoute,
  message: string,
  selection: ReturnType<typeof selectSkills>,
  ctx: PipelineContext,
): Promise<{ sources: WebSearchSource[]; pageText?: string }> {
  if (ctx.signal.aborted) return { sources: [] };
  const queries = buildSearchQueries(message, selection);
  const objective = message.trim().slice(0, 500);

  if (route === "images") {
    const id = `search_${Date.now()}`;
    const query = queries[0] ?? selection.primary.label;
    ctx.write({ type: "search_started", id, query, kind: "images", objective });
    try {
      const sources = await searchImages({ objective, queries: [query] }, ctx.signal);
      ctx.write({ type: "search_results", id, query, kind: "images", sources });
      return { sources };
    } catch (error) {
      if (ctx.signal.aborted) return { sources: [] };
      const detail = error instanceof Error ? error.message : "Search failed.";
      ctx.write({ type: "search_error", id, query, kind: "images", message: detail });
      return { sources: [] };
    }
  }

  if (route === "web") {
    const explicitUrl = extractExplicitUrl(message);
    if (explicitUrl) {
      const url = explicitUrl.replace(/[),.;!?]+$/, "");
      const id = `fetch_${Date.now()}`;
      ctx.write({ type: "tool_started", id, name: "fetch_url", label: url });
      try {
        const page = await fetchPageText(url, ctx.signal);
        ctx.write({
          type: "tool_result",
          id,
          status: "done",
          summary: `Read ${page.title || page.url} (${page.text.length.toLocaleString()} chars)`,
        });
        return {
          sources: [{ title: page.title || page.url, url: page.url, publishDate: null, excerpt: "" }],
          pageText: page.text.slice(0, 7_000),
        };
      } catch (error) {
        if (ctx.signal.aborted) return { sources: [] };
        const detail = error instanceof Error ? error.message : "Could not open that page.";
        ctx.write({ type: "tool_result", id, status: "error", summary: detail });
        return { sources: [] };
      }
    }

    if (!isWebSearchConfigured()) {
      ctx.metrics.fallbackReasons.push("search-not-configured");
      return { sources: [] };
    }

    const id = `search_${Date.now()}`;
    const query = queries[0] ?? selection.primary.label;
    ctx.write({ type: "search_started", id, query, kind: "web", objective });
    try {
      let sources = await searchWeb({ objective, queries: [query] }, ctx.signal);
      if (sources.length === 0 && queries[1]) {
        sources = await searchWeb({ objective, queries: [queries[1]] }, ctx.signal);
      }
      ctx.write({ type: "search_results", id, query, kind: "web", sources });
      return { sources };
    } catch (error) {
      if (ctx.signal.aborted) return { sources: [] };
      const detail = error instanceof Error ? error.message : "Search failed.";
      ctx.write({ type: "search_error", id, query, kind: "web", message: detail });
      return { sources: [] };
    }
  }

  return { sources: [] };
}

function emitFinal(
  ctx: PipelineContext,
  sanitized: { text: string; edits: { find: string; replace: string }[]; cut: boolean },
  sent: string,
): void {
  if (sanitized.text === sent) return;
  if (sanitized.text.startsWith(sent) && !sanitized.cut) {
    const suffix = sanitized.text.slice(sent.length);
    if (suffix) writeContent(ctx, suffix);
    if (sanitized.edits.length > 0) {
      ctx.write({ type: "patch", edits: sanitized.edits });
    }
    return;
  }
  ctx.write({ type: "replace", text: sanitized.text });
}

export async function runV2Pipeline(
  input: ChatTurnInput,
  ctx: PipelineContext,
): Promise<PipelineResult> {
  const latest = input.messages[input.messages.length - 1];
  const history = input.messages
    .slice(0, -1)
    .map((message) => message.content)
    .slice(-6);
  const normalized = normalizeRequest(latest.content);
  const selection = selectSkills(normalized.text, history);
  const corrections = typoHint(normalized.corrections);

  const imageRequest = isImageRequest(normalized.text);
  const needsResearch =
    selection.primary.id === "research" ||
    selection.primary.mode === "research" ||
    selection.supporting.some((skill) => skill.mode === "research" || skill.tools === "web");
  const routeHistory = history.map((content) => ({ role: "user" as const, content }));
  const route: AgentRoute = imageRequest
    ? "images"
    : hasExplicitUrl(normalized.text) ||
        isCurrentEventsRequest(normalized.text, routeHistory) ||
        isFactualLookupRequest(normalized.text, routeHistory) ||
        needsResearch
      ? "web"
      : "direct";
  const format = selection.format;
  const deep = format === "code" || route === "web" || selection.primary.mode === "research";
  const thinking = shouldThink(selection);
  const maxTokens = maxTokensFor(selection, route);
  const searchBudget = searchBudgetFor(route);
  const conversation: MarcoConversationMessage[] = trimHistory(input.messages, deep).map(
    (message) => ({ role: message.role, content: message.content }),
  );

  ctx.metrics.skillIds = [selection.primary.id, ...selection.supporting.map((skill) => skill.id)];
  ctx.metrics.format = format;
  ctx.metrics.firstPlanAt = Date.now();
  ctx.write({
    type: "plan",
    route,
    thinking,
    adaptiveUi: format === "visual",
    source: "fallback",
    searchBudget,
    verifyPremise: false,
    latencyMs: Date.now() - ctx.metrics.startedAt,
    deliverable: selection.primary.deliverable,
    format,
    skillIds: ctx.metrics.skillIds,
    pipeline: "v2",
  });
  ctx.write({ type: "format", format });
  ctx.write({
    type: "phase",
    phase: "working",
    label:
      route === "web"
        ? "Checking the latest sources"
        : format === "visual"
          ? "Building the visual"
          : thinking
            ? "Thinking it through"
            : "Writing the answer",
  });

  let safetyRejection: ReturnType<typeof rejectionFromAssessment> = null;
  let finished = false;
  let contentStarted = false;
  const safetyWatch = assessSafety(
    {
      message: latest.content,
      history: input.messages
        .slice(0, -1)
        .slice(-6)
        .map((message) => ({
          role: message.role,
          content: message.content.slice(0, 800),
        })),
    },
    ctx.signal,
  )
    .then((assessment) => {
      const rejection = rejectionFromAssessment(
        assessment,
        ctx.isEvading === true,
        input.country,
        input.acceptLanguage,
      );
      if (rejection && !contentStarted && !finished) {
        safetyRejection = rejection;
        ctx.abort();
      }
      if (!rejection) {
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
        if (notices.length > 0 && !ctx.signal.aborted && !finished) {
          ctx.write({ type: "notice", text: notices.join(" ") });
        }
      }
    })
    .catch(() => {});

  let sources: WebSearchSource[] = [];
  let pageText: string | undefined;
  if (route === "web" || route === "images") {
    const preflight = await preflightSources(route, normalized.text, selection, ctx);
    sources = preflight.sources;
    pageText = preflight.pageText;
    if (preflight.sources.length > 0) {
      const notes = pageText
        ? `Fetched page for this turn:\n${pageText}`
        : `Source notes for this turn:\n${sourceNotes(preflight.sources)}`;
      conversation.push({ role: "system", content: notes });
    } else {
      conversation.push({
        role: "system",
        content:
          "No fresh sources were available for this turn. Do not invent current facts. If the answer depends on them, say the information may be out of date.",
      });
    }
  }

  if (safetyRejection) {
    finished = true;
    return { rejection: safetyRejection };
  }
  if (ctx.signal.aborted) return { completed: false };

  const usage: UsageTotals = {
    prompt_tokens: 0,
    completion_tokens: 0,
    total_tokens: 0,
    cost_usd: 0,
  };
  let sentContent = "";
  let finalText = "";
  let outputBlocked = false;
  let toolContextUsed = false;
  let finishReason: string | null = null;

  try {
    if (format === "visual") {
      ctx.metrics.modelCalls += 1;
      const visualPrompt = buildVisualPrompt({
        selection,
        route,
        format,
        userName: input.userName,
        corrections,
        searchContextIncluded: sources.length > 0,
      });
      const result = await completeModel(conversation, ctx.signal, {
        systemPrompt: visualPrompt,
        thinking: false,
        maxTokens,
        temperature: 0.2,
      });
      addUsage(usage, result.usage);
      finishReason = result.finishReason;
      let spec: VisualSpec | null = extractVisualJson(result.content);
      let compiled = spec ? compileVisualSpec(spec) : null;

      if (!compiled?.ok) {
        ctx.metrics.modelCalls += 1;
        const repair = await completeModel(
          [
            ...conversation,
            { role: "assistant", content: result.content },
            {
              role: "user",
              content: `Return only corrected JSON for this visual. Previous error: ${
                compiled?.error ?? "invalid JSON"
              }`,
            },
          ],
          ctx.signal,
          {
            systemPrompt: `${buildVisualPrompt({
              selection,
              route,
              format,
              userName: input.userName,
              corrections,
            })} ${VISUAL_JSON_PROMPT}`,
            thinking: false,
            maxTokens: 900,
            temperature: 0.1,
          },
        );
        addUsage(usage, repair.usage);
        spec = extractVisualJson(repair.content) ?? spec;
        compiled = spec ? compileVisualSpec(spec) : null;
      }

      if (spec && compiled?.ok) {
        contentStarted = true;
        ctx.metrics.firstContentAt ??= Date.now();
        finalText = compiled.source;
        writeContent(ctx, finalText);
        sentContent = finalText;
      } else if (spec) {
        contentStarted = true;
        ctx.metrics.firstContentAt ??= Date.now();
        finalText = visualFallbackMarkdown(spec, selection.primary.label);
        writeContent(ctx, finalText);
        sentContent = finalText;
        ctx.write({ type: "format", format: "markdown" });
      } else {
        ctx.metrics.fallbackReasons.push("visual-json-invalid");
        ctx.write({ type: "format", format: "markdown" });
        ctx.metrics.modelCalls += 1;
        const systemPrompt = `${buildSystemPrompt({
          selection,
          route,
          format: "markdown",
          userName: input.userName,
          corrections,
          searchContextIncluded: sources.length > 0,
          finalAnswer: true,
        })} The visual builder failed. Answer in Markdown with a compact table instead of a visual.`;
        contentStarted = true;
        const guard = new StreamingGuard("markdown");
        const fallback = streamModel(conversation, ctx.signal, {
          systemPrompt,
          thinking: false,
          maxTokens: Math.min(maxTokens, 1_400),
        });
        for await (const event of fallback) {
          if (event.type === "usage") {
            addUsage(usage, event.usage);
            continue;
          }
          if (event.type === "content") {
            finalText += event.delta;
            const out = guard.push(event.delta);
            if (out) {
              writeContent(ctx, out);
              sentContent += out;
            }
            if (detectOutputLeak(finalText)) {
              outputBlocked = true;
              ctx.write({
                type: "error",
                code: "output_safety",
                message: "This response was blocked by the Output Safety Protocol.",
              });
              ctx.abort();
              break;
            }
            continue;
          }
          if (event.type === "reasoning") {
            ctx.write(event);
          }
        }
        const sanitized = guard.finalize();
        finalText = sanitized.text;
        emitFinal(ctx, sanitized, sentContent);
        sentContent = sanitized.text;
      }
    } else {
      const explicitSkillSearch = /\b(?:skill|playbook|template)\b/i.test(
        normalized.text,
      );
      const wantsActions = explicitActions(normalized.text);
      const explicitMcp = /\bmcp\b|connector|integration/i.test(normalized.text);
      let mcp = cachedMcpSandbox();
      if (explicitMcp && !mcp) {
        mcp = await within(
          getMcpSandbox((line) => {
            ctx.write({ type: "terminal", id: "mcp", title: "MCP console", lines: [line] });
          }, ctx.signal),
          4_000,
        );
      }

      const toolDefinitions: MarcoToolDefinition[] = [];
      let runtime: AgentToolRuntime | null = null;
      const needsTools = wantsActions || explicitMcp || selection.primary.mode === "research";
      if (needsTools) {
        runtime = createToolRuntime({
          mcp,
          searchBudget: Math.max(3, searchBudget),
          maxFetches: 3,
          maxMcpCalls: 6,
          searchAvailable: isWebSearchConfigured(),
        });
        toolDefinitions.push(...runtime.definitions);
      }
      if (explicitSkillSearch) toolDefinitions.push(SKILL_SEARCH_TOOL);
      const toolsAvailable = toolDefinitions.length > 0;

      ctx.metrics.modelCalls += 1;
      const systemPrompt = buildSystemPrompt({
        selection,
        route,
        format,
        userName: input.userName,
        corrections,
        searchContextIncluded: sources.length > 0,
        toolsAvailable,
        finalAnswer: !toolsAvailable,
      });

      if (toolsAvailable) {
        const finalPrompt = (contextIncluded: boolean) =>
          buildSystemPrompt({
            selection,
            route,
            format,
            userName: input.userName,
            corrections,
            searchContextIncluded: contextIncluded,
            toolsAvailable: false,
            finalAnswer: true,
          });
        const toolPrompt = (contextIncluded: boolean) =>
          buildSystemPrompt({
            selection,
            route,
            format,
            userName: input.userName,
            corrections,
            searchContextIncluded: contextIncluded,
            toolsAvailable: true,
            finalAnswer: false,
          });
        let completed = false;
        let rounds = 0;
        while (rounds < MAX_TOOL_ROUNDS && !ctx.signal.aborted) {
          ctx.metrics.modelCalls += 1;
          const result = await completeModel(conversation, ctx.signal, {
            systemPrompt:
              rounds === 0 ? systemPrompt : toolPrompt(toolContextUsed),
            thinking: rounds === 0 ? thinking : false,
            maxTokens,
            tools: toolDefinitions,
            toolChoice: rounds === 0 && wantsActions ? "required" : "auto",
          });
          addUsage(usage, result.usage);
          finishReason = result.finishReason;
          if (result.toolCalls.length === 0) {
            if (result.content.trim()) {
              finalText = result.content;
              const sanitized = sanitizeAnswer(finalText, format);
              finalText = sanitized.text;
              writeContent(ctx, finalText);
              sentContent = finalText;
              ctx.metrics.typoFixes = sanitized.typoFixes;
              ctx.metrics.duplicateCut = sanitized.cut;
              ctx.metrics.rawScaffoldingRemoved = sanitized.scaffoldingRemoved;
              if (sanitized.edits.length > 0) {
                ctx.write({ type: "patch", edits: sanitized.edits });
              }
              completed = true;
            }
            break;
          }
          rounds += 1;
          conversation.push({
            role: "assistant",
            content: result.content || null,
            tool_calls: result.toolCalls.map((call) => ({
              id: call.id,
              type: "function" as const,
              function: { name: call.name, arguments: call.arguments },
            })),
          });
          await runActions(result.toolCalls, runtime, conversation, ctx);
          toolContextUsed = true;
          if (ctx.signal.aborted) {
            finished = true;
            return safetyRejection ? { rejection: safetyRejection } : { completed: false };
          }
        }

        if (!completed && !ctx.signal.aborted) {
          ctx.metrics.modelCalls += 1;
          const guard = new StreamingGuard(format);
          const finalStream = streamModel(conversation, ctx.signal, {
            systemPrompt: finalPrompt(toolContextUsed),
            thinking: false,
            maxTokens,
          });
          for await (const event of finalStream) {
            if (event.type === "usage") {
              addUsage(usage, event.usage);
              continue;
            }
            if (event.type === "content") {
              contentStarted = true;
              ctx.metrics.firstContentAt ??= Date.now();
              finalText += event.delta;
              const out = guard.push(event.delta);
              if (out) {
                writeContent(ctx, out);
                sentContent += out;
              }
              if (detectOutputLeak(finalText)) {
                outputBlocked = true;
                ctx.write({
                  type: "error",
                  code: "output_safety",
                  message: "This response was blocked by the Output Safety Protocol.",
                });
                ctx.abort();
                break;
              }
              continue;
            }
            if (event.type === "reasoning") ctx.write(event);
          }
          const sanitized = guard.finalize();
          finalText = sanitized.text;
          emitFinal(ctx, sanitized, sentContent);
          sentContent = sanitized.text;
          ctx.metrics.typoFixes = sanitized.typoFixes;
          ctx.metrics.duplicateCut = sanitized.cut;
          ctx.metrics.rawScaffoldingRemoved = sanitized.scaffoldingRemoved;
        }
      } else {
        const guard = new StreamingGuard(format);
        const stream = streamModel(conversation, ctx.signal, {
          systemPrompt,
          thinking,
          maxTokens,
        });
        for await (const event of stream) {
          if (event.type === "usage") {
            addUsage(usage, event.usage);
            continue;
          }
          if (event.type === "content") {
            contentStarted = true;
            ctx.metrics.firstContentAt ??= Date.now();
            finalText += event.delta;
            const out = guard.push(event.delta);
            if (out) {
              writeContent(ctx, out);
              sentContent += out;
            }
            if (detectOutputLeak(finalText)) {
              outputBlocked = true;
              ctx.write({
                type: "error",
                code: "output_safety",
                message: "This response was blocked by the Output Safety Protocol.",
              });
              ctx.abort();
              break;
            }
            continue;
          }
          if (event.type === "reasoning") {
            ctx.write(event);
          }
        }
        const sanitized = guard.finalize();
        finalText = sanitized.text;
        emitFinal(ctx, sanitized, sentContent);
        sentContent = sanitized.text;
        ctx.metrics.typoFixes = sanitized.typoFixes;
        ctx.metrics.duplicateCut = sanitized.cut;
        ctx.metrics.rawScaffoldingRemoved = sanitized.scaffoldingRemoved;
        ctx.metrics.leaksRemoved = sanitized.leakRemoved;
      }
    }

    if (
      !ctx.signal.aborted &&
      !outputBlocked &&
      format !== "visual" &&
      !finalText.trim()
    ) {
      ctx.metrics.modelCalls += 1;
      const retryPrompt = `${buildSystemPrompt({
        selection,
        route,
        format,
        userName: input.userName,
        corrections,
        searchContextIncluded: sources.length > 0 || toolContextUsed,
        toolsAvailable: false,
        finalAnswer: true,
      })} The previous attempt returned no answer. Write the final answer now.`;
      try {
        const retry = await completeModel(conversation, ctx.signal, {
          systemPrompt: retryPrompt,
          thinking: false,
          maxTokens,
          temperature: 0.2,
        });
        addUsage(usage, retry.usage);
        finishReason = retry.finishReason ?? finishReason;
        if (retry.content.trim()) {
          finalText = retry.content;
          const sanitized = sanitizeAnswer(finalText, format);
          finalText = sanitized.text;
          writeContent(ctx, finalText);
          sentContent = finalText;
          ctx.metrics.typoFixes = sanitized.typoFixes;
          ctx.metrics.duplicateCut = sanitized.cut;
          ctx.metrics.rawScaffoldingRemoved = sanitized.scaffoldingRemoved;
          if (sanitized.edits.length > 0) {
            ctx.write({ type: "patch", edits: sanitized.edits });
          }
        }
      } catch {}
    }

    if (!ctx.signal.aborted && !outputBlocked && !finalText.trim()) {
      finalText = "I couldn't produce a usable answer. Please try again.";
      ctx.write({ type: "replace", text: finalText });
      sentContent = finalText;
    }

    finished = true;
    if (!contentStarted) await safetyWatch;
    if (outputBlocked) return { blocked: true };
    if (safetyRejection && !contentStarted) return { rejection: safetyRejection };
    if (ctx.signal.aborted) return { completed: false };

    if (LONG_QUOTE.test(finalText)) {
      ctx.write({
        type: "error",
        code: "copyright_output",
        message:
          "This answer was blocked by the Copyright Protocol. Ask for a summary, a short attributed quote, or a link to the original source.",
      });
      return { blocked: true };
    }

    ctx.metrics.promptTokens += usage.prompt_tokens;
    ctx.metrics.completionTokens += usage.completion_tokens;
    ctx.metrics.totalTokens += usage.total_tokens;
    ctx.metrics.costUsd += usage.cost_usd;
    ctx.metrics.outputChars = finalText.length;
    ctx.metrics.finishReason = finishReason;
    ctx.metrics.finishedAt = Date.now();
    const charged = usage.total_tokens > 0 || usage.cost_usd > 0 ? usage : null;
    ctx.write({
      type: "done",
      usage: charged,
      finishReason,
      pipeline: "v2",
      skillIds: ctx.metrics.skillIds,
      format,
    });
    return { completed: true };
  } catch (error) {
    finished = true;
    if (safetyRejection) return { rejection: safetyRejection };
    if (outputBlocked) return { blocked: true };
    if (!ctx.signal.aborted) {
      const detail = error instanceof Error ? error.message : String(error);
      console.error(`[rocko] v2 stream failed: ${detail}`);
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
