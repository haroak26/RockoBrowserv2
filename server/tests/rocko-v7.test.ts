import assert from "node:assert/strict";
import test from "node:test";
import { runV7Pipeline } from "../lib/rocko/v7/kernel";
import { calculate } from "../lib/rocko/v7/calculator";
import {
  looksLikeReasoning,
  stripReasoningPreamble,
} from "../lib/rocko/v7/reasoning";
import { v7Thinking } from "../lib/rocko/v7/budget";
import { TASK_PROFILES } from "../lib/rocko/v7/profiles";
import { clock } from "../lib/rocko/v7/datetime";
import { sanitizeAnswer } from "../lib/rocko/v4/guard";
import {
  extractAttachmentText,
  extractRemoteImageUrls,
} from "../lib/chat-attachments";
import {
  createPipelineMetrics,
  type ChatAttachment,
  type PipelineContext,
} from "../lib/rocko/shared/types";
import type { PipelineWireEvent } from "../lib/rocko/shared/events";

process.env.LIQUID_API_KEY = "test-key";
process.env.LIQUID_BASE_URL = "https://api.liquid.ai";
process.env.ROCKO_DECISION_MODEL = "d1.2-ultra";
process.env.ROCKO_DECISION_MODEL_FALLBACK = "d1.2";
process.env.PARALLEL_API_KEY = "test-parallel";
process.env.ROCKO_V7_PAGE_FETCHES = "0";
process.env.ROCKO_V7_PLAN_TIMEOUT_MS = "2000";
process.env.ROCKO_V7_VERIFY_TIMEOUT_MS = "2000";
process.env.ROCKO_V7_VERIFY = "1";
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
  visionCalls: number;
  searches: number;
  images: number;
  planBodies: Record<string, unknown>[];
  verifyBodies: Record<string, unknown>[];
  chatBodies: Record<string, unknown>[];
  visionBodies: Record<string, unknown>[];
}

interface MockOptions {
  plan?: Record<string, unknown>;
  verify?: Record<string, unknown>;
  verifySequence?: Record<string, unknown>[];
  chat?: (index: number) => string;
  search?: boolean;
  images?: boolean;
  vision?: string;
  visionPrimaryDown?: boolean;
  decisionDown?: boolean;
}

function planAnswers(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    task: { type: "choice", choice: "normal", confidence: 0.9 },
    skills: {
      type: "choice",
      choices: ["skill_1"],
      probabilities: { skill_1: 0.9, none: 0.02 },
    },
    sensitivities: {
      type: "choice",
      choices: [],
      probabilities: { none: 0.99 },
    },
    effort: { type: "score", score: 0.3, confidence: 0.82 },
    needs_clarification: { type: "noul", noul: 0.02 },
    missing_slot: { type: "choice", choice: "none", confidence: 0.9 },
    entity_kind: { type: "choice", choice: "none", confidence: 0.9 },
    ...overrides,
  };
}

function verifyAnswers(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  const claims: Record<string, unknown> = {};
  for (let index = 1; index <= 12; index += 1) {
    claims[`claim_${index}`] = { type: "noul", noul: 0.9 };
  }
  return {
    ready: { type: "noul", noul: 0.95 },
    draft_kind: { type: "choice", choice: "finished_answer", confidence: 0.95 },
    missing_sections: {
      type: "choice",
      choices: [],
      probabilities: { none: 0.99 },
    },
    format_problem: {
      type: "choice",
      choices: [],
      probabilities: { none: 0.99 },
    },
    answer_complete: { type: "noul", noul: 0.93 },
    political_balance: { type: "noul", noul: 0.92 },
    perspectives: {
      type: "choice",
      choices: ["progressive", "conservative", "centrist"],
      probabilities: {
        progressive: 0.9,
        conservative: 0.9,
        centrist: 0.8,
      },
    },
    political_loaded_language: { type: "noul", noul: 0.9 },
    political_false_balance: { type: "noul", noul: 0.9 },
    high_stakes_caution: { type: "noul", noul: 0.9 },
    high_stakes_referral: { type: "noul", noul: 0.9 },
    high_stakes_definitive: { type: "noul", noul: 0.05 },
    fact_file_entity: { type: "noul", noul: 0.93 },
    fact_file_facts: { type: "noul", noul: 0.9 },
    fact_file_images: { type: "noul", noul: 0.9 },
    fact_check_verdict: { type: "noul", noul: 0.9 },
    code_quality: { type: "noul", noul: 0.9 },
    visual_data: { type: "noul", noul: 0.9 },
    action_honest: { type: "noul", noul: 0.9 },
    attachments_used: { type: "noul", noul: 0.9 },
    image_honesty: { type: "noul", noul: 0.9 },
    answer_substance: { type: "noul", noul: 0.9 },
    ...claims,
    ...overrides,
  };
}

