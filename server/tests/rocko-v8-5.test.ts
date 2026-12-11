import assert from "node:assert/strict";
import test from "node:test";
import { runV85Pipeline } from "../lib/rocko/v8_5/kernel";
import {
  createPipelineMetrics,
  type ChatAttachment,
  type PipelineContext,
} from "../lib/rocko/shared/types";
import type { PipelineWireEvent } from "../lib/rocko/shared/events";

process.env.LIQUID_API_KEY = "test-key";
process.env.LIQUID_BASE_URL = "https://api.liquid.ai";
process.env.MISTRAL_API_KEY = "test-mistral-key";
process.env.PARALLEL_API_KEY = "test-parallel";
process.env.ROCKO_DECISION_MODEL = "d1.2-ultra";
process.env.ROCKO_DECISION_MODEL_FALLBACK = "d1.2";
process.env.ROCKO_V8_5_PAGE_FETCHES = "0";
process.env.ROCKO_V8_5_PLAN_TIMEOUT_MS = "2000";
delete process.env.ROCKO_MCP_SERVERS;

const originalFetch = globalThis.fetch;

function jsonResponse(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { "content-type": "application/json" },
  });
}

interface MockChat {
  content: string;
  toolCalls?: { id: string; name: string; arguments: string }[];
  finish?: string;
  reasoning?: string;
}

function sseResponse(completion: MockChat): Response {
  const hasTools = Boolean(completion.toolCalls && completion.toolCalls.length > 0);
  const events = [];
  if (completion.reasoning) {
    events.push({
      choices: [
        { delta: { reasoning: completion.reasoning, content: "" }, finish_reason: null },
      ],
    });
  }
  if (hasTools) {
    events.push({
      choices: [
        {
          delta: {
            tool_calls: (completion.toolCalls ?? []).map((call, index) => ({
              index,
              id: call.id,
              function: { name: call.name, arguments: call.arguments },
            })),
          },
          finish_reason: completion.finish ?? "tool_calls",
        },
      ],
    });
  } else {
    events.push({
      choices: [
        { delta: { content: completion.content }, finish_reason: completion.finish ?? "stop" },
      ],
    });
  }
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      const encoder = new TextEncoder();
      for (const event of events) {
        controller.enqueue(
          encoder.encode(
            `data: ${JSON.stringify({
              ...event,
              usage: { prompt_tokens: 300, completion_tokens: 100, total_tokens: 400 },
            })}\n\n`,
          ),
        );
      }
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
  decisionBodies: Record<string, unknown>[];
  chatBodies: Record<string, unknown>[];
  chatUrls: string[];
  chatAuth: (string | null)[];
}

interface MockOptions {
  decision?: Record<string, unknown>;
  decisionDown?: boolean;
  search?: boolean;
  chat?: (index: number) => MockChat;
}

function installFetch(options: MockOptions = {}): Calls {
  const calls: Calls = {
    decisions: 0,
    chats: 0,
    searches: 0,
    decisionBodies: [],
    chatBodies: [],
    chatUrls: [],
    chatAuth: [],
  };
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.includes("/decisions/")) {
      calls.decisions += 1;
      if (options.decisionDown) return new Response("down", { status: 500 });
      const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
      calls.decisionBodies.push(body);
      return jsonResponse({
        answers: {
          useful: { type: "noul", noul: 0.93 },
          ...(options.decision ?? {}),
        },
        usage: { input_tokens: 100, output_tokens: 0 },
      });
    }
    if (url.includes("/v1/search")) {
      calls.searches += 1;
      if (!options.search) return new Response("not found", { status: 404 });
      return jsonResponse({
        results: [
          {
            url: "https://example.com/profile",
            title: "Profile and key facts",
            excerpts: [
              "LVMH is a global luxury group with dozens of brands.",
              "The group shapes pricing and retail across the luxury sector.",
            ],
            publish_date: "2026-11-16",
          },
        ],
      });
    }
    if (url.includes("/chat/completions")) {
      const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
      calls.chatBodies.push(body);
      calls.chatUrls.push(url);
      calls.chatAuth.push(new Headers(init?.headers).get("authorization"));
      const completion =
        options.chat?.(calls.chats) ??
        {
          content:
            "A waitlist is a queue of people who want access before a product is fully open. Teams use one to measure demand and collect emails before launch.",
        };
      calls.chats += 1;
      return sseResponse(completion);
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
      metrics: createPipelineMetrics("v8.5"),
    },
  };
}

