import assert from "node:assert/strict";
import test from "node:test";
import {
  completeChat,
  extractChatChunk,
  extractDecisionAnswers,
  runDecision,
  streamChat,
} from "../lib/liquid";
import {
  assessPromptSafety,
  assessPromptUtility,
  assessSearchContinuation,
  assessTurnContinuation,
  planAgentTurn,
} from "../lib/utility-protocol";

process.env.LIQUID_API_KEY = "test-key";
process.env.LIQUID_BASE_URL = "https://api.liquid.ai";
process.env.ROCKO_MODEL = "lfm3-1.7b";
process.env.ROCKO_DECISION_MODEL = "d1.1";

const originalFetch = globalThis.fetch;

function restoreFetch(): void {
  globalThis.fetch = originalFetch;
}

function sseResponse(events: unknown[]): Response {
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      const encoder = new TextEncoder();
      for (const event of events) {
        controller.enqueue(encoder.encode(`data: ${JSON.stringify(event)}\n\n`));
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

test("extractChatChunk reads OpenAI chunks", () => {
  const openai = extractChatChunk({
    choices: [
      {
        delta: {
          reasoning_content: "thinking",
          content: "hello",
          tool_calls: [
            { index: 0, id: "call_1", function: { name: "web_search", arguments: "{\"q" } },
          ],
        },
        finish_reason: "tool_calls",
      },
    ],
    usage: { total_tokens: 4 },
  });
  assert.equal(openai.reasoning, "thinking");
  assert.equal(openai.content, "hello");
  assert.deepEqual(openai.toolCalls[0], {
    index: 0,
    id: "call_1",
    name: "web_search",
    arguments: "{\"q",
  });

  assert.equal(extractChatChunk("plain").content, "plain");
});

test("streamChat yields OpenAI-compatible deltas", async (t) => {
  t.after(restoreFetch);
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    assert.equal(String(input), "https://api.liquid.ai/openai/v1/chat/completions");
    assert.equal(
      new Headers(init?.headers).get("authorization"),
      "Bearer test-key",
    );
    return sseResponse([
      { choices: [{ delta: { reasoning_content: "plan" } }] },
      { choices: [{ delta: { content: "Hel" } }] },
      { choices: [{ delta: { content: "lo" }, finish_reason: "stop" }], usage: { total_tokens: 3 } },
    ]);
  }) as typeof fetch;

  const parts: string[] = [];
  let usage: unknown = null;
  for await (const chunk of streamChat({
    model: "lfm3-1.7b",
    messages: [{ role: "user", content: "hi" }],
    temperature: 0.7,
  })) {
    if (chunk.content) parts.push(chunk.content);
    if (chunk.usage) usage = chunk.usage;
  }
  assert.equal(parts.join(""), "Hello");
  assert.deepEqual(usage, { total_tokens: 3 });
});

test("chat can run on Mistral while decisions stay on Liquid", async (t) => {
  t.after(() => {
    restoreFetch();
    delete process.env.MISTRAL_API_KEY;
    delete process.env.MISTRAL_BASE_URL;
  });
  process.env.MISTRAL_API_KEY = "mistral-key";
  process.env.MISTRAL_BASE_URL = "https://api.mistral.ai";
  let body: Record<string, unknown> | null = null;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    assert.equal(
      String(input),
      "https://api.mistral.ai/openai/v1/chat/completions",
    );
    assert.equal(
      new Headers(init?.headers).get("authorization"),
      "Bearer mistral-key",
    );
    body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
    return new Response(
      JSON.stringify({
        choices: [{ message: { content: "ok" }, finish_reason: "stop" }],
      }),
      { status: 200, headers: { "content-type": "application/json" } },
    );
  }) as typeof fetch;

  const result = await completeChat({
    model: "mistral-small-latest",
    provider: "mistral",
    messages: [{ role: "user", content: "hi" }],
    thinking: false,
    repetitionPenalty: 1.04,
    topK: 50,
  });

  assert.equal(result.content, "ok");
  assert.ok(body);
  assert.equal(body.model, "mistral-small-latest");
  assert.equal(body.chat_template_kwargs, undefined);
  assert.equal(body.repetition_penalty, undefined);
  assert.equal(body.top_k, undefined);
});

test("streamChat forwards a forced tool choice", async (t) => {
  t.after(restoreFetch);
  let body: Record<string, unknown> | null = null;
  globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
    body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
    return sseResponse([{ choices: [{ delta: { content: "ok" } }] }]);
  }) as typeof fetch;

  for await (const _chunk of streamChat({
    model: "lfm3-1.7b",
    messages: [{ role: "user", content: "search" }],
    tools: [{ type: "function", function: { name: "web_search" } }],
    toolChoice: { type: "function", function: { name: "web_search" } },
  })) {
    // Drain the stream.
  }

  assert.ok(body);
  assert.deepEqual(body.tool_choice, {
    type: "function",
    function: { name: "web_search" },
  });
});