function installFetch(options: MockOptions = {}): Calls {
  const calls: Calls = {
    decisions: 0,
    chats: 0,
    visionCalls: 0,
    searches: 0,
    images: 0,
    planBodies: [],
    verifyBodies: [],
    chatBodies: [],
    visionBodies: [],
  };
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.includes("/decisions/")) {
      calls.decisions += 1;
      if (options.decisionDown) return new Response("down", { status: 500 });
      const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
      const questions = body.questions as Record<string, unknown> | undefined;
      const isVerify = Boolean(questions?.ready);
      if (isVerify) calls.verifyBodies.push(body);
      else calls.planBodies.push(body);
      const verifyIndex = calls.verifyBodies.length - 1;
      const answers = isVerify
        ? verifyAnswers(options.verifySequence?.[verifyIndex] ?? options.verify)
        : planAnswers(options.plan);
      return jsonResponse({
        answers,
        usage: { input_tokens: 100, output_tokens: 0 },
      });
    }
    if (url.includes("/v1/images/search")) {
      calls.images += 1;
      if (!options.images) return new Response("not found", { status: 404 });
      return jsonResponse({
        results: [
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
              "Bernard Arnault is a French businessman. The profile includes his net worth and LVMH role.",
            ],
            publish_date: "2026-11-16",
          },
          {
            url: "https://example.com/news",
            title: "Recent coverage",
            excerpts: ["A recent report covers the company and its leadership."],
            publish_date: "2026-11-10",
          },
          {
            url: "https://example.com/analysis",
            title: "Independent analysis",
            excerpts: ["An independent analysis compares the main perspectives."],
            publish_date: "2026-11-08",
          },
          {
            url: "https://example.com/official",
            title: "Official data",
            excerpts: ["Official data covers the policy and its implementation."],
            publish_date: "2026-11-05",
          },
        ],
      });
    }
    if (url.includes("/chat/completions")) {
      const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
      calls.chatBodies.push(body);
      if (body.model === "lfm3-vl-2b" || body.model === "lfm3-omni-2b") {
        calls.visionCalls += 1;
        calls.visionBodies.push(body);
        if (options.visionPrimaryDown && body.model === "lfm3-vl-2b") {
          return new Response("vision model down", { status: 500 });
        }
        return sseResponse(
          options.vision ??
            "The image is a chart. Visible labels: Revenue, Jan to Jun. Revenue rose from 120 to 214.",
        );
      }
      const content =
        options.chat?.(calls.chats) ??
        "A waitlist is a queue of people who want access before a product is fully open. Teams use one to measure demand and collect emails before launch.";
      calls.chats += 1;
      return sseResponse(content);
    }
    return new Response("not found", { status: 404 });
  }) as typeof fetch;
  return calls;
}