function input(
  messages: { role: "user" | "assistant"; content: string }[],
  attachments?: ChatAttachment[],
) {
  return {
    messages,
    clientKey: "test",
    ...(attachments && attachments.length > 0 ? { attachments } : {}),
  };
}

function contentOf(events: PipelineWireEvent[]): string {
  let text = "";
  for (const event of events) {
    if (event.type === "content") text += event.delta;
    if (event.type === "replace") text = event.text;
  }
  return text;
}

function writerBody(calls: Calls, index = 0): Record<string, unknown> | undefined {
  return calls.chatBodies[index];
}

function writerMessages(body: Record<string, unknown> | undefined): {
  role?: string;
  content?: unknown;
  tool_calls?: unknown;
  tool_call_id?: string;
}[] {
  return ((body?.messages ?? []) as {
    role?: string;
    content?: unknown;
    tool_calls?: unknown;
    tool_call_id?: string;
  }[]);
}

function imageAttachment(url = "https://askrocko.com/a/chart.png"): ChatAttachment {
  return {
    id: "att-1",
    name: "chart.png",
    type: "image/png",
    size: 10_000,
    kind: "image",
    url,
  };
}

test.after(() => {
  globalThis.fetch = originalFetch;
});

test("v8.5 answers a simple question on the fast path with one writer call", async () => {
  const calls = installFetch();
  const { ctx, events } = captureContext();
  const result = await runV85Pipeline(
    input([{ role: "user", content: "What is a waitlist?" }]),
    ctx,
  );

  assert.equal(result.completed, true);
  assert.equal(calls.decisions, 0);
  assert.equal(calls.searches, 0);
  assert.equal(calls.chats, 1);
  const plan = events.find((event) => event.type === "plan");
  assert.ok(plan && plan.type === "plan");
  assert.equal(plan.pipeline, "v8.5");
  assert.equal(plan.route, "direct");
  assert.equal(plan.source, "fallback");
  assert.equal(plan.skillId, "chat");
  assert.equal(plan.shapeId, "reply");
  assert.equal(plan.renderer, "markdown");
  assert.match(contentOf(events), /waitlist/);
});

test("v8.5 writes with Mistral Small 4 on the EU endpoint with tools and effort none", async () => {
  const calls = installFetch();
  const { ctx } = captureContext();
  const result = await runV85Pipeline(
    input([{ role: "user", content: "What is a waitlist?" }]),
    ctx,
  );

  assert.equal(result.completed, true);
  const body = writerBody(calls);
  assert.ok(body);
  assert.equal(body.model, "mistral-small-2603");
  assert.equal(
    calls.chatUrls[0],
    "https://api.eu.mistral.ai/openai/v1/chat/completions",
  );
  assert.equal(calls.chatAuth[0], "Bearer test-mistral-key");
  assert.equal(body.repetition_penalty, undefined);
  assert.equal(body.chat_template_kwargs, undefined);
  assert.equal(body.reasoning_effort, "none");
  assert.ok(Array.isArray(body.tools));
  assert.equal(
    (body.tools as { function: { name: string } }[]).map((tool) => tool.function.name).join(","),
    "web_search,read_page",
  );
  assert.equal(body.tool_choice, "auto");
});

