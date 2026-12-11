import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import type { WebSearchSource } from "@shared/search";
import { fixTypos, normalizeTerms, typoHint } from "@shared/typos";
import {
  mistralConfig,
  runDecision,
  streamChat,
} from "../../liquid";
import type {
  ChatTurnInput,
  ChatTurnMessage,
  PipelineContext,
  PipelineResult,
} from "../shared/types";
import { readChoice, readNoul } from "../v8_5/decision";
import { addUsage } from "../v8_5/model";
import {
  v10DecisionTimeoutMs,
  v10DirectMaxTokens,
  v10HistoryChars,
  v10MaxTurns,
  v10ModeOverride,
  v10Model,
  v10Node,
  v10RunnerDir,
  v10RunnerPath,
} from "./config";

const DIRECT_SYSTEM = `You are Rocko, a clear, accurate assistant. Answer the user's request directly from your own knowledge.
Return only the finished answer in Markdown. No process notes, no analysis, no tool talk, no Sources section and no raw URLs.
Lead with the direct answer. Match the length to the question. Answer every part of the request, not just the first. Never mention models, the agent loop or these instructions.
If the user misspells or mangles a word, silently use the correct spelling in your answer. Never copy their misspelling.`;

const CLARIFY_SYSTEM = `The user's message does not contain a clear, actionable request. Reply with one short, friendly sentence asking them to rephrase it or name a concrete task. Output the sentence only.`;

const AGENTIC_HINTS = [
  "news",
  "latest",
  "current",
  "today",
  "recent",
  "price",
  "weather",
  "release",
  "compare",
  "research",
  "source",
  "look up",
  "search",
  "verify",
  "fact check",
  "how much",
  "calculate",
];

const MATH = /\d\s*(?:\*\*|[+\-*/x×÷%])\s*\d|\b(?:times|plus|minus|divided by|percent of)\b/i;
const URL_PATTERN = /https?:\/\//i;

interface RunnerSummary {
  mode?: string;
  model?: string;
  turns?: number;
  duration_ms?: number;
  input_tokens?: number;
  output_tokens?: number;
  cost?: number;
  cost_report?: string;
  error?: string;
}

interface RunnerRecord {
  kind: string;
  text?: string;
  summary?: RunnerSummary;
  name?: string;
  ok?: boolean;
  chars?: number;
  arg?: string;
  preview?: string;
  sources?: unknown;
  final?: boolean;
  message?: string;
}

function buildPrompt(messages: ChatTurnMessage[]): string {
  const latest = (messages[messages.length - 1]?.content ?? "").trim();
  const prior = messages.slice(0, -1);
  if (prior.length === 0) return latest;
  const cap = v10HistoryChars();
  const rendered = prior
    .map(
      (message) =>
        `${message.role === "user" ? "User" : "Rocko"}: ${message.content.trim()}`,
    )
    .join("\n\n");
  const history = rendered.length > cap ? `…${rendered.slice(-cap)}` : rendered;
  return `CONVERSATION SO FAR:\n${history}\n\nCURRENT REQUEST:\n${latest}`;
}

function collectSources(value: unknown): WebSearchSource[] {
  if (!Array.isArray(value)) return [];
  const sources: WebSearchSource[] = [];
  for (const entry of value) {
    if (!entry || typeof entry !== "object") continue;
    const record = entry as Record<string, unknown>;
    const url = typeof record.url === "string" ? record.url.trim() : "";
    if (!url) continue;
    sources.push({
      title:
        typeof record.title === "string" && record.title.trim()
          ? record.title
          : url,
      url,
      publishDate: null,
      excerpt: typeof record.excerpt === "string" ? record.excerpt : "",
    });
  }
  return sources;
}

function formatProbabilities(answer: unknown): string {
  if (!answer || typeof answer !== "object") return "";
  const record = answer as Record<string, unknown>;
  const probabilities = record.probabilities;
  if (!probabilities || typeof probabilities !== "object") return "";
  return Object.entries(probabilities as Record<string, unknown>)
    .map(([key, value]) => [key, Number(value)] as const)
    .filter(([, value]) => Number.isFinite(value) && value > 0)
    .sort((left, right) => right[1] - left[1])
    .slice(0, 3)
    .map(([key, value]) => `${key} ${Math.round((value <= 1 ? value * 100 : value))}%`)
    .join(", ");
}

