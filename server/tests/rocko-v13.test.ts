import assert from "node:assert/strict";
import test, { after, afterEach, beforeEach } from "node:test";
import {
  createPipelineMetrics,
  type ChatTurnInput,
  type PipelineContext,
} from "../lib/rocko/shared/types";
import type { PipelineWireEvent } from "../lib/rocko/shared/events";
import { runV13Pipeline } from "../lib/rocko/v13/kernel";
import { addUsage } from "../lib/rocko/v8_5/model";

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
  clearEnv("ROCKO_V13_DECISIONS");
  clearEnv("ROCKO_V13_REASONING");
  clearEnv("ROCKO_V13_MODEL");
  clearEnv("ROCKO_V13_HONEY");
  clearEnv("ROCKO_V13_COMPLETENESS");
  clearEnv("ROCKO_V13_BRIEF_TIMEOUT_MS");
  clearEnv("ROCKO_V13_COMPLETENESS_TIMEOUT_MS");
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
  briefTasks?: string[];
  completeReplies?: string[];
  completenessScores?: number[];
  routeMode?: "agentic" | "direct";
  preflight?: {
    needsSearch?: boolean;
    needsSandbox?: boolean;
    needsApps?: boolean;
  };
}): {
  streamBodies: Record<string, unknown>[];
  streamUrls: string[];
  decisionBodies: Record<string, unknown>[];
  nonStreamBodies: Record<string, unknown>[];
  searches: string[];
} {
  const calls = {
    streamBodies: [] as Record<string, unknown>[],
    streamUrls: [] as string[],
    decisionBodies: [] as Record<string, unknown>[],
    nonStreamBodies: [] as Record<string, unknown>[],
    searches: [] as string[],
  };
  const model = [...options.model];
  const completeReplies = [...(options.completeReplies ?? [])];
  const completenessScores = [...(options.completenessScores ?? [])];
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
      return new Response(
        JSON.stringify({
          answers: {
            useful: { type: "noul", noul: 0.9 },
            mode: { type: "choice", choice: options.routeMode ?? "direct" },
            depth: { type: "choice", choice: "concise" },
            ...(options.preflight
              ? {
                  needs_search: {
                    type: "noul",
                    noul: options.preflight.needsSearch ? 0.9 : 0.1,
                  },
                  needs_sandbox: {
                    type: "noul",
                    noul: options.preflight.needsSandbox ? 0.9 : 0.1,
                  },
                  needs_apps: {
                    type: "noul",
                    noul: options.preflight.needsApps ? 0.9 : 0.1,
                  },
                }
              : {}),
          },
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
      if (body.stream !== true) {
        calls.nonStreamBodies.push(body);
        const messages = Array.isArray(body.messages)
          ? (body.messages as Record<string, unknown>[])
          : [];
        const system = typeof messages[0]?.content === "string" ? messages[0].content : "";
        let content = "";
        if (system.includes("pre-flight helper")) {
          content = JSON.stringify({
            corrections: [],
            tasks: options.briefTasks ?? [],
          });
        } else {
          content = completeReplies.shift() ?? "Completed answer.";
        }
        return new Response(
          JSON.stringify({
            choices: [
              {
                message: { content },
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
    metrics: createPipelineMetrics("v13"),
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

test("v13 answers a simple question in one direct turn", async () => {
  const calls = installFetch({
    model: [{ text: "A monad sequences computations while carrying context." }],
  });
  const { ctx, events } = makeContext();

  const result = await runV13Pipeline(chatInput("What is a monad?"), ctx);

  assert.equal(result.completed, true);
  const plan = events.find((event) => event.type === "plan");
  if (plan?.type !== "plan") throw new Error("plan missing");
  assert.equal(plan.pipeline, "v13");
  assert.equal(plan.lane, "direct");
  assert.match(contentOf(events), /monad/);
  assert.equal(events.some((event) => event.type === "commentary_delta"), false);
  assert.equal(events.some((event) => event.type === "search_started"), false);
  assert.equal(events.some((event) => event.type === "reasoning"), false);
  assert.equal(calls.streamBodies.length, 1);
  assert.equal(calls.decisionBodies.length, 0);
  const tools = calls.streamBodies[0]?.tools;
  assert.equal(tools, undefined);
});

test("v13 streams commentary, searches, and promotes the final answer", async () => {
  const calls = installFetch({
    model: [
      {
        text: "I’ll check the latest releases.",
        toolCalls: [{ name: "web_search", arguments: { query: "latest OpenAI models" } }],
      },
      {
        text: "OpenAI’s newest models are available in the official release notes [1].",
      },
    ],
  });
  const { ctx, events } = makeContext();

  const result = await runV13Pipeline(
    chatInput("What are the latest OpenAI models?"),
    ctx,
  );

  assert.equal(result.completed, true);
  const plan = events.find((event) => event.type === "plan");
  if (plan?.type !== "plan") throw new Error("plan missing");
  assert.equal(plan.lane, "work");
  assert.equal(events.some((event) => event.type === "reasoning"), false);
  assert.equal(calls.decisionBodies.length, 0);

  const commentary = events
    .filter((event) => event.type === "commentary_delta")
    .map((event) => (event.type === "commentary_delta" ? event.delta : ""))
    .join("");
  assert.match(commentary, /latest releases/);

  assert.equal(events.filter((event) => event.type === "search_started").length, 1);
  assert.equal(calls.searches.length, 1);
  assert.match(calls.searches[0] ?? "", /latest OpenAI models/);

  const promote = events.find((event) => event.type === "promote_commentary");
  if (promote?.type !== "promote_commentary") throw new Error("promote missing");
  assert.match(promote.text, /official release notes/);
  assert.equal(events.some((event) => event.type === "answer_reset"), false);
  assert.equal(events.some((event) => event.type === "replace"), false);

  const firstTools = calls.streamBodies[0]?.tools;
  assert.ok(Array.isArray(firstTools) && firstTools.length > 0);
  const names = (firstTools as { function?: { name?: string } }[]).map(
    (tool) => tool.function?.name,
  );
  assert.ok(names.includes("web_search"));
});

test("v13 exposes the sandbox to the work loop and describes it in the prompt", async () => {
  setEnv("DAYTONA_API_KEY", "test-key");
  const calls = installFetch({
    model: [{ text: "The sandbox is connected and ready." }],
  });
  const { ctx, events } = makeContext();

  const result = await runV13Pipeline(
    chatInput("Use the sandbox to run a command that prints the date."),
    ctx,
  );

  assert.equal(result.completed, true);
  const firstTools = calls.streamBodies[0]?.tools;
  const names = (firstTools as { function?: { name?: string } }[] | undefined)?.map(
    (tool) => tool.function?.name,
  );
  assert.ok(names?.includes("sandbox_exec"));
  assert.ok(names?.includes("sandbox_download_file"));
  const system =
    ((calls.streamBodies[0]?.messages as Record<string, unknown>[] | undefined)?.[0]
      ?.content as string | undefined) ?? "";
  assert.match(system, /SANDBOX/);
  assert.equal(events.some((event) => event.type === "search_started"), false);
});

test("v13 routes a build-and-run request into the sandbox lane", async () => {
  setEnv("DAYTONA_API_KEY", "test-key");
  const calls = installFetch({
    model: [{ text: "Built the app and the tests pass." }],
  });
  const { ctx, events } = makeContext();

  const result = await runV13Pipeline(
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

test("v13 keeps sandbox tools for a landing-page build", async () => {
  setEnv("DAYTONA_API_KEY", "test-key");
  const calls = installFetch({
    model: [{ text: "Built the landing page and checked it renders." }],
  });
  const { ctx, events } = makeContext();

  const result = await runV13Pipeline(
    chatInput("Build a landing page for a coffee shop."),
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

test("v13 keeps code work when the preflight under-rates it", async () => {
  setEnv("DAYTONA_API_KEY", "test-key");
  const calls = installFetch({
    model: [{ text: "Built the app and the tests pass." }],
    routeMode: "direct",
    preflight: { needsSearch: false, needsSandbox: false, needsApps: false },
  });
  const { ctx, events } = makeContext();

  const result = await runV13Pipeline(
    {
      ...chatInput("Build a small todo app and run the tests."),
      connectorMcpServers: [
        {
          id: "composio:gmail",
          name: "Composio",
          url: "https://connect.composio.dev/mcp",
          enabled: true,
          createdAt: "2026-11-22T00:00:00.000Z",
          updatedAt: "2026-11-22T00:00:00.000Z",
        },
      ],
    },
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
  assert.equal(names.includes("web_search"), false);
});

test("v13 keeps a short continue after code work in the work lane", async () => {
  const calls = installFetch({
    model: [{ text: "Resumed the project and fixed the failing test." }],
    routeMode: "agentic",
  });
  const { ctx, events } = makeContext();

  const result = await runV13Pipeline(
    {
      messages: [
        { role: "user", content: "Build a small todo app and run the tests." },
        {
          role: "assistant",
          content: "I wrote app.py and ran pytest; one test is failing.",
        },
        { role: "user", content: "continue" },
      ],
      clientKey: "test",
    },
    ctx,
  );

  assert.equal(result.completed, true);
  assert.equal(calls.decisionBodies.length, 1);
  const plan = events.find((event) => event.type === "plan");
  if (plan?.type !== "plan") throw new Error("plan missing");
  assert.equal(plan.lane, "work");
});

test("v13 pushes a live-facts answer through search before accepting it", async () => {
  const calls = installFetch({
    model: [
      { text: "OpenAI released a new model today." },
      {
        text: "I’ll verify that against the official release notes.",
        toolCalls: [{ name: "web_search", arguments: { query: "OpenAI latest release" } }],
      },
      { text: "The official release notes list the current model [1]." },
    ],
  });
  const { ctx, events } = makeContext();

  const result = await runV13Pipeline(
    chatInput("What did OpenAI release today?"),
    ctx,
  );

  assert.equal(result.completed, true);
  assert.equal(calls.streamBodies.length, 3);
  const nudge = calls.streamBodies[1]?.messages as Record<string, unknown>[] | undefined;
  assert.ok(
    nudge?.some(
      (message) =>
        typeof message.content === "string" &&
        /needs current or externally verifiable facts/i.test(message.content),
    ),
  );
  assert.equal(events.filter((event) => event.type === "search_started").length, 1);
  const promote = events.find((event) => event.type === "promote_commentary");
  if (promote?.type !== "promote_commentary") throw new Error("promote missing");
  assert.match(promote.text, /official release notes/);
});

test("v13 asks the decision model only for an ambiguous comparison", async () => {
  const calls = installFetch({
    model: [{ text: "For a small design team, choose the tool with the simpler workflow." }],
  });
  const { ctx, events } = makeContext();

  const result = await runV13Pipeline(
    chatInput("Compare two project management tools for a small design team"),
    ctx,
  );

  assert.equal(result.completed, true);
  assert.equal(calls.decisionBodies.length, 1);
  const plan = events.find((event) => event.type === "plan");
  if (plan?.type !== "plan") throw new Error("plan missing");
  assert.equal(plan.source, "d1");
  assert.equal(plan.lane, "direct");
  assert.equal(calls.streamBodies.length, 1);
  assert.equal(calls.streamBodies[0]?.tools, undefined);
});

test("v13 batches tool needs into one preflight decision and gates schemas", async () => {
  const calls = installFetch({
    model: [{ text: "Both tools fit; choose the one with the simpler workflow." }],
    routeMode: "agentic",
    preflight: { needsSearch: false, needsSandbox: false, needsApps: false },
  });
  const { ctx } = makeContext();

  const result = await runV13Pipeline(
    chatInput("Compare two project management tools for a small design team"),
    ctx,
  );

  assert.equal(result.completed, true);
  assert.equal(calls.decisionBodies.length, 1);
  const questions = calls.decisionBodies[0]?.questions as Record<string, unknown>;
  assert.ok("needs_search" in questions);
  assert.ok("needs_sandbox" in questions);
  assert.ok("needs_apps" in questions);
  const names = (
    (calls.streamBodies[0]?.tools as { function?: { name?: string } }[] | undefined) ?? []
  ).map((tool) => tool.function?.name);
  assert.ok(names.includes("calculator"));
  assert.equal(names.includes("web_search"), false);
  assert.equal(names.includes("read_page"), false);
  assert.equal(names.includes("sandbox_exec"), false);
});

test("v13 upgrades to work when the preflight needs live search", async () => {
  const calls = installFetch({
    model: [{ text: "Wide-fit hikers favor a roomy toe box; trail runners are lighter." }],
    routeMode: "direct",
    preflight: { needsSearch: true, needsSandbox: false, needsApps: false },
  });
  const { ctx, events } = makeContext();

  const result = await runV13Pipeline(
    chatInput("Which hiking boots are best for wide feet? Are trail runners better?"),
    ctx,
  );

  assert.equal(result.completed, true);
  const plan = events.find((event) => event.type === "plan");
  if (plan?.type !== "plan") throw new Error("plan missing");
  assert.equal(plan.lane, "work");
  const names = (
    (calls.streamBodies[0]?.tools as { function?: { name?: string } }[] | undefined) ?? []
  ).map((tool) => tool.function?.name);
  assert.ok(names.includes("web_search"));
  assert.ok(names.includes("read_page"));
});

test("v13 skips connectors when the preflight says no app is involved", async () => {
  const calls = installFetch({
    model: [{ text: "Try a short, calm name such as Stillpoint." }],
    routeMode: "direct",
    preflight: { needsSearch: false, needsSandbox: false, needsApps: false },
  });
  const { ctx } = makeContext();

  const result = await runV13Pipeline(
    {
      ...chatInput("Suggest a calm name for a focus app"),
      connectorMcpServers: [
        {
          id: "composio:gmail",
          name: "Composio",
          url: "https://connect.composio.dev/mcp",
          enabled: true,
          createdAt: "2026-11-22T00:00:00.000Z",
          updatedAt: "2026-11-22T00:00:00.000Z",
        },
      ],
    },
    ctx,
  );

  assert.equal(result.completed, true);
  assert.equal(calls.decisionBodies.length, 1);
  const questions = calls.decisionBodies[0]?.questions as Record<string, unknown>;
  assert.ok("needs_apps" in questions);
  assert.equal(calls.streamBodies.length, 1);
  assert.equal(calls.streamBodies[0]?.tools, undefined);
});

test("v13 writes with GLM 5.3 Flash on the EU regional endpoint", async () => {
  const calls = installFetch({
    model: [{ text: "A short, clean answer." }],
  });
  const { ctx } = makeContext();

  const result = await runV13Pipeline(chatInput("What is a monad?"), ctx);

  assert.equal(result.completed, true);
  assert.equal(calls.streamBodies.length, 1);
  assert.equal(calls.streamBodies[0]?.model, "zai-glm-5-3-flash");
  assert.equal(
    calls.streamUrls[0],
    "https://api.eu.mistral.ai/openai/v1/chat/completions",
  );
});

test("v13 leaves Honey off by default and can enable it", async () => {
  const calls = installFetch({ model: [{ text: "Short answer." }] });
  const first = await runV13Pipeline(chatInput("What is a monad?"), makeContext().ctx);
  assert.equal(first.completed, true);
  const withoutHoney = String(
    ((calls.streamBodies[0]?.messages as Record<string, unknown>[] | undefined)?.[0]
      ?.content as string | undefined) ?? "",
  );
  assert.doesNotMatch(withoutHoney, /HONEY \(GreenPT\)/);

  process.env.ROCKO_V13_HONEY = "1";
  const honeyCalls = installFetch({ model: [{ text: "Short answer." }] });
  const second = await runV13Pipeline(chatInput("What is a monad?"), makeContext().ctx);
  assert.equal(second.completed, true);
  const withHoney = String(
    ((honeyCalls.streamBodies[0]?.messages as Record<string, unknown>[] | undefined)?.[0]
      ?.content as string | undefined) ?? "",
  );
  assert.match(withHoney, /HONEY \(GreenPT\)/);
  assert.match(withHoney, /fewest words that stay clear/);
});

test("v13 seeds a multi-part work turn with the micro-brief task ledger", async () => {
  setEnv("ROCKO_V13_COMPLETENESS", "0");
  const calls = installFetch({
    model: [{ text: "The launch plan and announcement email are ready." }],
    briefTasks: [
      "Map the launch milestones and owners",
      "Draft the announcement email",
    ],
  });
  const { ctx, events } = makeContext();

  const result = await runV13Pipeline(
    chatInput(
      "Write a launch plan and then draft the announcement email for our new feature.",
    ),
    ctx,
  );

  assert.equal(result.completed, true);
  assert.equal(calls.nonStreamBodies.length, 1);
  assert.equal(calls.streamBodies.length, 1);
  const system =
    ((calls.streamBodies[0]?.messages as Record<string, unknown>[] | undefined)?.[0]
      ?.content as string | undefined) ?? "";
  assert.match(system, /Map the launch milestones and owners/);
  assert.match(system, /Draft the announcement email/);
  const promote = events.find((event) => event.type === "promote_commentary");
  if (promote?.type !== "promote_commentary") throw new Error("promote missing");
  assert.match(promote.text, /announcement email/);
});

test("v13 continues a work answer cut off at the token limit", async () => {
  setEnv("ROCKO_V13_COMPLETENESS", "0");
  const calls = installFetch({
    model: [
      { text: "Part one of the plan.", finishReason: "length" },
      { text: " Part two completes it.", finishReason: "stop" },
    ],
  });
  const { ctx, events } = makeContext();

  const result = await runV13Pipeline(
    chatInput(
      "Write a launch plan and then draft the announcement email for our new feature.",
    ),
    ctx,
  );

  assert.equal(result.completed, true);
  assert.equal(calls.streamBodies.length, 2);
  const continuationMessages = calls.streamBodies[1]?.messages as
    | Record<string, unknown>[]
    | undefined;
  assert.ok(
    continuationMessages?.some(
      (message) =>
        typeof message.content === "string" &&
        /Continue exactly where the reply above stops/.test(message.content),
    ),
  );
  const promote = events.find((event) => event.type === "promote_commentary");
  if (promote?.type !== "promote_commentary") throw new Error("promote missing");
  assert.match(promote.text, /Part one of the plan\. Part two completes it\./);
});

test("v13 repairs an incomplete multi-part answer", async () => {
  const calls = installFetch({
    model: [{ text: "Postgres is the stronger choice." }],
    completeReplies: [
      "Postgres and MySQL both work. Postgres is stronger for analytics, while MySQL is simpler for small transactional workloads.",
    ],
    completenessScores: [0.1, 0.9],
  });
  const { ctx, events } = makeContext();

  const result = await runV13Pipeline(
    chatInput(
      "Compare Postgres and MySQL, then recommend one for a small analytics team with a limited budget.",
    ),
    ctx,
  );

  assert.equal(result.completed, true);
  assert.ok(
    calls.decisionBodies.filter((body) => {
      const questions = (body.questions ?? {}) as Record<string, unknown>;
      return "complete" in questions;
    }).length >= 2,
  );
  assert.ok(calls.nonStreamBodies.length >= 2);
  const promote = events.find((event) => event.type === "promote_commentary");
  if (promote?.type !== "promote_commentary") throw new Error("promote missing");
  assert.match(promote.text, /MySQL is simpler/);
});

test("v13 rejects a promise as the final answer", async () => {
  setEnv("ROCKO_V13_COMPLETENESS", "0");
  const calls = installFetch({
    model: [
      { text: "I’ll now write the launch plan and the announcement email." },
      {
        text: "Launch plan: pick the date, brief the team, publish the page. Announcement email: announce the date and the link.",
      },
    ],
  });
  const { ctx, events } = makeContext();

  const result = await runV13Pipeline(
    chatInput(
      "Write a launch plan and then draft the announcement email for our new feature.",
    ),
    ctx,
  );

  assert.equal(result.completed, true);
  assert.equal(calls.streamBodies.length, 2);
  const secondMessages = calls.streamBodies[1]?.messages as
    | Record<string, unknown>[]
    | undefined;
  assert.ok(
    secondMessages?.some(
      (message) =>
        typeof message.content === "string" &&
        /not the finished answer/.test(message.content),
    ),
  );
  const promote = events.find((event) => event.type === "promote_commentary");
  if (promote?.type !== "promote_commentary") throw new Error("promote missing");
  assert.doesNotMatch(promote.text, /^I’ll now write/);
  assert.match(promote.text, /Announcement email/);
});

test("v13 skips an identical repeated tool round", async () => {
  setEnv("ROCKO_V13_COMPLETENESS", "0");
  const calls = installFetch({
    model: [
      {
        text: "I’ll check the latest Mars mission news.",
        toolCalls: [{ name: "web_search", arguments: { query: "Mars mission news" } }],
      },
      {
        text: "I’ll check the same thing again.",
        toolCalls: [{ name: "web_search", arguments: { query: "Mars mission news" } }],
      },
      { text: "The mission launched successfully [1]." },
    ],
  });
  const { ctx, events } = makeContext();

  const result = await runV13Pipeline(
    chatInput("Search the latest Mars mission news and then summarise it."),
    ctx,
  );

  assert.equal(result.completed, true);
  assert.equal(calls.searches.length, 1);
  assert.equal(calls.streamBodies.length, 3);
  const promote = events.find((event) => event.type === "promote_commentary");
  if (promote?.type !== "promote_commentary") throw new Error("promote missing");
  assert.match(promote.text, /launched successfully/);
});

test("v13 cost estimate prices GLM 5.3 Flash and Mistral Small 4 per model", () => {
  const glm = makeContext();
  addUsage(
    glm.ctx,
    { prompt_tokens: 1_000_000, completion_tokens: 1_000_000 },
    "zai-glm-5-3-flash",
  );
  assert.ok(Math.abs(glm.ctx.metrics.costUsd - 0.715) < 1e-9);

  const mistral = makeContext();
  addUsage(
    mistral.ctx,
    { prompt_tokens: 1_000_000, completion_tokens: 1_000_000 },
    "mistral-small-2603",
  );
  assert.ok(Math.abs(mistral.ctx.metrics.costUsd - 0.825) < 1e-9);

  const fallback = makeContext();
  addUsage(
    fallback.ctx,
    { prompt_tokens: 1_000_000, completion_tokens: 1_000_000 },
    "lfm2.5-24b-a2b",
  );
  assert.ok(Math.abs(fallback.ctx.metrics.costUsd - 0.825) < 1e-9);
});

test("usage is broken down by harness stage", () => {
  const run = makeContext();
  addUsage(
    run.ctx,
    { prompt_tokens: 100, completion_tokens: 50 },
    "zai-glm-5-3-flash",
    "executor",
  );
  addUsage(
    run.ctx,
    { prompt_tokens: 20, completion_tokens: 10, cost_usd: 0.01 },
    undefined,
    "decisions",
  );
  const stages = run.ctx.metrics.usageByStage;
  assert.equal(stages?.executor?.promptTokens, 100);
  assert.equal(stages?.executor?.completionTokens, 50);
  assert.equal(stages?.executor?.calls, 1);
  assert.equal(stages?.decisions?.promptTokens, 20);
  assert.equal(stages?.decisions?.costUsd, 0.01);
  const executorCost = (100 / 1_000_000) * 0.165 + (50 / 1_000_000) * 0.55;
  assert.ok(Math.abs(run.ctx.metrics.costUsd - (executorCost + 0.01)) < 1e-9);
});