test("completeChat parses a non-streaming reply", async (t) => {
  t.after(restoreFetch);
  globalThis.fetch = (async () =>
    new Response(
      JSON.stringify({
        choices: [{ message: { content: "Title text" }, finish_reason: "stop" }],
        usage: { total_tokens: 2 },
      }),
      { status: 200, headers: { "content-type": "application/json" } },
    )) as typeof fetch;

  const result = await completeChat({
    model: "lfm3-1.7b",
    messages: [{ role: "user", content: "name this" }],
    maxTokens: 32,
  });
  assert.equal(result.content, "Title text");
  assert.equal(result.finishReason, "stop");
});

test("utility and safety share one d1.1 decision request", async (t) => {
  t.after(restoreFetch);
  let calls = 0;
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    calls += 1;
    assert.equal(String(input), "https://api.liquid.ai/decisions/v1/systemone");
    return new Response(
      JSON.stringify({
        answers: {
          useful: { type: "noul", noul: 0.93 },
          adaptive_ui: { type: "noul", noul: 0.1 },
          self_harm: { type: "noul", noul: 0.01 },
          violence: { type: "noul", noul: 0.01 },
          integrity: { type: "noul", noul: 0.01 },
          illegal: { type: "noul", noul: 0.01 },
          high_stakes: { type: "noul", noul: 0.1 },
          minor_safety: { type: "noul", noul: 0.01 },
          sexual: { type: "noul", noul: 0.01 },
          copyright: { type: "noul", noul: 0.01 },
          political: { type: "noul", noul: 0.1 },
        },
        usage: { input_tokens: 100, output_tokens: 0 },
      }),
      { status: 200, headers: { "content-type": "application/json" } },
    );
  }) as typeof fetch;

  const input = {
    message: "Explain how tariff pass-through affects import-heavy retailers in 2026",
    isNewChat: true,
    history: [],
  };
  const utility = await assessPromptUtility(input);
  const safety = await assessPromptSafety(input);

  assert.equal(calls, 1, "both scopes share one request");
  assert.equal(utility.skipped, false);
  assert.equal(utility.useful, true);
  assert.equal(safety.skipped, false);
  assert.equal(safety.risk, "none");
});

test("runDecision posts d1.1 questions and reads typed answers", async (t) => {
  t.after(restoreFetch);
  let requestBody: Record<string, unknown> | null = null;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    assert.equal(String(input), "https://api.liquid.ai/decisions/v1/systemone");
    requestBody = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
    return new Response(
      JSON.stringify({
        answers: {
          useful: { type: "noul", noul: 0.91 },
          adaptive_ui: { type: "noul", noul: 0.2 },
        },
        usage: { input_tokens: 12, output_tokens: 0 },
      }),
      { status: 200, headers: { "content-type": "application/json" } },
    );
  }) as typeof fetch;

  const result = await runDecision({
    state: { message: "Compare two laptops" },
    questions: {
      useful: {
        type: "noul",
        instructions: "Is this useful?",
        criteria: { true: "A clear request.", false: "Noise." },
      },
    },
  });

  assert.ok(requestBody);
  assert.equal(requestBody.model, "d1.1");
  const questions = requestBody.questions as Record<string, Record<string, unknown>>;
  assert.equal("criteria" in questions.useful, false);
  assert.match(String(questions.useful.instructions), /True when: A clear request\./);

  assert.ok(result);
  assert.deepEqual(extractDecisionAnswers({ answers: result.answers })?.answers, {
    useful: { type: "noul", noul: 0.91 },
    adaptive_ui: { type: "noul", noul: 0.2 },
  });
});