const CHAT_ONLY =
  /^(?:hi|hey|hello|yo|sup|thanks|thank you|cheers|ok|okay|cool|nice|great|yes|no|gm|good (?:morning|afternoon|evening))[!,. ]*$/i;
const THOROUGH_ASK =
  /\b(?:compare|comparison|versus|vs\.?|pros and cons|trade-?offs|analy[sz]e|analysis|review|breakdown|deep dive|which is better|should i (?:get|buy|use|pick)|best (?:options?|choices?)|alternatives?)\b/i;

/** A cheap local router: certain signals skip the d1 call entirely. */
export function classifyRequest(text: string): "direct" | "agentic" | null {
  const trimmed = text.trim();
  if (URL_PATTERN.test(trimmed) || MATH.test(trimmed)) return "agentic";
  const lowered = trimmed.toLowerCase();
  if (AGENTIC_HINTS.some((hint) => lowered.includes(hint))) return "agentic";
  if (CHAT_ONLY.test(trimmed) || trimmed.replace(/\s/g, "").length < 3) {
    return "direct";
  }
  return null;
}

export function heuristicDepth(text: string): "concise" | "thorough" {
  return THOROUGH_ASK.test(text) ? "thorough" : "concise";
}

function heuristicMode(text: string): "direct" | "agentic" {
  const lowered = text.toLowerCase();
  return URL_PATTERN.test(text) ||
    MATH.test(text) ||
    AGENTIC_HINTS.some((hint) => lowered.includes(hint))
    ? "agentic"
    : "direct";
}

function ensurePlan(
  ctx: PipelineContext,
  latest: string,
  mode: "direct" | "agentic",
  source: "d1" | "fallback",
  latencyMs: number,
): void {
  ctx.metrics.firstPlanAt = ctx.metrics.firstPlanAt ?? Date.now();
  ctx.write({
    type: "plan",
    route: mode === "agentic" ? "web" : "direct",
    thinking: mode === "agentic",
    adaptiveUi: false,
    source,
    searchBudget: mode === "agentic" ? 2 : 0,
    verifyPremise: false,
    latencyMs,
    deliverable: "answer",
    format: "markdown",
    pipeline: "v10",
    lane: mode,
    task: latest.slice(0, 70) || "chat",
    streamPolicy: "optimistic",
  });
  ctx.write({
    type: "phase",
    phase: "working",
    label:
      mode === "agentic"
        ? "Starting the agent loop"
        : "Writing the answer",
  });
}

const THOROUGH_DIRECT = `The user expects a complete, well-structured answer. Cover every requested part.
Organize with short headings, bullets or a comparison table when it helps.
For comparisons, cover each item, the key differences, and a short recommendation.
Never answer a multi-part or comparison request with one short paragraph.`;

async function directReply(
  input: ChatTurnInput,
  latest: string,
  ctx: PipelineContext,
  clarify: boolean,
  hint: string,
  depth: "concise" | "thorough",
): Promise<string> {
  if (!mistralConfig()) return "";
  const history = input.messages
    .slice(0, -1)
    .slice(-8)
    .map((message) => ({
      role: message.role,
      content: message.content.slice(0, 4_000),
    }));
  const system = [
    clarify ? CLARIFY_SYSTEM : DIRECT_SYSTEM,
    depth === "thorough" ? THOROUGH_DIRECT : "",
    hint,
  ]
    .filter(Boolean)
    .join("\n\n");
  const messages = [
    { role: "system", content: system },
    ...history,
    { role: "user", content: latest },
  ];
  let text = "";
  for await (const chunk of streamChat({
    model: v10Model(),
    provider: "mistral",
    messages,
    maxTokens: clarify ? 120 : depth === "thorough" ? Math.max(v10DirectMaxTokens(), 3_000) : v10DirectMaxTokens(),
    temperature: 0.4,
    reasoningEffort: "none",
    signal: ctx.signal,
  })) {
    if (chunk.usage) addUsage(ctx, chunk.usage);
    if (chunk.content) {
      text += chunk.content;
      ctx.metrics.firstContentAt = ctx.metrics.firstContentAt ?? Date.now();
      ctx.write({ type: "content", delta: chunk.content });
    }
  }
  return text.trim();
}

