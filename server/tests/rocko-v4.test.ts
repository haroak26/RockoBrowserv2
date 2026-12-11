import assert from "node:assert/strict";
import test from "node:test";
import { routeLocally } from "../lib/rocko/v4/router";
import { runV4Pipeline } from "../lib/rocko/v4/kernel";
import { createPipelineMetrics, type PipelineContext } from "../lib/rocko/shared/types";
import type { PipelineWireEvent } from "../lib/rocko/shared/events";

process.env.LIQUID_API_KEY = "test-key";
process.env.LIQUID_BASE_URL = "https://api.liquid.ai";
process.env.ROCKO_DECISION_MODEL = "d1.1";
process.env.PARALLEL_API_KEY = "test-parallel";
process.env.ROCKO_V4_PAGE_FETCHES = "0";
delete process.env.ROCKO_MCP_SERVERS;

const originalFetch = globalThis.fetch;

function jsonResponse(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function sseResponse(content: string): Response {
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      const encoder = new TextEncoder();
      controller.enqueue(
        encoder.encode(
          `data: ${JSON.stringify({
            choices: [{ delta: { content }, finish_reason: "stop" }],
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
  chats: number;
  searches: number;
  searchQueries: string[][];
  chatBodies: Record<string, unknown>[];
}

function installFetch(
  content: string | ((index: number) => string),
  options: { decision?: Record<string, unknown>; search?: boolean } = {},
): Calls {
  const calls: Calls = {
    decisions: 0,
    chats: 0,
    searches: 0,
    searchQueries: [],
    chatBodies: [],
  };
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.includes("/decisions/")) {
      calls.decisions += 1;
      return jsonResponse({
        answers: {
          needs_search: { type: "noul", noul: 0.02 },
          needs_tools: { type: "noul", noul: 0.02 },
          deliverable: { type: "choice", choice: "answer" },
          complexity: { type: "choice", choice: "low" },
          ...(options.decision ?? {}),
        },
        usage: { input_tokens: 30, output_tokens: 0 },
      });
    }
    if (url.includes("/v1/search") || url.includes("/v1/images/search")) {
      calls.searches += 1;
      const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
      const queries = Array.isArray(body.search_queries)
        ? body.search_queries.filter((query): query is string => typeof query === "string")
        : [];
      calls.searchQueries.push(queries);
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
      const reply = typeof content === "function" ? content(calls.chats) : content;
      calls.chats += 1;
      return sseResponse(reply);
    }
    return new Response("not found", { status: 404 });
  }) as typeof fetch;
  return calls;
}

function captureContext(): { ctx: PipelineContext; events: PipelineWireEvent[] } {
  const events: PipelineWireEvent[] = [];
  return {
    events,
    ctx: {
      signal: new AbortController().signal,
      write: (event) => events.push(event),
      abort: () => {},
      log: () => {},
      recordBlock: () => {},
      metrics: createPipelineMetrics("v4"),
    },
  };
}

function input(message: string, history: string[] = []) {
  return {
    messages: [
      ...history.map((text, index) => ({
        role: index % 2 === 0 ? ("user" as const) : ("assistant" as const),
        content: text,
      })),
      { role: "user" as const, content: message },
    ],
    clientKey: "test",
  };
}

function contentOf(events: PipelineWireEvent[]): string {
  return events
    .filter((event): event is Extract<PipelineWireEvent, { type: "content" }> => event.type === "content")
    .map((event) => event.delta)
    .join("");
}

test.after(() => {
  globalThis.fetch = originalFetch;
});

test("v4 routes an email locally without a decision call", () => {
  const plan = routeLocally({
    message: "Write an email to my client about the project delay.",
    history: [],
  });
  assert.equal(plan.skill.id, "email-writer");
  assert.equal(plan.lane, "direct");
  assert.equal(plan.format, "markdown");
  assert.equal(plan.ambiguous, false);
});

test("v4 streams a direct answer without triage, reasoning, patch or replace", async () => {
  const calls = installFetch("Subject: Project update\n\nHi Sam, the project is delayed by one week.\n\nBest,\nAlex");
  const { ctx, events } = captureContext();
  const result = await runV4Pipeline(
    input("Write an email to my client about the project delay."),
    ctx,
  );

  assert.equal(result.completed, true);
  assert.equal(calls.decisions, 0);
  assert.equal(calls.chats, 1);
  assert.equal(calls.searches, 0);
  assert.ok(contentOf(events).includes("Subject: Project update"));
  assert.equal(events.filter((event) => event.type === "reasoning").length, 0);
  assert.equal(events.filter((event) => event.type === "patch").length, 0);
  assert.equal(events.filter((event) => event.type === "replace").length, 0);
  assert.equal(events.filter((event) => event.type.startsWith("triage")).length, 0);
  const plan = events.find((event) => event.type === "plan");
  assert.ok(plan && plan.type === "plan");
  assert.equal(plan.pipeline, "v4");
  assert.equal(plan.lane, "direct");
});

test("v4 research uses one search request with multiple queries", async () => {
  const calls = installFetch("AI news moves fast. A new model was announced today [AI news roundup](https://example.com/ai-news).");
  const { ctx, events } = captureContext();
  const result = await runV4Pipeline(input("What is the latest AI news today?"), ctx);

  assert.equal(result.completed, true);
  assert.equal(calls.decisions, 1);
  assert.equal(calls.searches, 1);
  assert.equal(calls.chats, 1);
  assert.ok(calls.searchQueries[0].length >= 1);
  assert.ok(contentOf(events).includes("AI news"));
  const plan = events.find((event) => event.type === "plan");
  assert.ok(plan && plan.type === "plan");
  assert.equal(plan.route, "web");
});

test("v4 runs one targeted follow-up search when evidence is thin", async () => {
  const calls = installFetch("The latest export rules changed this year [AI news roundup](https://example.com/ai-news).", {
    decision: {
      evidence_sufficient: { type: "noul", noul: 0.2 },
      needs_more_search: { type: "noul", noul: 0.9 },
      next_query: { type: "choice", choice: "query_1" },
    },
  });
  const { ctx } = captureContext();
  const message = [
    "Find the latest official data on AI chip export rules in the United States and the European Union.",
    "Cover the current thresholds, the licensing process, the affected chip classes, the exemptions, the enforcement timeline,",
    "the difference between the US and EU approaches, the impact on cloud providers, the impact on chip designers,",
    "the impact on manufacturers, what changed this year, what is likely to change next, and which official sources a reader",
    "should check first. Include concrete dates, named regulations, and the practical implications for a company buying",
    "accelerators in 2026. Also explain how the rules interact with export controls on advanced packaging, high-bandwidth memory,",
    "and semiconductor manufacturing equipment, and what a compliance team should verify before placing an order.",
  ].join(" ");
  const result = await runV4Pipeline(input(message), ctx);

  assert.equal(result.completed, true);
  assert.equal(calls.decisions, 1);
  assert.equal(calls.searches, 2);
  assert.equal(calls.chats, 1);
});

test("v4 asks the decision model once for an ambiguous direct request", async () => {
  const calls = installFetch("Here is a focused plan for the work.", {
    decision: {
      deliverable: { type: "choice", choice: "document" },
      complexity: { type: "choice", choice: "medium" },
    },
  });
  const { ctx, events } = captureContext();
  const result = await runV4Pipeline(input("help me with this"), ctx);

  assert.equal(result.completed, true);
  assert.equal(calls.decisions, 1);
  assert.equal(calls.chats, 1);
  const plan = events.find((event) => event.type === "plan");
  assert.ok(plan && plan.type === "plan");
  assert.equal(plan.source, "d1");
  assert.equal(plan.deliverable, "document");
});

test("v4 retries once when the writer returns no content", async () => {
  const calls = installFetch((index) =>
    index === 0 ? "" : "Here is the complete answer after recovery.",
  );
  const { ctx, events } = captureContext();
  const result = await runV4Pipeline(
    input("Explain why a launch checklist matters."),
    ctx,
  );

  assert.equal(result.completed, true);
  assert.equal(calls.chats, 2);
  assert.ok(contentOf(events).includes("complete answer after recovery"));
});

test("v4 visual requests compile a visual source without a second chat call", async () => {
  const spec = JSON.stringify({
    title: "Launch metrics",
    kpis: [{ label: "Signups", value: "1,240" }],
    charts: [
      {
        type: "bar",
        title: "Weekly signups",
        labels: ["W1", "W2"],
        series: [{ name: "Signups", values: [420, 820] }],
      },
    ],
  });
  const calls = installFetch(spec);
  const { ctx, events } = captureContext();
  const result = await runV4Pipeline(
    input("Build a dashboard of launch metrics"),
    ctx,
  );

  assert.equal(result.completed, true);
  assert.equal(calls.chats, 1);
  const content = contentOf(events);
  assert.ok(content.includes("root = Stack"));
  const format = events.find((event) => event.type === "format");
  assert.ok(format && format.type === "format");
  assert.equal(format.format, "visual");
});