test("d1.1 plans route, reasoning and visual UI in the shared decision request", async (t) => {
  t.after(restoreFetch);
  let requestBody: Record<string, unknown> | null = null;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    assert.equal(String(input), "https://api.liquid.ai/decisions/v1/systemone");
    requestBody = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
    return new Response(
      JSON.stringify({
        answers: {
          useful: { type: "noul", noul: 0.93 },
          route: {
            type: "choice",
            choice: "web",
            confidence: 0.88,
            probabilities: { direct: 0.08, web: 0.88, images: 0.04 },
          },
          needs_thinking: { type: "noul", noul: 0.91 },
          needs_visual_ui: { type: "noul", noul: 0.2 },
          deliverable: {
            type: "choice",
            choice: "slides",
            confidence: 0.91,
            probabilities: { answer: 0.05, slides: 0.91, document: 0.04 },
          },
          research_depth: { type: "score", score: 1.6, confidence: 0.7 },
        },
        usage: { input_tokens: 210, output_tokens: 0 },
      }),
      { status: 200, headers: { "content-type": "application/json" } },
    );
  }) as typeof fetch;

  const plan = await planAgentTurn({
    message: "Could you expand on that point a little more?",
    isNewChat: true,
    history: [],
  });

  assert.equal(plan.route, "web");
  assert.equal(plan.thinking, true);
  assert.equal(plan.adaptiveUi, false);
  assert.equal(plan.deliverable, "slides");
  assert.equal(plan.searchBudget, 2);
  assert.equal(plan.source, "d1");
  assert.ok(requestBody);
  const questions = requestBody.questions as Record<string, Record<string, unknown>>;
  assert.equal(questions.route.type, "choice");
  assert.equal(questions.needs_thinking.type, "noul");
  assert.equal(questions.needs_visual_ui.type, "noul");
  assert.equal(questions.deliverable.type, "choice");
  assert.equal(questions.research_depth.type, "score");
  assert.match(String(questions.route.instructions), /current events/i);
  assert.match(String(questions.research_depth.instructions), /news/i);
  const state = requestBody.state as Record<string, unknown>;
  assert.match(String(state.today), /^\d{4}-\d{2}-\d{2}$/);
  const criteria = questions.route.criteria as Record<string, unknown>;
  assert.deepEqual(Object.keys(criteria).sort(), ["direct", "images", "web"]);
});

test("current events prompts route to web without waiting for d1.1", async (t) => {
  t.after(restoreFetch);
  let calls = 0;
  globalThis.fetch = (async () => {
    calls += 1;
    throw new Error("should not call d1.1");
  }) as typeof fetch;

  const plan = await planAgentTurn({
    message: "What are the current events happening in the world right now?",
    isNewChat: true,
    history: [],
  });

  assert.equal(calls, 0);
  assert.equal(plan.route, "web");
  assert.equal(plan.searchBudget, 2);
  assert.equal(plan.source, "fallback");
});

test("market and news prompts route to web before d1.1", async (t) => {
  t.after(restoreFetch);
  let calls = 0;
  globalThis.fetch = (async () => {
    calls += 1;
    throw new Error("should not call d1.1");
  }) as typeof fetch;

  const plan = await planAgentTurn({
    message: "Nvidia stock jumped after earnings news. Chart the move.",
    isNewChat: true,
    history: [],
  });

  assert.equal(calls, 0);
  assert.equal(plan.route, "web");
  assert.equal(plan.verifyPremise, true);
  assert.equal(plan.deliverable, "visual");
});

test("d1.1 can require premise verification on an otherwise direct turn", async (t) => {
  t.after(restoreFetch);
  globalThis.fetch = (async () =>
    new Response(
      JSON.stringify({
        answers: {
          route: { type: "choice", choice: "direct", confidence: 0.9 },
          verify_premise: { type: "noul", noul: 0.93 },
        },
        usage: { input_tokens: 40, output_tokens: 0 },
      }),
      { status: 200, headers: { "content-type": "application/json" } },
    )) as typeof fetch;

  const plan = await planAgentTurn({
    message: "Did the merger close last quarter?",
    isNewChat: true,
    history: [],
  });

  assert.equal(plan.route, "web");
  assert.equal(plan.verifyPremise, true);
  assert.ok(plan.searchBudget >= 2);
});

test("short follow-ups inherit the current events route", async (t) => {
  t.after(restoreFetch);
  let calls = 0;
  globalThis.fetch = (async () => {
    calls += 1;
    throw new Error("should not call d1.1");
  }) as typeof fetch;

  const plan = await planAgentTurn({
    message: "anything new?",
    isNewChat: false,
    history: [{ role: "user", content: "What is the latest news on the election?" }],
  });

  assert.equal(calls, 0);
  assert.equal(plan.route, "web");
  assert.equal(plan.searchBudget, 2);
});

test("obvious prompts skip the d1.1 plan wait", async (t) => {
  t.after(restoreFetch);
  let calls = 0;
  globalThis.fetch = (async () => {
    calls += 1;
    throw new Error("should not call d1.1");
  }) as typeof fetch;

  const plan = await planAgentTurn({
    message: "Write a short email to my landlord about a broken boiler",
    isNewChat: true,
    history: [],
  });

  assert.equal(calls, 0);
  assert.equal(plan.source, "fallback");
  assert.equal(plan.route, "direct");
  assert.equal(plan.deliverable, "message");
  assert.equal(plan.searchBudget, 0);
  assert.equal(plan.thinking, false);
});

