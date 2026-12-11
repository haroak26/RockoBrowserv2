import assert from "node:assert/strict";
import test, { after, beforeEach, afterEach } from "node:test";
import {
  createPipelineMetrics,
  type ChatTurnInput,
  type PipelineContext,
} from "../lib/rocko/shared/types";
import type { PipelineWireEvent } from "../lib/rocko/shared/events";
import { runV12Pipeline } from "../lib/rocko/v12/kernel";
import { getChatPipeline, selectedPipelineId } from "../lib/rocko";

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
  clearEnv("ROCKO_V12_DECISIONS");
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

function sseBody(reply: ModelReply): string {
  const payloads: unknown[] = [];
  if (reply.reasoning) {
    payloads.push({ choices: [{ delta: { reasoning_content: reply.reasoning } }] });
  }
  if (reply.text) {
    payloads.push({ choices: [{ delta: { content: reply.text } }] });
  }
  if (reply.toolCalls && reply.toolCalls.length > 0) {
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
                  typeof call.arguments === "string"
                    ? call.arguments
                    : JSON.stringify(call.arguments),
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
        finish_reason:
          reply.finishReason ?? (reply.toolCalls?.length ? "tool_calls" : "stop"),
      },
    ],
  });
  return `${payloads.map((payload) => `data: ${JSON.stringify(payload)}\n\n`).join("")}data: [DONE]\n\n`;
}

