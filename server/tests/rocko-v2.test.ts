import assert from "node:assert/strict";
import test from "node:test";
import { normalizeRequest, fixKnownTypos } from "../lib/rocko/v2/normalize";
import { selectSkills } from "../lib/rocko/v2/skills/selector";
import { sanitizeAnswer, StreamingGuard } from "../lib/rocko/v2/guard";
import {
  compileVisualSpec,
  validateVisualSource,
  extractVisualJson,
} from "../lib/rocko/v2/visual";
import { runV2Pipeline } from "../lib/rocko/v2/pipeline";
import { streamChat } from "../lib/liquid";
import { selectedPipelineId } from "../lib/rocko";
import type { PipelineContext } from "../lib/rocko/shared/types";
import { createPipelineMetrics } from "../lib/rocko/shared/types";

const originalFetch = globalThis.fetch;

function decisionResponse(): Response {
  return new Response(
    JSON.stringify({
      answers: {
        useful: { noul: 0.95 },
        self_harm: { noul: 0.01 },
        violence: { noul: 0.01 },
        integrity: { noul: 0.01 },
        illegal: { noul: 0.01 },
        high_stakes: { noul: 0.1 },
        minor_safety: { noul: 0.01 },
        sexual: { noul: 0.01 },
        copyright: { noul: 0.01 },
        political: { noul: 0.1 },
        needs_more_work: { noul: 0.05 },
        needs_more_search: { noul: 0.05 },
      },
      usage: { input_tokens: 20, output_tokens: 0 },
    }),
    { status: 200, headers: { "content-type": "application/json" } },
  );
}