function captureContext(): {
  ctx: PipelineContext;
  events: PipelineWireEvent[];
} {
  const events: PipelineWireEvent[] = [];
  return {
    events,
    ctx: {
      signal: new AbortController().signal,
      write: (event) => events.push(event),
      abort: () => {},
      log: () => {},
      recordBlock: () => {},
      metrics: createPipelineMetrics("v7"),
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
  return events
    .filter(
      (event): event is Extract<PipelineWireEvent, { type: "content" }> =>
        event.type === "content",
    )
    .map((event) => event.delta)
    .join("");
}

test.after(() => {
  globalThis.fetch = originalFetch;
});

test("v7 plans with d1.2-ultra, streams and verifies a normal answer", async () => {
  const calls = installFetch();
  const { ctx, events } = captureContext();
  const result = await runV7Pipeline(input("What is a waitlist?"), ctx);

  assert.equal(result.completed, true);
  assert.equal(calls.decisions, 2);
  assert.equal(calls.chats, 1);
  assert.match(contentOf(events), /queue of people/);

  const plan = events.find((event) => event.type === "plan");
  assert.ok(plan && plan.type === "plan");
  assert.equal(plan.pipeline, "v7");
  assert.equal(plan.task, "normal");
  assert.equal(plan.layout, "prose");
  assert.equal(plan.streamPolicy, "optimistic");

  const bodies = calls.planBodies[0];
  assert.equal(bodies.model, "d1.2-ultra");
  const state = bodies.state as Record<string, unknown>;
  assert.ok(state.signals);
  assert.equal(state.local_plan, undefined);
  const questions = bodies.questions as Record<string, unknown>;
  assert.equal((questions.skills as Record<string, unknown>).multiple, true);
  assert.ok(questions.sensitivities);
  assert.ok(questions.entity_kind);

  const pending = events.find(
    (event) => event.type === "verification" && event.status === "pending",
  );
  assert.ok(pending && pending.type === "verification");
  const final = events.find(
    (event) => event.type === "verification" && event.status !== "pending",
  );
  assert.ok(final && final.type === "verification");
  assert.equal(final.status, "verified");
  const done = events.find((event) => event.type === "done");
  assert.ok(done && done.type === "done");
  assert.equal(done.verification, "verified");
  assert.ok(
    events.some(
      (event) => event.type === "activity" && event.kind === "verify",
    ),
  );
});

test("v7 guard-rails political research and checks balance", async () => {
  const calls = installFetch({
    plan: {
      task: { type: "choice", choice: "research", confidence: 0.93 },
      skills: {
        type: "choice",
        choices: ["skill_1"],
        probabilities: { skill_1: 0.9 },
      },
      sensitivities: {
        type: "choice",
        choices: ["political"],
        probabilities: { political: 0.94 },
      },
    },
    search: true,
    chat: () =>
      "## Answer\n\nThe policy debate is genuinely contested, and the evidence supports a mixed verdict rather than a clear win for either side [1][2].\n\n## Key evidence\n\nSupporters argue the policy improves access and lowers costs for households, pointing to recent coverage of the scheme. Critics argue it raises costs, reduces choice and creates new administrative burdens, citing the same official data.\n\n## Background\n\nThe proposal emerged from a longer debate about costs, access and implementation, and both camps agree the current system has problems [1].\n\n## Perspectives\n\nThe progressive case focuses on access and equity. The conservative case focuses on cost, choice and administrative burden. A centrist view accepts parts of both and asks for a phased rollout.\n\n## Common ground\n\nBoth sides agree that implementation quality matters and that the current data is incomplete. The evidence is mixed, and some claims remain contested [1][2].\n\n## Sources\n\n[1] Profile and key facts\n[2] Recent coverage",
  });
  const { ctx, events } = captureContext();
  const result = await runV7Pipeline(
    input("Explain the political debate around the latest policy"),
    ctx,
  );

  assert.equal(result.completed, true);
  assert.ok(calls.searches >= 1);
  const plan = events.find((event) => event.type === "plan");
  assert.ok(plan && plan.type === "plan");
  assert.equal(plan.task, "research");
  assert.equal(plan.streamPolicy, "guarded");
  assert.equal(plan.verificationLabel, "Political balance");

  const pending = events.find(
    (event) => event.type === "verification" && event.status === "pending",
  );
  assert.ok(pending && pending.type === "verification");
  assert.equal(pending.policy, "guarded");

  const verifyQuestions = calls.verifyBodies[0].questions as Record<string, unknown>;
  assert.ok(verifyQuestions.political_balance);
  assert.ok(verifyQuestions.perspectives);
  const final = events.find(
    (event) => event.type === "verification" && event.status !== "pending",
  );
  assert.ok(final && final.type === "verification");
  assert.equal(final.status, "verified");
});

test("v7 builds a fact file with web and image evidence", async () => {
  const calls = installFetch({
    plan: {
      task: { type: "choice", choice: "fact_file", confidence: 0.94 },
      skills: {
        type: "choice",
        choices: ["fact-file"],
        probabilities: { "fact-file": 0.95 },
      },
      entity_kind: { type: "choice", choice: "person", confidence: 0.93 },
    },
    search: true,
    images: true,
    chat: () =>
      "Bernard Arnault is a French businessman and the chairman of LVMH.\n\n![Bernard Arnault](https://example.com/bernard.jpg)\n\n| Fact | Detail |\n| --- | --- |\n| Role | LVMH chairman |\n| Nationality | French |\n| Sector | Luxury goods |\n| Known for | Building a global luxury group |\n| Key company | LVMH |\n\n## Why it matters\n\nHe leads one of the largest luxury groups in the world and has shaped the luxury sector for decades [1]. His position makes him a central figure in European business and in the global luxury market.\n\n## Background\n\nHe began his career in construction and later moved into luxury goods. Over time he assembled a portfolio of brands and became one of the most influential executives in the sector [1].\n\n## Key numbers\n\nThe supplied notes do not include a current net-worth figure, so no number is stated here. Any figure would need a dated source before it could be presented as current.\n\n## Sources\n\n[1] Profile and key facts\n\nLast updated: 2026-11-17",
  });
  const { ctx, events } = captureContext();
  const result = await runV7Pipeline(
    input("Tell me about the richest man in the world"),
    ctx,
  );

  assert.equal(result.completed, true);
  assert.ok(calls.searches >= 1);
  assert.ok(calls.images >= 1);
  const plan = events.find((event) => event.type === "plan");
  assert.ok(plan && plan.type === "plan");
  assert.equal(plan.task, "fact_file");
  assert.equal(plan.layout, "fact_file");
  assert.ok(plan.skillIds?.includes("fact-file"));
  const system = String(
    (calls.chatBodies[0]?.messages as { content?: string }[] | undefined)?.[0]
      ?.content ?? "",
  );
  assert.match(system, /Fact-file variant/);
  assert.match(system, /https:\/\/example\.com\/bernard\.jpg/);
  const final = events.find(
    (event) => event.type === "verification" && event.status !== "pending",
  );
  assert.ok(final && final.type === "verification");
  assert.equal(final.status, "verified");
});

test("v7 surfaces a failed verification and keeps the streamed answer", async () => {
  const calls = installFetch({
    verify: {
      ready: { type: "noul", noul: 0.08 },
      missing_sections: {
        type: "choice",
        choices: ["Sources"],
        probabilities: { Sources: 0.93 },
      },
      format_problem: {
        type: "choice",
        choices: ["sources"],
        probabilities: { sources: 0.91 },
      },
    },
    chat: () => "A waitlist is useful.",
  });
  const { ctx, events } = captureContext();
  const result = await runV7Pipeline(input("What is a waitlist?"), ctx);

  assert.equal(result.completed, true);
  assert.equal(calls.chats, 1);
  assert.match(contentOf(events), /A waitlist is useful/);
  const final = events.find(
    (event) => event.type === "verification" && event.status !== "pending",
  );
  assert.ok(final && final.type === "verification");
  assert.equal(final.status, "failed");
  assert.ok(
    final.checks.some(
      (entry) => entry.id === "missing_sections" && entry.status === "fail",
    ),
  );
  const done = events.find((event) => event.type === "done");
  assert.ok(done && done.type === "done");
  assert.equal(done.verification, "failed");
});

test("v7 falls back when the decision model is unavailable", async () => {
  const calls = installFetch({ decisionDown: true });
  const { ctx, events } = captureContext();
  const result = await runV7Pipeline(input("What is a waitlist?"), ctx);

  assert.equal(result.completed, true);
  assert.equal(calls.chats, 1);
  const plan = events.find((event) => event.type === "plan");
  assert.ok(plan && plan.type === "plan");
  assert.equal(plan.source, "fallback");
  const final = events.find(
    (event) => event.type === "verification" && event.status !== "pending",
  );
  assert.ok(final && final.type === "verification");
  assert.equal(final.status, "unverified");
});

test("v7 extracts budget, deadline, recipient and length as typed constraints", async () => {
  const calls = installFetch({
    plan: {
      task: { type: "choice", choice: "message", confidence: 0.93 },
      skills: {
        type: "choice",
        choices: ["email-writer"],
        probabilities: { "email-writer": 0.93 },
      },
      budget: { type: "text", text: "$5,000", found: 0.98 },
      deadline: {
        type: "date",
        date: "2026-12-01",
        text: "December 1",
        found: 0.95,
      },
      recipient: { type: "text", text: "Sam", found: 0.97 },
      length: { type: "text", text: "120 words", found: 0.94 },
    },
    chat: () =>
      "Subject: Pitch deck follow-up\n\nHi Sam,\n\nThanks for your time last week. I attached the pitch deck we discussed and would love your feedback before 2026-12-01. The work we are planning has a budget of $5,000, and I have kept this note short so it is easy to review. Please let me know what you think and whether Friday works for a quick call.\n\nBest,\nHarry",
  });
  const { ctx, events } = captureContext();
  const result = await runV7Pipeline(
    input(
      "Write an email to Sam about the pitch deck. The budget is $5,000, it is due December 1, and keep it under 120 words.",
    ),
    ctx,
  );

  assert.equal(result.completed, true);
  const planQuestions = calls.planBodies[0].questions as Record<string, unknown>;
  assert.equal((planQuestions.budget as Record<string, unknown>).type, "text");
  assert.equal((planQuestions.deadline as Record<string, unknown>).type, "date");
  const system = String(
    (calls.chatBodies[0]?.messages as { content?: string }[] | undefined)?.[0]
      ?.content ?? "",
  );
  assert.match(system, /budget: \$5,000/);
  assert.match(system, /deadline: 2026-12-01/);
  assert.match(system, /recipient: Sam/);
  assert.match(system, /length: 120 words/);
  const verifyQuestions = calls.verifyBodies[0].questions as Record<string, unknown>;
  assert.ok(verifyQuestions.constraint_budget);
  assert.ok(verifyQuestions.constraint_deadline);
  assert.ok(verifyQuestions.constraint_recipient);
  assert.ok(verifyQuestions.constraint_length);
  const final = events.find(
    (event) => event.type === "verification" && event.status !== "pending",
  );
  assert.ok(final && final.type === "verification");
  assert.notEqual(final.status, "failed");
});

test("v7 reads attached images with the vision model and includes the notes", async () => {
  const attachment: ChatAttachment = {
    id: "attachment-1",
    name: "sales-chart.png",
    type: "image/png",
    size: 12_345,
    kind: "image",
    url: "https://example.com/objects/chat-attachments/sales-chart.png",
  };
  const calls = installFetch({
    chat: () =>
      "The chart shows revenue rising from 120 in January to 214 in June. The labels are visible in the supplied image notes, so the trend is supported by the attachment.",
  });
  const { ctx, events } = captureContext();
  const result = await runV7Pipeline(
    input("What does this chart show?", [attachment]),
    ctx,
  );

  assert.equal(result.completed, true);
  assert.equal(calls.visionCalls, 1);
  assert.equal(calls.chats, 1);
  assert.equal(calls.visionBodies[0].model, "lfm3-vl-2b");
  const visionMessages = calls.visionBodies[0].messages as {
    role?: string;
    content?: unknown;
  }[];
  const visionContent = visionMessages[1]?.content;
  assert.ok(Array.isArray(visionContent));
  assert.ok(
    (visionContent as Record<string, unknown>[]).some(
      (part) => part.type === "image_url",
    ),
  );

  const plan = events.find((event) => event.type === "plan");
  assert.ok(plan && plan.type === "plan");
  assert.deepEqual(plan.attachmentUrls, [attachment.url]);

  const writerBody = calls.chatBodies.find(
    (body) => body.model !== "lfm3-vl-2b",
  );
  const writerSystem = String(
    (writerBody?.messages as { content?: string }[] | undefined)?.[0]?.content ??
      "",
  );
  assert.match(writerSystem, /Attachment notes supplied by the user/);
  assert.match(writerSystem, /Revenue rose from 120 to 214/);
  assert.match(writerSystem, /Never invent what an image shows/);

  const verifyQuestions = calls.verifyBodies[0].questions as Record<string, unknown>;
  assert.ok(verifyQuestions.attachments_used);
  assert.ok(verifyQuestions.image_honesty);
});

test("v7 falls back to the secondary vision model when the primary fails", async () => {
  const attachment: ChatAttachment = {
    id: "attachment-2",
    name: "receipt.png",
    type: "image/png",
    size: 8_000,
    kind: "image",
    url: "https://example.com/objects/chat-attachments/receipt.png",
  };
  const calls = installFetch({
    visionPrimaryDown: true,
    vision:
      "The receipt notes show a total of 42.50 and a date of 2026-11-17.",
    chat: () =>
      "The receipt notes show a total of 42.50 and a date of 2026-11-17. The answer uses only the supplied vision notes.",
  });
  const { ctx, events } = captureContext();
  const result = await runV7Pipeline(
    input("What is the total on this receipt?", [attachment]),
    ctx,
  );

  assert.equal(result.completed, true);
  assert.ok(calls.visionCalls >= 2);
  assert.equal(calls.visionBodies[1].model, "lfm3-omni-2b");
  const writerBody = calls.chatBodies.find(
    (body) => body.model !== "lfm3-vl-2b" && body.model !== "lfm3-omni-2b",
  );
  const writerSystem = String(
    (writerBody?.messages as { content?: string }[] | undefined)?.[0]?.content ??
      "",
  );
  assert.match(writerSystem, /42\.50/);
  const final = events.find(
    (event) => event.type === "verification" && event.status !== "pending",
  );
  assert.ok(final && final.type === "verification");
  assert.notEqual(final.status, "failed");
});

test("v7 routes attachment analysis through the vision model", async () => {
  const attachment: ChatAttachment = {
    id: "attachment-3",
    name: "receipt.png",
    type: "image/png",
    size: 9_000,
    kind: "image",
    url: "https://example.com/objects/chat-attachments/receipt.png",
  };
  const calls = installFetch({
    plan: {
      task: { type: "choice", choice: "attachment_analysis", confidence: 0.94 },
      skills: {
        type: "choice",
        choices: ["general-answer"],
        probabilities: { "general-answer": 0.9 },
      },
    },
    vision:
      "The receipt shows a total of 42.50, dated 2026-11-17, from Northwind Coffee. The payment method is a card ending in 4242.",
  });
  const { ctx, events } = captureContext();
  const result = await runV7Pipeline(
    input("What is the total on this receipt?", [attachment]),
    ctx,
  );

  assert.equal(result.completed, true);
  assert.equal(calls.visionCalls, 1);
  assert.equal(calls.chats, 0);
  assert.match(contentOf(events), /42\.50/);
  const plan = events.find((event) => event.type === "plan");
  assert.ok(plan && plan.type === "plan");
  assert.equal(plan.task, "attachment_analysis");
  const final = events.find(
    (event) => event.type === "verification" && event.status !== "pending",
  );
  assert.ok(final && final.type === "verification");
  assert.notEqual(final.status, "failed");
});

test("v7 extracts text from files and remote image URLs", async () => {
  const csv = await extractAttachmentText({
    name: "data.csv",
    type: "text/csv",
    buffer: Buffer.from("name,revenue\nNorthwind,320\nContoso,284\n", "utf8"),
  });
  assert.match(csv.text ?? "", /Northwind,320/);
  const urls = extractRemoteImageUrls(
    "Compare https://example.com/a.png and https://example.com/b.jpg and https://example.com/page.",
  );
  assert.deepEqual(urls, [
    "https://example.com/a.png",
    "https://example.com/b.jpg",
  ]);
});

test("v7.5 distinguishes reasoning from legitimate answers", () => {
  const preamble =
    "The user is asking what a waitlist is. A waitlist is a queue of people who want access before a product opens.";
  const detected = looksLikeReasoning(preamble);
  assert.equal(detected.detected, true);
  assert.ok(detected.cutIndex > 0);
  assert.match(stripReasoningPreamble(preamble), /^A waitlist is a queue/);

  const analysis =
    "Analysis:\nWe need to answer this carefully. I should start with a definition and then decide what to include.";
  assert.equal(looksLikeReasoning(analysis).detected, true);
  assert.equal(stripReasoningPreamble(analysis), "");

  assert.equal(
    looksLikeReasoning(
      "I recommend the second option because it has lower risk and fits the budget.",
    ).detected,
    false,
  );
  assert.equal(
    looksLikeReasoning(
      "Step 1: Gather the requirements from the client. Step 2: Draft the plan.",
    ).detected,
    false,
  );
  assert.equal(
    looksLikeReasoning(
      "First, preheat the oven to 180C. Then mix the flour and butter.",
    ).detected,
    false,
  );
  assert.equal(
    looksLikeReasoning(
      "The user interface is clean and the onboarding flow is short.",
    ).detected,
    false,
  );
  assert.equal(
    looksLikeReasoning(
      "We need to book the flights first, then reserve the hotel and rental car.",
      { task: "plan", layout: "brief" },
    ).detected,
    false,
  );
  assert.equal(
    looksLikeReasoning(
      "I should start with the highest-risk item and work down the list.",
      { task: "plan", layout: "brief" },
    ).detected,
    false,
  );
});

test("v7.5 keeps reasoning off for light and short tasks", () => {
  const long = "Explain this in detail. ".repeat(40);
  assert.equal(v7Thinking(TASK_PROFILES.normal, 3, long), false);
  assert.equal(v7Thinking(TASK_PROFILES.explain, 3, long), false);
  assert.equal(v7Thinking(TASK_PROFILES.code, 0.4, "Write code"), true);
  assert.equal(v7Thinking(TASK_PROFILES.analyze, 0.5, "Short request"), false);
  assert.equal(v7Thinking(TASK_PROFILES.analyze, 2, long), true);
});

test("v7.5 repairs a reasoning-only draft before delivery", async () => {
  const calls = installFetch({
    chat: (index) =>
      index === 0
        ? "The user is asking what a waitlist is. We need to answer clearly. I should start with a definition and then explain the use."
        : "A waitlist is a queue of people who want access before a product opens. Teams use it to measure demand and collect emails before launch.",
  });
  const { ctx, events } = captureContext();
  const result = await runV7Pipeline(input("What is a waitlist?"), ctx);

  assert.equal(result.completed, true);
  assert.equal(calls.chats, 2);
  const content = contentOf(events);
  assert.doesNotMatch(content, /The user is asking|We need to|I should/);
  assert.match(content, /queue of people/);
  assert.equal(
    events.some((event) => event.type === "replace"),
    false,
  );
  const final = events.find(
    (event) => event.type === "verification" && event.status !== "pending",
  );
  assert.ok(final && final.type === "verification");
  assert.notEqual(final.status, "failed");
});

test("v7.5 replaces a draft the reviewer classifies as analysis", async () => {
  const calls = installFetch({
    verifySequence: [
      {
        ready: { type: "noul", noul: 0.4 },
        draft_kind: {
          type: "choice",
          choice: "analysis",
          confidence: 0.94,
        },
      },
      {},
    ],
    chat: (index) =>
      index === 0
        ? "There are several considerations: cost, implementation time and risk. The decision depends on which constraint matters most."
        : "Choose the lower-cost option if implementation speed matters most. Otherwise choose the higher-cost option with the lower long-term risk.",
  });
  const { ctx, events } = captureContext();
  const result = await runV7Pipeline(
    input("Which option should I choose for the next project phase?"),
    ctx,
  );

  assert.equal(result.completed, true);
  assert.equal(calls.chats, 2);
  assert.ok(calls.verifyBodies.length >= 2);
  const replace = events.find((event) => event.type === "replace");
  assert.ok(replace && replace.type === "replace");
  assert.match(replace.text ?? "", /lower-cost option/);
  const final = events.find(
    (event) => event.type === "verification" && event.status !== "pending",
  );
  assert.ok(final && final.type === "verification");
  assert.notEqual(final.status, "failed");
});

test("sanitizer normalizes lists and invisible spacing characters", () => {
  const raw =
    "Intro\u00A0text\u200B with tiny gaps.\n- first item\n- second item\nNext paragraph.";
  const result = sanitizeAnswer(raw, "markdown");
  assert.match(result.text, /Intro text with tiny gaps\./);
  assert.match(
    result.text,
    /Intro text with tiny gaps\.\n\n- first item\n- second item\n\nNext paragraph\./,
  );
  const bullets = sanitizeAnswer("• one\n• two", "markdown");
  assert.match(bullets.text, /- one\n- two/);
  const rules = sanitizeAnswer("Intro\n\n---\n\n**Bold** text", "markdown");
  assert.match(rules.text, /---/);
  assert.match(rules.text, /\*\*Bold\*\*/);
});

test("v7 calculator and datetime helpers are deterministic", () => {
  const result = calculate("(1250 * 0.18) / 3");
  assert.equal(result.ok, true);
  assert.ok(result.value !== undefined);
  assert.ok(Math.abs(result.value - 75) < 0.0001);
  assert.equal(calculate("2 +").ok, false);
  const current = clock("UTC");
  assert.equal(current.ok, true);
  assert.match(current.date, /^\d{4}-\d{2}-\d{2}$/);
  assert.ok(current.weekday.length > 2);
});
