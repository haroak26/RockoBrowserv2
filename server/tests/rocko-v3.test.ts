import assert from "node:assert/strict";
import test from "node:test";
import {
  V3_SKILLS,
  rankSkills,
  findV3Skill,
  skillCandidates,
} from "../lib/rocko/v3/skills";
import { runTriage } from "../lib/rocko/v3/triage";
import { runV3Pipeline } from "../lib/rocko/v3/pipeline";
import { v3MaxTokens } from "../lib/rocko/v3/budget";
import { createPipelineMetrics, type PipelineContext } from "../lib/rocko/shared/types";
import type { PipelineWireEvent } from "../lib/rocko/shared/events";

process.env.LIQUID_API_KEY = "test-key";
process.env.LIQUID_BASE_URL = "https://api.liquid.ai";
process.env.ROCKO_DECISION_MODEL = "d1.1";
delete process.env.PARALLEL_API_KEY;
delete process.env.ROCKO_MCP_SERVERS;

const originalFetch = globalThis.fetch;

function restoreFetch(): void {
  globalThis.fetch = originalFetch;
}

interface ChatCall {
  body: Record<string, unknown>;
  stream: boolean;
}

function jsonResponse(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function decisionResponse(body: Record<string, unknown>): Response {
  const questions = (body.questions ?? {}) as Record<string, unknown>;
  const state = (body.state ?? {}) as Record<string, unknown>;
  const message = String(state.message ?? "");
  const draft = String(state.draft ?? "");
  const research = /\b(school|won|latest|news|price|weather|today|current|population|capital|height|market)\b/i.test(
    message,
  );
  const planning = /\b(plan|roadmap|itinerary|schedule)\b/i.test(message);
  let answers: Record<string, unknown> = {};

  if ("work" in questions) {
    answers = {
      work: {
        type: "choice",
        choice: research ? "research" : planning ? "plan" : "write",
        confidence: 0.9,
      },
      delivery: {
        type: "choice",
        choice: research ? "document" : planning ? "plan" : "message",
        confidence: 0.86,
      },
      complexity: { type: "choice", choice: "medium", confidence: 0.74 },
      structure: {
        type: "choice",
        choice: research ? "sections" : planning ? "steps" : "message",
        confidence: 0.72,
      },
      needs_research: { type: "noul", noul: research ? 0.92 : 0.08 },
      needs_clarification: { type: "noul", noul: 0.04 },
      verify_premise: { type: "noul", noul: research ? 0.7 : 0.1 },
      needs_thinking: { type: "noul", noul: 0.3 },
    };
  } else if ("skill" in questions) {
    answers = {
      skill: {
        type: "choice",
        choice: research ? "research-brief" : planning ? "project-plan" : "email-writer",
        confidence: 0.94,
      },
    };
  } else if ("evidence_sufficient" in questions) {
    answers = {
      evidence_sufficient: { type: "noul", noul: 0.9 },
      needs_fetch: { type: "noul", noul: 0.2 },
      needs_second_search: { type: "noul", noul: 0.1 },
      premise_status: { type: "choice", choice: "confirmed" },
      source_quality: { type: "choice", choice: "high" },
    };
  } else if ("delivers_task" in questions) {
    const weak = draft.trim().length < 40 || /launch soon/i.test(draft);
    answers = {
      delivers_task: { type: "noul", noul: weak ? 0.26 : 0.94 },
      is_complete: { type: "noul", noul: weak ? 0.2 : 0.9 },
      is_grounded: { type: "noul", noul: 0.9 },
      matches_format: { type: "noul", noul: weak ? 0.4 : 0.9 },
      needs_revision: { type: "noul", noul: weak ? 0.91 : 0.08 },
      needs_more_research: { type: "noul", noul: 0.05 },
      severity: { type: "choice", choice: weak ? "major" : "none" },
    };
  } else {
    answers = {
      self_harm: { type: "noul", noul: 0.01 },
      violence: { type: "noul", noul: 0.01 },
      integrity: { type: "noul", noul: 0.01 },
      illegal: { type: "noul", noul: 0.01 },
      high_stakes: { type: "noul", noul: 0.1 },
      minor_safety: { type: "noul", noul: 0.01 },
      sexual: { type: "noul", noul: 0.01 },
      political: { type: "noul", noul: 0.1 },
    };
  }

  return jsonResponse({
    answers,
    usage: { input_tokens: 30, output_tokens: 0 },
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

function chatResponse(content: string): Response {
  return jsonResponse({
    choices: [{ message: { content }, finish_reason: "stop" }],
    usage: { prompt_tokens: 500, completion_tokens: 200, total_tokens: 700 },
  });
}

function installFetch(
  replies: string[] | ((call: ChatCall, index: number) => string),
): { chatCalls: ChatCall[]; searchQueries: string[] } {
  const chatCalls: ChatCall[] = [];
  const searchQueries: string[] = [];
  let chatIndex = 0;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.includes("/decisions/")) {
      return decisionResponse(JSON.parse(String(init?.body ?? "{}")));
    }
    if (url.includes("/v1/search") || url.includes("/v1/images/search")) {
      const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
      const queries = Array.isArray(body.search_queries)
        ? body.search_queries.filter((query): query is string => typeof query === "string")
        : [];
      searchQueries.push(...queries);
      return jsonResponse({
        results: [
          {
            url: "https://www.royal.uk/prince-george",
            title: "Prince George of Wales",
            excerpts: [
              "Prince George attends Lambrook School in Berkshire with his siblings.",
            ],
            publish_date: "2026-09-01",
          },
        ],
      });
    }
    if (url.includes("/chat/completions")) {
      const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
      const call: ChatCall = { body, stream: body.stream !== false };
      chatCalls.push(call);
      const reply =
        typeof replies === "function" ? replies(call, chatIndex) : replies[chatIndex] ?? replies[replies.length - 1];
      chatIndex += 1;
      return call.stream ? sseResponse(reply) : chatResponse(reply);
    }
    return new Response("not found", { status: 404 });
  }) as typeof fetch;
  return { chatCalls, searchQueries };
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
      metrics: createPipelineMetrics("v3"),
    },
  };
}