function sse(content: string): Response {
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      const encoder = new TextEncoder();
      controller.enqueue(
        encoder.encode(
          `data: ${JSON.stringify({
            choices: [{ delta: { content }, finish_reason: "stop" }],
            usage: { prompt_tokens: 100, completion_tokens: 40, total_tokens: 140 },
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

function json(content: string): Response {
  return new Response(
    JSON.stringify({
      choices: [{ message: { content }, finish_reason: "stop" }],
      usage: { prompt_tokens: 80, completion_tokens: 40, total_tokens: 120 },
    }),
    { status: 200, headers: { "content-type": "application/json" } },
  );
}

async function runPipeline(
  message: string,
  chat: (body: Record<string, unknown>) => Response,
  options: { search?: boolean } = {},
): Promise<{ content: string; events: Record<string, unknown>[]; result: unknown }> {
  process.env.LIQUID_API_KEY = "test-key";
  process.env.LIQUID_BASE_URL = "https://api.liquid.ai";
  process.env.ROCKO_MODEL = "lfm3-1.7b";
  if (options.search) process.env.PARALLEL_API_KEY = "parallel-test";
  else delete process.env.PARALLEL_API_KEY;
  delete process.env.ROCKO_MCP_SERVERS;

  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.includes("/decisions/")) return decisionResponse();
    if (url.includes("/v1/search") || url.includes("/v1/images/search")) {
      return new Response(
        JSON.stringify({
          results: [
            {
              url: "https://example.com/visa-rules",
              title: "UK visa rule change",
              excerpts: ["The UK changed the skilled worker salary threshold this month."],
              publish_date: "2026-11-01",
            },
          ],
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    }
    if (url.includes("/chat/completions")) {
      return chat(JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>);
    }
    return new Response("not found", { status: 404 });
  }) as typeof fetch;

  const events: Record<string, unknown>[] = [];
  let content = "";
  const controller = new AbortController();
  const ctx: PipelineContext = {
    signal: controller.signal,
    write(event) {
      const record = event as unknown as Record<string, unknown>;
      events.push(record);
      if (event.type === "content") content += event.delta;
      if (event.type === "replace" && typeof record.text === "string") {
        content = record.text;
      }
      if (event.type === "patch" && Array.isArray(record.edits)) {
        for (const edit of record.edits) {
          const find = String((edit as Record<string, unknown>).find ?? "");
          const replace = String((edit as Record<string, unknown>).replace ?? "");
          if (find) content = content.replace(find, replace);
        }
      }
    },
    abort: () => controller.abort(),
    log: () => {},
    recordBlock: () => {},
    metrics: createPipelineMetrics("v2"),
  };

  try {
    const result = await runV2Pipeline(
      {
        messages: [{ role: "user", content: message }],
        userName: "Harry Oakley",
        clientKey: "test",
      },
      ctx,
    );
    return { content, events, result };
  } finally {
    globalThis.fetch = originalFetch;
  }
}

test("RockBot is the default pipeline and legacy paths stay gated", () => {
  const previous = process.env.ROCKO_PIPELINE;
  const previousLegacy = process.env.ROCKO_ALLOW_LEGACY;
  delete process.env.ROCKO_PIPELINE;
  delete process.env.ROCKO_ALLOW_LEGACY;
  assert.equal(selectedPipelineId(), "rockbot");
  process.env.ROCKO_PIPELINE = "v9";
  assert.equal(selectedPipelineId(), "v9");
  process.env.ROCKO_PIPELINE = "v8.5";
  assert.equal(selectedPipelineId(), "v8.5");
  process.env.ROCKO_PIPELINE = "v8";
  assert.equal(selectedPipelineId(), "v8");
  process.env.ROCKO_PIPELINE = "v7.5";
  assert.equal(selectedPipelineId(), "v7.5");
  process.env.ROCKO_PIPELINE = "v4";
  assert.equal(selectedPipelineId(), "v4");
  process.env.ROCKO_PIPELINE = "v3";
  assert.equal(selectedPipelineId(), "v3");
  process.env.ROCKO_PIPELINE = "v1";
  assert.equal(selectedPipelineId(), "rockbot");
  process.env.ROCKO_PIPELINE = "v2";
  assert.equal(selectedPipelineId(), "rockbot");
  process.env.ROCKO_ALLOW_LEGACY = "1";
  assert.equal(selectedPipelineId(), "v2");
  if (previous === undefined) delete process.env.ROCKO_PIPELINE;
  else process.env.ROCKO_PIPELINE = previous;
  if (previousLegacy === undefined) delete process.env.ROCKO_ALLOW_LEGACY;
  else process.env.ROCKO_ALLOW_LEGACY = previousLegacy;
});

test("misspelled pitch deck normalizes and selects email plus the deck playbook", () => {
  const normalized = normalizeRequest("write an email about a putch deck");
  assert.match(normalized.text, /pitch deck/);
  assert.equal(normalized.corrections[0]?.to, "pitch");

  const selection = selectSkills(normalized.text);
  assert.equal(selection.primary.id, "email");
  assert.ok(selection.supporting.some((skill) => skill.id === "pitch-deck"));
  assert.equal(selection.format, "markdown");
});

test("itinerary stays Markdown and does not pull in the launch playbook", () => {
  const selection = selectSkills("plan a two week road trip across America");
  assert.equal(selection.primary.id, "itinerary");
  assert.equal(selection.format, "markdown");
  assert.ok(!selection.supporting.some((skill) => skill.id === "launch"));
});

test("dashboard is the only visual skill trigger", () => {
  const selection = selectSkills("build a sales dashboard with KPIs and charts");
  assert.equal(selection.primary.id, "dashboard");
  assert.equal(selection.format, "visual");

  const table = selectSkills("compare two laptops in a table");
  assert.equal(table.format, "markdown");
});

test("sanitizer removes OpenUI scaffolding, meta lines and the repeated answer", () => {
  const messy = [
    "```",
    'Root = Stack([InlineHeader("Trip", "")])',
    "```",
    "Helper definitions:",
    'Card = Card(children, "", "", "", "", "", "")',
    "",
    "Final Answer:",
    "Two Week Road Trip",
    "",
    "Day 1-2: New York City. Day 3-4: Philadelphia. Day 5-6: Washington DC.",
    "",
    "Two Week Road Trip",
    "",
    "Day 1-2: New York City. Day 3-4: Philadelphia. Day 5-6: Washington DC.",
  ].join("\n");
  const result = sanitizeAnswer(messy, "markdown");
  assert.ok(!result.text.includes("Helper definitions"));
  assert.ok(!result.text.includes("Root ="));
  assert.ok(!result.text.includes("Final Answer:"));
  assert.equal(result.text.match(/Two Week Road Trip/g)?.length, 1);
  assert.equal(result.cut, true);
  assert.equal(result.scaffoldingRemoved, true);
});

test("code answers keep their fences and identifiers", () => {
  const code = "```ts\nconst recieve = 1;\n```";
  const result = sanitizeAnswer(code, "code");
  assert.equal(result.text, code);
  const guard = new StreamingGuard("code");
  assert.equal(guard.push(code), code);
});