test("v8.5 routes itself: the writer calls web_search, then answers with [1]", async () => {
  const calls = installFetch({
    search: true,
    chat: (index) =>
      index === 0
        ? {
            content: "",
            toolCalls: [
              {
                id: "call_1",
                name: "web_search",
                arguments: JSON.stringify({ query: "LVMH profits" }),
              },
            ],
          }
        : {
            content:
              "LVMH's profits are holding up across its luxury brands [1] — pricing power keeps the group ahead.",
          },
  });
  const { ctx, events } = captureContext();
  const result = await runV85Pipeline(
    input([{ role: "user", content: "What's the latest news about LVMH profits?" }]),
    ctx,
  );

  assert.equal(result.completed, true);
  assert.equal(calls.searches, 1);
  assert.equal(calls.chats, 2);
  const plan = events.find((event) => event.type === "plan");
  assert.ok(plan && plan.type === "plan");
  assert.equal(plan.route, "web");

  const secondBody = writerBody(calls, 1);
  assert.ok(secondBody);
  const messages = writerMessages(secondBody);
  const assistantToolMessage = messages.find(
    (message) => message.role === "assistant" && message.tool_calls,
  );
  assert.ok(assistantToolMessage, "the assistant tool_calls message is appended");
  const toolMessage = messages.find((message) => message.role === "tool");
  assert.ok(toolMessage);
  assert.equal(toolMessage.tool_call_id, "call_1");
  assert.match(String(toolMessage.content), /\[1\] Profile and key facts/);

  const sources = events.find((event) => event.type === "search_results");
  assert.ok(sources && sources.type === "search_results");
  assert.equal(sources.sources.length, 1);
  const text = contentOf(events);
  assert.match(text, /\[1\]/);
  assert.match(text, /LVMH/);
  const verification = events.find((event) => event.type === "verification");
  assert.ok(verification && verification.type === "verification");
  const citations = verification.checks.find((check) => check.id === "citations_in_range");
  assert.equal(citations?.status, "pass");
  const done = events.find((event) => event.type === "done");
  assert.ok(done && done.type === "done");
  assert.equal(done.turns, 2);
});

test("v8.5 ships natural style: em dashes, openers and friendly closers survive", async () => {
  const calls = installFetch({
    chat: () => ({
      content:
        "Sure — a waitlist is a queue of people who want access before a product is fully open. Teams use one to measure demand and collect emails before launch.\n\nLet me know if you want tips on running one!",
    }),
  });
  const { ctx, events } = captureContext();
  const result = await runV85Pipeline(
    input([{ role: "user", content: "What is a waitlist?" }]),
    ctx,
  );

  assert.equal(result.completed, true);
  assert.equal(calls.chats, 1);
  const text = contentOf(events);
  assert.match(text, /Sure —/);
  assert.match(text, /Let me know if you want tips/);
  assert.doesNotMatch(text, /Sure,/);
});

test("v8.5 strips true artifacts but never touches style", async () => {
  const calls = installFetch({
    chat: () => ({
      content: [
        "LVMH 【note】 keeps its pricing power — even in a slowdown.",
        "",
        "Sources:",
        "https://example.com/lvmh",
      ].join("\n"),
    }),
  });
  const { ctx, events } = captureContext();
  await runV85Pipeline(input([{ role: "user", content: "What is a waitlist?" }]), ctx);

  assert.equal(calls.chats, 1);
  const text = contentOf(events);
  assert.doesNotMatch(text, /【/);
  assert.doesNotMatch(text, /Sources:/);
  assert.doesNotMatch(text, /example\.com/);
  assert.match(text, /pricing power — even/);
});

test("v8.5 keeps writer reasoning in its own field and never emits it", async () => {
  const calls = installFetch({
    chat: () => ({
      reasoning: "The user is asking what a waitlist is. I should define it first.",
      content:
        "A waitlist is a queue of people who want access before a product is fully open. Teams use one to measure demand and collect emails before launch.",
    }),
  });
  const { ctx, events } = captureContext();
  const result = await runV85Pipeline(
    input([{ role: "user", content: "What is a waitlist?" }]),
    ctx,
  );

  assert.equal(result.completed, true);
  assert.equal(calls.chats, 1);
  assert.equal(
    events.filter((event) => event.type === "reasoning").length,
    0,
  );
  const text = contentOf(events);
  assert.doesNotMatch(text, /The user is asking|I should define/i);
  assert.match(text, /^A waitlist is a queue/);
});