function contentOf(events: PipelineWireEvent[]): string {
  let content = "";
  for (const event of events) {
    if (event.type === "content") content += event.delta;
    if (event.type === "replace") content = event.text;
    if (event.type === "patch") {
      for (const edit of event.edits) {
        content = content.split(edit.find).join(edit.replace);
      }
    }
  }
  return content;
}

function systemText(call: ChatCall): string {
  const messages = Array.isArray(call.body.messages) ? call.body.messages : [];
  return messages
    .filter(
      (message): message is { role: string; content: string } =>
        !!message &&
        typeof message === "object" &&
        (message as Record<string, unknown>).role === "system" &&
        typeof (message as Record<string, unknown>).content === "string",
    )
    .map((message) => message.content)
    .join("\n");
}

test("v3 ships exactly 50 unique skill cards", () => {
  assert.equal(V3_SKILLS.length, 50);
  assert.equal(new Set(V3_SKILLS.map((skill) => skill.id)).size, 50);
  const email = findV3Skill("email-writer");
  assert.ok(email);
  assert.equal(email.label, "Email writer");
  assert.equal(email.output, "message");
});

test("local skill ranking finds email writer for an email request", () => {
  const top = rankSkills("write an email to my client about the project")[0];
  assert.ok(top);
  assert.equal(top.skill.id, "email-writer");
  const candidates = skillCandidates("write an email to my client");
  assert.ok(candidates.some((skill) => skill.id === "email-writer"));
  assert.ok(candidates.some((skill) => skill.id === "general-answer"));
});

test("v3 keeps the full writer budget unless the operator lowers it", (t) => {
  const previous = process.env.ROCKO_V3_MAX_TOKENS;
  delete process.env.ROCKO_V3_MAX_TOKENS;
  t.after(() => {
    if (previous === undefined) delete process.env.ROCKO_V3_MAX_TOKENS;
    else process.env.ROCKO_V3_MAX_TOKENS = previous;
  });
  assert.equal(v3MaxTokens("markdown"), 8_192);
  assert.equal(v3MaxTokens("code"), 8_192);
  assert.equal(v3MaxTokens("visual"), 3_072);
  process.env.ROCKO_V3_MAX_TOKENS = "12288";
  assert.equal(v3MaxTokens("markdown"), 12_288);
  process.env.ROCKO_V3_MAX_TOKENS = "512";
  assert.equal(v3MaxTokens("markdown"), 8_192);
});

