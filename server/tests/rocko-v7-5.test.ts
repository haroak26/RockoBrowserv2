import assert from "node:assert/strict";
import test from "node:test";
import { runV75Pipeline } from "../lib/rocko/v7_5/kernel";
import { buildWriterPrompt } from "../lib/rocko/v7_5/brief";
import { parseFactFileMarkdown } from "@shared/rocko-v75";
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
process.env.ROCKO_V75_PAGE_FETCHES = "0";
process.env.ROCKO_V75_PLAN_TIMEOUT_MS = "2000";
process.env.ROCKO_V75_BRIEF_TIMEOUT_MS = "2000";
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
  briefs: number;
  searches: number;
  images: number;
  decisionBodies: Record<string, unknown>[];
  chatBodies: Record<string, unknown>[];
  chatUrls: string[];
  chatAuth: (string | null)[];
}

interface MockOptions {
  decision?: Record<string, unknown>;
  decisionDown?: boolean;
  search?: boolean;
  images?: boolean;
  chat?: (index: number) => string;
  chatFinish?: (index: number) => string;
  imageDecision?: string;
  imageResults?: Record<string, unknown>[];
}

function answers(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    skill: { type: "choice", choice: "answer", confidence: 0.94 },
    shape: { type: "choice", choice: "direct", confidence: 0.9 },
    evidence: { type: "choice", choice: "none", confidence: 0.9 },
    points: {
      type: "text",
      text: "Bernard Arnault is a French businessman.\nHe chairs LVMH and built a global luxury group.",
    },
    facts: {
      type: "text",
      text: "Role: Chairman of LVMH [1]\nNationality: French [1]\nSector: Luxury goods [1]\nKnown for: Building a global luxury group [1]\nKey company: LVMH [1]",
    },
    identity: {
      type: "text",
      text: "Bernard Arnault is a French businessman and the chairman of LVMH.",
    },
    ...overrides,
  };
}

function installFetch(options: MockOptions = {}): Calls {
  const calls: Calls = {
    decisions: 0,
    chats: 0,
    briefs: 0,
    searches: 0,
    images: 0,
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
      const questions = body.questions as Record<string, unknown> | undefined;
      if (questions && "image" in questions) {
        return jsonResponse({
          answers: {
            image: {
              type: "choice",
              choice: options.imageDecision ?? "image_1",
              confidence: 0.9,
            },
          },
          usage: { input_tokens: 100, output_tokens: 0 },
        });
      }
      return jsonResponse({
        answers: answers(options.decision),
        usage: { input_tokens: 100, output_tokens: 0 },
      });
    }
    if (url.includes("/v1/images/search")) {
      calls.images += 1;
      if (!options.images) return new Response("not found", { status: 404 });
      return jsonResponse({
        results: options.imageResults ?? [
          {
            url: "https://example.com/bernard",
            title: "Bernard Arnault portrait",
            image_url: "https://example.com/bernard.jpg",
          },
        ],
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
              "Bernard Arnault is a French businessman and the chairman of LVMH.",
              "LVMH is a global luxury group with dozens of brands.",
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
      if (/^(?:lfm3-omni-2b)$/.test(String(body.model))) {
        calls.briefs += 1;
        return jsonResponse({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  points: [
                    "Bernard Arnault is a French businessman.",
                    "He chairs LVMH and built a global luxury group.",
                  ],
                  identity:
                    "Bernard Arnault is a French businessman and the chairman of LVMH.",
                  facts: [
                    { label: "Role", value: "Chairman of LVMH" },
                    { label: "Nationality", value: "French" },
                    { label: "Sector", value: "Luxury goods" },
                    { label: "Known for", value: "Building a global luxury group" },
                    { label: "Key company", value: "LVMH" },
                  ],
                }),
              },
            },
          ],
          usage: { prompt_tokens: 80, completion_tokens: 60, total_tokens: 140 },
        });
      }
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
      metrics: createPipelineMetrics("v7.5"),
    },
  };
}