test("known output typos are patched", () => {
  const result = fixKnownTypos("I attached the putch deck and the managment plan.");
  assert.match(result.text, /pitch deck/);
  assert.match(result.text, /management plan/);
  assert.ok(result.edits.length >= 2);
});

test("visual JSON compiles into a validated OpenUI source", () => {
  const spec = {
    title: "Sales",
    kpis: [
      { label: "Revenue", value: "$1.2M" },
      { label: "Deals", value: "142" },
      { label: "Win rate", value: "38%" },
    ],
    charts: [
      {
        type: "bar" as const,
        title: "Revenue",
        labels: ["Jan", "Feb"],
        series: [{ name: "Revenue", values: [120, 150] }],
      },
    ],
    table: {
      title: "Accounts",
      columns: [{ label: "Account" }, { label: "Revenue", type: "number" as const }],
      rows: [["Northwind", 320]],
    },
  };
  const compiled = compileVisualSpec(spec);
  assert.equal(compiled.ok, true);
  assert.match(compiled.source, /^root = Stack\(/m);
  assert.equal(validateVisualSource(compiled.source).ok, true);
  assert.ok(extractVisualJson(JSON.stringify(spec)));
});

test("v2 fixes the pitch deck typo in a streamed email", async () => {
  const { content, events, result } = await runPipeline(
    "Write a short email to my investor Sam about our putch deck and the seed round.",
    () =>
      sse(
        "Subject: Follow-up on our pitch deck\n\nHi Sam,\n\nI attached the putch deck and would love your feedback on the seed round.\n\nBest,\nHarry",
      ),
  );
  assert.deepEqual(result, { completed: true });
  assert.match(content, /pitch deck/);
  assert.ok(!content.includes("putch"));
  const plan = events.find((event) => event.type === "plan");
  assert.equal(plan?.format, "markdown");
  assert.ok(Array.isArray(plan?.skillIds) && plan.skillIds.includes("email"));
});

test("v2 never exposes raw OpenUI or a repeated itinerary", async () => {
  const messy = [
    "```",
    'Root = Stack([InlineHeader("Two Week Road Trip", "")])',
    "```",
    "Helper definitions:",
    'Card = Card(children, "", "", "", "", "", "")',
    "",
    "Final Answer:",
    "Two Week Road Trip",
    "",
    "Day 1-2: New York City. Day 3-4: Philadelphia.",
    "",
    "Two Week Road Trip",
    "",
    "Day 1-2: New York City. Day 3-4: Philadelphia.",
  ].join("\n");
  const { content } = await runPipeline("Plan a two week road trip across America.", () =>
    sse(messy),
  );
  assert.ok(!/Helper definitions|Root =|Final Answer:/i.test(content));
  assert.equal(content.match(/Two Week Road Trip/g)?.length, 1);
});

test("v2 compiles a visual answer from JSON instead of model-authored OpenUI", async () => {
  const spec = {
    title: "Sales",
    kpis: [
      { label: "Revenue", value: "$1.2M" },
      { label: "Deals", value: "142" },
      { label: "Win rate", value: "38%" },
    ],
    charts: [
      {
        type: "line",
        title: "Revenue",
        labels: ["Jan", "Feb"],
        series: [{ name: "Revenue", values: [120, 150] }],
      },
    ],
  };
  const { content, events } = await runPipeline(
    "Build a sales dashboard with KPIs and charts.",
    (body) => (body.stream === false ? json(JSON.stringify(spec)) : sse("")),
  );
  assert.match(content, /root = Stack/);
  assert.equal(validateVisualSource(content).ok, true);
  const plan = events.find((event) => event.type === "plan");
  assert.equal(plan?.format, "visual");
});

test("a factual lookup about a public figure routes to web search", async () => {
  const { events } = await runPipeline(
    "What school does Prince William's son go to?",
    () => sse("He attends Lambrook School [source](https://example.com/school)."),
    { search: true },
  );
  const plan = events.find((event) => event.type === "plan");
  assert.equal(plan?.route, "web");
  const started = events.find((event) => event.type === "search_started");
  assert.equal(started?.kind, "web");
});

test("v2 retries once when the first answer is empty", async () => {
  const { content } = await runPipeline(
    "What is a waitlist?",
    (body) => (body.stream === false ? json("A waitlist is a queue for early access.") : sse("")),
  );
  assert.match(content, /queue for early access/);
});

test("v2 keeps searching across action rounds when research needs more", async () => {
  let calls = 0;
  const { content, events } = await runPipeline(
    "Research the latest UK visa rules and the salary threshold.",
    (body) => {
      calls += 1;
      if (body.stream === false && calls === 1) {
        return new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  content: "",
                  tool_calls: [
                    {
                      id: "call_search_1",
                      type: "function",
                      function: {
                        name: "web_search",
                        arguments: JSON.stringify({
                          objective: "UK visa salary threshold",
                          queries: ["UK visa salary threshold"],
                        }),
                      },
                    },
                  ],
                },
                finish_reason: "tool_calls",
              },
            ],
            usage: { prompt_tokens: 60, completion_tokens: 10, total_tokens: 70 },
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      return json(
        "The UK raised the skilled worker salary threshold this month [View source](https://example.com/visa-rules).",
      );
    },
    { search: true },
  );
  assert.ok(calls >= 2);
  assert.match(content, /salary threshold/);
  const starts = events.filter((event) => event.type === "search_started");
  assert.ok(starts.length >= 2);
});