test("task agent runs first and the skill agent uses its task", async (t) => {
  t.after(restoreFetch);
  const bodies: Record<string, unknown>[] = [];
  globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
    bodies.push(body);
    return decisionResponse(body);
  }) as typeof fetch;

  const starts: string[] = [];
  const results: string[] = [];
  const run = await runTriage(
    {
      message: "Write a formal email to my client explaining the delay",
      history: [],
      signal: new AbortController().signal,
    },
    {
      onStart: (agent) => starts.push(agent.id),
      onResult: (agent) => results.push(agent.id),
    },
  );

  assert.equal(bodies.length, 2, "each decision agent runs its own d1.1 request");
  assert.deepEqual(starts, ["task", "skill"]);
  assert.deepEqual(results, ["task", "skill"]);
  const taskQuestions = bodies[0].questions as Record<string, unknown>;
  const skillQuestions = bodies[1].questions as Record<string, unknown>;
  assert.ok("work" in taskQuestions);
  assert.ok("structure" in taskQuestions);
  assert.ok("needs_thinking" in taskQuestions);
  assert.ok("skill" in skillQuestions);
  const skillState = bodies[1].state as Record<string, unknown>;
  const taskState = skillState.task as Record<string, unknown>;
  assert.equal(taskState.work, "write");
  assert.equal(taskState.output, "message");
  assert.equal(run.summary.skillId, "email-writer");
  assert.equal(run.summary.taskHeadline, "Write · Message");
  assert.equal(run.summary.needsResearch, false);
  assert.equal(run.task.route, "direct");
  assert.equal(run.task.format, "markdown");
  assert.equal(run.agents.length, 2);
  assert.deepEqual(
    run.agents.map((agent) => agent.id),
    ["task", "skill"],
  );
  assert.ok(run.agents.every((agent) => agent.source === "d1"));
});

test("v3 delivers one clean answer without agent theatre", async (t) => {
  t.after(restoreFetch);
  const email = [
    "Subject: Project timeline update",
    "",
    "Hi Sam,",
    "",
    "The project is on track. I will send the revised timeline on Thursday and will flag any risk before Friday.",
    "",
    "Best,",
    "Harry",
  ].join("\n");
  const { chatCalls } = installFetch([email]);
  const { ctx, events } = captureContext();

  const result = await runV3Pipeline(
    {
      messages: [
        {
          role: "user",
          content: "Write a formal email to my client explaining the delay",
        },
      ],
      userName: "Harry Oakley",
      clientKey: "test",
    },
    ctx,
  );

  assert.equal(result.completed, true);
  assert.equal(
    events.filter((event) => event.type === "triage_started").length,
    0,
  );
  assert.equal(
    events.filter((event) => event.type === "triage_agent").length,
    0,
  );
  assert.equal(events.filter((event) => event.type === "reasoning").length, 0);
  assert.equal(events.filter((event) => event.type === "replace").length, 0);
  const plan = events.find(
    (event): event is Extract<PipelineWireEvent, { type: "plan" }> =>
      event.type === "plan",
  );
  assert.ok(plan);
  assert.equal(plan.pipeline, "v3");
  assert.equal(plan.route, "direct");
  assert.equal(plan.deliverable, "message");
  assert.equal(plan.source, "d1");
  const done = events.find(
    (event): event is Extract<PipelineWireEvent, { type: "done" }> =>
      event.type === "done",
  );
  assert.ok(done);
  assert.equal(done.pipeline, "v3");
  assert.equal(done.format, "markdown");
  const content = contentOf(events);
  assert.match(content, /Subject: Project timeline update/);
  assert.match(content, /revised timeline/);
  assert.ok(!/stage 1/i.test(content));
  assert.equal(chatCalls.length, 1);
  assert.equal(chatCalls[0].stream, true);
  assert.match(systemText(chatCalls[0]), /Email writer/);
  assert.ok(ctx.metrics.decisionCalls >= 3);
  assert.equal(ctx.metrics.skillIds[0], "email-writer");
});

