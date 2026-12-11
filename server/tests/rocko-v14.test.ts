import assert from "node:assert/strict";
import test, { after, afterEach, beforeEach } from "node:test";
import {
  createPipelineMetrics,
  type ChatTurnInput,
  type PipelineContext,
} from "../lib/rocko/shared/types";
import type { PipelineWireEvent } from "../lib/rocko/shared/events";
import { getChatPipeline, selectedPipelineId } from "../lib/rocko";
import { runV14Pipeline } from "../lib/rocko/v14/kernel";
import { buildWorkSystem } from "../lib/rocko/v14/prompts";
import { COMPOSIO_TOOLKITS, detectRequiredComposioToolkits } from "../lib/composio";
import { composioTrace } from "../lib/rocko/v11/engine/composio-trace";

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
  clearEnv("ROCKO_V14_DECISIONS");
  clearEnv("ROCKO_V14_CRITIC");
  clearEnv("ROCKO_V14_PREFETCH");
  clearEnv("ROCKO_V14_REASONING");
  clearEnv("ROCKO_V14_MODEL");
  clearEnv("ROCKO_V14_FALLBACK_MODEL");
  clearEnv("ROCKO_DECISION_MODEL");
  clearEnv("ROCKO_PRICE_INPUT_PER_MTOK");
  clearEnv("ROCKO_PRICE_OUTPUT_PER_MTOK");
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
  mcpServerIds?: string[];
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
  return `${payloads
    .map((payload) => `data: ${JSON.stringify(payload)}\n\n`)
    .join("")}data: [DONE]\n\n`;
}

