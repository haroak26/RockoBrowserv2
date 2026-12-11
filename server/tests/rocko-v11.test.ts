import assert from "node:assert/strict";
import test, { after, beforeEach, afterEach } from "node:test";
import { getChatPipeline, selectedPipelineId } from "../lib/rocko";
import {
  createPipelineMetrics,
  type ChatTurnInput,
  type PipelineContext,
} from "../lib/rocko/shared/types";
import type { PipelineWireEvent } from "../lib/rocko/shared/events";
import {
  resetV11CircuitBreaker,
  runV11Pipeline,
} from "../lib/rocko/v11/kernel";
import { checkRetryDecision } from "../lib/rocko/v11/retry-check";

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
  resetV11CircuitBreaker();
  clearEnv("ROCKO_PIPELINE");
  clearEnv("ROCKO_V11_MODE");
  clearEnv("ROCKO_V11_DEPTH");
  clearEnv("ROCKO_V11_DECISIONS");
  clearEnv("ROCKO_V11_PLANNED_TOOLS");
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

interface MockOptions {
  model: ModelReply[];
  complete?: ModelReply[];
  micro?: { corrections?: { from: string; to: string }[]; tasks?: string[] } | null;
  route?: Record<string, unknown> | null;
  completeness?: number[];
  search?: { title: string; url: string; excerpt?: string }[];
  failFirstModelStream?: boolean;
  failMistral?: boolean;
  liquidCompletion?: string;
  retry?: number;
  verdict?: string;
}

interface MockCalls {
  mistral: number;
  liquid: number;
  parallel: number;
  streamBodies: Record<string, unknown>[];
  decisionBodies: Record<string, unknown>[];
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
  payloads.push({
    choices: [],
    usage: reply.usage ?? {
      prompt_tokens: 100,
      completion_tokens: 20,
      total_tokens: 120,
    },
  });
  return `${payloads.map((payload) => `data: ${JSON.stringify(payload)}\n\n`).join("")}data: [DONE]\n\n`;
}

function jsonBody(reply: ModelReply): string {
  return JSON.stringify({
    choices: [
      {
        message: { content: reply.text ?? "" },
        finish_reason: reply.finishReason ?? "stop",
      },
    ],
    usage: reply.usage ?? {
      prompt_tokens: 50,
      completion_tokens: 10,
      total_tokens: 60,
    },
  });
}