function installFetch(options: {
  model: ModelReply[];
  tasks?: string[];
  sufficient?: number[];
  complete?: number[];
  onTask?: number[];
  steward?: {
    summary: string;
    facts: string[];
    entities: string[];
    open?: string[];
    next: string;
    commentary: string;
  };
}): { streamBodies: Record<string, unknown>[]; decisionBodies: Record<string, unknown>[] } {
  const calls = {
    streamBodies: [] as Record<string, unknown>[],
    decisionBodies: [] as Record<string, unknown>[],
  };
  const model = [...options.model];
  const sufficient = [...(options.sufficient ?? [])];
  const complete = [...(options.complete ?? [])];
  const onTask = [...(options.onTask ?? [])];
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url =
      typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    const body =
      init?.body && typeof init.body === "string"
        ? (JSON.parse(init.body) as Record<string, unknown>)
        : {};

    if (url.includes("/decisions/v1/systemone")) {
      calls.decisionBodies.push(body);
      const questions = (body.questions ?? {}) as Record<string, unknown>;
      if ("sufficient" in questions) {
        return new Response(
          JSON.stringify({
            answers: {
              sufficient: { type: "noul", noul: sufficient.shift() ?? 0.9 },
              ...("on_task" in questions
                ? { on_task: { type: "noul", noul: onTask.shift() ?? 0.9 } }
                : {}),
            },
            usage: { input_tokens: 20, output_tokens: 0 },
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      if ("complete" in questions) {
        return new Response(
          JSON.stringify({
            answers: { complete: { type: "noul", noul: complete.shift() ?? 0.95 } },
            usage: { input_tokens: 20, output_tokens: 0 },
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      return new Response(
        JSON.stringify({
          answers: {
            useful: { type: "noul", noul: 0.9 },
            mode: { type: "choice", choice: "direct" },
            depth: { type: "choice", choice: "concise" },
          },
          usage: { input_tokens: 20, output_tokens: 0 },
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    }

    if (url.includes("/v1/search")) {
      return new Response(
        JSON.stringify({
          results: [
            {
              title: "Mock source",
              url: "https://example.com/source",
              excerpts: ["A mocked search result excerpt."],
              publish_date: "2026-11-01",
            },
          ],
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    }

    if (url.includes("/openai/v1/chat/completions")) {
      const messages = Array.isArray(body.messages) ? body.messages : [];
      const system =
        messages[0] && typeof messages[0] === "object"
          ? String((messages[0] as Record<string, unknown>).content ?? "")
          : "";
      if (body.stream !== true) {
        if (system.includes("fast pre-flight helper")) {
          return new Response(
            JSON.stringify({
              choices: [
                {
                  message: {
                    content: JSON.stringify({
                      corrections: [],
                      tasks: options.tasks ?? [],
                    }),
                  },
                  finish_reason: "stop",
                },
              ],
              usage: { prompt_tokens: 20, completion_tokens: 5, total_tokens: 25 },
            }),
            { status: 200, headers: { "content-type": "application/json" } },
          );
        }
        if (system.includes("context steward") && options.steward) {
          return new Response(
            JSON.stringify({
              choices: [
                {
                  message: {
                    content: JSON.stringify({
                      summary: options.steward.summary,
                      facts: options.steward.facts,
                      entities: options.steward.entities,
                      open: options.steward.open ?? [],
                      on_task: true,
                      next: options.steward.next,
                      commentary: options.steward.commentary,
                    }),
                  },
                  finish_reason: "stop",
                },
              ],
              usage: { prompt_tokens: 40, completion_tokens: 20, total_tokens: 60 },
            }),
            { status: 200, headers: { "content-type": "application/json" } },
          );
        }
        return new Response(
          JSON.stringify({
            choices: [{ message: { content: "No scripted completion." }, finish_reason: "stop" }],
            usage: { prompt_tokens: 10, completion_tokens: 2, total_tokens: 12 },
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      calls.streamBodies.push(body);
      const reply = model.shift() ?? { text: "No scripted model reply." };
      return new Response(sseBody(reply), {
        status: 200,
        headers: { "content-type": "text/event-stream; charset=utf-8" },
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
    write: (event) => {
      events.push(event);
    },
    abort: () => controller.abort(),
    log: () => {},
    recordBlock: () => {},
    metrics: createPipelineMetrics("v12"),
  };
  return { ctx, events };
}

function chatInput(content: string): ChatTurnInput {
  return { messages: [{ role: "user", content }], clientKey: "test" };
}

test("v12 turns a gather-and-compare request into separate task turns", async () => {
  const calls = installFetch({
    tasks: [
      "Find the latest Google AI models",
      "Compare them to older generations",
    ],
    steward: {
      summary: "Google's newest models are Gemini 4 Carbon, Argon, Hydrogen and Neon.",
      facts: [
        "Google's newest models are Gemini 4 Carbon, Argon, Hydrogen and Neon [1].",
      ],
      entities: ["Google", "Gemini 4 Carbon", "Argon", "Hydrogen", "Neon"],
      open: ["Older generation launch dates still need confirmation."],
      next: "Compare them with Gemini 3, Gemini 2.5 and Gemini 1.5 Pro.",
      commentary:
        "Google's newest models are Gemini 4 Carbon, Argon, Hydrogen and Neon. Next, I'll compare them with the older Gemini 3, Gemini 2.5 and Gemini 1.5 Pro generations.",
    },
    model: [
      {
        reasoning: "I need the latest models first.",
        toolCalls: [{ name: "web_search", arguments: { query: "latest Google AI models" } }],
      },
      {
        toolCalls: [{ name: "web_search", arguments: { query: "older Google AI generations" } }],
      },
      {
        reasoning: "Now I have both sides for a fair comparison.",
        text: "Latest: Gemini 4 Carbon, Argon, Hydrogen and Neon (2026). Older: Gemini 3, Gemini 2.5 and Gemini 1.5 Pro (2024-2025).",
      },
      {
        text: "Comparison: Gemini 4 improves reasoning, agentic work and speed over Gemini 3, 2.5 and 1.5.",
      },
      {
        text: [
          "## Latest Google AI models",
          "",
          "Google's current lineup is Gemini 4 Carbon, Argon, Hydrogen and Neon [1].",
          "",
          "## Comparison",
          "",
          "Gemini 4 is stronger for reasoning, agentic work and speed than Gemini 3, Gemini 2.5 and Gemini 1.5 Pro [1].",
        ].join("\n"),
      },
      {
        text: [
          "## Latest Google AI models",
          "",
          "Google's current lineup is Gemini 4 Carbon, Argon, Hydrogen and Neon [1].",
          "",
          "## Comparison",
          "",
          "Gemini 4 is stronger for reasoning, agentic work and speed than Gemini 3, Gemini 2.5 and Gemini 1.5 Pro [1].",
        ].join("\n"),
      },
      {
        text: [
          "## Latest Google AI models",
          "",
          "Google's current lineup is Gemini 4 Carbon, Argon, Hydrogen and Neon [1].",
          "",
          "## Comparison",
          "",
          "Gemini 4 is stronger for reasoning, agentic work and speed than Gemini 3, Gemini 2.5 and Gemini 1.5 Pro [1].",
        ].join("\n"),
      },
    ],
  });
  const { ctx, events } = makeContext();

  const result = await runV12Pipeline(
    chatInput("What are the latest Google AI models and how do they compare to older generations?"),
    ctx,
  );

  assert.equal(result.completed, true);
  const plan = events.find((event) => event.type === "plan");
  if (plan?.type !== "plan") throw new Error("plan missing");
  assert.equal(plan.pipeline, "v12");
  assert.equal(plan.lane, "agentic");
  assert.match(plan.task ?? "", /steps/);

  const taskStarts = events.filter(
    (event): event is Extract<PipelineWireEvent, { type: "activity" }> =>
      event.type === "activity" && event.status === "running" && event.kind === "task",
  );
  assert.equal(taskStarts.length, 2);
  assert.deepEqual(
    taskStarts.map((event) => event.turn),
    [1, 2],
  );

  const searches = events.filter((event) => event.type === "search_started");
  assert.ok(
    searches.length >= 4,
    `expected a follow-up search wave, got ${searches.length}: ${searches
      .map((event) => (event.type === "search_started" ? event.query : ""))
      .join(" | ")}`,
  );
  assert.ok(
    searches.slice(0, 2).every(
      (event) => event.type === "search_started" && event.turn === 1,
    ),
  );
  assert.ok(
    searches.some(
      (event) =>
        event.type === "search_started" && /comparison/i.test(event.query),
    ),
    `expected a comparison-specific follow-up query: ${searches
      .map((event) => (event.type === "search_started" ? event.query : ""))
      .join(" | ")}`,
  );

  const reasoningTurns = new Set(
    events
      .filter((event) => event.type === "reasoning")
      .map((event) => (event.type === "reasoning" ? event.turn : undefined))
      .filter((turn): turn is number => typeof turn === "number"),
  );
  assert.ok(reasoningTurns.size >= 1);

  const content = events
    .filter((event) => event.type === "content")
    .map((event) => (event.type === "content" ? event.delta : ""))
    .join("");
  assert.match(
    content,
    /Gemini 4 Carbon/,
    `calls=${calls.streamBodies.length} kinds=${calls.streamBodies
      .map((body) =>
        /TASK TYPE: (\w+)/.exec(
          String(
            ((body.messages as Record<string, unknown>[] | undefined)?.[0]?.content as string) ??
              "",
          ),
        )?.[1] ?? "?",
      )
      .join(",")} searches=${searches
      .map((event) => (event.type === "search_started" ? event.query : ""))
      .join(" | ")}`,
  );
  assert.match(content, /Comparison/);
  assert.equal(events.some((event) => event.type === "replace"), false);
  assert.ok(calls.streamBodies.length >= 6, `calls=${calls.streamBodies.length}`);

  const commentary = events.filter((event) => event.type === "commentary");
  assert.equal(commentary.length, 0);

  const secondStageSystem = String(
    ((calls.streamBodies[4]?.messages as Record<string, unknown>[] | undefined)?.[0]
      ?.content as string | undefined) ?? "",
  );
  assert.match(secondStageSystem, /COMPLETED STEPS:/);
  assert.match(secondStageSystem, /KNOWN FACTS \(grounded\):/);
  assert.match(secondStageSystem, /Gemini 4 Carbon/);
  assert.match(secondStageSystem, /STAGE DISCIPLINE:/);

  const finalSystem = String(
    ((calls.streamBodies[5]?.messages as Record<string, unknown>[] | undefined)?.[0]
      ?.content as string | undefined) ?? "",
  );
  assert.match(finalSystem, /CONTEXT LEDGER:/);
  assert.match(finalSystem, /Gemini 4 Carbon/);
  assert.equal((finalSystem.match(/NUMBERED SOURCES/g) ?? []).length, 1);
  assert.match(finalSystem, /\[1\] Mock source/);
});

test("v12 sends a stage back when the model drifts into the final answer", async () => {
  const calls = installFetch({
    onTask: [0.1, 0.9],
    model: [
      {
        text: "Final answer: OpenAI's latest models are GPT-6.2 Astra and Sol.",
      },
      {
        text: "Findings: OpenAI's latest models are GPT-6.2 Astra and GPT-6.2 Sol.",
      },
      {
        text: "Comparison: GPT-6.2 improves reasoning over the previous generation.",
      },
      {
        text: "The comparison shows GPT-6.2 improves reasoning over the previous generation.",
      },
      {
        text: "OpenAI's latest models are GPT-6.2 Astra and GPT-6.2 Sol, an improvement over the previous generation [1].",
      },
      {
        text: "OpenAI's latest models are GPT-6.2 Astra and GPT-6.2 Sol, an improvement over the previous generation [1].",
      },
      {
        text: "OpenAI's latest models are GPT-6.2 Astra and GPT-6.2 Sol, an improvement over the previous generation [1].",
      },
    ],
  });
  const { ctx, events } = makeContext();

  const result = await runV12Pipeline(
    chatInput("What are the latest OpenAI models and how do they compare to the previous generation?"),
    ctx,
  );

  assert.equal(result.completed, true);
  assert.ok(calls.streamBodies.length >= 4);
  const sawDriftCorrection = calls.streamBodies.some((body) =>
    ((body.messages ?? []) as Record<string, unknown>[]).some(
      (message) =>
        typeof message.content === "string" &&
        message.content.includes("drifted outside this stage"),
    ),
  );
  assert.ok(sawDriftCorrection);
  assert.match(
    events
      .filter((event) => event.type === "content")
      .map((event) => (event.type === "content" ? event.delta : ""))
      .join(""),
    /GPT-6\.2 Astra/,
  );
});

test("v12 keeps a simple question to one direct turn", async () => {
  clearEnv("ROCKO_V12_DECISIONS");
  process.env.ROCKO_V12_DECISIONS = "0";
  installFetch({
    model: [{ text: "A monad is a structure for sequencing computations with context." }],
  });
  const { ctx, events } = makeContext();

  const result = await runV12Pipeline(chatInput("What is a monad?"), ctx);

  assert.equal(result.completed, true);
  const taskStarts = events.filter(
    (event) =>
      event.type === "activity" && event.kind === "task" && event.status === "running",
  );
  assert.equal(taskStarts.length, 0);
  assert.match(
    events
      .filter((event) => event.type === "content")
      .map((event) => (event.type === "content" ? event.delta : ""))
      .join(""),
    /monad/,
  );
});

test("v12 plans compare-only questions as a single knowledge turn", async () => {
  process.env.ROCKO_V12_DECISIONS = "0";
  installFetch({
    model: [{ text: "TCP is reliable; UDP is faster but unreliable." }],
  });
  const { ctx, events } = makeContext();

  const result = await runV12Pipeline(chatInput("Compare TCP and UDP."), ctx);

  assert.equal(result.completed, true);
  const taskStarts = events.filter(
    (event) =>
      event.type === "activity" && event.kind === "task" && event.status === "running",
  );
  assert.equal(taskStarts.length, 0);
  assert.equal(events.some((event) => event.type === "search_started"), false);
});

test("v12 streams a final research answer only after its tool round", async () => {
  process.env.ROCKO_V12_DECISIONS = "0";
  installFetch({
    model: [
      {
        toolCalls: [{ name: "web_search", arguments: { query: "latest OpenAI models" } }],
      },
      { text: "Notes gathered from the source: two new OpenAI models." },
      { text: "OpenAI's latest models are **GPT-6.2 Astra** and **GPT-6.2 Sol** [1]." },
    ],
  });
  const { ctx, events } = makeContext();

  const result = await runV12Pipeline(chatInput("What are the latest OpenAI models?"), ctx);

  assert.equal(result.completed, true);
  const content = events
    .filter((event) => event.type === "content")
    .map((event) => (event.type === "content" ? event.delta : ""))
    .join("");
  assert.match(content, /GPT-6\.2 Astra/);
  assert.equal(content.includes("Notes gathered"), false);
  const searches = events.filter((event) => event.type === "search_started");
  assert.equal(searches.length, 1);
  assert.equal(searches[0]?.type === "search_started" ? searches[0].turn : undefined, 1);
});

test("v12 repairs an incomplete multi-part answer with streamed content", async () => {
  installFetch({
    tasks: ["Name the capital of France", "Name the capital of Japan"],
    complete: [0.1, 0.95],
    model: [
      { text: "France: Paris." },
      { text: "Japan: Tokyo." },
      { text: "The capital of France is Paris." },
      {
        text: "The capital of France is Paris, and the capital of Japan is Tokyo.",
      },
    ],
  });
  const { ctx, events } = makeContext();

  const result = await runV12Pipeline(
    chatInput("Tell me two things: the capital of France and the capital of Japan."),
    ctx,
  );

  assert.equal(result.completed, true);
  assert.ok(events.some((event) => event.type === "answer_reset"));
  const content = events
    .filter((event) => event.type === "content")
    .map((event) => (event.type === "content" ? event.delta : ""))
    .join("");
  assert.match(content, /Tokyo/);
  assert.equal(events.some((event) => event.type === "replace"), false);
});

test("v12 stays selectable while RockBot is the default", () => {
  const previous = process.env.ROCKO_PIPELINE;
  delete process.env.ROCKO_PIPELINE;
  assert.equal(selectedPipelineId(), "rockbot");
  process.env.ROCKO_PIPELINE = "v12";
  assert.equal(selectedPipelineId(), "v12");
  assert.equal(getChatPipeline("v12").id, "v12");
  if (previous === undefined) delete process.env.ROCKO_PIPELINE;
  else process.env.ROCKO_PIPELINE = previous;
});

test("v12 answers obvious noise with a friendly clarification and no model call", async () => {
  process.env.ROCKO_V12_DECISIONS = "0";
  let calls = 0;
  globalThis.fetch = (async () => {
    calls += 1;
    throw new Error("model should not be called");
  }) as typeof fetch;
  const { ctx, events } = makeContext();

  const result = await runV12Pipeline(chatInput("hi"), ctx);

  assert.equal(result.completed, true);
  assert.equal(calls, 0);
  assert.match(
    events
      .filter((event) => event.type === "replace")
      .map((event) => (event.type === "replace" ? event.text : ""))
      .join(""),
    /I’m here and ready/,
  );
  assert.equal(events.some((event) => event.type === "error"), false);
  assert.equal(events.some((event) => event.type === "activity"), false);
});

test("v12 answers a capability question without calling a model", async () => {
  process.env.ROCKO_V12_DECISIONS = "0";
  let calls = 0;
  globalThis.fetch = (async () => {
    calls += 1;
    throw new Error("model should not be called");
  }) as typeof fetch;
  const { ctx, events } = makeContext();

  const result = await runV12Pipeline(chatInput("What can you do?"), ctx);

  assert.equal(result.completed, true);
  assert.equal(calls, 0);
  assert.match(
    events
      .filter((event) => event.type === "replace")
      .map((event) => (event.type === "replace" ? event.text : ""))
      .join(""),
    /general-purpose AI assistant/,
  );
});

test("v12.5 carries older turns through compressed conversation memory", async () => {
  process.env.ROCKO_V12_DECISIONS = "0";
  const calls = installFetch({
    model: [{ text: "Your budget was £1,200 for the Lisbon trip." }],
  });
  const history = Array.from({ length: 12 }, (_, index) => ({
    role: index % 2 === 0 ? ("user" as const) : ("assistant" as const),
    content:
      index === 0
        ? "I am planning a 5-day Lisbon trip in March for two with a total budget of £1,200. We want walkable areas and relaxed mornings."
        : `Turn ${index}: keep the Lisbon plan focused on local food and walkable neighbourhoods.`,
  }));
  const { ctx } = makeContext();

  const result = await runV12Pipeline(
    {
      messages: [...history, { role: "user", content: "Remind me of the budget and the trip constraints." }],
      clientKey: "test",
    },
    ctx,
  );

  assert.equal(result.completed, true);
  const system = String(
    ((calls.streamBodies[0]?.messages as Record<string, unknown>[] | undefined)?.[0]
      ?.content as string | undefined) ?? "",
  );
  assert.match(system, /CONVERSATION MEMORY/);
  assert.match(system, /Earlier asks/);
  assert.match(system, /Lisbon journey|Lisbon/);
});

test("v12 answers today/relative date questions from the system clock", async () => {
  process.env.ROCKO_V12_DECISIONS = "0";
  let calls = 0;
  globalThis.fetch = (async () => {
    calls += 1;
    throw new Error("model should not be called");
  }) as typeof fetch;
  const { ctx, events } = makeContext();

  const result = await runV12Pipeline(
    chatInput("What is today's date and what date was it 10 days ago? Answer in dd/mm/yy."),
    ctx,
  );

  assert.equal(result.completed, true);
  assert.equal(calls, 0);
  const text = events
    .filter((event) => event.type === "replace")
    .map((event) => (event.type === "replace" ? event.text : ""))
    .join("");
  assert.match(text, /Today is \d{2}\/\d{2}\/\d{2}/);
  assert.match(text, /10 days ago was \d{2}\/\d{2}\/\d{2}/);
  assert.equal(events.some((event) => event.type === "search_started"), false);
});

test("v12 uses the d1 usefulness gate before the brief and writer", async () => {
  let modelCalls = 0;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url =
      typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    const body =
      init?.body && typeof init.body === "string"
        ? (JSON.parse(init.body) as Record<string, unknown>)
        : {};
    if (url.includes("/decisions/v1/systemone")) {
      const questions = (body.questions ?? {}) as Record<string, unknown>;
      if ("useful" in questions) {
        return new Response(
          JSON.stringify({
            answers: {
              useful: { type: "noul", noul: 0.02 },
              mode: { type: "choice", choice: "direct" },
              depth: { type: "choice", choice: "concise" },
            },
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
    }
    modelCalls += 1;
    throw new Error(`unexpected model call: ${url}`);
  }) as typeof fetch;
  const { ctx, events } = makeContext();

  const result = await runV12Pipeline(chatInput("qwrtplkzx"), ctx);

  assert.equal(result.completed, true);
  assert.equal(modelCalls, 0);
  assert.match(
    events
      .filter((event) => event.type === "replace")
      .map((event) => (event.type === "replace" ? event.text : ""))
      .join(""),
    /I’m here and ready/,
  );
});