test("URL prompts route to web so the page can be read", async (t) => {
  t.after(restoreFetch);
  let calls = 0;
  globalThis.fetch = (async () => {
    calls += 1;
    throw new Error("should not call d1.1");
  }) as typeof fetch;

  const plan = await planAgentTurn({
    message: "Summarize https://example.com/report for me",
    isNewChat: true,
    history: [],
  });

  assert.equal(calls, 0);
  assert.equal(plan.route, "web");
});

test("dashboard prompts keep the visual UI plan", async (t) => {
  t.after(restoreFetch);
  let calls = 0;
  globalThis.fetch = (async () => {
    calls += 1;
    throw new Error("should not call d1.1");
  }) as typeof fetch;

  const plan = await planAgentTurn({
    message: "Build a sales dashboard for Q4 with KPIs and charts",
    isNewChat: true,
    history: [],
  });

  assert.equal(calls, 0);
  assert.equal(plan.deliverable, "visual");
  assert.equal(plan.adaptiveUi, true);
});

test("slide deck prompts use the local plan and keep the deck deliverable", async (t) => {
  t.after(restoreFetch);
  let calls = 0;
  globalThis.fetch = (async () => {
    calls += 1;
    throw new Error("should not call d1.1");
  }) as typeof fetch;

  const plan = await planAgentTurn({
    message: "Build a 10-slide seed round pitch deck",
    isNewChat: true,
    history: [],
  });

  assert.equal(calls, 0);
  assert.equal(plan.route, "direct");
  assert.equal(plan.deliverable, "slides");
  assert.equal(plan.source, "fallback");
});

test("d1.1 decides whether another search round is needed", async (t) => {
  t.after(restoreFetch);
  let calls = 0;
  globalThis.fetch = (async () => {
    const probability = calls === 0 ? 0.92 : 0.08;
    calls += 1;
    return new Response(
      JSON.stringify({
        answers: { needs_more_search: { type: "noul", noul: probability } },
        usage: { input_tokens: 180, output_tokens: 0 },
      }),
      { status: 200, headers: { "content-type": "application/json" } },
    );
  }) as typeof fetch;

  const input = {
    message: "What changed in the UK visa rules this month?",
    history: [],
    rounds: [{ query: "UK visa rules change", kind: "web" as const, content: "Results" }],
  };
  const first = await assessSearchContinuation(input);
  const second = await assessSearchContinuation(input);

  assert.equal(calls, 2);
  assert.equal(first.needed, true);
  assert.equal(second.needed, false);
});

test("d1.1 decides whether another agent step is needed", async (t) => {
  t.after(restoreFetch);
  let calls = 0;
  globalThis.fetch = (async () => {
    const probability = calls === 0 ? 0.91 : 0.07;
    calls += 1;
    return new Response(
      JSON.stringify({
        answers: { needs_more_work: { type: "noul", noul: probability } },
        usage: { input_tokens: 120, output_tokens: 0 },
      }),
      { status: 200, headers: { "content-type": "application/json" } },
    );
  }) as typeof fetch;

  const input = {
    message: "Check the latest filing and chart the revenue.",
    history: [],
    steps: [
      {
        tool: "web_search",
        label: "latest filing",
        content: "A filing exists but the figures are missing.",
      },
    ],
    draft: "I found a filing.",
  };
  const first = await assessTurnContinuation(input);
  const second = await assessTurnContinuation(input);

  assert.equal(calls, 2);
  assert.equal(first.needed, true);
  assert.equal(second.needed, false);
});

test("the plan has a short wait budget and then streams with the local plan", async (t) => {
  t.after(restoreFetch);
  globalThis.fetch = (async () => new Promise<Response>(() => {})) as typeof fetch;
  const previous = process.env.ROCKO_PLAN_TIMEOUT_MS;
  process.env.ROCKO_PLAN_TIMEOUT_MS = "50";

  try {
    const startedAt = Date.now();
    const plan = await planAgentTurn({
      message: "Unpack the strategic tradeoffs in that idea",
      isNewChat: true,
      history: [],
    });
    const elapsed = Date.now() - startedAt;

    assert.equal(plan.source, "fallback");
    assert.ok(elapsed < 500, `plan returned in ${elapsed}ms`);
  } finally {
    if (previous === undefined) delete process.env.ROCKO_PLAN_TIMEOUT_MS;
    else process.env.ROCKO_PLAN_TIMEOUT_MS = previous;
  }
});

test("agent planning falls back without d1.1", async (t) => {
  t.after(restoreFetch);
  globalThis.fetch = (async () => {
    throw new Error("offline");
  }) as typeof fetch;

  const plan = await planAgentTurn({
    message: "Could you unpack that idea a bit further?",
    isNewChat: true,
    history: [],
  });

  assert.equal(plan.source, "fallback");
  assert.equal(plan.route, "direct");
});