test("v8.5 keeps code-block indentation intact during cleanup", async () => {
  const calls = installFetch({
    chat: () => ({
      content: [
        "Here is the setup:",
        "",
        "```python",
        "def greet(name):",
        "    message = f\"Hello, {name}\"",
        "    return message",
        "```",
        "",
        "That is the whole function.",
      ].join("\n"),
    }),
  });
  const { ctx, events } = captureContext();
  await runV85Pipeline(input([{ role: "user", content: "Write a tiny greet function." }]), ctx);

  assert.equal(calls.chats, 1);
  const text = contentOf(events);
  assert.match(text, /    message = f"Hello, \{name\}"/);
});

test("v8.5 carries whole turns, asks d1 one question and keeps follow-ups cheap", async () => {
  const calls = installFetch();
  const { ctx, events } = captureContext();
  const result = await runV85Pipeline(
    input([
      { role: "user", content: "What is a waitlist?" },
      {
        role: "assistant",
        content:
          "A waitlist is a queue of people who want access before a product is fully open. Teams use one to measure demand and collect emails before launch.",
      },
      { role: "user", content: "Why do teams use one?" },
    ]),
    ctx,
  );

  assert.equal(result.completed, true);
  assert.equal(calls.decisions, 1);
  assert.deepEqual(Object.keys(calls.decisionBodies[0]?.questions ?? {}), ["useful"]);
  const state = calls.decisionBodies[0]?.state as Record<string, unknown> | undefined;
  const conversation = state?.conversation as { role?: string; content?: string }[] | undefined;
  assert.ok(conversation && conversation.length >= 2);
  assert.match(String(conversation[1]?.content), /measure demand/);

  const body = writerBody(calls);
  assert.ok(body);
  assert.equal(body.max_tokens, 700);
  const messages = writerMessages(body);
  assert.equal(messages.length, 4);
  assert.equal(messages[1]?.content, "What is a waitlist?");
  assert.equal(messages[2]?.role, "assistant");
  assert.match(String(messages[2]?.content), /measure demand/);
  assert.equal(messages[3]?.content, "Why do teams use one?");
  const system = String(messages[0]?.content ?? "");
  assert.match(system, /ongoing conversation/);
  assert.match(system, /resolve pronouns/i);
  assert.match(system, /placeholder brackets/i);
  assert.equal(calls.searches, 0);
  const plan = events.find((event) => event.type === "plan");
  assert.ok(plan && plan.type === "plan");
  assert.equal(plan.route, "direct");
});

