import assert from "node:assert/strict";
import test, { after, afterEach, beforeEach } from "node:test";
import {
  createPipelineMetrics,
  type ChatTurnInput,
  type PipelineContext,
} from "../lib/rocko/shared/types";
import type { PipelineWireEvent } from "../lib/rocko/shared/events";
import { getChatPipeline, selectedPipelineId } from "../lib/rocko";
import { runV15Pipeline } from "../lib/rocko/v15/kernel";

const savedEnv: Record<string, string | undefined> = {};
const realFetch = globalThis.fetch;

function setEnv(name: string, value: string): void {
  if (!(name in savedEnv)) savedEnv[name] = process.env[name];
  process.env[name] = value;
}

function clearEnv(name: string): void {
  if (!(name in savedEnv)) savedEnv[name] = process.env[name];
  delete process.env[name];
}

beforeEach(() => {
  clearEnv("ROCKO_PIPELINE");
  clearEnv("ROCKO_V15_DECISIONS");
  clearEnv("ROCKO_V15_PREFLIGHT");
  clearEnv("ROCKO_V15_MODEL");
  clearEnv("ROCKO_V15_FALLBACK_MODEL");
  clearEnv("ROCKO_DECISION_MODEL");
  clearEnv("MISTRAL_BASE_URL");
  clearEnv("DAYTONA_API_KEY");
  setEnv("MISTRAL_API_KEY", "test-key");
  setEnv("LIQUID_API_KEY", "test-key");
  setEnv("PARALLEL_API_KEY", "test-key");
});

afterEach(() => {
  globalThis.fetch = realFetch;
});

after(() => {
  for (const [name, value] of Object.entries(savedEnv)) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
});

interface ModelReply {
  text?: string;
  reasoning?: string;
  toolCalls?: { name: string; arguments: Record<string, unknown> | string }[];
  finishReason?: string | null;
  usage?: unknown;
}

interface PreflightOptions {
  mode?: "direct" | "agentic";
  depth?: "concise" | "thorough";
  useful?: boolean;
  needsSearch?: boolean;
  needsSandbox?: boolean;
  needsApps?: boolean;
  searchDepth?: "quick" | "standard" | "deep";
  fileAnswers?: boolean[];
}

function sseBody(reply: ModelReply): string {
  const payloads: unknown[] = [];
  if (reply.reasoning) payloads.push({ choices: [{ delta: { reasoning_content: reply.reasoning } }] });
  if (reply.text) payloads.push({ choices: [{ delta: { content: reply.text } }] });
  if (reply.toolCalls?.length) {
    payloads.push({
      choices: [
        {
          delta: {
            tool_calls: reply.toolCalls.map((call, index) => ({
              index,
              id: `call_${index + 1}`,
              function: {
                name: call.name,
                arguments:
                  typeof call.arguments === "string" ? call.arguments : JSON.stringify(call.arguments),
              },
            })),
          },
        },
      ],
    });
  }
  payloads.push({
    choices: [
      {
        delta: {},
        finish_reason: reply.finishReason ?? (reply.toolCalls?.length ? "tool_calls" : "stop"),
      },
    ],
  });
  return `${payloads.map((payload) => `data: ${JSON.stringify(payload)}\n\n`).join("")}data: [DONE]\n\n`;
}