function input(message: string, attachments?: ChatAttachment[]) {
  return {
    messages: [{ role: "user" as const, content: message }],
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

test.after(() => {
  globalThis.fetch = originalFetch;
});

test("v7.5 fast path skips the planner and writes directly", async () => {
  const calls = installFetch();
  const { ctx, events } = captureContext();
  const result = await runV75Pipeline(input("What is a waitlist?"), ctx);

  assert.equal(result.completed, true);
  assert.equal(calls.decisions, 0);
  assert.equal(calls.chats, 1);
  const plan = events.find((event) => event.type === "plan");
  assert.ok(plan && plan.type === "plan");
  assert.equal(plan.pipeline, "v7.5");
  assert.equal(plan.skillId, "answer");
  assert.equal(plan.shapeId, "direct");
  assert.equal(plan.renderer, "markdown");
  assert.match(contentOf(events), /waitlist/);
});

test("v7.5 writes with Mistral Small 4 on the EU endpoint while decisions stay on Liquid", async () => {
  const calls = installFetch();
  const { ctx } = captureContext();
  const result = await runV75Pipeline(
    input("What is the latest news about Bernard Arnault and LVMH?"),
    ctx,
  );

  assert.equal(result.completed, true);
  assert.ok(calls.decisions >= 1);
  assert.ok(calls.decisionBodies.length >= 1);
  const writerIndex = calls.chatBodies.findIndex(
    (body) => body.model === "mistral-small-2603",
  );
  assert.ok(writerIndex >= 0);
  assert.equal(
    calls.chatUrls[writerIndex],
    "https://api.eu.mistral.ai/openai/v1/chat/completions",
  );
  assert.equal(calls.chatAuth[writerIndex], "Bearer test-mistral-key");
  const writerBody = calls.chatBodies[writerIndex];
  assert.equal(writerBody.model, "mistral-small-2603");
  assert.equal(writerBody.repetition_penalty, undefined);
  assert.equal(writerBody.chat_template_kwargs, undefined);
});

test("v7.5 normalizes request typos before planning and writing", async () => {
  const calls = installFetch();
  const { ctx, events } = captureContext();
  const result = await runV75Pipeline(
    input(
      "Write a short email to my investor Sam about our putch deck and the seed round.",
    ),
    ctx,
  );

  assert.equal(result.completed, true);
  const plan = events.find((event) => event.type === "plan");
  assert.ok(plan && plan.type === "plan");
  const writerBody = calls.chatBodies.find(
    (body) => !/^lfm3-omni-2b$/.test(String(body.model)),
  );
  const messages = (writerBody?.messages ?? []) as {
    role?: string;
    content?: string;
  }[];
  const lastUser = [...messages].reverse().find((message) => message.role === "user");
  assert.match(String(lastUser?.content), /pitch deck/i);
  assert.doesNotMatch(String(lastUser?.content), /putch/i);
  const writerSystem = String(messages[0]?.content ?? "");
  assert.match(writerSystem, /putch -> pitch/);
  assert.match(writerSystem, /misspelled/i);
});

test("v7.5 never ships a draft that is entirely reasoning", async () => {
  const calls = installFetch({
    chat: () =>
      "Happy to help. The user is asking what a waitlist is. We need to check the request details. I should start with a clear definition of the concept.",
  });
  const { ctx, events } = captureContext();
  const result = await runV75Pipeline(input("What is a waitlist?"), ctx);

  assert.equal(result.completed, true);
  assert.equal(calls.chats, 1);
  const text = contentOf(events);
  assert.doesNotMatch(text, /The user is asking|Happy to help|We need to check/i);
  assert.match(text, /couldn't produce a usable answer/i);
  assert.ok(ctx.metrics.fallbackReasons.includes("reasoning-scrub-empty"));
});

test("v7.5 suppresses a reasoning opener and streams the clean answer once", async () => {
  const calls = installFetch({
    chat: () =>
      "The user is asking what a waitlist is. We need to answer clearly.\n\nA waitlist is a queue of people who want access before a product is fully open. Teams use one to measure demand, collect emails and reward referrals before launch.",
  });
  const { ctx, events } = captureContext();
  const result = await runV75Pipeline(input("What is a waitlist?"), ctx);

  assert.equal(result.completed, true);
  assert.equal(calls.chats, 1);
  const text = contentOf(events);
  assert.doesNotMatch(text, /The user is asking|We need to answer/i);
  assert.match(text, /^A waitlist is a queue/);
  assert.ok(ctx.metrics.fallbackReasons.includes("reasoning-stripped"));
});

test("v7.5 strips a trailing compliance note from the answer", async () => {
  const calls = installFetch({
    chat: () =>
      "A waitlist is a queue of people who want access before a product is fully open. Teams use one to measure demand. This answer addresses the user's request in a clear and concise way.",
  });
  const { ctx, events } = captureContext();
  const result = await runV75Pipeline(input("What is a waitlist?"), ctx);

  assert.equal(result.completed, true);
  assert.equal(calls.chats, 1);
  const text = contentOf(events);
  assert.doesNotMatch(text, /This answer addresses/i);
  assert.match(text, /measure demand/);
  assert.ok(ctx.metrics.fallbackReasons.includes("trailing-reasoning-stripped"));
  const replace = events.find((event) => event.type === "replace");
  assert.ok(replace && replace.type === "replace");
});

test("v7.5 repairs a failed comparison with one more writer pass", async () => {
  const calls = installFetch({
    decision: {
      skill: { type: "choice", choice: "compare", confidence: 0.95 },
      shape: { type: "choice", choice: "table", confidence: 0.92 },
      evidence: { type: "choice", choice: "none", confidence: 0.9 },
    },
    chat: (index) =>
      index === 0
        ? "For a small team, Notion is the better pick because shared databases, comments and templates make collaboration simple. Obsidian is faster, offline-first and better for personal notes, but team features need plugins. The main trade-off is speed and offline access against real-time collaboration. I recommend Notion when the team works in the same documents every day."
        : [
            "For a small team I recommend Notion because the shared database views make day-to-day collaboration simple.",
            "",
            "| Criterion | Notion | Obsidian |",
            "| --- | --- | --- |",
            "| Collaboration | Strong, built in | Needs plugins |",
            "| Speed | Good | Excellent |",
            "| Offline | Limited | Strong |",
            "",
            "The trade-off is that Obsidian stays faster and fully offline while Notion keeps the whole team in one place.",
          ].join("\n"),
  });
  const { ctx, events } = captureContext();
  const result = await runV75Pipeline(
    input("Compare Notion vs Obsidian for a small team."),
    ctx,
  );

  assert.equal(result.completed, true);
  assert.equal(calls.chats, 2);
  const text = contentOf(events);
  assert.match(text, /\| Criterion \| Notion \| Obsidian \|/);
  assert.ok(ctx.metrics.fallbackReasons.includes("repaired-failed-checks"));
  const done = events.find((event) => event.type === "done");
  assert.ok(done && done.type === "done");
  assert.equal(done.turns, 2);
  const verification = events.find((event) => event.type === "verification");
  assert.ok(verification && verification.type === "verification");
  assert.notEqual(verification.status, "failed");
  const repairBody = calls.chatBodies[1];
  const repairSystem = String(
    (repairBody?.messages as { content?: string }[] | undefined)?.[0]?.content ?? "",
  );
  assert.match(repairSystem, /failed these required checks/i);
  assert.match(repairSystem, /Comparison table/i);
});

test("v7.5 strips echoed template labels like Lead answer and What to watch", async () => {
  const calls = installFetch({
    chat: () =>
      "**Lead answer:** A waitlist is a queue of people who want access before a product is fully open. Teams use one to measure demand.\n\n**What to watch:** Check the signup page before launch.",
  });
  const { ctx, events } = captureContext();
  const result = await runV75Pipeline(input("What is a waitlist?"), ctx);

  assert.equal(result.completed, true);
  assert.equal(calls.chats, 1);
  const text = contentOf(events);
  assert.doesNotMatch(text, /Lead answer|What to watch/i);
  assert.match(text, /^A waitlist is a queue/);
  assert.match(text, /Check the signup page before launch\./);
});

test("v7.5 drops bullets that repeat the lead or an earlier bullet", async () => {
  const calls = installFetch({
    chat: () =>
      "A waitlist is a queue of people who want access before a product is fully open.\n\n- A waitlist is a queue of people who want access before a product is fully open.\n- Teams use one to measure demand before launch.\n- Teams use it to measure demand before a launch.\n- It gives early supporters a clear place in line.",
  });
  const { ctx, events } = captureContext();
  const result = await runV75Pipeline(input("What is a waitlist?"), ctx);

  assert.equal(result.completed, true);
  assert.equal(calls.chats, 1);
  const text = contentOf(events);
  const repetitions = text.match(/measure demand/g) ?? [];
  assert.equal(repetitions.length, 1);
  assert.match(text, /clear place in line/);
  assert.doesNotMatch(text, /measure demand before a launch/);
});

test("v7.5 answers pure noise instantly with no model calls", async () => {
  const calls = installFetch();
  const { ctx, events } = captureContext();
  const result = await runV75Pipeline(input("asdf"), ctx);

  assert.equal(result.completed, true);
  assert.equal(calls.chats, 0);
  assert.equal(calls.decisions, 0);
  const text = contentOf(events);
  assert.match(text, /I'm here and ready/i);
  const done = events.find((event) => event.type === "done");
  assert.ok(done && done.type === "done");
  assert.equal(done.turns, 1);
});

test("v7.5 answers identity questions with the identity reply", async () => {
  const calls = installFetch();
  const { ctx, events } = captureContext();
  const result = await runV75Pipeline(input("Who are you?"), ctx);

  assert.equal(result.completed, true);
  assert.equal(calls.chats, 0);
  assert.equal(calls.decisions, 0);
  const text = contentOf(events);
  assert.match(text, /I'm Rocko/i);
  assert.match(text, /research, planning, analysis, coding/i);
});

test("v7.5 blocks a prompt the decision model flags as noise", async () => {
  const calls = installFetch({
    decision: {
      skill: { type: "choice", choice: "answer", confidence: 0.7 },
      shape: { type: "choice", choice: "direct", confidence: 0.7 },
      evidence: { type: "choice", choice: "none", confidence: 0.7 },
      useful: { type: "noul", noul: 0.08 },
    },
  });
  const { ctx, events } = captureContext();
  const result = await runV75Pipeline(
    input("What is the Purple Sideways Banana Triangle Quux?"),
    ctx,
  );

  assert.equal(result.completed, true);
  assert.equal(calls.decisions, 1);
  assert.equal(calls.chats, 0);
  const text = contentOf(events);
  assert.match(text, /I'm here and ready/i);
});

test("v7.5 lets a greeting with a real request through", async () => {
  const calls = installFetch({
    chat: () =>
      "A two-week Japan itinerary works best with a rail pass and a Tokyo base. Start in Tokyo for five days, then take the shinkansen to Kyoto and finish in Osaka before flying home. Reserve any Ghibli or teamLab tickets the day they go on sale.",
  });
  const { ctx, events } = captureContext();
  const result = await runV75Pipeline(
    input("Hi! Can you help me plan a two week trip to Japan?"),
    ctx,
  );

  assert.equal(result.completed, true);
  assert.ok(calls.chats >= 1);
  const text = contentOf(events);
  assert.match(text, /Tokyo/);
});

test("v7.5 keeps a table the writer produced mid-answer", async () => {
  const calls = installFetch({
    chat: () =>
      "The three main options break down like this:\n\n| Option | Setup time | Cost |\n| --- | --- | --- |\n| Self-hosted | 2-3 days | Low |\n| Managed cloud | 1 hour | Medium |\n| Serverless | 10 minutes | Variable |\n\nSelf-hosted gives the most control but needs someone on call. Managed cloud is the default for most teams because it removes patching and upgrades. Serverless wins for spiky traffic, and the variable cost is worth watching at high volume. Pick managed cloud unless you have a platform team.",
  });
  const { ctx, events } = captureContext();
  const result = await runV75Pipeline(
    input("What are the main ways to deploy a web app?"),
    ctx,
  );

  assert.equal(result.completed, true);
  assert.equal(calls.chats, 1);
  const text = contentOf(events);
  assert.match(text, /\| Option \| Setup time \| Cost \|/);
  assert.match(text, /Self-hosted gives the most control/);
});

test("v7.5 converts a table only when it dominates the answer", async () => {
  const calls = installFetch({
    chat: () =>
      "| Option | Cost |\n| --- | --- |\n| Self-hosted | Low |\n| Managed | Medium |\n| Serverless | Variable |",
  });
  const { ctx, events } = captureContext();
  const result = await runV75Pipeline(
    input("What are the hosting options? Give me a quick table."),
    ctx,
  );

  assert.equal(result.completed, true);
  const text = contentOf(events);
  assert.doesNotMatch(text, /\| Option \|/);
  assert.match(text, /- \*\*Self-hosted:\*\* Low/);
});

test("v7.5 keeps clean placeholders for unknown names and dates", async () => {
  const calls = installFetch({
    decision: {
      skill: { type: "choice", choice: "write", confidence: 0.94 },
      shape: { type: "choice", choice: "email", confidence: 0.9 },
      evidence: { type: "choice", choice: "none", confidence: 0.9 },
      images: { type: "choice", choice: "no", confidence: 0.9 },
    },
    chat: () =>
      "Subject: Following up on the pitch deck\n\nHi [Name],\n\nThank you for the conversation about the seed round. I have attached the updated pitch deck with the traction figures we discussed. Please replace [Date] with the time that suits you and I will send the full data room after. Best, Harry",
  });
  const { ctx, events } = captureContext();
  const result = await runV75Pipeline(
    input("Write an email to the investor about the seed round."),
    ctx,
  );

  assert.equal(result.completed, true);
  const text = contentOf(events);
  assert.match(text, /Hi \[Name\],/);
  assert.match(text, /replace \[Date\]/);
  assert.doesNotMatch(text, /\[insert|\[tbd/i);
  const plan = events.find((event) => event.type === "plan");
  assert.ok(plan && plan.type === "plan");
  assert.equal(plan.renderer, "writing");
  const verification = events.find((event) => event.type === "verification");
  assert.ok(verification && verification.type === "verification");
  assert.notEqual(verification.status, "failed");
});

test("v7.5 asks the decision model about images and leads the answer with a hero", async () => {
  const calls = installFetch({
    decision: {
      skill: { type: "choice", choice: "answer", confidence: 0.9 },
      shape: { type: "choice", choice: "explain", confidence: 0.9 },
      evidence: { type: "choice", choice: "none", confidence: 0.9 },
      images: { type: "choice", choice: "yes", confidence: 0.88 },
    },
    search: true,
    images: true,
    imageResults: [
      {
        url: "https://example.com/eiffel",
        title: "The Eiffel Tower at sunset",
        image_url: "https://example.com/eiffel.jpg",
      },
    ],
    chat: () =>
      "The Eiffel Tower is a wrought-iron lattice tower in Paris, completed in 1889. Gustave Eiffel's company designed it, and it held the title of the tallest man-made structure for 41 years. It has three visitor levels, with restaurants on the first two and an observation deck at the top. Millions of people visit it every year, which makes routine maintenance a constant job. Its paint alone weighs roughly 60 tonnes, and the tower is repainted on a rolling cycle to protect the iron.",
  });
  const { ctx, events } = captureContext();
  const result = await runV75Pipeline(input("What is the Eiffel Tower?"), ctx);

  assert.equal(result.completed, true);
  assert.ok(calls.images >= 1);
  assert.equal(calls.searches, 1);
  const text = contentOf(events);
  assert.ok(
    text.startsWith("![Eiffel Tower](https://example.com/eiffel.jpg)"),
    text.slice(0, 80),
  );
  assert.match(text, /wrought-iron/);
  const plan = events.find((event) => event.type === "plan");
  assert.ok(plan && plan.type === "plan");
  assert.equal(plan.route, "images");
  const decisionBody = calls.decisionBodies[0];
  const questions = decisionBody?.questions as Record<string, unknown> | undefined;
  assert.ok(questions && "images" in questions);
});

test("v7.5 continues a draft that hits the output limit", async () => {
  const calls = installFetch({
    chat: (index) =>
      index === 0
        ? "Plan a two-week Japan trip. Day 1: Tokyo. Day 2: Kyoto. Day 11: Tak"
        : "ayama. Day 12: Kanazawa. Day 13: Osaka. Day 14: Tokyo.",
    chatFinish: (index) => (index === 0 ? "length" : "stop"),
  });
  const { ctx, events } = captureContext();
  const result = await runV75Pipeline(
    input("Plan a two-week trip to Japan for first-time visitors."),
    ctx,
  );

  assert.equal(result.completed, true);
  assert.equal(calls.chats, 2);
  const text = contentOf(events);
  assert.match(text, /Takayama/);
  assert.match(text, /Day 14: Tokyo/);
  assert.doesNotMatch(text, /Tak\s+ayama/);
  const metrics = ctx.metrics;
  assert.ok(metrics.fallbackReasons.includes("continued-truncated-answer"));
  const done = events.find((event) => event.type === "done");
  assert.ok(done && done.type === "done");
  assert.equal(done.turns, 2);
  const secondDraft = events.find(
    (event) => event.type === "activity" && event.id === "draft_2",
  );
  assert.ok(secondDraft && secondDraft.type === "activity");
  assert.equal(secondDraft.turn, 2);
});

test("v7.5 plans research, gathers evidence and cites sources", async () => {
  const calls = installFetch({
    decision: {
      skill: { type: "choice", choice: "research", confidence: 0.95 },
      shape: { type: "choice", choice: "brief", confidence: 0.92 },
      evidence: { type: "choice", choice: "web", confidence: 0.92 },
    },
    search: true,
    chat: () =>
      "Bernard Arnault is a French businessman and the chairman of LVMH. LVMH is a global luxury group with dozens of brands across fashion, jewellery, cosmetics and spirits [1]. The group's scale matters because it shapes pricing, retail and talent across the luxury sector. Arnault has led the company for decades and remains central to its strategy. He built the group through a series of acquisitions, starting in construction and moving into luxury goods. The current picture is one of a large, diversified business with a long record of brand building. Any figure for revenue, net worth or market value should be checked against the dated source before it is repeated as current. This brief therefore stays with the facts that the supplied notes support and leaves precise financial figures out.",
  });
  const { ctx, events } = captureContext();
  const result = await runV75Pipeline(
    input("What is the latest news about Bernard Arnault and LVMH?"),
    ctx,
  );

  assert.equal(result.completed, true);
  assert.ok(calls.searches >= 1);
  const plan = events.find((event) => event.type === "plan");
  assert.ok(plan && plan.type === "plan");
  assert.equal(plan.skillId, "research");
  assert.equal(plan.route, "web");
  const writerBody = calls.chatBodies.find(
    (body) => !/^lfm3-omni-2b$/.test(String(body.model)),
  );
  const writer = String(
    (writerBody?.messages as { content?: string }[] | undefined)?.[0]?.content ?? "",
  );
  assert.match(writer, /Evidence notes/);
  assert.match(writer, /\[1\]/);
  assert.doesNotMatch(writer, /Other skills|61 skills|task profile/i);
  const verification = events.find((event) => event.type === "verification");
  assert.ok(verification && verification.type === "verification");
  assert.equal(verification.status, "verified");
});

test("v7.5 builds and assembles a fact file dossier", async () => {
  const calls = installFetch({
    decision: {
      skill: { type: "choice", choice: "fact-file", confidence: 0.96 },
      shape: { type: "choice", choice: "snapshot", confidence: 0.9 },
      evidence: { type: "choice", choice: "web_images", confidence: 0.9 },
    },
    search: true,
    images: true,
    chat: () =>
      "# Bernard Arnault\n\nBernard Arnault is a French businessman and the chairman of LVMH.\n\n## Why it matters\n\nHe leads one of the largest luxury groups in the world.\n\n## Background\n\nHe began in construction and later moved into luxury goods.\n\n## Key numbers\n\nThe notes do not include a current net-worth figure.",
  });
  const { ctx, events } = captureContext();
  const result = await runV75Pipeline(
    input("Build a fact file about Bernard Arnault, the LVMH chairman."),
    ctx,
  );

  assert.equal(result.completed, true);
  assert.ok(calls.images >= 1);
  const text = contentOf(events);
  assert.ok(text.startsWith("![Bernard Arnault](https://example.com/bernard.jpg)"));
  assert.match(text, /# Bernard Arnault/);
  assert.match(text, /\| Fact \| Detail \|/);
  assert.match(text, /Last updated: \d{4}-\d{2}-\d{2}/);
  assert.doesNotMatch(text, /Sources|References/);
  const parsed = parseFactFileMarkdown(text);
  assert.ok(parsed);
  assert.equal(parsed.facts.length, 5);
  assert.ok(parsed.sections.length >= 3);
  const plan = events.find((event) => event.type === "plan");
  assert.ok(plan && plan.type === "plan");
  assert.equal(plan.renderer, "dossier");
});

test("v7.5 uses the decision model to pick the hero image", async () => {
  const calls = installFetch({
    decision: {
      skill: { type: "choice", choice: "fact-file", confidence: 0.96 },
      shape: { type: "choice", choice: "snapshot", confidence: 0.9 },
      evidence: { type: "choice", choice: "web_images", confidence: 0.9 },
    },
    search: true,
    images: true,
    imageDecision: "image_2",
    imageResults: [
      {
        url: "https://example.com/logo",
        title: "Company logo",
        image_url: "https://example.com/logo.png",
        width: 2000,
        height: 2000,
      },
      {
        url: "https://example.com/profile",
        title: "Bernard Arnault portrait",
        image_url: "https://example.com/portrait.jpg",
        width: 1200,
        height: 800,
      },
      {
        url: "https://example.com/chart",
        title: "Revenue chart",
        image_url: "https://example.com/chart.png",
      },
    ],
    chat: () =>
      "# Bernard Arnault\n\nBernard Arnault is a French businessman and the chairman of LVMH.\n\n## Why it matters\n\nHe leads one of the largest luxury groups in the world.\n\n## Background\n\nHe began in construction and later moved into luxury goods.\n\n## Key numbers\n\nThe notes do not include a current net-worth figure.",
  });
  const { ctx, events } = captureContext();
  const result = await runV75Pipeline(
    input("Build a fact file about Bernard Arnault, the LVMH chairman."),
    ctx,
  );

  assert.equal(result.completed, true);
  const text = contentOf(events);
  assert.ok(text.startsWith("![Bernard Arnault](https://example.com/portrait.jpg)"));
  assert.ok(
    calls.decisionBodies.some(
      (body) => body.questions && "image" in (body.questions as Record<string, unknown>),
    ),
  );
  assert.equal(ctx.metrics.decisionCalls, 2);
  const writerBody = calls.chatBodies.find(
    (body) => !/^lfm3-omni-2b$/.test(String(body.model)),
  );
  const system = String(
    (writerBody?.messages as { content?: string }[] | undefined)?.[0]?.content ?? "",
  );
  assert.doesNotMatch(system, /example\.com\/(?:logo|portrait|chart)/);
});

test("v7.5 falls back to a deterministic skill when the decision model is down", async () => {
  const calls = installFetch({ decisionDown: true });
  const { ctx, events } = captureContext();
  const result = await runV75Pipeline(
    input("Build a fact file about Bernard Arnault."),
    ctx,
  );

  assert.equal(result.completed, true);
  assert.equal(calls.chats, 1);
  const plan = events.find((event) => event.type === "plan");
  assert.ok(plan && plan.type === "plan");
  assert.equal(plan.source, "fallback");
  assert.equal(plan.skillId, "fact-file");
});

test("v7.5 writer prompt stays compact", () => {
  const prompt = buildWriterPrompt({
    plan: {
      message: "What is an index fund?",
      skillId: "answer",
      skill: {
        id: "answer",
        label: "Answer",
        description: "",
        when: [],
        shapes: [],
        evidence: "none",
        defaultShape: "direct",
        defaultEvidence: "none",
      },
      shape: {
        id: "direct",
        label: "Direct",
        when: "",
        renderer: "markdown",
        deliverable: "answer",
        length: [80, 200],
      },
      evidenceNeed: "none",
      presentation: {
        skillId: "answer",
        shapeId: "direct",
        shapeLabel: "Direct",
        renderer: "markdown",
        label: "Answer · Direct",
      },
      constraints: { budget: null, deadline: null, recipient: null, length: null },
      signals: {
        explicitUrl: null,
        wordCount: 6,
        timeSensitive: false,
        imageRequest: false,
        codeRequest: false,
        comparisonRequest: false,
        factFileRequest: false,
        planningRequest: false,
        messageRequest: false,
        transformRequest: false,
        researchRequest: false,
        explainRequest: false,
        politicalRequest: false,
        highStakesRequest: false,
        greeting: false,
        attachments: [],
      },
      source: "fallback",
      confidence: 0.9,
      latencyMs: 0,
      fastPath: true,
      lowValue: false,
    },
    evidence: {
      sources: [],
      pages: [],
      images: [],
      notes: "",
      usedSearch: false,
      usedImages: false,
      query: "",
    },
    workspace: {
      plan: {} as never,
      evidence: {} as never,
      attachments: [],
      points: [],
      verdict: null,
      facts: [],
      entity: "",
      heroImage: null,
      supportingImages: [],
      constraints: { budget: null, deadline: null, recipient: null, length: null },
      playbook: "",
      notes: [],
    },
    attachments: [],
    skillBrief: "Answer directly. Lead with the answer. Use 1-3 short paragraphs. Do not use headings.",
  });
  assert.ok(prompt.length / 4 < 700, `prompt is ${prompt.length} chars`);
  assert.doesNotMatch(prompt, /Checklist|Exemplars|Format contract|acceptance checks/i);
});

test("v7.5 has no imports from older pipelines", async () => {
  const { readFile } = await import("node:fs/promises");
  const { readdir } = await import("node:fs/promises");
  const path = await import("node:path");
  const root = path.resolve(process.cwd(), "server/lib/rocko/v7_5");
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
      /from\s+["'][^"']*\/v[1-7]\//,
      `${path.relative(root, file)} imports an older pipeline`,
    );
  }
});