test("v8.5 answers pure noise instantly with no model calls", async () => {
  const calls = installFetch();
  const { ctx, events } = captureContext();
  const result = await runV85Pipeline(input([{ role: "user", content: "asdf" }]), ctx);

  assert.equal(result.completed, true);
  assert.equal(calls.chats, 0);
  assert.equal(calls.decisions, 0);
  const text = contentOf(events);
  assert.match(text, /I'm here and ready/i);
  const done = events.find((event) => event.type === "done");
  assert.ok(done && done.type === "done");
  assert.equal(done.turns, 1);
});

test("v8.5 answers identity questions with the identity reply", async () => {
  const calls = installFetch();
  const { ctx, events } = captureContext();
  const result = await runV85Pipeline(input([{ role: "user", content: "Who are you?" }]), ctx);

  assert.equal(result.completed, true);
  assert.equal(calls.chats, 0);
  assert.equal(calls.decisions, 0);
  const text = contentOf(events);
  assert.match(text, /I'm Rocko/i);
  assert.match(text, /research, planning, analysis, coding/i);
});

test("v8.5 skips the writer when d1 flags a follow-up as noise", async () => {
  const calls = installFetch({
    decision: { useful: { type: "noul", noul: 0.05 } },
  });
  const { ctx, events } = captureContext();
  const result = await runV85Pipeline(
    input([
      { role: "user", content: "What is a waitlist?" },
      { role: "assistant", content: "A waitlist is a queue of people." },
      { role: "user", content: "asdf asdf" },
    ]),
    ctx,
  );

  assert.equal(result.completed, true);
  assert.equal(calls.decisions, 1);
  assert.equal(calls.chats, 0);
  const text = contentOf(events);
  assert.match(text, /I'm here and ready/i);
  const plan = events.find((event) => event.type === "plan");
  assert.ok(plan && plan.type === "plan");
  assert.equal(plan.source, "d1");
});

test("v8.5 spends reasoning effort high only on high-stakes or long asks", async () => {
  const short = installFetch();
  const shortCtx = captureContext();
  await runV85Pipeline(
    input([{ role: "user", content: "Should I keep taking my medication after symptoms fade?" }]),
    shortCtx.ctx,
  );
  assert.equal(
    (writerBody(short) as Record<string, unknown>).reasoning_effort,
    "high",
    "high-stakes topics think first",
  );

  const longMessage = [
    "I run a four-person design studio and I am planning our first two-day offsite for early December.",
    "We want to review the year honestly, set three concrete goals for next year, and improve how we give each other feedback week to week.",
    "Half the team is remote and flies in the night before, two people are introverts who genuinely dislike icebreakers, and our budget is modest so we are staying at the studio.",
    "Draft a schedule for the two days with realistic timings, suggest how to run the feedback session so everyone actually participates instead of nodding along,",
    "and tell me what to prepare in the three weeks before we meet so the offsite is not a waste of money and flights.",
    "Also mention one common offsite mistake small teams like ours should avoid, and suggest a simple way to measure a month later whether the offsite actually worked.",
    "Finally, recommend one book or resource on facilitation that a first-time facilitator like me can read beforehand.",
  ].join(" ");
  const long = installFetch();
  const longCtx = captureContext();
  await runV85Pipeline(input([{ role: "user", content: longMessage }]), longCtx.ctx);
  assert.equal(
    (writerBody(long) as Record<string, unknown>).reasoning_effort,
    "high",
    "long multi-part asks think first",
  );
});

test("v8.5 sends image attachments inline to the Mistral writer turn", async () => {
  const calls = installFetch({
    chat: () => ({
      content:
        "The chart shows signups doubling after the pricing change. The crossover lands in March.",
    }),
  });
  const { ctx, events } = captureContext();
  const result = await runV85Pipeline(
    input(
      [{ role: "user", content: "What does this chart show about our signups?" }],
      [imageAttachment()],
    ),
    ctx,
  );

  assert.equal(result.completed, true);
  assert.equal(calls.chats, 1);
  const body = writerBody(calls);
  assert.ok(body);
  const messages = writerMessages(body);
  const lastUser = [...messages].reverse().find((message) => message.role === "user");
  assert.ok(Array.isArray(lastUser?.content), "the current turn carries content parts");
  const parts = (lastUser?.content as { type: string; image_url?: { url: string } }[]);
  assert.equal(parts[0]?.type, "text");
  const imagePart = parts.find((part) => part.type === "image_url");
  assert.ok(imagePart);
  assert.equal(imagePart.image_url?.url, "https://askrocko.com/a/chart.png");
  const plan = events.find((event) => event.type === "plan");
  assert.ok(plan && plan.type === "plan");
  assert.deepEqual(plan.attachmentUrls, ["https://askrocko.com/a/chart.png"]);
});

test("v8.5 continues a reply cut off by the output limit", async () => {
  const calls = installFetch({
    chat: (index) =>
      index === 0
        ? {
            content: "Plan a two-week Japan trip. Day 1: Tokyo. Day 2: Kyoto. Day 11: Tak",
            finish: "length",
          }
        : { content: "ayama. Day 12: Kanazawa. Day 13: Osaka. Day 14: Tokyo." },
  });
  const { ctx, events } = captureContext();
  const result = await runV85Pipeline(
    input([{ role: "user", content: "Plan a two-week trip to Japan for first-time visitors." }]),
    ctx,
  );

  assert.equal(result.completed, true);
  assert.equal(calls.chats, 2);
  const text = contentOf(events);
  assert.match(text, /Takayama/);
  assert.match(text, /Day 14: Tokyo/);
  assert.doesNotMatch(text, /Tak\s+ayama/);
  assert.ok(ctx.metrics.fallbackReasons.includes("continued-truncated-reply"));
  const done = events.find((event) => event.type === "done");
  assert.ok(done && done.type === "done");
  assert.equal(done.turns, 2);
});

test("v8.5 falls back to the Liquid writer with the deterministic evidence path", async (t) => {
  const mistralKey = process.env.MISTRAL_API_KEY;
  delete process.env.MISTRAL_API_KEY;
  t.after(() => {
    process.env.MISTRAL_API_KEY = mistralKey;
  });
  const calls = installFetch({
    search: true,
    chat: () => ({
      content:
        "LVMH's latest results show profits holding across its luxury brands [1], with pricing power doing the heavy lifting.",
    }),
  });
  const { ctx, events } = captureContext();
  const result = await runV85Pipeline(
    input([{ role: "user", content: "What's the latest news about LVMH profits?" }]),
    ctx,
  );

  assert.equal(result.completed, true);
  const body = writerBody(calls);
  assert.ok(body);
  assert.equal(body.model, "lfm2.5-24b-a2b");
  assert.equal(calls.chatUrls[0], "https://api.liquid.ai/openai/v1/chat/completions");
  assert.equal(body.repetition_penalty, 1.04);
  assert.deepEqual(body.chat_template_kwargs, { enable_thinking: false });
  assert.equal(calls.searches, 1);
  assert.equal(calls.chats, 1);
  const system = String(writerMessages(body)[0]?.content ?? "");
  assert.match(system, /Evidence notes gathered for this turn/);
  assert.match(system, /\[1\]/);
  assert.match(contentOf(events), /\[1\]/);
});

test("v8.5 normalizes request typos before writing", async () => {
  const calls = installFetch();
  const { ctx } = captureContext();
  const result = await runV85Pipeline(
    input([
      {
        role: "user",
        content: "Write a short email to my investor Sam about our putch deck and the seed round.",
      },
    ]),
    ctx,
  );

  assert.equal(result.completed, true);
  const body = writerBody(calls);
  assert.ok(body);
  const messages = writerMessages(body);
  const lastUser = [...messages].reverse().find((message) => message.role === "user");
  assert.match(String(lastUser?.content), /pitch deck/i);
  assert.doesNotMatch(String(lastUser?.content), /putch/i);
  const writerSystem = String(messages[0]?.content ?? "");
  assert.match(writerSystem, /putch -> pitch/);
  assert.match(writerSystem, /misspelled/i);
});

test("v8.5 has no imports from older pipelines", async () => {
  const { readFile, readdir } = await import("node:fs/promises");
  const path = await import("node:path");
  const root = path.resolve(process.cwd(), "server/lib/rocko/v8_5");
  const files: string[] = [];
  async function walk(dir: string): Promise<void> {
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) await walk(full);
      else if (entry.name.endsWith(".ts")) files.push(full);
    }
  }
  await walk(root);
  for (const file of files) {
    const text = await readFile(file, "utf8");
    assert.doesNotMatch(
      text,
      /["'][^"']*\/v\d(?:[._-]?\d+)?\//,
      `${path.relative(root, file)} imports an older pipeline`,
    );
  }
});