function installFetch(options: MockOptions): MockCalls {
  const calls: MockCalls = {
    mistral: 0,
    liquid: 0,
    parallel: 0,
    streamBodies: [],
    decisionBodies: [],
  };
  const model = [...options.model];
  const complete = [...(options.complete ?? [])];
  const completeness = [...(options.completeness ?? [])];
  let streamFailures = 0;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url =
      typeof input === "string"
        ? input
        : input instanceof URL
          ? input.toString()
          : input.url;
    const body =
      init?.body && typeof init.body === "string"
        ? (JSON.parse(init.body) as Record<string, unknown>)
        : {};

    if (url.includes("/decisions/v1/systemone")) {
      calls.liquid += 1;
      calls.decisionBodies.push(body);
      const questions = (body.questions ?? {}) as Record<string, unknown>;
      if ("retry" in questions) {
        return new Response(
          JSON.stringify({
            answers: {
              retry: { type: "noul", noul: options.retry ?? 0.9 },
              verdict: {
                type: "choice",
                choice: options.verdict ?? "addressed",
              },
            },
            usage: { input_tokens: 40, output_tokens: 0 },
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      if ("complete" in questions) {
        const value = completeness.shift() ?? 0.9;
        return new Response(
          JSON.stringify({
            answers: { complete: { type: "noul", noul: value } },
            usage: { input_tokens: 40, output_tokens: 0 },
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      return new Response(
        JSON.stringify({
          answers:
            options.route ??
            {
              useful: { type: "noul", noul: 0.9 },
              mode: { type: "choice", choice: "agentic", probabilities: { agentic: 0.8, direct: 0.2 } },
              depth: { type: "choice", choice: "concise", probabilities: { concise: 0.7, thorough: 0.3 } },
            },
          usage: { input_tokens: 60, output_tokens: 0 },
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    }

    if (url.includes("/objects/")) {
      const png = Buffer.from(
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
        "base64",
      );
      return new Response(png, {
        status: 200,
        headers: { "content-type": "image/png" },
      });
    }

    if (url.includes("/v1/search")) {
      calls.parallel += 1;
      return new Response(
        JSON.stringify({
          results: (options.search ?? [
            {
              title: "Mock source",
              url: "https://example.com/source",
              excerpt: "A mocked search result excerpt.",
            },
          ]).map((source) => ({
            title: source.title,
            url: source.url,
            excerpts: source.excerpt ? [source.excerpt] : [],
            publish_date: "2026-11-01",
          })),
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    }

    if (url.includes("/openai/v1/chat/completions")) {
      if (url.includes("liquid.ai") && options.liquidCompletion) {
        calls.liquid += 1;
        return new Response(jsonBody({ text: options.liquidCompletion }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      if (options.failMistral && !url.includes("liquid.ai")) {
        return new Response(
          JSON.stringify({
            error: { message: "You need a subscription to access this API." },
          }),
          { status: 400, headers: { "content-type": "application/json" } },
        );
      }
      calls.mistral += 1;
      const messages = Array.isArray(body.messages) ? body.messages : [];
      const system =
        messages[0] && typeof messages[0] === "object"
          ? String((messages[0] as Record<string, unknown>).content ?? "")
          : "";
      const stream = body.stream === true;
      if (!stream && system.includes("fast pre-flight helper")) {
        if (options.micro === null) {
          return new Response(
            JSON.stringify({
              choices: [{ message: { content: "not json" }, finish_reason: "stop" }],
              usage: { prompt_tokens: 20, completion_tokens: 5, total_tokens: 25 },
            }),
            { status: 200, headers: { "content-type": "application/json" } },
          );
        }
        return new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  content: JSON.stringify({
                    corrections: options.micro?.corrections ?? [],
                    tasks: options.micro?.tasks ?? [],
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
      if (stream) {
        if (options.failFirstModelStream && streamFailures === 0) {
          streamFailures += 1;
          throw new Error("The response stream could not be generated.");
        }
        calls.streamBodies.push(body);
        const reply = model.shift() ?? { text: "No scripted model reply." };
        return new Response(sseBody(reply), {
          status: 200,
          headers: { "content-type": "text/event-stream; charset=utf-8" },
        });
      }
      const reply = complete.shift() ?? { text: "No scripted completion." };
      return new Response(jsonBody(reply), {
        status: 200,
        headers: { "content-type": "application/json" },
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
    metrics: createPipelineMetrics("v11"),
  };
  return { ctx, events };
}

function chatInput(content: string): ChatTurnInput {
  return { messages: [{ role: "user", content }], clientKey: "test" };
}

function textOf(events: PipelineWireEvent[]): string {
  const pieces: string[] = [];
  for (const event of events) {
    if (event.type === "content") pieces.push(event.delta);
    if (event.type === "replace") pieces.push(event.text);
    if (event.type === "promote_commentary") pieces.push(event.text);
  }
  return pieces.join("");
}

test("v11 direct lane streams the answer and completes the wire protocol", async () => {
  setEnv("ROCKO_V11_MODE", "direct");
  setEnv("ROCKO_V11_DECISIONS", "0");
  installFetch({
    model: [
      {
        text: "A monad is a structure that sequences computations while carrying context.",
      },
    ],
  });
  const { ctx, events } = makeContext();

  const result = await runV11Pipeline(
    chatInput("Explain what a monad is in one paragraph."),
    ctx,
  );

  assert.equal(result.completed, true);
  const plan = events.find((event) => event.type === "plan");
  if (plan?.type !== "plan") throw new Error("plan missing");
  assert.equal(plan.pipeline, "v11");
  assert.equal(plan.lane, "direct");
  assert.equal(plan.route, "direct");

  const done = events.find((event) => event.type === "done");
  if (done?.type !== "done") throw new Error("done missing");
  assert.equal(done.pipeline, "v11");
  assert.deepEqual(done.skillIds, ["rocko-v11"]);
  assert.equal(typeof done.durationMs, "number");
  assert.equal(events.some((event) => event.type === "verification"), false);
  assert.match(textOf(events), /A monad is a structure/);
  assert.ok(ctx.metrics.firstContentAt !== undefined);
});

test("v11 spends no writer tokens when the decision gate rejects stray input", async () => {
  const calls = installFetch({
    model: [{ text: "This writer call should never run." }],
    route: {
      useful: { type: "noul", noul: 0.02 },
      mode: { type: "choice", choice: "direct" },
      depth: { type: "choice", choice: "concise" },
    },
  });
  const { ctx, events } = makeContext();

  const result = await runV11Pipeline(chatInput("232"), ctx);

  assert.equal(result.completed, true);
  assert.equal(calls.streamBodies.length, 0);
  assert.equal(calls.mistral, 0);
  assert.equal(ctx.metrics.modelCalls, 0);
  assert.equal(ctx.metrics.decisionCalls, 1);
  assert.match(textOf(events), /not sure what you.re asking for/);
});

test("v11 agentic lane runs a native tool loop with live search", async () => {
  setEnv("ROCKO_V11_MODE", "agentic");
  setEnv("ROCKO_V11_DECISIONS", "0");
  const calls = installFetch({
    model: [
      {
        text: "I'll check OpenAI's latest announcements.",
        toolCalls: [
          { name: "web_search", arguments: { query: "latest OpenAI models" } },
        ],
      },
      {
        text: "The evidence names two new models and says they are cheaper. I should confirm both names and the pricing angle in the answer.",
      },
      {
        text: "OpenAI's latest models are **GPT-6.2 Astra** and **GPT-6.2 Sol** [1]. They are cheaper than the previous generation.",
      },
    ],
    search: [
      {
        title: "OpenAI announces new models",
        url: "https://example.com/openai",
        excerpt: "OpenAI released two new models this week.",
      },
    ],
  });
  const { ctx, events } = makeContext();

  const result = await runV11Pipeline(
    chatInput("What are the latest OpenAI models and how do they compare?"),
    ctx,
  );

  assert.equal(result.completed, true);
  const startedSearch = events.find(
    (event): event is Extract<PipelineWireEvent, { type: "search_started" }> =>
      event.type === "search_started",
  );
  assert.equal(startedSearch?.query, "latest OpenAI models");
  const searchResults = events.find(
    (event): event is Extract<PipelineWireEvent, { type: "search_results" }> =>
      event.type === "search_results",
  );
  assert.equal(searchResults?.sources.length, 1);
  assert.equal(searchResults?.sources[0]?.url, "https://example.com/openai");

  const secondRound = calls.streamBodies[1] as
    | { messages?: Array<Record<string, unknown>> }
    | undefined;
  const assistant = secondRound?.messages?.find(
    (message) => message.role === "assistant" && Array.isArray(message.tool_calls),
  );
  const toolCall = (assistant?.tool_calls as Array<Record<string, unknown>> | undefined)?.[0];
  const fn = toolCall?.function as Record<string, unknown> | undefined;
  assert.equal(toolCall?.type, "function");
  assert.equal(fn?.name, "web_search");
  assert.equal(typeof fn?.arguments, "string");
  assert.match(String(fn?.arguments), /latest OpenAI models/);

  const commentary = events.filter((event) => event.type === "commentary_delta");
  assert.ok(commentary.some((event) => event.turn === 1));
  const commentaryMeta = events.filter(
    (event): event is Extract<PipelineWireEvent, { type: "commentary_meta" }> =>
      event.type === "commentary_meta",
  );
  assert.equal(commentaryMeta[0]?.hasTools, true);
  assert.equal(commentaryMeta[commentaryMeta.length - 1]?.hasTools, false);
  const evidenceReasoning = events
    .filter((event): event is Extract<PipelineWireEvent, { type: "reasoning" }> => event.type === "reasoning")
    .map((event) => event.delta)
    .join("");
  assert.match(evidenceReasoning, /evidence|confirm|pricing/i);
  const promote = events.find((event) => event.type === "promote_commentary");
  if (promote?.type !== "promote_commentary") throw new Error("promote missing");
  assert.match(promote.text, /GPT-6\.2 Astra/);
  const finalCommentaryTurn = Math.max(
    ...commentary.map((event) => (event.type === "commentary_delta" ? event.turn ?? 0 : 0)),
  );
  assert.equal(promote.turn, finalCommentaryTurn);
  assert.equal(events.some((event) => event.type === "replace"), false);

  assert.equal(events.some((event) => event.type === "verification"), false);
  assert.equal(ctx.metrics.toolCalls, 1);
  assert.equal(ctx.metrics.sourceCount, 1);
  assert.equal(ctx.metrics.firstPlanAt !== undefined, true);
});

test("v11 repairs a multi-part answer through the completeness gate", async () => {
  setEnv("ROCKO_V11_MODE", "agentic");
  installFetch({
    model: [
      { text: "The capital of France is Paris." },
      {
        text: "The capital of France is Paris, and the capital of Japan is Tokyo.",
      },
    ],
    micro: {
      corrections: [],
      tasks: ["Name the capital of France", "Name the capital of Japan"],
    },
    completeness: [0.1, 0.95],
  });
  const { ctx, events } = makeContext();

  const result = await runV11Pipeline(
    chatInput(
      "Tell me two things: 1. What is the capital of France? 2. What is the capital of Japan?",
    ),
    ctx,
  );

  assert.equal(result.completed, true);
  assert.match(textOf(events), /Tokyo/);
  assert.ok(events.some((event) => event.type === "answer_reset"));
  assert.ok(
    events.some(
      (event) => event.type === "content" && /Tokyo/.test(event.delta),
    ),
  );
  assert.equal(ctx.metrics.decisionCalls >= 3, true);
});

test("v11 corrects echoed misspellings deterministically", async () => {
  setEnv("ROCKO_V11_MODE", "direct");
  installFetch({
    model: [
      {
        text: "The **difrence** between TCP and UDP is that TCP is reliable and ordered.",
      },
    ],
    micro: {
      corrections: [{ from: "difrence", to: "difference" }],
      tasks: ["Explain the difference between TCP and UDP"],
    },
  });
  const { ctx, events } = makeContext();

  const result = await runV11Pipeline(
    chatInput("Explain the difrence between TCP and UDP."),
    ctx,
  );

  assert.equal(result.completed, true);
  const replace = events.find(
    (event): event is Extract<PipelineWireEvent, { type: "replace" }> =>
      event.type === "replace",
  );
  assert.match(replace?.text ?? "", /difference/);
  assert.equal((replace?.text ?? "").includes("difrence"), false);
  assert.equal(ctx.metrics.typoFixes, 1);
});

test("v11 continues a truncated answer instead of shipping a cut-off reply", async () => {
  setEnv("ROCKO_V11_MODE", "direct");
  setEnv("ROCKO_V11_DECISIONS", "0");
  installFetch({
    model: [
      { text: "First part of the answer", finishReason: "length" },
      { text: " and the rest of it." },
    ],
  });
  const { ctx, events } = makeContext();

  const result = await runV11Pipeline(chatInput("Write a long explanation."), ctx);

  assert.equal(result.completed, true);
  const replace = events.find(
    (event): event is Extract<PipelineWireEvent, { type: "replace" }> =>
      event.type === "replace",
  );
  assert.equal(replace?.text, "First part of the answer and the rest of it.");
});

test("v11 recovers from malformed tool arguments instead of stopping", async () => {
  setEnv("ROCKO_V11_MODE", "agentic");
  setEnv("ROCKO_V11_DECISIONS", "0");
  installFetch({
    model: [
      {
        toolCalls: [{ name: "web_search", arguments: "{not valid json" }],
      },
      {
        text: "I could not run that search, so here is a general explanation of monads.",
      },
    ],
  });
  const { ctx, events } = makeContext();

  const result = await runV11Pipeline(
    chatInput("Use the search tool incorrectly, then explain what a monad is."),
    ctx,
  );

  assert.equal(result.completed, true);
  const toolResult = events.find(
    (event): event is Extract<PipelineWireEvent, { type: "tool_result" }> =>
      event.type === "tool_result",
  );
  assert.equal(toolResult?.status, "error");
  assert.match(toolResult?.summary ?? "", /Invalid tool arguments/);
  assert.match(textOf(events), /general explanation of monads/);
});

test("v11 retries a transient model stream failure instead of failing the turn", async () => {
  setEnv("ROCKO_V11_MODE", "direct");
  setEnv("ROCKO_V11_DECISIONS", "0");
  installFetch({
    failFirstModelStream: true,
    model: [{ text: "Recovered answer after a transient error." }],
  });
  const { ctx, events } = makeContext();

  const result = await runV11Pipeline(chatInput("Explain what a monad is."), ctx);

  assert.equal(result.completed, true);
  assert.match(textOf(events), /Recovered answer after a transient error/);
  assert.ok(events.some((event) => event.type === "done"));
});

test("v11 finishes on the Liquid writer when Mistral rejects the turn", async () => {
  setEnv("ROCKO_V11_MODE", "direct");
  setEnv("ROCKO_V11_DECISIONS", "0");
  installFetch({
    failMistral: true,
    liquidCompletion: "Backup answer from the Liquid writer.",
    model: [],
  });
  const { ctx, events } = makeContext();

  const result = await runV11Pipeline(chatInput("Explain what a monad is."), ctx);

  assert.equal(result.completed, true);
  assert.match(textOf(events), /Backup answer from the Liquid writer/);
  assert.ok(events.some((event) => event.type === "replace"));
  assert.ok(events.some((event) => event.type === "done"));
  assert.ok(ctx.metrics.fallbackReasons.includes("v11-error"));
});

test("v11 folds extracted file text into the user turn", async () => {
  setEnv("ROCKO_V11_MODE", "direct");
  setEnv("ROCKO_V11_DECISIONS", "0");
  const calls = installFetch({ model: [{ text: "The code is ORANGE-42." }] });
  const { ctx } = makeContext();

  const result = await runV11Pipeline(
    {
      messages: [{ role: "user", content: "What is the code in the attached file?" }],
      clientKey: "test",
      attachments: [
        {
          id: "a1",
          name: "notes.txt",
          type: "text/plain",
          size: 32,
          kind: "file",
          url: "https://app.test/objects/notes.txt",
          text: "The secret code is ORANGE-42.",
        },
      ],
    },
    ctx,
  );

  assert.equal(result.completed, true);
  const body = calls.streamBodies[0];
  const messages = (body?.messages ?? []) as Array<Record<string, unknown>>;
  const user = messages.find((message) => message.role === "user");
  assert.match(String(user?.content), /ORANGE-42/);
  const system = messages.find((message) => message.role === "system");
  assert.match(String(system?.content), /attached files or images/i);
});

test("v11 compresses attached images before sending them to Mistral", async () => {
  setEnv("ROCKO_V11_MODE", "direct");
  setEnv("ROCKO_V11_DECISIONS", "0");
  const calls = installFetch({ model: [{ text: "A small test image." }] });
  const { ctx } = makeContext();

  const result = await runV11Pipeline(
    {
      messages: [{ role: "user", content: "What is in this image?" }],
      clientKey: "test",
      attachments: [
        {
          id: "img1",
          name: "chart.png",
          type: "image/png",
          size: 68,
          kind: "image",
          url: "https://app.test/objects/chart.png",
        },
      ],
    },
    ctx,
  );

  assert.equal(result.completed, true);
  const body = calls.streamBodies[0];
  const messages = (body?.messages ?? []) as Array<Record<string, unknown>>;
  const user = messages.find((message) => message.role === "user");
  assert.ok(Array.isArray(user?.content));
  const parts = user?.content as Array<Record<string, unknown>>;
  const image = parts.find((part) => part.type === "image_url");
  const imageUrl = (image?.image_url as { url?: string } | undefined)?.url ?? "";
  assert.match(imageUrl, /^data:image\/jpeg;base64,/);
  assert.equal(imageUrl.includes("app.test/objects"), false);
});

test("v11 retry check blocks a retry when the answer already addresses the request", async () => {
  installFetch({ model: [], retry: 0.2, verdict: "addressed" });
  const check = await checkRetryDecision({
    prompt: "What is 2 + 2?",
    answer: "4.",
  });
  assert.equal(check.retry, false);
  assert.match(check.reason ?? "", /already addresses/i);
  assert.equal(check.source, "d1");
});

test("v11 retry check allows a retry and weighs explicit user feedback", async () => {
  const calls = installFetch({ model: [], retry: 0.9, verdict: "incomplete" });
  const check = await checkRetryDecision({
    prompt: "Compare London and Paris for a weekend trip.",
    answer: "London is a good choice.",
    reason: "It never compared the two cities or mentioned Paris.",
  });
  assert.equal(check.retry, true);
  assert.equal(check.reason, null);
  const state = calls.decisionBodies[0]?.state as Record<string, unknown>;
  assert.match(String(state.user_disagreement), /never compared/i);
});

test("RockBot is the default pipeline and v11 stays selectable", () => {
  assert.equal(selectedPipelineId(), "rockbot");
  process.env.ROCKO_PIPELINE = "v11";
  assert.equal(selectedPipelineId(), "v11");
  process.env.ROCKO_PIPELINE = "v11.5";
  assert.equal(selectedPipelineId(), "v11");
  assert.equal(getChatPipeline("v11").id, "v11");
  process.env.ROCKO_PIPELINE = "v10";
  assert.equal(selectedPipelineId(), "v10");
});

test("v11 carries enabled connector context into the turn", async () => {
  setEnv("ROCKO_V11_MODE", "direct");
  setEnv("ROCKO_V11_DECISIONS", "0");
  const calls = installFetch({ model: [{ text: "Notion is connected." }] });
  const { ctx } = makeContext();

  const result = await runV11Pipeline(
    {
      messages: [{ role: "user", content: "What can you do with my Notion connector?" }],
      clientKey: "test",
      connectors: ["notion", "github"],
      skills: ["researching-web"],
    },
    ctx,
  );

  assert.equal(result.completed, true);
  const body = calls.streamBodies[0];
  const messages = (body?.messages ?? []) as Array<Record<string, unknown>>;
  const system = String(
    messages.find((message) => message.role === "system")?.content ?? "",
  );
  assert.match(system, /Enabled connectors: notion, github/);
  assert.match(system, /Enabled skills: researching-web/);
  assert.match(system, /never say you do not know what the connector is/i);
});

test("v11 streams provider reasoning as a live thought step", async () => {
  setEnv("ROCKO_V11_MODE", "agentic");
  setEnv("ROCKO_V11_DECISIONS", "0");
  installFetch({
    model: [
      {
        reasoning: "I should keep this answer short.",
        text: "Short answer.",
      },
    ],
  });
  const { ctx, events } = makeContext();

  const result = await runV11Pipeline(chatInput("Answer briefly."), ctx);

  assert.equal(result.completed, true);
  const reasoning = events
    .filter(
      (event): event is Extract<PipelineWireEvent, { type: "reasoning" }> =>
        event.type === "reasoning",
    )
    .map((event) => event.delta)
    .join("");
  assert.match(reasoning, /keep this answer short/i);
});

test("v11 Deep Research forces the agentic lane with a research brief", async () => {
  setEnv("ROCKO_V11_DECISIONS", "0");
  const calls = installFetch({ model: [{ text: "A sourced research answer." }] });
  const { ctx, events } = makeContext();

  const result = await runV11Pipeline(
    {
      messages: [{ role: "user", content: "Compare the best CRM options for a small team." }],
      clientKey: "test",
      researchMode: true,
    },
    ctx,
  );

  assert.equal(result.completed, true);
  const plan = events.find((event) => event.type === "plan");
  if (plan?.type !== "plan") throw new Error("plan missing");
  assert.equal(plan.lane, "agentic");
  const body = calls.streamBodies[0];
  const messages = (body?.messages ?? []) as Array<Record<string, unknown>>;
  const system = String(
    messages.find((message) => message.role === "system")?.content ?? "",
  );
  assert.match(system, /Deep Research/);
});
