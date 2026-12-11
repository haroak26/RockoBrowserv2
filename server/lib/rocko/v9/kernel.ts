import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import type { WebSearchSource } from "@shared/search";
import type {
  ChatTurnInput,
  PipelineContext,
  PipelineResult,
} from "../shared/types";
import { v9HarnessDir, v9HistoryChars, v9Python } from "./config";

interface HarnessSummary {
  mode?: string;
  turns?: number;
  actions?: string[];
  queries?: string[];
  skills?: string[];
  says?: string[];
  cost?: number;
  cost_report?: string;
}

interface HarnessRecord {
  kind: string;
  t?: number;
  turn?: number;
  text?: string;
  summary?: HarnessSummary;
  useful?: boolean;
  mode?: string;
  p_useful?: number;
  name?: string;
  ok?: boolean;
  chars?: number;
  tokens?: number;
  message?: string;
  arg?: string;
  task?: string;
  value?: string;
  fallback?: boolean;
  preview?: string;
  sources?: unknown;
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

function buildPrompt(messages: ChatTurnInput["messages"]): string {
  const latest = (messages[messages.length - 1]?.content ?? "").trim();
  const prior = messages.slice(0, -1);
  if (prior.length === 0) return latest;
  const cap = v9HistoryChars();
  const rendered = prior
    .map(
      (message) =>
        `${message.role === "user" ? "User" : "Rocko"}: ${message.content.trim()}`,
    )
    .join("\n\n");
  const history = rendered.length > cap ? `…${rendered.slice(-cap)}` : rendered;
  return `CONVERSATION SO FAR:\n${history}\n\nCURRENT REQUEST:\n${latest}`;
}

function ensurePlan(
  ctx: PipelineContext,
  latest: string,
  source: "d1" | "fallback",
  mode: "direct" | "agentic",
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
    pipeline: "v9",
    lane: mode,
    task: latest.slice(0, 70) || "chat",
    streamPolicy: "optimistic",
  });
  ctx.write({
    type: "phase",
    phase: "working",
    label: mode === "agentic" ? "Thinking through the task" : "Writing the answer",
  });
}