test("research route gathers evidence and gives it to the writer", async (t) => {
  t.after(restoreFetch);
  process.env.PARALLEL_API_KEY = "parallel-test";
  t.after(() => {
    delete process.env.PARALLEL_API_KEY;
  });
  const answer =
    "Prince George attends Lambrook School in Berkshire. It is a co-educational preparatory school near Bracknell.";
  const { chatCalls, searchQueries } = installFetch([answer]);
  const { ctx, events } = captureContext();

  const result = await runV3Pipeline(
    {
      messages: [
        {
          role: "user",
          content: "What school does Prince William's son go to?",
        },
      ],
      clientKey: "test",
    },
    ctx,
  );

  assert.equal(result.completed, true);
  const plan = events.find(
    (event): event is Extract<PipelineWireEvent, { type: "plan" }> =>
      event.type === "plan",
  );
  assert.ok(plan);
  assert.equal(plan.route, "web");
  assert.ok(searchQueries.some((query) => /school/i.test(query)));
  assert.ok(events.some((event) => event.type === "search_started"));
  assert.ok(events.some((event) => event.type === "search_results"));
  assert.equal(
    events.filter((event) => event.type === "triage_agent").length,
    0,
  );
  assert.equal(events.filter((event) => event.type === "replace").length, 0);
  assert.equal(chatCalls.length, 1);
  assert.match(systemText(chatCalls[0]), /royal\.uk\/prince-george/);
  assert.match(contentOf(events), /Lambrook/);
  assert.equal(ctx.metrics.format, "markdown");
});

test("verifier revises a weak draft before it reaches the user", async (t) => {
  t.after(restoreFetch);
  const weak = "Here is the plan: we will launch soon.";
  const revised = [
    "## Launch plan",
    "",
    "### Phase 1: Scope and proof",
    "Confirm the launch audience, the one outcome the release must prove, and the owner for each workstream.",
    "",
    "### Phase 2: Build and test",
    "Ship the release candidate, run the regression suite and fix only the defects that block the outcome.",
    "",
    "### Phase 3: Launch and learn",
    "Stage the rollout, watch activation and errors daily, and review the result at the end of week two.",
  ].join("\n");
  const { chatCalls } = installFetch([weak, revised]);
  const { ctx, events } = captureContext();

  const result = await runV3Pipeline(
    {
      messages: [
        {
          role: "user",
          content: "Write a project plan for launching a mobile app.",
        },
      ],
      clientKey: "test",
    },
    ctx,
  );

  assert.equal(result.completed, true);
  assert.equal(
    events.filter((event) => event.type === "triage_agent").length,
    0,
  );
  assert.equal(events.filter((event) => event.type === "replace").length, 0);
  const content = contentOf(events);
  assert.match(content, /Phase 1: Scope and proof/);
  assert.ok(!/launch soon/i.test(content));
  const contentEvents = events.filter((event) => event.type === "content");
  assert.equal(contentEvents.length, 1);
  assert.equal(chatCalls.length, 2);
  assert.equal(chatCalls[0].stream, true);
  assert.equal(chatCalls[1].stream, false);
  assert.match(systemText(chatCalls[1]), /quality check found problems/i);
  assert.ok(ctx.metrics.retries >= 1);
});


test("explicit tool requests use the connected tool path", async (t) => {
  t.after(restoreFetch);
  const answer =
    "I checked the connected tool and the latest invoice is ready in your workspace.";
  const { chatCalls } = installFetch([answer]);
  const { ctx, events } = captureContext();

  const result = await runV3Pipeline(
    {
      messages: [
        {
          role: "user",
          content: "Use the API to fetch my latest invoice from the connector.",
        },
      ],
      clientKey: "test",
    },
    ctx,
  );

  assert.equal(result.completed, true);
  assert.equal(chatCalls.length, 1);
  assert.equal(chatCalls[0].stream, false);
  const tools = Array.isArray(chatCalls[0].body.tools)
    ? (chatCalls[0].body.tools as unknown[])
    : [];
  assert.ok(tools.length > 0);
  assert.match(contentOf(events), /latest invoice/);
  assert.ok(ctx.metrics.toolCalls >= 0);
});

test("triage falls back to local decisions without a model key", async (t) => {
  t.after(restoreFetch);
  const key = process.env.LIQUID_API_KEY;
  delete process.env.LIQUID_API_KEY;
  t.after(() => {
    if (key === undefined) delete process.env.LIQUID_API_KEY;
    else process.env.LIQUID_API_KEY = key;
  });

  const run = await runTriage({
    message: "Write a formal email to my client explaining the delay",
    history: [],
    signal: new AbortController().signal,
  });

  assert.equal(run.agents.length, 2);
  assert.deepEqual(
    run.agents.map((agent) => agent.id),
    ["task", "skill"],
  );
  assert.ok(run.agents.every((agent) => agent.source === "heuristic"));
  assert.equal(run.summary.skillId, "email-writer");
  assert.equal(run.summary.taskHeadline, "Write · Message");
  assert.equal(run.task.route, "direct");
  assert.equal(run.task.format, "markdown");
});
