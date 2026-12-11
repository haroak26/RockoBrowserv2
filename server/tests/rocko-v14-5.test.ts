import assert from "node:assert/strict";
import test, { after, afterEach, beforeEach } from "node:test";
import {
  createPipelineMetrics,
  type ChatTurnInput,
  type PipelineContext,
} from "../lib/rocko/shared/types";
import type { PipelineWireEvent } from "../lib/rocko/shared/events";
import { getChatPipeline, selectedPipelineId } from "../lib/rocko";
import { runV14_5Pipeline } from "../lib/rocko/v14_5/kernel";
import { runSlidesWorkflow, isSlideRequest } from "../lib/rocko/v14_5/slides";
import type { ToolRegistry, ToolSpec } from "../lib/rocko/v11/engine/types";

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
  clearEnv("ROCKO_V14_5_DECISIONS");
  clearEnv("ROCKO_V14_5_PREFLIGHT");
  clearEnv("ROCKO_V14_5_MODEL");
  clearEnv("ROCKO_V14_5_FALLBACK_MODEL");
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
    ...options.preflight,
  };
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    const body = init?.body && typeof init.body === "string" ? (JSON.parse(init.body) as Record<string, unknown>) : {};
    if (url.includes("/decisions/v1/systemone")) {
      calls.decisionBodies.push(body);
      const questions = (body.questions ?? {}) as Record<string, unknown>;
      calls.order.push("decision");
      if ("complete" in questions) {
        return new Response(JSON.stringify({ answers: { complete: { type: "noul", noul: 0.95 } } }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      return new Response(
        JSON.stringify({
          answers: {
            useful: { type: "noul", noul: preflight.useful ? 0.9 : 0.1 },
            mode: { type: "choice", choice: preflight.mode },
            depth: { type: "choice", choice: preflight.depth },
            needs_search: { type: "noul", noul: preflight.needsSearch ? 0.9 : 0.1 },
            needs_sandbox: { type: "noul", noul: preflight.needsSandbox ? 0.9 : 0.1 },
            needs_apps: { type: "noul", noul: preflight.needsApps ? 0.9 : 0.1 },
          },
          usage: { input_tokens: 20, output_tokens: 0 },
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    }
    if (url.includes("/v1/search")) {
      const payload = JSON.parse(String(init?.body ?? "{}")) as { queries?: string[]; search_queries?: string[] };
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
            choices: [{ message: { content: completeReplies.shift() ?? "Completed answer." }, finish_reason: "stop" }],
            usage: { prompt_tokens: 20, completion_tokens: 5, total_tokens: 25 },
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      calls.streamBodies.push(body);
      calls.order.push("stream");
      const reply = model.shift() ?? { text: "No scripted reply." };
      return new Response(sseBody(reply), { status: 200, headers: { "content-type": "text/event-stream" } });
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
    metrics: createPipelineMetrics("v14.5"),
  };
  return { ctx, events };
}

function chatInput(content: string): ChatTurnInput {
  return { messages: [{ role: "user", content }], clientKey: "test" };
}

function contentOf(events: PipelineWireEvent[]): string {
  return events.filter((event) => event.type === "content").map((event) => event.delta).join("");
}

test("v14.5 answers a simple question directly without a decision call", async () => {
  const calls = installFetch({ model: [{ text: "A monad sequences computations while carrying context." }] });
  const { ctx, events } = makeContext();
  const result = await runV14_5Pipeline(chatInput("What is a monad?"), ctx);
  assert.equal(result.completed, true);
  const plan = events.find((event) => event.type === "plan");
  if (plan?.type !== "plan") throw new Error("plan missing");
  assert.equal(plan.pipeline, "v14.5");
  assert.equal(plan.lane, "direct");
  assert.equal(calls.decisionBodies.length, 0);
  assert.equal(calls.streamBodies[0]?.model, "mistral-small-2603");
  assert.match(contentOf(events), /monad/);
});

test("v14.5 uses Liquid d1.2 only on an ambiguous comparison", async () => {
  const calls = installFetch({
    preflight: { mode: "direct", depth: "thorough" },
    model: [{ text: "Choose the tool with the simpler workflow." }],
  });
  const { ctx, events } = makeContext();
  const result = await runV14_5Pipeline(
    chatInput("Compare two project management tools for a small design team"),
    ctx,
  );
  assert.equal(result.completed, true);
  assert.equal(calls.decisionBodies.length, 1);
  assert.equal(calls.decisionBodies[0]?.model, "d1.2-ultra");
  const plan = events.find((event) => event.type === "plan");
  if (plan?.type !== "plan") throw new Error("plan missing");
  assert.equal(plan.source, "d1");
  assert.equal(plan.lane, "direct");
});

test("v14.5 streams specific commentary before a silent tool round", async () => {
  const calls = installFetch({
    model: [
      { toolCalls: [{ name: "web_search", arguments: { query: "latest Mars mission news" } }] },
      { text: "The mission launched successfully [1]." },
    ],
  });
  const { ctx, events } = makeContext();
  const result = await runV14_5Pipeline(
    chatInput("Search the latest Mars mission news and summarise it."),
    ctx,
  );
  assert.equal(result.completed, true);
  const commentary = events.find((event) => event.type === "commentary");
  if (commentary?.type !== "commentary") throw new Error("commentary missing");
  assert.match(commentary.text, /latest Mars mission news/);
  const commentaryAt = events.findIndex((event) => event.type === "commentary");
  const toolAt = events.findIndex((event) => event.type === "search_started");
  assert.ok(commentaryAt >= 0 && toolAt > commentaryAt);
  assert.equal(calls.searches.length, 1);
});

test("v14.5 forces evidence before a live-facts answer", async () => {
  const calls = installFetch({
    model: [
      { text: "OpenAI released a new model today." },
      { toolCalls: [{ name: "web_search", arguments: { query: "OpenAI latest release" } }] },
      { text: "The official notes list the current model [1]." },
    ],
  });
  const { ctx, events } = makeContext();
  const result = await runV14_5Pipeline(chatInput("What did OpenAI release today?"), ctx);
  assert.equal(result.completed, true);
  assert.equal(calls.streamBodies.length, 3);
  const judge = calls.streamBodies[1]?.messages as Record<string, unknown>[] | undefined;
  assert.ok(
    judge?.some(
      (message) =>
        typeof message.content === "string" &&
        /needs current or externally verifiable facts/i.test(message.content),
    ),
  );
  const promote = events.find((event) => event.type === "promote_commentary");
  if (promote?.type !== "promote_commentary") throw new Error("promote missing");
  assert.match(promote.text, /official notes/);
  assert.equal(events.some((event) => event.type === "replace"), false);
});

test("v14.5 finishes with one final answer and no late replacement", async () => {
  const calls = installFetch({
    model: [{ text: "Postgres is the stronger choice for a small analytics team." }],
  });
  const { ctx, events } = makeContext();
  const result = await runV14_5Pipeline(
    chatInput("Compare Postgres and MySQL, then recommend one for a small analytics team."),
    ctx,
  );
  assert.equal(result.completed, true);
  assert.equal(calls.streamBodies.length, 1);
  const finals = events.filter(
    (event) => event.type === "promote_commentary" || event.type === "replace",
  );
  assert.equal(finals.length, 1);
  assert.equal(finals[0]?.type, "promote_commentary");
  const promoteAt = events.findIndex((event) => event.type === "promote_commentary");
  const laterContent = events
    .slice(promoteAt + 1)
    .filter((event) => event.type === "replace" || event.type === "content");
  assert.equal(laterContent.length, 0);
});

test("v14.5 recognizes slide requests and uses the generic artifact workflow", async () => {
  assert.equal(isSlideRequest("Turn these launch notes into a 10-slide deck"), true);
  assert.equal(isSlideRequest("Open my Google Slides deck and update it"), false);
});

test("slides workflow imports MagicSlides into Google Slides when connected", async () => {
  const specs: ToolSpec[] = [
    {
      name: "mcp_0_composio_search_tools",
      description: "Search app tools",
      parameters: {},
      category: "mcp",
    },
    {
      name: "mcp_0_composio_multi_execute_tool",
      description: "Execute app tools",
      parameters: {},
      category: "mcp",
    },
    {
      name: "mcp_0_composio_manage_connections",
      description: "Manage connections",
      parameters: {},
      category: "mcp",
    },
  ];
  const tools: ToolRegistry = {
    specs: () => specs,
    async execute(name, args) {
      if (name.includes("composio_search_tools")) {
        return {
          ok: true,
          content:
            'MCP search:\\n{"results":[{"primary_tool_slugs":["MAGICSLIDES_GENERATE_PRESENTATION_WITH_TEMPLATE"]}],"toolkit_connection_statuses":[{"toolkit":"magicslides","has_active_connection":true},{"toolkit":"googleslides","has_active_connection":true},{"toolkit":"googledrive","has_active_connection":true}],"tool_schemas":{}}',
        };
      }
      if (name.includes("composio_multi_execute_tool")) {
        const tool = ((args.tools as { tool_slug?: string }[] | undefined) ?? [])[0];
        if (tool?.tool_slug === "MAGICSLIDES_LIST_TEMPLATES") {
          return { ok: true, content: JSON.stringify({ data: { templates: [{ template_key: "tpl_1" }] } }) };
        }
        if (tool?.tool_slug === "MAGICSLIDES_GENERATE_PRESENTATION_WITH_TEMPLATE") {
          return {
            ok: true,
            content: JSON.stringify({
              data: {
                preview: "https://www.magicslides.app/preview/abc",
                pptx: "https://cdn.example.com/deck.pptx",
              },
            }),
          };
        }
        if (tool?.tool_slug === "GOOGLEDRIVE_UPLOAD_FROM_URL") {
          return {
            ok: true,
            content: JSON.stringify({
              data: { id: "deck123456789", webViewLink: "https://docs.google.com/presentation/d/deck123456789/edit" },
            }),
          };
        }
      }
      return { ok: true, content: "{}" };
    },
  };
  const { ctx, events } = makeContext();
  const result = await runSlidesWorkflow({
    latest: "Turn these launch notes into a 5-slide deck for the sales team",
    tools,
    specs,
    toolContext: {
      signal: ctx.signal,
      objective: "deck",
      emit: () => {},
      nextId: () => "id",
      sources: [],
      pages: [],
      log: () => {},
    },
    ctx,
    hasConnectors: true,
  });
  assert.equal(result.handled, true);
  assert.equal(result.artifact?.status, "ready");
  assert.match(result.artifact?.nativeUrl ?? "", /docs\.google\.com\/presentation/);
  const artifacts = events.filter((event) => event.type === "artifact");
  assert.ok(artifacts.length >= 3);
  const commentary = events.find((event) => event.type === "commentary");
  assert.ok(commentary?.type === "commentary");
});

test("slides workflow asks for MagicSlides when it is not connected", async () => {
  const specs: ToolSpec[] = [
    { name: "mcp_0_composio_search_tools", description: "Search app tools", parameters: {}, category: "mcp" },
    { name: "mcp_0_composio_multi_execute_tool", description: "Execute app tools", parameters: {}, category: "mcp" },
    { name: "mcp_0_composio_manage_connections", description: "Manage connections", parameters: {}, category: "mcp" },
  ];
  const tools: ToolRegistry = {
    specs: () => specs,
    async execute(name) {
      if (name.includes("composio_search_tools")) {
        return {
          ok: true,
          content:
            'MCP search:\\n{"toolkit_connection_statuses":[{"toolkit":"magicslides","has_active_connection":false}],"tool_schemas":{}}',
        };
      }
      if (name.includes("composio_manage_connections")) {
        return { ok: true, content: JSON.stringify({ data: { redirect_url: "https://connect.example.com/magic" } }) };
      }
      return { ok: true, content: "{}" };
    },
  };
  const { ctx, events } = makeContext();
  const result = await runSlidesWorkflow({
    latest: "Make a 5-slide deck about our launch",
    tools,
    specs,
    toolContext: {
      signal: ctx.signal,
      objective: "deck",
      emit: () => {},
      nextId: () => "id",
      sources: [],
      pages: [],
      log: () => {},
    },
    ctx,
    hasConnectors: true,
  });
  assert.equal(result.handled, true);
  assert.equal(result.setup?.toolkit, "magicslides");
  assert.equal(result.artifact?.status, "failed");
  assert.ok(events.some((event) => event.type === "connector_setup"));
});

test("RockBot is the default pipeline and v14.5 stays selectable", () => {
  const previous = process.env.ROCKO_PIPELINE;
  delete process.env.ROCKO_PIPELINE;
  assert.equal(selectedPipelineId(), "rockbot");
  assert.equal(getChatPipeline("v16").id, "v16");
  assert.equal(getChatPipeline("v15").id, "v15");
  assert.equal(getChatPipeline("v14.5").id, "v14.5");
  process.env.ROCKO_PIPELINE = "v14";
  assert.equal(selectedPipelineId(), "v14");
  assert.equal(getChatPipeline("v14").id, "v14");
  if (previous === undefined) delete process.env.ROCKO_PIPELINE;
  else process.env.ROCKO_PIPELINE = previous;
});