function installFetch(options: {
  model: ModelReply[];
  preflight?: PreflightOptions;
  completeReplies?: string[];
}): {
  streamBodies: Record<string, unknown>[];
  decisionBodies: Record<string, unknown>[];
  nonStreamBodies: Record<string, unknown>[];
  searches: string[];
  order: string[];
} {
  const calls = {
    streamBodies: [] as Record<string, unknown>[],
    decisionBodies: [] as Record<string, unknown>[],
    nonStreamBodies: [] as Record<string, unknown>[],
    searches: [] as string[],
    order: [] as string[],
  };
  const model = [...options.model];
  const completeReplies = [...(options.completeReplies ?? [])];
  const preflight = {
    mode: "agentic" as const,
    depth: "concise" as const,
    useful: true,
    needsSearch: false,
    needsSandbox: false,
    needsApps: false,
    searchDepth: "standard" as const,
    fileAnswers: [] as boolean[],
    ...options.preflight,
  };
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    const body =
      init?.body && typeof init.body === "string"
        ? (JSON.parse(init.body) as Record<string, unknown>)
        : {};
    if (url.includes("/decisions/v1/systemone")) {
      calls.decisionBodies.push(body);
      calls.order.push("decision");
      const answers: Record<string, unknown> = {
        useful: { type: "noul", noul: preflight.useful ? 0.9 : 0.1 },
        mode: { type: "choice", choice: preflight.mode },
        depth: { type: "choice", choice: preflight.depth },
        needs_search: { type: "noul", noul: preflight.needsSearch ? 0.9 : 0.1 },
        needs_sandbox: { type: "noul", noul: preflight.needsSandbox ? 0.9 : 0.1 },
        needs_apps: { type: "noul", noul: preflight.needsApps ? 0.9 : 0.1 },
        search_depth: { type: "choice", choice: preflight.searchDepth },
      };
      preflight.fileAnswers.forEach((needed, index) => {
        answers[`file_${index}`] = { type: "noul", noul: needed ? 0.9 : 0.1 };
      });
      return new Response(
        JSON.stringify({
          answers,
          usage: { input_tokens: 20, output_tokens: 0 },
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    }
    if (url.includes("/v1/search")) {
      const payload = JSON.parse(String(init?.body ?? "{}")) as {
        queries?: string[];
        search_queries?: string[];
      };
      calls.searches.push(...(payload.search_queries ?? payload.queries ?? []));
      calls.order.push("search");
      return new Response(
        JSON.stringify({
          results: [
            {
              title: "Mock source",
              url: "https://example.com/source",
              excerpts: ["A mocked current source excerpt."],
              publish_date: "2026-11-01",
            },
          ],
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    }
    if (url.includes("/openai/v1/chat/completions")) {
      if (body.stream !== true) {
        calls.nonStreamBodies.push(body);
        calls.order.push("complete");
        return new Response(
          JSON.stringify({
            choices: [
              {
                message: { content: completeReplies.shift() ?? "Completed answer." },
                finish_reason: "stop",
              },
            ],
            usage: { prompt_tokens: 20, completion_tokens: 5, total_tokens: 25 },
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      calls.streamBodies.push(body);
      calls.order.push("stream");
      const reply = model.shift() ?? { text: "No scripted reply." };
      return new Response(sseBody(reply), {
        status: 200,
        headers: { "content-type": "text/event-stream" },
      });
    }
    throw new Error(`Unexpected fetch: ${url}`);
  }) as typeof fetch;
  return calls;
}

function makeContext(): { ctx: PipelineContext; events: PipelineWireEvent[] } {
  const events: PipelineWireEvent[] = [];
  const controller = new AbortController();
  const ctx: PipelineContext = {
    signal: controller.signal,
    write: (event) => events.push(event),
    abort: () => controller.abort(),
    log: () => {},
    recordBlock: () => {},
    metrics: createPipelineMetrics("v15"),
  };
  return { ctx, events };
}

function chatInput(content: string): ChatTurnInput {
  return { messages: [{ role: "user", content }], clientKey: "test" };
}

function contentOf(events: PipelineWireEvent[]): string {
  return events
    .filter((event) => event.type === "content")
    .map((event) => event.delta)
    .join("");
}

function toolNames(body: Record<string, unknown> | undefined): string[] {
  const tools = (body?.tools ?? []) as { function?: { name?: string } }[];
  return tools.map((tool) => tool.function?.name ?? "");
}

test("v15 answers a simple question directly without a decision call", async () => {
  const calls = installFetch({
    model: [{ text: "A monad sequences computations while carrying context." }],
  });
  const { ctx, events } = makeContext();
  const result = await runV15Pipeline(chatInput("What is a monad?"), ctx);
  assert.equal(result.completed, true);
  const plan = events.find((event) => event.type === "plan");
  if (plan?.type !== "plan") throw new Error("plan missing");
  assert.equal(plan.pipeline, "v15");
  assert.equal(plan.lane, "direct");
  assert.equal(plan.route, "direct");
  assert.equal(calls.decisionBodies.length, 0);
  assert.equal(calls.nonStreamBodies.length, 0);
  assert.match(contentOf(events), /monad/);
});

test("v15 uses one Liquid preflight on an ambiguous comparison and streams the answer", async () => {
  const calls = installFetch({
    preflight: { mode: "agentic", depth: "thorough" },
    model: [{ text: "Postgres fits a small analytics team better because of its SQL depth." }],
  });
  const { ctx, events } = makeContext();
  const result = await runV15Pipeline(
    chatInput("Compare Postgres and MySQL for a small analytics team."),
    ctx,
  );
  assert.equal(result.completed, true);
  assert.equal(calls.decisionBodies.length, 1);
  assert.equal(calls.decisionBodies[0]?.model, "d1.2-ultra");
  assert.equal(calls.nonStreamBodies.length, 0);
  const plan = events.find((event) => event.type === "plan");
  if (plan?.type !== "plan") throw new Error("plan missing");
  assert.equal(plan.source, "d1");
  assert.match(contentOf(events), /Postgres/);
  assert.equal(
    events.some((event) => event.type === "promote_commentary" || event.type === "replace"),
    false,
  );
});

test("v15 streams tool-round text live, demotes it, then streams the final answer live", async () => {
  const calls = installFetch({
    model: [
      {
        text: "I’ll check the latest mission sources to confirm what actually launched.",
        toolCalls: [{ name: "web_search", arguments: { query: "latest Mars mission news" } }],
      },
      { text: "The mission launched successfully [1]." },
    ],
  });
  const { ctx, events } = makeContext();
  const result = await runV15Pipeline(
    chatInput("Search the latest Mars mission news and summarise it."),
    ctx,
  );
  assert.equal(result.completed, true);
  assert.equal(calls.searches.length, 1);

  const resetAt = events.findIndex((event) => event.type === "answer_reset");
  const commentaryAt = events.findIndex((event) => event.type === "commentary");
  const searchAt = events.findIndex((event) => event.type === "search_started");
  const doneAt = events.findIndex((event) => event.type === "done");
  assert.ok(resetAt >= 0 && commentaryAt > resetAt && searchAt > commentaryAt);
  assert.match(contentOf(events), /mission launched successfully/);

  const finalContentAt = events.findIndex(
    (event) => event.type === "content" && /mission launched successfully/.test(event.delta),
  );
  assert.ok(finalContentAt > searchAt && finalContentAt < doneAt);
  assert.equal(
    events.some((event) => event.type === "promote_commentary"),
    false,
  );
  assert.equal(events.some((event) => event.type === "replace"), false);
});

test("v15 forces evidence before accepting a live-facts answer", async () => {
  const calls = installFetch({
    model: [
      { text: "OpenAI released a new model today." },
      { toolCalls: [{ name: "web_search", arguments: { query: "OpenAI latest release" } }] },
      { text: "The official notes list the current model [1]." },
    ],
  });
  const { ctx, events } = makeContext();
  const result = await runV15Pipeline(chatInput("What did OpenAI release today?"), ctx);
  assert.equal(result.completed, true);
  assert.equal(calls.streamBodies.length, 3);
  const nudged = calls.streamBodies[1]?.messages as Record<string, unknown>[] | undefined;
  assert.ok(
    nudged?.some(
      (message) =>
        typeof message.content === "string" &&
        /needs current or externally verifiable facts/i.test(message.content),
    ),
  );
  assert.ok(events.some((event) => event.type === "answer_reset"));
  assert.match(contentOf(events), /official notes/);
});

test("v15 gates search out when the preflight says no live facts are needed", async () => {
  const calls = installFetch({
    preflight: { mode: "agentic", depth: "thorough", needsSearch: false },
    model: [{ text: "Use one focused query in a transaction and index the lookup column." }],
  });
  const { ctx } = makeContext();
  const result = await runV15Pipeline(
    chatInput("Work through the best way to keep a small Postgres query fast for a dashboard."),
    ctx,
  );
  assert.equal(result.completed, true);
  const names = toolNames(calls.streamBodies[0]);
  assert.equal(names.includes("web_search"), false);
  assert.equal(names.includes("read_page"), false);
  assert.ok(names.includes("calculator"));
});

test("v15 sends only the historical files the preflight selects", async () => {
  const calls = installFetch({
    preflight: {
      mode: "direct",
      depth: "concise",
      fileAnswers: [true],
    },
    model: [{ text: "The brief says pricing starts at 10 dollars." }],
  });
  const { ctx } = makeContext();
  const result = await runV15Pipeline(
    {
      messages: [
        {
          role: "user",
          content: "Here is the pricing brief.",
          attachments: [
            {
              id: "file-1",
              name: "brief.txt",
              type: "text/plain",
              size: 20,
              kind: "file",
              url: "https://8.8.8.8/brief.txt",
              text: "Pricing starts at 10 dollars.",
            },
          ],
        },
        { role: "user", content: "What does the brief say about pricing?" },
      ],
      clientKey: "test",
    },
    ctx,
  );
  assert.equal(result.completed, true);
  const questions = calls.decisionBodies[0]?.questions as Record<string, unknown>;
  assert.ok("file_0" in questions);
  const messages = calls.streamBodies[0]?.messages as Record<string, unknown>[];
  const userTurn = messages.find(
    (message) =>
      message.role === "user" &&
      typeof message.content === "string" &&
      /What does the brief say/.test(message.content),
  );
  assert.ok(userTurn);
  assert.match(String(userTurn.content), /Pricing starts at 10 dollars/);
  assert.match(String(messages[0]?.content), /CONVERSATION FILES/);
});

test("RockBot is the default pipeline and v15 stays selectable", () => {
  const previous = process.env.ROCKO_PIPELINE;
  delete process.env.ROCKO_PIPELINE;
  assert.equal(selectedPipelineId(), "rockbot");
  assert.equal(getChatPipeline("v16").id, "v16");
  assert.equal(getChatPipeline("v15").id, "v15");
  assert.equal(getChatPipeline("v15").id, "v15");
  process.env.ROCKO_PIPELINE = "v14.5";
  assert.equal(selectedPipelineId(), "v14.5");
  assert.equal(getChatPipeline("v14.5").id, "v14.5");
  process.env.ROCKO_PIPELINE = "v14";
  assert.equal(selectedPipelineId(), "v14");
  if (previous === undefined) delete process.env.ROCKO_PIPELINE;
  else process.env.ROCKO_PIPELINE = previous;
});