function verification(
  ctx: PipelineContext,
  reply: string,
  turns: number,
  latencyMs: number,
  label: string,
  toolCalls?: number,
): string {
  const id = randomUUID();
  const hasReply = Boolean(reply.trim());
  const checks = [
    {
      id: "has_reply",
      label: "Reply present",
      status: hasReply ? ("pass" as const) : ("fail" as const),
      ...(hasReply ? {} : { detail: "The writer returned nothing usable." }),
    },
    ...(toolCalls !== undefined
      ? [
          {
            id: "agent_loop",
            label: "Agent loop",
            status: "pass" as const,
            detail: `${turns} ${turns === 1 ? "turn" : "turns"} · ${toolCalls} ${
              toolCalls === 1 ? "tool call" : "tool calls"
            }`,
          },
        ]
      : []),
  ];
  ctx.write({
    type: "verification",
    id,
    status: hasReply ? "verified" : "partial",
    label,
    summary: hasReply
      ? turns > 0
        ? `Completed in ${turns} ${turns === 1 ? "turn" : "turns"}.`
        : "Answered directly."
      : "The writer returned nothing usable.",
    checks,
    latencyMs,
    policy: "optimistic",
    source: "deterministic",
  });
  return id;
}

export async function runV10Pipeline(
  input: ChatTurnInput,
  ctx: PipelineContext,
): Promise<PipelineResult> {
  const rawLatest = (input.messages[input.messages.length - 1]?.content ?? "").trim();
  const { text: latest, corrections } = normalizeTerms(rawLatest);
  const hint = typoHint(corrections);
  const correctedInput: ChatTurnInput = {
    ...input,
    messages: input.messages.map((message, index) => ({
      ...message,
      content:
        index === input.messages.length - 1
          ? latest
          : fixTypos(message.content),
    })),
  };
  const prior = correctedInput.messages.slice(0, -1);

  if (!mistralConfig()) {
    ctx.write({
      type: "error",
      message: "Mistral Small 4 is not configured for v10. Add MISTRAL_API_KEY.",
    });
    return { completed: false };
  }

  let mode: "direct" | "agentic" = "agentic";
  let depth: "concise" | "thorough" = heuristicDepth(latest);
  let source: "d1" | "fallback" = "fallback";
  let usedDecision = false;
  let decisionLatency = 0;
  let decisionReasoning = "";
  let lowValue = false;

  const override = v10ModeOverride();
  const classified = classifyRequest(latest);
  if (override) {
    mode = override;
  } else if (classified) {
    // Clear-cut turns skip the decision call entirely: URLs, arithmetic,
    // current-event asks and bare chatter route locally in microseconds.
    mode = classified;
    if (classified === "direct" && CHAT_ONLY.test(latest.trim())) {
      lowValue = true;
    }
  } else {
    const decision = await runDecision({
      state: {
        message: latest.slice(0, 3_000),
        today: new Date().toISOString().slice(0, 10),
        new_chat: prior.length === 0,
        conversation: prior.slice(-6).map((message) => ({
          role: message.role,
          content: message.content.slice(0, 600),
        })),
      },
      questions: {
        useful: {
          type: "noul",
          instructions: [
            "Is this message a clear, useful request the assistant can answer or act on?",
            prior.length === 0
              ? "This is the first message, so bare greetings, tests and random input are not useful."
              : "Follow-ups, clarifications, thanks and short conversational replies can be useful.",
          ].join(" "),
          criteria: {
            true: "A clear question or task that can produce a substantive answer.",
            false: "Noise, a test, a bare greeting or a message with no actionable content.",
          },
        },
        mode: {
          type: "choice",
          instructions:
            "Which handling does this request need? Pick direct only when general knowledge alone answers it. Pick agentic when facts may be missing or current, a source should be checked, or exact arithmetic, multi-step work or research is needed.",
          criteria: {
            direct:
              "General knowledge alone answers it: definitions, explanations, opinions, creative writing or simple conversation.",
            agentic:
              "The answer benefits from live tools: current events, releases, prices, research, comparisons, exact arithmetic, or facts worth verifying.",
          },
        },
        depth: {
          type: "choice",
          instructions:
            "How deep should the finished answer be? Thorough when the user asks to compare, analyze, review, weigh options or cover several parts. Concise for a single quick fact, definition or chat reply.",
          criteria: {
            concise: "One direct answer: a single fact, definition or short reply.",
            thorough:
              "A complete, structured answer with sections, a table or bullets covering every requested part.",
          },
        },
      },
      signal: ctx.signal,
      timeoutMs: v10DecisionTimeoutMs(),
    });
    if (decision) {
      usedDecision = true;
      source = "d1";
      decisionLatency = decision.latencyMs ?? 0;
      ctx.metrics.decisionCalls += 1;
      addUsage(ctx, decision.usage);
      const useful = readNoul(decision.answers.useful);
      lowValue = useful !== null && useful < 0.5;
      const chosen = readChoice(decision.answers.mode, ["direct", "agentic"]);
      if (chosen === "direct" || chosen === "agentic") mode = chosen;
      const chosenDepth = readChoice(decision.answers.depth, [
        "concise",
        "thorough",
      ]);
      if (chosenDepth === "concise" || chosenDepth === "thorough") {
        depth = chosenDepth;
      }
      if (lowValue) {
        mode = "direct";
        depth = "concise";
      }
      const probabilities = formatProbabilities(decision.answers.mode);
      decisionReasoning = `Decision: ${mode}, ${depth} answer${probabilities ? ` (${probabilities})` : ""}.\n`;
    } else {
      mode = heuristicMode(latest);
      depth = heuristicDepth(latest);
    }
  }

  ensurePlan(ctx, latest, mode, source, Math.round(decisionLatency));
  if (decisionReasoning) {
    ctx.write({ type: "reasoning", delta: decisionReasoning });
  }

  if (mode === "direct") {
    const text = await directReply(correctedInput, latest, ctx, lowValue, hint, depth);
    if (text) {
      ctx.metrics.firstContentAt = ctx.metrics.firstContentAt ?? Date.now();
      ctx.metrics.finishedAt = Date.now();
      ctx.metrics.outputChars = text.length;
      if (ctx.metrics.completionTokens === 0) {
        ctx.metrics.completionTokens = Math.ceil(text.length / 4);
      }
      ctx.metrics.totalTokens =
        ctx.metrics.promptTokens + ctx.metrics.completionTokens;
      if (ctx.metrics.costUsd === 0) {
        const priceIn = Number.parseFloat(process.env.ROCKO_V10_PRICE_IN ?? "0.15");
        const priceOut = Number.parseFloat(process.env.ROCKO_V10_PRICE_OUT ?? "0.60");
        ctx.metrics.costUsd =
          (ctx.metrics.promptTokens / 1_000_000) * priceIn +
          (ctx.metrics.completionTokens / 1_000_000) * priceOut;
      }
      const verificationId = verification(
        ctx,
        text,
        0,
        ctx.metrics.finishedAt - ctx.metrics.startedAt,
        "Mistral Small 4 · Direct",
      );
      ctx.write({
        type: "done",
        pipeline: "v10",
        finishReason: "stop",
        format: "markdown",
        turns: 0,
        review: "verified",
        verification: "verified",
        verificationId,
        usage:
          ctx.metrics.totalTokens > 0 || ctx.metrics.costUsd > 0
            ? {
                prompt_tokens: ctx.metrics.promptTokens,
                completion_tokens: ctx.metrics.completionTokens,
                total_tokens: ctx.metrics.totalTokens,
                cost_usd: ctx.metrics.costUsd,
              }
            : undefined,
      });
      ctx.log(
        `v10 lane=direct mode=${usedDecision ? "d1" : "fallback"} words=${text.split(/\s+/).length} ttft=${(ctx.metrics.firstContentAt ?? Date.now()) - ctx.metrics.startedAt}ms total=${Date.now() - ctx.metrics.startedAt}ms`,
      );
      return { completed: true };
    }
    ctx.write({
      type: "phase",
      phase: "working",
      label: "Switching to the agent loop",
    });
  }

  const prompt = buildPrompt(correctedInput.messages);
  const child = spawn(v10Node(), [v10RunnerPath(), "--json", "--prompt", prompt], {
    cwd: v10RunnerDir(),
    env: {
      ...process.env,
      ROCKO_V10_MAX_TURNS: String(v10MaxTurns()),
      ROCKO_V10_MODEL: v10Model(),
      ROCKO_V10_TYPO_HINT: hint,
      ROCKO_V10_DEPTH: depth,
    },
    stdio: ["ignore", "pipe", "pipe"],
  });

  let buffer = "";
  let stderrTail = "";
  let toolCalls = 0;
  let pendingTool: { id: string; name: string; arg: string; query: string } | null =
    null;
  const state: {
    answerText: string | null;
    failure: string | null;
    summary: RunnerSummary;
    streamed: string;
    promotedText: string;
    replaced: boolean;
  } = {
    answerText: null,
    failure: null,
    summary: {},
    streamed: "",
    promotedText: "",
    replaced: false,
  };

  const onAbort = () => {
    if (!child.killed) child.kill("SIGKILL");
  };
  if (ctx.signal.aborted) {
    child.kill("SIGKILL");
    return { completed: false };
  }
  ctx.signal.addEventListener("abort", onAbort);

  const beginTool = (record: RunnerRecord) => {
    toolCalls += 1;
    const id = `v10_tool_${toolCalls}`;
    const name = typeof record.name === "string" && record.name ? record.name : "tool";
    const arg = typeof record.arg === "string" ? record.arg.trim() : "";
    const query = arg || "the web";
    if (name === "web_search") {
      ctx.write({ type: "search_started", id, query, kind: "web" });
    } else {
      const label =
        arg ||
        (name === "fetch_url"
          ? "the page"
          : name === "calculator"
            ? "the expression"
            : name);
      ctx.write({ type: "tool_started", id, name, label });
    }
    pendingTool = { id, name, arg, query };
    return pendingTool;
  };

  const finishTool = (record: RunnerRecord) => {
    const name = typeof record.name === "string" && record.name ? record.name : "tool";
    const arg = typeof record.arg === "string" ? record.arg.trim() : "";
    let active = pendingTool && pendingTool.name === name ? pendingTool : null;
    pendingTool = null;
    if (!active) {
      active = beginTool(record);
      pendingTool = null;
    }
    if (name === "web_search") {
      const query = active.query || arg || "the web";
      if (record.ok === false) {
        ctx.write({
          type: "search_error",
          id: active.id,
          query,
          kind: "web",
          message: "The search failed.",
        });
      } else {
        ctx.write({
          type: "search_results",
          id: active.id,
          query,
          kind: "web",
          sources: collectSources(record.sources),
        });
      }
      return;
    }
    const detail =
      typeof record.preview === "string" && record.preview.trim()
        ? record.preview.trim().slice(0, 180)
        : `${typeof record.chars === "number" ? record.chars : 0} chars`;
    ctx.write({
      type: "tool_result",
      id: active.id,
      status: record.ok === false ? "error" : "done",
      summary: record.ok === false ? "The tool failed." : detail,
    });
  };

  const handleRecord = (record: RunnerRecord) => {
    switch (record.kind) {
      case "reasoning": {
        const text = typeof record.text === "string" ? record.text.trim() : "";
        if (text) ctx.write({ type: "reasoning", delta: `${text}\n` });
        break;
      }
      case "commentary": {
        const text = typeof record.text === "string" ? record.text.trim() : "";
        if (text) ctx.write({ type: "commentary", text });
        break;
      }
      case "commentary_delta": {
        const text = typeof record.text === "string" ? record.text : "";
        if (!text) break;
        ctx.metrics.firstContentAt = ctx.metrics.firstContentAt ?? Date.now();
        ctx.write({ type: "commentary_delta", delta: text });
        break;
      }
      case "promote_commentary": {
        const text = typeof record.text === "string" ? record.text : "";
        state.promotedText = text;
        ctx.write({ type: "promote_commentary", text });
        break;
      }
      case "tool_start":
        beginTool(record);
        break;
      case "tool":
        finishTool(record);
        break;
      case "content_delta": {
        const delta = typeof record.text === "string" ? record.text : "";
        if (!delta) break;
        state.streamed += delta;
        ctx.metrics.firstContentAt = ctx.metrics.firstContentAt ?? Date.now();
        ctx.write({ type: "content", delta });
        break;
      }
      case "replace": {
        const text = typeof record.text === "string" ? record.text.trim() : "";
        if (text) {
          state.replaced = true;
          ctx.write({ type: "replace", text, final: true });
        }
        break;
      }
      case "result": {
        state.answerText = typeof record.text === "string" ? record.text : "";
        state.summary = record.summary ?? {};
        break;
      }
      case "error":
        state.failure =
          state.failure ??
          (typeof record.message === "string" ? record.message : "agent runner error");
        break;
      default:
        break;
    }
  };

  const parseBuffer = () => {
    let newline = buffer.indexOf("\n");
    while (newline !== -1) {
      const line = buffer.slice(0, newline).trim();
      buffer = buffer.slice(newline + 1);
      if (line) {
        try {
          handleRecord(JSON.parse(line) as RunnerRecord);
        } catch {
          // The runner owns the stdout protocol; ignore non-JSON noise.
        }
      }
      newline = buffer.indexOf("\n");
    }
  };

  child.stdout?.setEncoding("utf-8");
  child.stdout?.on("data", (chunk: string) => {
    buffer += chunk;
    parseBuffer();
  });
  child.stderr?.setEncoding("utf-8");
  child.stderr?.on("data", (chunk: string) => {
    stderrTail = `${stderrTail}${chunk}`.slice(-500);
  });

  const exitCode = await new Promise<number | null>((resolve) => {
    child.on("error", (error: NodeJS.ErrnoException) => {
      state.failure =
        state.failure ??
        (error.code === "ENOENT"
          ? `node not found: ${v10Node()}`
          : `v10 runner spawn failed: ${error.message}`);
      resolve(null);
    });
    child.on("close", (code) => resolve(code));
  });
  parseBuffer();
  ctx.signal.removeEventListener("abort", onAbort);
  if (ctx.signal.aborted) return { completed: false };

  const answer = state.answerText;
  const failure = state.failure;
  if (failure !== null || answer === null) {
    const message =
      failure ??
      (exitCode !== null && exitCode !== 0
        ? `v10 runner exited with code ${exitCode}${stderrTail ? `: ${stderrTail.trim()}` : ""}`
        : "v10 runner produced no answer");
    ctx.metrics.fallbackReasons.push("v10-agent-error");
    ctx.log(`v10 failed: ${message}`);
    ctx.write({
      type: "error",
      message: "The agent could not complete this turn. Please try again.",
    });
    return { completed: false };
  }

  const reply = answer.trim() || "I couldn't produce a usable reply. Please try again.";
  const summary = state.summary;
  ctx.metrics.skillIds = ["claude-agent-sdk"];
  ctx.metrics.skillId = "claude-agent-sdk";
  ctx.metrics.firstContentAt = ctx.metrics.firstContentAt ?? Date.now();
  ctx.metrics.finishedAt = Date.now();
  ctx.metrics.outputChars = reply.length;
  ctx.metrics.costUsd += typeof summary.cost === "number" ? summary.cost : 0;
  ctx.metrics.promptTokens +=
    typeof summary.input_tokens === "number" ? summary.input_tokens : 0;
  ctx.metrics.completionTokens +=
    typeof summary.output_tokens === "number" ? summary.output_tokens : 0;
  ctx.metrics.totalTokens = ctx.metrics.promptTokens + ctx.metrics.completionTokens;
  ctx.metrics.toolCalls = toolCalls;
  ctx.metrics.modelCalls =
    (typeof summary.turns === "number" ? summary.turns : 0) + toolCalls;
  ctx.metrics.finishReason = "stop";

  const streamed = state.promotedText || state.streamed;
  if (streamed.length > 0) {
    if (!state.replaced && streamed.trim() !== reply) {
      ctx.write({ type: "replace", text: reply, final: true });
    }
  } else if (reply.length < 1_200 || reply.includes("```")) {
    ctx.write({ type: "content", delta: reply });
  } else {
    const paragraphs = reply.split(/\n{2,}/);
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
      if (ctx.signal.aborted) return { completed: false };
      ctx.write({ type: "content", delta: part });
      if (chunks.length > 1) await delay(8);
    }
  }

  const turns = typeof summary.turns === "number" ? summary.turns : 0;
  const verificationId = verification(
    ctx,
    reply,
    turns,
    typeof summary.duration_ms === "number" ? summary.duration_ms : 0,
    "Claude Agent SDK · Mistral Small 4",
    toolCalls,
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
    finishReason: "stop",
    pipeline: "v10",
    skillIds: ["claude-agent-sdk"],
    format: "markdown",
    turns,
    review: "verified",
    verification: "verified",
    verificationId,
  });

  ctx.log(
    `v10 lane=agentic mode=${usedDecision ? "d1" : "fallback"} turns=${turns} tools=${toolCalls} cost=$${ctx.metrics.costUsd.toFixed(5)} words=${reply.split(/\s+/).length} ttft=${(ctx.metrics.firstContentAt ?? Date.now()) - ctx.metrics.startedAt}ms total=${Date.now() - ctx.metrics.startedAt}ms`,
  );

  return { completed: true };
}
