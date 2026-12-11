import assert from "node:assert/strict";
import test from "node:test";
import { runV8Pipeline } from "../lib/rocko/v8/kernel";
import {
  createPipelineMetrics,
  type ChatAttachment,
  type PipelineContext,
} from "../lib/rocko/shared/types";
import type { PipelineWireEvent } from "../lib/rocko/shared/events";

process.env.LIQUID_API_KEY = "test-key";
process.env.LIQUID_BASE_URL = "https://api.liquid.ai";
process.env.MISTRAL_API_KEY = "test-mistral-key";
process.env.ROCKO_DECISION_MODEL = "d1.2-ultra";
process.env.ROCKO_DECISION_MODEL_FALLBACK = "d1.2";
process.env.PARALLEL_API_KEY = "test-parallel";
process.env.ROCKO_V8_PAGE_FETCHES = "0";
process.env.ROCKO_V8_PLAN_TIMEOUT_MS = "2000";
delete process.env.ROCKO_MCP_SERVERS;

const originalFetch = globalThis.fetch;

function jsonResponse(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function sseResponse(content: string, finishReason = "stop"): Response {
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      const encoder = new TextEncoder();
      controller.enqueue(
        encoder.encode(
          `data: ${JSON.stringify({
            choices: [{ delta: { content }, finish_reason: finishReason }],
            usage: { prompt_tokens: 300, completion_tokens: 100, total_tokens: 400 },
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
  decisionBodies: Record<string, unknown>[];
  decisionUrls: string[];
  chatBodies: Record<string, unknown>[];
  chatUrls: string[];
  chatAuth: (string | null)[];
}

interface MockOptions {
  decision?: Record<string, unknown>;
  decisionDown?: boolean;
  search?: boolean;
  chat?: (index: number) => string;
  chatFinish?: (index: number) => string;
}

function installFetch(options: MockOptions = {}): Calls {
  const calls: Calls = {
    decisions: 0,
    chats: 0,
    searches: 0,
    decisionBodies: [],
    decisionUrls: [],
    chatBodies: [],
    chatUrls: [],
    chatAuth: [],
  };
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.includes("/decisions/")) {
      calls.decisions += 1;
      calls.decisionUrls.push(url);
      if (options.decisionDown) return new Response("down", { status: 500 });
      const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
      calls.decisionBodies.push(body);
      return jsonResponse({
        answers: {
          route: { type: "choice", choice: "direct", confidence: 0.9 },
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
      const content =
        options.chat?.(calls.chats) ??
        "A waitlist is a queue of people who want access before a product is fully open. Teams use one to measure demand and collect emails before launch.";
      const finish = options.chatFinish?.(calls.chats) ?? "stop";
      calls.chats += 1;
      return sseResponse(content, finish);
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
      metrics: createPipelineMetrics("v8"),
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

function writerBody(calls: Calls): Record<string, unknown> | undefined {
  return calls.chatBodies[0];
}

function writerMessages(body: Record<string, unknown> | undefined): {
  role?: string;
  content?: string;
}[] {
  return ((body?.messages ?? []) as { role?: string; content?: string }[]);
}

test.after(() => {
  globalThis.fetch = originalFetch;
});

test("v8 answers a simple question on the fast path with one writer call", async () => {
  const calls = installFetch();
  const { ctx, events } = captureContext();
  const result = await runV8Pipeline(input([{ role: "user", content: "What is a waitlist?" }]), ctx);

  assert.equal(result.completed, true);
  assert.equal(calls.decisions, 0);
  assert.equal(calls.searches, 0);
  assert.equal(calls.chats, 1);
  const plan = events.find((event) => event.type === "plan");
  assert.ok(plan && plan.type === "plan");
  assert.equal(plan.pipeline, "v8");
  assert.equal(plan.route, "direct");
  assert.equal(plan.source, "fallback");
  assert.equal(plan.skillId, "chat");
  assert.equal(plan.shapeId, "reply");
  assert.equal(plan.renderer, "markdown");
  assert.match(contentOf(events), /waitlist/);
});

test("v8 writes with Mistral Small 4 on the EU endpoint", async () => {
  const calls = installFetch({
    search: true,
    chat: () =>
      "LVMH is a global luxury group with dozens of brands across fashion, jewellery, cosmetics and spirits [1]. Arnault has led the company for decades and remains central to its strategy.",
  });
  const { ctx, events } = captureContext();
  const result = await runV8Pipeline(
    input([{ role: "user", content: "What's the latest news about LVMH profits?" }]),
    ctx,
  );

  assert.equal(result.completed, true);
  assert.equal(calls.searches, 1);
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
  const plan = events.find((event) => event.type === "plan");
  assert.ok(plan && plan.type === "plan");
  assert.equal(plan.route, "web");
  assert.equal(plan.source, "fallback");
  const system = String(writerMessages(body)[0]?.content ?? "");
  assert.match(system, /Evidence notes/);
  assert.match(system, /\[1\]/);
  assert.match(contentOf(events), /\[1\]/);
});

test("v8 routes one d1.2-ultra decision call per ambiguous turn", async () => {
  const calls = installFetch({
    search: true,
    decision: { route: { type: "choice", choice: "web", confidence: 0.92 } },
    chat: () =>
      "A shared decision log with an owner and a date per entry works better than another tool. Keep it in one place, review it weekly and let email reminders carry the habit [1].",
  });
  const { ctx, events } = captureContext();
  const result = await runV8Pipeline(
    input([
      {
        role: "user",
        content:
          "I run a four-person design studio and we keep losing track of the small decisions we make in meetings. I want a lightweight way to capture decisions, owners and follow-ups without adding another heavy tool nobody will open. What approach would you recommend for a team like ours that already lives in email?",
      },
    ]),
    ctx,
  );

  assert.equal(result.completed, true);
  assert.equal(calls.decisions, 1);
  assert.equal(calls.decisionUrls[0], "https://api.liquid.ai/decisions/v1/systemone");
  assert.equal(calls.decisionBodies[0]?.model, "d1.2-ultra");
  const state = calls.decisionBodies[0]?.state as Record<string, unknown> | undefined;
  assert.ok(state);
  assert.equal(state.new_chat, true);
  assert.ok(Array.isArray(state.conversation));
  const plan = events.find((event) => event.type === "plan");
  assert.ok(plan && plan.type === "plan");
  assert.equal(plan.route, "web");
  assert.equal(plan.source, "d1");
  assert.equal(calls.searches, 1);
  assert.equal(calls.chats, 1);
});

test("v8 carries whole turns and keeps short follow-ups cheap", async () => {
  const calls = installFetch();
  const { ctx, events } = captureContext();
  const result = await runV8Pipeline(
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
  const state = calls.decisionBodies[0]?.state as Record<string, unknown> | undefined;
  const conversation = state?.conversation as { role?: string; content?: string }[] | undefined;
  assert.ok(conversation && conversation.length >= 2);
  assert.equal(conversation[0]?.role, "user");
  assert.equal(conversation[1]?.role, "assistant");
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
  const plan = events.find((event) => event.type === "plan");
  assert.ok(plan && plan.type === "plan");
  assert.equal(plan.route, "direct");
  assert.equal(calls.searches, 0);
});

test("v8 suppresses a reasoning opener and streams the clean reply once", async () => {
  const calls = installFetch({
    chat: () =>
      "The user is asking what a waitlist is. We need to answer clearly.\n\nA waitlist is a queue of people who want access before a product is fully open. Teams use one to measure demand, collect emails and reward referrals before launch.",
  });
  const { ctx, events } = captureContext();
  const result = await runV8Pipeline(input([{ role: "user", content: "What is a waitlist?" }]), ctx);

  assert.equal(result.completed, true);
  assert.equal(calls.chats, 1);
  const text = contentOf(events);
  assert.doesNotMatch(text, /The user is asking|We need to answer/i);
  assert.match(text, /^A waitlist is a queue/);
  assert.ok(ctx.metrics.fallbackReasons.includes("reasoning-stripped"));
});

test("v8 never ships a draft that is entirely reasoning", async () => {
  const calls = installFetch({
    chat: () =>
      "Happy to help. The user is asking what a waitlist is. We need to check the request details. I should start with a clear definition of the concept.",
  });
  const { ctx, events } = captureContext();
  const result = await runV8Pipeline(input([{ role: "user", content: "What is a waitlist?" }]), ctx);

  assert.equal(result.completed, true);
  assert.equal(calls.chats, 1);
  const text = contentOf(events);
  assert.doesNotMatch(text, /The user is asking|Happy to help|We need to check/i);
  assert.match(text, /couldn't produce a usable reply/i);
  assert.ok(ctx.metrics.fallbackReasons.includes("reasoning-scrub-empty"));
});

test("v8 continues a reply cut off by the output limit", async () => {
  const calls = installFetch({
    chat: (index) =>
      index === 0
        ? "Plan a two-week Japan trip. Day 1: Tokyo. Day 2: Kyoto. Day 11: Tak"
        : "ayama. Day 12: Kanazawa. Day 13: Osaka. Day 14: Tokyo.",
    chatFinish: (index) => (index === 0 ? "length" : "stop"),
  });
  const { ctx, events } = captureContext();
  const result = await runV8Pipeline(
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
  const secondDraft = events.find(
    (event) => event.type === "activity" && event.id === "draft_2",
  );
  assert.ok(secondDraft && secondDraft.type === "activity");
  assert.equal(secondDraft.turn, 2);
});

test("v8 answers pure noise instantly with no model calls", async () => {
  const calls = installFetch();
  const { ctx, events } = captureContext();
  const result = await runV8Pipeline(input([{ role: "user", content: "asdf" }]), ctx);

  assert.equal(result.completed, true);
  assert.equal(calls.chats, 0);
  assert.equal(calls.decisions, 0);
  const text = contentOf(events);
  assert.match(text, /I'm here and ready/i);
  const done = events.find((event) => event.type === "done");
  assert.ok(done && done.type === "done");
  assert.equal(done.turns, 1);
});

test("v8 answers identity questions with the identity reply", async () => {
  const calls = installFetch();
  const { ctx, events } = captureContext();
  const result = await runV8Pipeline(input([{ role: "user", content: "Who are you?" }]), ctx);

  assert.equal(result.completed, true);
  assert.equal(calls.chats, 0);
  assert.equal(calls.decisions, 0);
  const text = contentOf(events);
  assert.match(text, /I'm Rocko/i);
  assert.match(text, /research, planning, analysis, coding/i);
});

test("v8 skips the writer when the decision model flags a follow-up as noise", async () => {
  const calls = installFetch({
    decision: { useful: { type: "noul", noul: 0.05 } },
  });
  const { ctx, events } = captureContext();
  const result = await runV8Pipeline(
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

test("v8 falls back to the Liquid writer when no Mistral key is set", async (t) => {
  const mistralKey = process.env.MISTRAL_API_KEY;
  delete process.env.MISTRAL_API_KEY;
  t.after(() => {
    process.env.MISTRAL_API_KEY = mistralKey;
  });
  const calls = installFetch();
  const { ctx } = captureContext();
  const result = await runV8Pipeline(input([{ role: "user", content: "What is a waitlist?" }]), ctx);

  assert.equal(result.completed, true);
  const body = writerBody(calls);
  assert.ok(body);
  assert.equal(body.model, "lfm2.5-24b-a2b");
  assert.equal(calls.chatUrls[0], "https://api.liquid.ai/openai/v1/chat/completions");
  assert.equal(body.repetition_penalty, 1.04);
  assert.deepEqual(body.chat_template_kwargs, { enable_thinking: false });
});

test("v8 normalizes request typos before writing", async () => {
  const calls = installFetch();
  const { ctx } = captureContext();
  const result = await runV8Pipeline(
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

test("v8 keeps citations within the source list", async () => {
  const calls = installFetch({
    search: true,
    chat: () =>
      "LVMH is a global luxury group with dozens of brands [1]. The notes say nothing else that matters here.",
  });
  const { ctx, events } = captureContext();
  const result = await runV8Pipeline(
    input([{ role: "user", content: "What's the latest news about LVMH profits?" }]),
    ctx,
  );

  assert.equal(result.completed, true);
  const verification = events.find((event) => event.type === "verification");
  assert.ok(verification && verification.type === "verification");
  assert.notEqual(verification.status, "failed");
  const citations = verification.checks.find((check) => check.id === "citations_in_range");
  assert.equal(citations?.status, "pass");
});

test("v8 has no imports from older pipelines", async () => {
  const { readFile, readdir } = await import("node:fs/promises");
  const path = await import("node:path");
  const root = path.resolve(process.cwd(), "server/lib/rocko/v8");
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
