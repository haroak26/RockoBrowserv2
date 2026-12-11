import assert from "node:assert/strict";
import test from "node:test";
import { runV6Pipeline } from "../lib/rocko/v6/kernel";
import { createPipelineMetrics, type PipelineContext } from "../lib/rocko/shared/types";
import type { PipelineWireEvent } from "../lib/rocko/shared/events";

process.env.LIQUID_API_KEY = "test-key";
process.env.LIQUID_BASE_URL = "https://api.liquid.ai";
process.env.ROCKO_DECISION_MODEL = "d1.1";
process.env.PARALLEL_API_KEY = "test-parallel";
process.env.ROCKO_V6_PAGE_FETCHES = "0";
process.env.ROCKO_V6_PLAN_TIMEOUT_MS = "2000";
process.env.ROCKO_V6_REVIEW_TIMEOUT_MS = "2000";
delete process.env.ROCKO_MCP_SERVERS;

const originalFetch = globalThis.fetch;

function jsonResponse(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { "content-type": "application/json" },
  });
}

interface MockToolCall {
  id: string;
  name: string;
  arguments: string;
}

function sseResponse(content: string, toolCalls: MockToolCall[] = []): Response {
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      const encoder = new TextEncoder();
      const delta: Record<string, unknown> = {};
      if (content) delta.content = content;
      if (toolCalls.length > 0) {
        delta.tool_calls = toolCalls.map((call, index) => ({
          index,
          id: call.id,
          type: "function",
          function: { name: call.name, arguments: call.arguments },
        }));
      }
      controller.enqueue(
        encoder.encode(
          `data: ${JSON.stringify({
            choices: [
              {
                delta,
                finish_reason: toolCalls.length > 0 ? "tool_calls" : "stop",
              },
            ],
            usage: { prompt_tokens: 400, completion_tokens: 120, total_tokens: 520 },
          })}\n\n`,
        ),
      );
      controller.enqueue(encoder.encode("data: [DONE]\n\n"));
      controller.close();
    },
  });
  return new Response(body, {
    status: 200,
    headers: { "content-type": "text/event-stream" },
  });
}

interface Calls {
  decisions: number;
  reviewDecisions: number;
  chats: number;
  searches: number;
  chatBodies: Record<string, unknown>[];
}

interface MockOptions {
  plan?: Record<string, unknown>;
  review?: (index: number) => Record<string, unknown>;
  chat: (index: number) => { content: string; toolCalls?: MockToolCall[] };
  search?: boolean;
}

function planAnswers(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    task: { type: "choice", choice: "answer" },
    primary_skill: { type: "choice", choice: "skill_1" },
    support_skill: { type: "choice", choice: "none" },
    first_move: { type: "choice", choice: "answer" },
    ...overrides,
  };
}

function reviewAnswers(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    ready: { type: "noul", noul: 0.95 },
    next: { type: "choice", choice: "finish" },
    issue: { type: "choice", choice: "none" },
    ...overrides,
  };
}

function installFetch(options: MockOptions): Calls {
  const calls: Calls = {
    decisions: 0,
    reviewDecisions: 0,
    chats: 0,
    searches: 0,
    chatBodies: [],
  };
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.includes("/decisions/")) {
      const body = JSON.parse(String(init?.body ?? "{}")) as {
        questions?: Record<string, unknown>;
      };
      const isReview = Boolean(body.questions?.ready);
      calls.decisions += 1;
      if (isReview) calls.reviewDecisions += 1;
      const answers = isReview
        ? (options.review?.(calls.reviewDecisions - 1) ?? reviewAnswers())
        : planAnswers(options.plan);
      return jsonResponse({
        answers,
        usage: { input_tokens: 30, output_tokens: 0 },
      });
    }
    if (url.includes("/v1/search") || url.includes("/v1/images/search")) {
      calls.searches += 1;
      if (!options.search) return new Response("not found", { status: 404 });
      return jsonResponse({
        results: [
          {
            url: "https://example.com/ai-news",
            title: "AI news roundup",
            excerpts: ["A new model was announced today."],
            publish_date: "2026-11-16",
          },
        ],
      });
    }
    if (url.includes("/chat/completions")) {
      const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
      calls.chatBodies.push(body);
      const reply = options.chat(calls.chats);
      calls.chats += 1;
      return sseResponse(reply.content, reply.toolCalls ?? []);
    }
    return new Response("not found", { status: 404 });
  }) as typeof fetch;
  return calls;
}

function captureContext(): {
  ctx: PipelineContext;
  events: PipelineWireEvent[];
} {
  const events: PipelineWireEvent[] = [];
  return {
    events,
    ctx: {
      signal: new AbortController().signal,
      write: (event) => events.push(event),
      abort: () => {},
      log: () => {},
      recordBlock: () => {},
      metrics: createPipelineMetrics("v6"),
    },
  };
}

function input(message: string) {
  return {
    messages: [{ role: "user" as const, content: message }],
    clientKey: "test",
  };
}

function contentOf(events: PipelineWireEvent[]): string {
  return events
    .filter(
      (event): event is Extract<PipelineWireEvent, { type: "content" }> =>
        event.type === "content",
    )
    .map((event) => event.delta)
    .join("");
}

function activities(events: PipelineWireEvent[]) {
  return events.filter(
    (event): event is Extract<PipelineWireEvent, { type: "activity" }> =>
      event.type === "activity",
  );
}

test.after(() => {
  globalThis.fetch = originalFetch;
});