export async function runV9Pipeline(
  input: ChatTurnInput,
  ctx: PipelineContext,
): Promise<PipelineResult> {
  const prompt = buildPrompt(input.messages);
  const latest = (input.messages[input.messages.length - 1]?.content ?? "").trim();
  const runsDir = mkdtempSync(path.join(tmpdir(), "rocko-v9-"));

  const childEnv: NodeJS.ProcessEnv = {
    ...process.env,
    PYTHONUNBUFFERED: "1",
    ROCKO_RUNS_DIR: runsDir,
  };
  // The harness reads ROCKO_ANSWER_BASE_URL; default it to the same Mistral
  // origin the rest of Rocko uses (MISTRAL_BASE_URL, EU regional in prod).
  if (!childEnv.ROCKO_ANSWER_BASE_URL && childEnv.MISTRAL_BASE_URL) {
    childEnv.ROCKO_ANSWER_BASE_URL = `${String(childEnv.MISTRAL_BASE_URL).replace(/\/+$/, "")}/v1`;
  }

  const child = spawn(v9Python(), ["rocko.py", "--json", "--prompt", prompt], {
    cwd: v9HarnessDir(),
    env: childEnv,
    stdio: ["ignore", "pipe", "pipe"],
  });

  let planned = false;
  let decisionCalls = 0;
  let decisionTokens = 0;
  let toolCalls = 0;
  let stderrTail = "";
  let buffer = "";
  let pendingTool: { id: string; name: string; arg: string; query: string } | null =
    null;
  // The JSONL callbacks below assign these, so they live on an object whose
  // property types the control-flow checker cannot narrow away.
  const state: {
    answerText: string | null;
    failure: string | null;
    summary: HarnessSummary;
    streamed: string;
  } = { answerText: null, failure: null, summary: {}, streamed: "" };

  const onAbort = () => {
    if (!child.killed) child.kill("SIGKILL");
  };
  if (ctx.signal.aborted) {
    child.kill("SIGKILL");
    return { completed: false };
  }
  ctx.signal.addEventListener("abort", onAbort);

  const writeReasoning = (text: string) => {
    const clean = text.trim();
    if (!clean) return;
    const sentence = `${clean[0].toUpperCase()}${clean.slice(1)}`;
    ctx.write({ type: "reasoning", delta: `${sentence}\n` });
  };

  const beginTool = (
    record: HarnessRecord,
  ): { id: string; name: string; arg: string; query: string } => {
    toolCalls += 1;
    const id = `v9_tool_${toolCalls}`;
    const name = typeof record.name === "string" && record.name ? record.name : "tool";
    const arg = typeof record.arg === "string" ? record.arg.trim() : "";
    const query = arg || "the web";

    // Searches travel as search events so the client can render the source
    // list itself and turn inline [1] markers into links. Other tools stay
    // generic tool rows.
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

  const finishTool = (record: HarnessRecord) => {
    const name = typeof record.name === "string" && record.name ? record.name : "tool";
    const arg = typeof record.arg === "string" ? record.arg.trim() : "";
    let active = pendingTool && pendingTool.name === name ? pendingTool : null;
    pendingTool = null;
    // Older harness builds only emit the completion record.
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

  const handleRecord = (record: HarnessRecord) => {
    switch (record.kind) {
      case "triage": {
        if (planned) return;
        planned = true;
        ensurePlan(
          ctx,
          latest,
          "d1",
          record.mode === "direct" ? "direct" : "agentic",
          Math.round((record.t ?? 0) * 1000),
        );
        break;
      }
      case "deliberation": {
        if (typeof record.text === "string") writeReasoning(record.text);
        break;
      }
      case "say":
      case "commentary": {
        if (typeof record.text === "string" && record.text.trim()) {
          ctx.write({ type: "commentary", text: record.text.trim(), turn: record.turn });
        }
        break;
      }
      case "tool_start":
        beginTool(record);
        break;
      case "tool":
        finishTool(record);
        break;
      case "decision_call":
        decisionCalls += 1;
        decisionTokens += typeof record.tokens === "number" ? record.tokens : 0;
        break;
      case "content_delta": {
        const delta = typeof record.text === "string" ? record.text : "";
        if (!delta) break;
        state.streamed += delta;
        ctx.metrics.firstContentAt = ctx.metrics.firstContentAt ?? Date.now();
        ctx.write({ type: "content", delta });
        break;
      }
      case "error":
        state.failure =
          state.failure ??
          (typeof record.message === "string" ? record.message : "harness error");
        break;
      case "result":
        state.answerText = typeof record.text === "string" ? record.text : "";
        state.summary = record.summary ?? {};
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
          handleRecord(JSON.parse(line) as HarnessRecord);
        } catch {
          // The harness owns the stdout protocol; non-JSON noise is ignored.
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
          ? `python not found: ${v9Python()}`
          : `harness spawn failed: ${error.message}`);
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
        ? `harness exited with code ${exitCode}${stderrTail ? `: ${stderrTail.trim()}` : ""}`
        : "harness produced no answer");
    ctx.metrics.fallbackReasons.push("harness-error");
    ctx.log(`v9 failed: ${message}`);
    ctx.write({
      type: "error",
      message: "The assistant could not complete this turn. Please try again.",
    });
    return { completed: false };
  }

  if (!planned) {
    planned = true;
    ensurePlan(
      ctx,
      latest,
      "fallback",
      "agentic",
      Date.now() - ctx.metrics.startedAt,
    );
  }

  const reply = answer.trim() || "I couldn't produce a usable reply. Please try again.";
  const summary = state.summary;
  const skillIds =
    Array.isArray(summary.skills) && summary.skills.length > 0 ? summary.skills : ["chat"];
  ctx.metrics.skillIds = skillIds;
  ctx.metrics.skillId = skillIds[0];
  ctx.metrics.shapeId = "reply";
  ctx.metrics.firstContentAt = ctx.metrics.firstContentAt ?? Date.now();

  if (state.streamed.length > 0) {
    // Tokens already reached the client as the writer produced them. If the
    // harness cleaned the final text (stray source section, wrapper heading),
    // replace the streamed draft with the cleaned answer once at the end.
    if (state.streamed !== reply) {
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

  const hasReply = Boolean(answer.trim());
  ctx.metrics.outputChars = reply.length;
  ctx.metrics.costUsd = typeof summary.cost === "number" ? summary.cost : 0;
  ctx.metrics.decisionCalls = decisionCalls;
  ctx.metrics.toolCalls = toolCalls;
  ctx.metrics.totalTokens = decisionTokens;
  ctx.metrics.promptTokens = decisionTokens;
  ctx.metrics.modelCalls = decisionCalls + toolCalls;
  ctx.metrics.finishedAt = Date.now();

  const verificationStatus = hasReply ? "verified" : "partial";
  const verificationId = randomUUID();
  ctx.write({
    type: "verification",
    id: verificationId,
    status: verificationStatus,
    label: "Rocko v9.5 · Harness",
    summary: hasReply
      ? "The harness finished its turns."
      : "The harness writer returned nothing usable.",
    checks: [
      {
        id: "has_reply",
        label: "Reply present",
        status: hasReply ? "pass" : "fail",
        ...(hasReply ? {} : { detail: "The harness writer returned nothing usable." }),
      },
    ],
    latencyMs: 0,
    policy: "optimistic",
    source: "deterministic",
  });

  ctx.log(
    `v9 mode=${summary.mode ?? "?"} turns=${summary.turns ?? 0} actions=${(summary.actions ?? []).join("+") || "-"} skills=${skillIds.join(",")} tools=${toolCalls} decisions=${decisionCalls} cost=$${ctx.metrics.costUsd.toFixed(5)} words=${reply.split(/\s+/).length} ttft=${ctx.metrics.firstContentAt - ctx.metrics.startedAt}ms total=${ctx.metrics.finishedAt - ctx.metrics.startedAt}ms`,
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
    pipeline: "v9",
    skillIds,
    format: "markdown",
    turns: typeof summary.turns === "number" ? summary.turns : 0,
    review: verificationStatus,
    verification: verificationStatus,
    verificationId,
  });
  return { completed: true };
}