function installFetch(options: {
  model: ModelReply[];
  preflight?: PreflightOptions;
  brief?: { planNote?: string; tasks?: string[]; queries?: string[] };
  completenessScores?: number[];
  completeReplies?: string[];
}): {
  streamBodies: Record<string, unknown>[];
  streamUrls: string[];
  decisionBodies: Record<string, unknown>[];
  briefBodies: Record<string, unknown>[];
  nonStreamBodies: Record<string, unknown>[];
  searches: string[];
  order: string[];
} {
  const calls = {
    streamBodies: [] as Record<string, unknown>[],
    streamUrls: [] as string[],
    decisionBodies: [] as Record<string, unknown>[],
    briefBodies: [] as Record<string, unknown>[],
    nonStreamBodies: [] as Record<string, unknown>[],
    searches: [] as string[],
    order: [] as string[],
  };
  const model = [...options.model];
  const completenessScores = [...(options.completenessScores ?? [])];
  const completeReplies = [...(options.completeReplies ?? [])];
  const preflight = {
    mode: "agentic" as const,
    depth: "concise" as const,
    useful: true,
    needsSearch: false,
    needsSandbox: false,
    needsApps: false,
    mcpServerIds: [] as string[],
    ...options.preflight,
  };
  const brief = {
    planNote: "",
    tasks: [] as string[],
    queries: [] as string[],
    ...options.brief,
  };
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
      if ("complete" in questions) {
        calls.order.push("critic");
        return new Response(
          JSON.stringify({
            answers: {
              complete: {
                type: "noul",
                noul: completenessScores.shift() ?? 0.9,
              },
            },
            usage: { input_tokens: 20, output_tokens: 0 },
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      calls.order.push("decision");
      const answers: Record<string, unknown> = {
        useful: { type: "noul", noul: preflight.useful ? 0.9 : 0.1 },
        mode: { type: "choice", choice: preflight.mode },
        depth: { type: "choice", choice: preflight.depth },
        needs_search: { type: "noul", noul: preflight.needsSearch ? 0.9 : 0.1 },
        needs_sandbox: { type: "noul", noul: preflight.needsSandbox ? 0.9 : 0.1 },
        needs_apps: { type: "noul", noul: preflight.needsApps ? 0.9 : 0.1 },
      };
      const selected = new Set(preflight.mcpServerIds);
      const state = body.state as Record<string, unknown> | undefined;
      const servers = Array.isArray(state?.servers) ? state.servers : [];
      servers.forEach((_, index) => {
        answers[`mcp_server_${index}`] = {
          type: "noul",
          noul: selected.size > 0 ? 0.9 : 0.1,
        };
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
      const queries = payload.search_queries ?? payload.queries ?? [];
      calls.searches.push(...queries);
      calls.order.push("search");
      return new Response(
        JSON.stringify({
          results: [
            {
              title: "Mock source",
              url: "https://example.com/source",
              excerpts: ["A mocked source excerpt with the current facts."],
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
        const messages = Array.isArray(body.messages)
          ? (body.messages as Record<string, unknown>[])
          : [];
        const system =
          typeof messages[0]?.content === "string" ? messages[0].content : "";
        if (system.includes("Rocko's fast brief")) {
          calls.briefBodies.push(body);
          calls.order.push("brief");
          return new Response(
            JSON.stringify({
              choices: [
                {
                  message: {
                    content: JSON.stringify({
                      plan_note: brief.planNote,
                      tasks: brief.tasks,
                      queries: brief.queries,
                      corrections: [],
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
      calls.streamUrls.push(url);
      calls.order.push("stream");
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
    metrics: createPipelineMetrics("v14"),
  };
  return { ctx, events };
}

function chatInput(content: string): ChatTurnInput {
  return { messages: [{ role: "user", content }], clientKey: "test" };
}

function contentOf(events: PipelineWireEvent[]): string {
  return events
    .filter((event) => event.type === "content")
    .map((event) => (event.type === "content" ? event.delta : ""))
    .join("");
}

function commentaryOf(events: PipelineWireEvent[]): string {
  return events
    .filter((event) => event.type === "commentary_delta")
    .map((event) => (event.type === "commentary_delta" ? event.delta : ""))
    .join("");
}

test("v14 answers a simple question directly on Mistral Small 4", async () => {
  const calls = installFetch({
    model: [{ text: "A monad sequences computations while carrying context." }],
  });
  const { ctx, events } = makeContext();

  const result = await runV14Pipeline(chatInput("What is a monad?"), ctx);

  assert.equal(result.completed, true);
  const plan = events.find((event) => event.type === "plan");
  if (plan?.type !== "plan") throw new Error("plan missing");
  assert.equal(plan.pipeline, "v14");
  assert.equal(plan.lane, "direct");
  assert.match(contentOf(events), /monad/);
  assert.equal(calls.streamBodies.length, 1);
  assert.equal(calls.streamBodies[0]?.model, "mistral-small-2603");
  assert.equal(calls.streamBodies[0]?.tools, undefined);
  assert.equal(calls.decisionBodies.length, 0);
});

test("v14 uses Liquid d1.2 for an ambiguous comparison", async () => {
  const calls = installFetch({
    preflight: {
      mode: "direct",
      depth: "thorough",
    },
    model: [{ text: "Choose the tool with the simpler workflow." }],
  });
  const { ctx, events } = makeContext();

  const result = await runV14Pipeline(
    chatInput("Compare two project management tools for a small design team"),
    ctx,
  );

  assert.equal(result.completed, true);
  assert.equal(calls.decisionBodies.length, 1);
  assert.equal(calls.decisionBodies[0]?.model, "d1.2-ultra");
  assert.equal(calls.briefBodies.length, 0);
  assert.equal(calls.streamBodies[0]?.model, "mistral-small-2603");
  const plan = events.find((event) => event.type === "plan");
  if (plan?.type !== "plan") throw new Error("plan missing");
  assert.equal(plan.source, "d1");
  assert.equal(plan.lane, "direct");
  assert.equal(calls.streamBodies[0]?.tools, undefined);
});

test("v14 prefetches the planned searches before the executor runs", async () => {
  const calls = installFetch({
    preflight: {
      mode: "agentic",
      depth: "concise",
      needsSearch: true,
    },
    brief: {
      planNote: "I’ll pull the current release notes first.",
      tasks: ["Find the latest OpenAI release"],
      queries: ["OpenAI latest release November 2026"],
    },
    model: [{ text: "OpenAI released its newest model in the official notes [1]." }],
  });
  const { ctx, events } = makeContext();

  const result = await runV14Pipeline(chatInput("What did OpenAI release today?"), ctx);

  assert.equal(result.completed, true);
  assert.deepEqual(calls.searches, ["OpenAI latest release November 2026"]);
  assert.ok(calls.order.indexOf("decision") < calls.order.indexOf("search"));
  assert.ok(calls.order.indexOf("brief") < calls.order.indexOf("search"));
  assert.ok(calls.order.indexOf("search") < calls.order.indexOf("stream"));
  const commentary = events.find((event) => event.type === "commentary");
  if (commentary?.type !== "commentary") throw new Error("plan note missing");
  assert.match(commentary.text, /release notes/);
  const commentaryAt = events.findIndex((event) => event.type === "commentary");
  const searchAt = events.findIndex((event) => event.type === "search_started");
  assert.ok(commentaryAt >= 0 && searchAt > commentaryAt, "note should land before the search");
  const firstMessages = calls.streamBodies[0]?.messages as
    | Record<string, unknown>[]
    | undefined;
  const userMessage = firstMessages?.find((message) => message.role === "user");
  assert.match(String(userMessage?.content ?? ""), /PRE-FETCHED EVIDENCE/);
  assert.match(String(userMessage?.content ?? ""), /Mock source/);
  const promote = events.find((event) => event.type === "promote_commentary");
  if (promote?.type !== "promote_commentary") throw new Error("promote missing");
  assert.match(promote.text, /\[1\]/);
  assert.equal(events.some((event) => event.type === "search_started"), true);
  const plan = events.find((event) => event.type === "plan");
  if (plan?.type !== "plan") throw new Error("plan missing");
  assert.equal(plan.searchBudget, 5);
});

test("v14 runs a tool loop, repairs tool-name slips and promotes the answer", async () => {
  const calls = installFetch({
    preflight: {
      mode: "agentic",
      depth: "concise",
    },
    brief: {
      planNote: "I’ll check the latest Mars coverage and summarise it.",
      tasks: ["Search Mars mission news", "Summarise it"],
    },
    model: [
      {
        text: "I’ll check the latest Mars mission news.",
        toolCalls: [{ name: "search_web", arguments: { query: "Mars mission news" } }],
      },
      { text: "The mission launched successfully [1]." },
    ],
  });
  const { ctx, events } = makeContext();

  const result = await runV14Pipeline(
    chatInput("Search the latest Mars mission news and summarise it."),
    ctx,
  );

  assert.equal(result.completed, true);
  assert.equal(calls.searches.length, 1);
  assert.match(calls.searches[0] ?? "", /Mars mission news/);
  assert.equal(calls.streamBodies.length, 2);
  const names = (
    (calls.streamBodies[0]?.tools as { function?: { name?: string } }[] | undefined) ?? []
  ).map((tool) => tool.function?.name);
  assert.ok(names.includes("web_search"));
  assert.match(commentaryOf(events), /latest Mars mission news/);
  const meta = events.find((event) => event.type === "commentary_meta");
  if (meta?.type !== "commentary_meta") throw new Error("commentary meta missing");
  assert.equal(meta.hasTools, true);
  const promote = events.find((event) => event.type === "promote_commentary");
  if (promote?.type !== "promote_commentary") throw new Error("promote missing");
  assert.match(promote.text, /launched successfully/);
});

test("v14 repairs an incomplete multi-part answer with the d1.2 critic", async () => {
  const calls = installFetch({
    preflight: {
      mode: "agentic",
      depth: "thorough",
    },
    brief: {
      planNote: "I’ll compare the two databases and make one call.",
      tasks: [
        "Compare Postgres and MySQL",
        "Recommend one for a small analytics team",
      ],
    },
    completenessScores: [0.1],
    model: [{ text: "Postgres is the stronger choice." }],
    completeReplies: [
      "Postgres and MySQL both work. For a small analytics team on a limited budget, choose Postgres because its analytics features are stronger and it avoids a second warehouse.",
    ],
  });
  const { ctx, events } = makeContext();

  const result = await runV14Pipeline(
    chatInput(
      "Compare Postgres and MySQL, then recommend one for a small analytics team with a limited budget.",
    ),
    ctx,
  );

  assert.equal(result.completed, true);
  assert.equal(
    calls.decisionBodies.filter((body) => {
      const questions = (body.questions ?? {}) as Record<string, unknown>;
      return "complete" in questions;
    }).length,
    1,
  );
  assert.ok(calls.nonStreamBodies.length >= 1);
  const promote = events.find((event) => event.type === "promote_commentary");
  if (promote?.type !== "promote_commentary") throw new Error("promote missing");
  assert.match(promote.text, /choose Postgres/);
  assert.match(promote.text, /MySQL/);
});

test("v14 keeps sandbox tools for a build request", async () => {
  setEnv("DAYTONA_API_KEY", "test-key");
  const calls = installFetch({
    preflight: {
      mode: "agentic",
      depth: "concise",
      needsSandbox: true,
    },
    brief: {
      planNote: "I’ll build the app and run its tests.",
      tasks: ["Build a small todo app", "Run the tests"],
    },
    model: [{ text: "Built the app and the tests pass." }],
  });
  const { ctx, events } = makeContext();

  const result = await runV14Pipeline(
    chatInput("Build a small todo app and run the tests."),
    ctx,
  );

  assert.equal(result.completed, true);
  const plan = events.find((event) => event.type === "plan");
  if (plan?.type !== "plan") throw new Error("plan missing");
  assert.equal(plan.lane, "work");
  const names = (
    (calls.streamBodies[0]?.tools as { function?: { name?: string } }[] | undefined) ?? []
  ).map((tool) => tool.function?.name);
  assert.ok(names.includes("sandbox_exec"));
  assert.ok(names.includes("sandbox_write_file"));
});

test("v14 gates search out when the preflight says no live facts are needed", async () => {
  const calls = installFetch({
    preflight: {
      mode: "agentic",
      depth: "concise",
    },
    brief: {
      tasks: ["Explain the tradeoff"],
    },
    model: [{ text: "The tradeoff is speed versus control." }],
  });
  const { ctx } = makeContext();

  const result = await runV14Pipeline(
    chatInput("Break down the tradeoff between speed and control for a small team"),
    ctx,
  );

  assert.equal(result.completed, true);
  const names = (
    (calls.streamBodies[0]?.tools as { function?: { name?: string } }[] | undefined) ?? []
  ).map((tool) => tool.function?.name);
  assert.ok(names.includes("calculator"));
  assert.equal(names.includes("web_search"), false);
  assert.equal(names.includes("read_page"), false);
});

test("v14 skips decisions for simple arithmetic and narrates the calculator step", async () => {
  const calls = installFetch({
    model: [
      {
        toolCalls: [{ name: "calculator", arguments: { expression: "2 + 2" } }],
      },
      { text: "4" },
    ],
  });
  const { ctx, events } = makeContext();

  const result = await runV14Pipeline(chatInput("What is 2 + 2?"), ctx);

  assert.equal(result.completed, true);
  assert.equal(calls.decisionBodies.length, 0);
  assert.equal(calls.briefBodies.length, 0);
  const plan = events.find((event) => event.type === "plan");
  if (plan?.type !== "plan") throw new Error("plan missing");
  assert.equal(plan.lane, "work");
  const names = (
    (calls.streamBodies[0]?.tools as { function?: { name?: string } }[] | undefined) ?? []
  ).map((tool) => tool.function?.name);
  assert.ok(names.includes("calculator"));
  assert.equal(names.includes("web_search"), false);
  const commentaryAt = events.findIndex(
    (event) => event.type === "commentary" && /work that out/.test(event.text),
  );
  const toolAt = events.findIndex((event) => event.type === "tool_started");
  assert.ok(commentaryAt >= 0 && toolAt > commentaryAt);
  const promote = events.find((event) => event.type === "promote_commentary");
  if (promote?.type !== "promote_commentary") throw new Error("promote missing");
  assert.equal(promote.text, "4");
});

test("v14 upgrades a direct preflight to work when it needs search", async () => {
  const calls = installFetch({
    preflight: {
      mode: "direct",
      depth: "concise",
      needsSearch: true,
    },
    brief: {
      planNote: "I’ll check the latest release first.",
      tasks: ["Find the latest release"],
      queries: ["latest release"],
    },
    model: [{ text: "The latest release is available now [1]." }],
  });
  const { ctx, events } = makeContext();

  const result = await runV14Pipeline(
    chatInput("What is the latest release and what changed in it?"),
    ctx,
  );

  assert.equal(result.completed, true);
  assert.deepEqual(calls.searches, ["latest release"]);
  assert.equal(calls.streamBodies.length, 1);
  const plan = events.find((event) => event.type === "plan");
  if (plan?.type !== "plan") throw new Error("plan missing");
  assert.equal(plan.lane, "work");
});

test("RockBot is the default pipeline and v14 stays wired in the registry", () => {
  const previous = process.env.ROCKO_PIPELINE;
  delete process.env.ROCKO_PIPELINE;
  assert.equal(selectedPipelineId(), "rockbot");
  assert.equal(getChatPipeline("v15").id, "v15");
  assert.equal(getChatPipeline("v14.5").id, "v14.5");
  assert.equal(getChatPipeline("v14").id, "v14");
  process.env.ROCKO_PIPELINE = "v14";
  assert.equal(selectedPipelineId(), "v14");
  process.env.ROCKO_PIPELINE = "v13";
  assert.equal(selectedPipelineId(), "v13");
  if (previous === undefined) delete process.env.ROCKO_PIPELINE;
  else process.env.ROCKO_PIPELINE = previous;
});

test("slide requests route to MagicSlides and keep Google Slides for existing decks", () => {
  assert.ok(COMPOSIO_TOOLKITS.some((toolkit) => toolkit.id === "magicslides"));
  const generated = detectRequiredComposioToolkits(
    "Turn these launch notes into a 10-slide deck for the sales team",
  );
  assert.ok(generated.includes("magicslides"));
  assert.equal(generated.includes("googleslides"), false);

  const existing = detectRequiredComposioToolkits(
    "Open my Google Slides deck and update the pricing slide",
  );
  assert.equal(existing.includes("magicslides"), false);
  assert.ok(existing.includes("googleslides"));
});

test("v14 work prompt carries the slide playbook and opening-note guard", () => {
  const prompt = buildWorkSystem({
    today: "22/11/26",
    tasks: ["Generate the deck"],
    queries: [],
    corrections: [],
    hasSearch: true,
    hasSandbox: false,
    planned: true,
    openingNoteShown: true,
    slidePlaybook: true,
    composioRouter: true,
  });
  assert.match(prompt, /PRESENTATION PLAYBOOK/);
  assert.match(prompt, /MagicSlides/);
  assert.match(prompt, /Google Slides only to open, update or share/);
  assert.match(prompt, /MAGICSLIDES_GENERATE_PRESENTATION/);
  assert.match(prompt, /CONNECTED APPS:/);
  assert.match(prompt, /opening approach note has already been shown/);
  assert.match(prompt, /Never swear/);
  assert.match(prompt, /sycophantic/);
});

test("MagicSlides execution gets a human trace label", () => {
  const trace = composioTrace("COMPOSIO_MULTI_EXECUTE_TOOL", {
    tools: [
      {
        tool_slug: "MAGICSLIDES_GENERATE_PRESENTATION",
        arguments: { topic: "Q4 launch", slides: 8 },
      },
    ],
  });
  assert.equal(trace?.label, "Creating a presentation in MagicSlides");
  assert.equal(trace?.doneLabel, "Created a presentation in MagicSlides");
});