test("v6 plans with d1.1, writes once and reviews before presenting", async () => {
  const calls = installFetch({
    chat: () => ({
      content:
        "A waitlist is a queue of people who want access before a product is fully open. Teams use one to measure demand and collect emails before launch.",
    }),
  });
  const { ctx, events } = captureContext();
  const result = await runV6Pipeline(input("What is a waitlist?"), ctx);

  assert.equal(result.completed, true);
  assert.equal(calls.decisions, 2);
  assert.equal(calls.reviewDecisions, 1);
  assert.equal(calls.chats, 1);
  assert.match(contentOf(events), /queue of people/);

  const plan = events.find((event) => event.type === "plan");
  assert.ok(plan && plan.type === "plan");
  assert.equal(plan.pipeline, "v6");
  assert.equal(plan.task, "answer");
  assert.equal(plan.route, "direct");
  assert.ok(Array.isArray(plan.skillIds) && plan.skillIds.length > 0);

  const done = events.find((event) => event.type === "done");
  assert.ok(done && done.type === "done");
  assert.equal(done.pipeline, "v6");
  assert.equal(done.turns, 1);

  const rows = activities(events);
  assert.ok(rows.some((event) => event.kind === "task"));
  assert.ok(rows.some((event) => event.kind === "skill"));
  assert.ok(
    rows.some(
      (event) => event.kind === "review" && event.label === "Ready to present",
    ),
  );
  assert.ok(rows.some((event) => event.kind === "present"));
  assert.equal(events.filter((event) => event.type === "reasoning").length, 0);
  assert.equal(events.filter((event) => event.type === "patch").length, 0);
  assert.equal(events.filter((event) => event.type === "replace").length, 0);
  assert.equal(events.filter((event) => event.type.startsWith("triage")).length, 0);
});

test("v6 research searches first and gives the writer the evidence", async () => {
  const calls = installFetch({
    plan: {
      task: { type: "choice", choice: "research" },
      first_move: { type: "choice", choice: "search" },
    },
    search: true,
    chat: () => ({
      content:
        "A new model was announced today [AI news roundup](https://example.com/ai-news).",
    }),
  });
  const { ctx, events } = captureContext();
  const result = await runV6Pipeline(input("What is the latest AI news today?"), ctx);

  assert.equal(result.completed, true);
  assert.equal(calls.searches, 1);
  assert.equal(calls.chats, 1);
  assert.ok(events.some((event) => event.type === "search_started"));
  assert.ok(events.some((event) => event.type === "search_results"));
  const plan = events.find((event) => event.type === "plan");
  assert.ok(plan && plan.type === "plan");
  assert.equal(plan.route, "web");
  assert.equal(plan.task, "research");
  const system = String(calls.chatBodies[0]?.messages?.[0]?.content ?? "");
  assert.match(system, /\[1\] AI news roundup/);
});

test("v6 reviews a weak draft, revises it, then presents the better answer", async () => {
  let revision = 0;
  const calls = installFetch({
    review: (index) =>
      index === 0
        ? reviewAnswers({
            ready: { type: "noul", noul: 0.1 },
            next: { type: "choice", choice: "revise" },
            issue: { type: "choice", choice: "too_generic" },
          })
        : reviewAnswers(),
    chat: () => {
      revision += 1;
      return {
        content:
          revision === 1
            ? "A waitlist is useful."
            : "A waitlist is a queue of people who want access before launch. It measures demand and captures intent.",
      };
    },
  });
  const { ctx, events } = captureContext();
  const result = await runV6Pipeline(input("What is a waitlist?"), ctx);

  assert.equal(result.completed, true);
  assert.equal(calls.chats, 2);
  assert.equal(calls.reviewDecisions, 2);
  assert.match(contentOf(events), /measures demand/);
  assert.doesNotMatch(contentOf(events), /^A waitlist is useful\.$/);
  assert.equal(
    activities(events).filter(
      (event) => event.kind === "review" && event.label === "One more pass",
    ).length,
    1,
  );
});

test("v6 fails open when the decision model is unavailable", async () => {
  globalThis.fetch = (async (inputUrl: RequestInfo | URL) => {
    const url = String(inputUrl);
    if (url.includes("/decisions/")) return new Response("down", { status: 500 });
    if (url.includes("/chat/completions")) {
      return sseResponse("A waitlist is a queue of people who want access before launch.");
    }
    return new Response("not found", { status: 404 });
  }) as typeof fetch;
  const { ctx, events } = captureContext();
  const result = await runV6Pipeline(input("What is a waitlist?"), ctx);

  assert.equal(result.completed, true);
  const plan = events.find((event) => event.type === "plan");
  assert.ok(plan && plan.type === "plan");
  assert.equal(plan.source, "fallback");
  assert.match(contentOf(events), /queue of people/);
});

test("v6 gives the 1.7B model the tools it needs and uses the result", async () => {
  let toolCallMade = false;
  const calls = installFetch({
    plan: {
      task: { type: "choice", choice: "research" },
      first_move: { type: "choice", choice: "search" },
    },
    search: true,
    chat: (index) => {
      if (index === 0) {
        toolCallMade = true;
        return {
          content: "",
          toolCalls: [
            {
              id: "call_1",
              name: "web_search",
              arguments: JSON.stringify({
                objective: "Find the latest AI news",
                queries: ["latest AI news"],
              }),
            },
          ],
        };
      }
      return {
        content: "The latest roundup says a new model was announced today [1].",
      };
    },
  });
  const { ctx, events } = captureContext();
  const result = await runV6Pipeline(input("Check the latest AI news and summarise it."), ctx);

  assert.equal(result.completed, true);
  assert.equal(toolCallMade, true);
  assert.equal(calls.searches, 2);
  assert.equal(calls.chats, 2);
  assert.ok(events.some((event) => event.type === "search_started"));
  assert.ok(events.some((event) => event.type === "search_results"));
  assert.match(contentOf(events), /new model was announced/);
  assert.ok(ctx.metrics.toolCalls >= 1);
});