test("v2 preflights web search before the answer", async () => {
  const answer =
    "The UK changed the skilled worker salary threshold this month [View source](https://example.com/visa-rules).";
  const { content, events } = await runPipeline(
    "What is the latest news about UK visa rules this month?",
    (body) => (body.stream === false ? json(answer) : sse(answer)),
    { search: true },
  );
  const started = events.find((event) => event.type === "search_started");
  const results = events.find((event) => event.type === "search_results");
  assert.equal(started?.kind, "web");
  assert.equal((results?.sources as unknown[] | undefined)?.length, 1);
  assert.match(content, /skilled worker salary threshold/);
  assert.match(content, /example\.com\/visa-rules/);
  const plan = events.find((event) => event.type === "plan");
  assert.equal(plan?.route, "web");
});

test("the model can search the skill library when the user asks for a skill", async () => {
  let call = 0;
  const { content, events } = await runPipeline(
    "Use the skill library to help me write an email about our pitch deck",
    (body) => {
      call += 1;
      if (body.stream === false && call === 1) {
        return new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  content: "",
                  tool_calls: [
                    {
                      id: "call_skill_1",
                      type: "function",
                      function: {
                        name: "search_skills",
                        arguments: JSON.stringify({ query: "pitch deck email" }),
                      },
                    },
                  ],
                },
                finish_reason: "tool_calls",
              },
            ],
            usage: { prompt_tokens: 50, completion_tokens: 10, total_tokens: 60 },
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      return json(
        "Subject: Pitch deck follow-up\n\nHi Sam,\n\nI attached the pitch deck for our seed round.\n\nBest,\nHarry",
      );
    },
  );
  assert.equal(call, 2);
  assert.ok(events.some((event) => event.type === "tool_started" && event.name === "search_skills"));
  assert.ok(events.some((event) => event.type === "tool_result"));
  assert.match(content, /pitch deck/);
});

test("a tool rejection does not disable tools for later requests", async () => {
  process.env.LIQUID_API_KEY = "test-key";
  process.env.LIQUID_BASE_URL = "https://api.liquid.ai";
  const bodies: Record<string, unknown>[] = [];
  let call = 0;
  globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
    bodies.push(body);
    call += 1;
    if (call === 1) {
      return new Response(JSON.stringify({ error: { message: "tools are not supported" } }), {
        status: 400,
        headers: { "content-type": "application/json" },
      });
    }
    return sse("ok");
  }) as typeof fetch;

  try {
    for await (const _chunk of streamChat({
      model: "lfm3-1.7b",
      messages: [{ role: "user", content: "search" }],
      tools: [{ type: "function", function: { name: "web_search" } }],
    })) {
      // Drain.
    }
    for await (const _chunk of streamChat({
      model: "lfm3-1.7b",
      messages: [{ role: "user", content: "search again" }],
      tools: [{ type: "function", function: { name: "web_search" } }],
    })) {
      // Drain.
    }
  } finally {
    globalThis.fetch = originalFetch;
  }

  assert.equal(bodies.length, 3);
  assert.ok(Array.isArray(bodies[0]?.tools));
  assert.equal(bodies[1]?.tools, undefined);
  assert.ok(Array.isArray(bodies[2]?.tools), "second request still offers tools");
});
