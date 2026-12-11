import assert from "node:assert/strict";
import test, { after, beforeEach } from "node:test";
import type { RockoV16Event } from "@shared/rocko-v16/events";
import {
  createPipelineMetrics,
  type ChatTurnInput,
  type PipelineContext,
} from "../lib/rocko/shared/types";
import { runV16Pipeline } from "../lib/rocko/v16/kernel";

const realFetch = globalThis.fetch;
const savedEnv: Record<string, string | undefined> = {};

function setEnv(name: string, value: string | undefined): void {
  if (!(name in savedEnv)) savedEnv[name] = process.env[name];
  if (value === undefined) delete process.env[name];
  else process.env[name] = value;
}

beforeEach(() => {
  setEnv("MISTRAL_API_KEY", "test-key");
  setEnv("MISTRAL_BASE_URL", "https://mistral.test");
  setEnv("PARALLEL_API_KEY", undefined);
  setEnv("DAYTONA_API_KEY", undefined);
  setEnv("ROCKO_V16_MODEL", undefined);
  setEnv("ROCKO_V16_FALLBACK_MODEL", undefined);
  setEnv("ROCKO_V16_TASK_ADD", undefined);
});

after(() => {
  globalThis.fetch = realFetch;
  for (const [name, value] of Object.entries(savedEnv)) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
});

interface Reply {
  reasoning?: string;
  content?: string;
  toolCalls?: { name: string; arguments: unknown }[];
  finishReason?: string;
}

function sse(reply: Reply): string {
  const payloads: unknown[] = [];
  if (reply.reasoning) {
    payloads.push({ choices: [{ delta: { reasoning_content: reply.reasoning } }] });
  }
  if (reply.content) {
    payloads.push({ choices: [{ delta: { content: reply.content } }] });
  }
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
    usage: { prompt_tokens: 100, completion_tokens: 20, total_tokens: 120 },
  });
  return `${payloads.map((payload) => `data: ${JSON.stringify(payload)}\n\n`).join("")}data: [DONE]\n\n`;
}

function installFetch(queue: Array<Reply | { status: number }>): {
  bodies: Record<string, unknown>[];
} {
  const bodies: Record<string, unknown>[] = [];
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    assert.match(url, /chat\/completions/);
    bodies.push(
      init?.body && typeof init.body === "string"
        ? (JSON.parse(init.body) as Record<string, unknown>)
        : {},
    );
    const next = queue.shift();
    if (!next) throw new Error("No mocked model reply left.");
    if ("status" in next) {
      return new Response("model unavailable", { status: next.status });
    }
    return new Response(sse(next), {
      status: 200,
      headers: { "content-type": "text/event-stream" },
    });
  }) as typeof fetch;
  return { bodies };
}

function context(events: RockoV16Event[]): PipelineContext {
  const controller = new AbortController();
  return {
    signal: controller.signal,
    write: (event) => events.push(event as RockoV16Event),
    abort: () => controller.abort(),
    log: () => {},
    recordBlock: () => {},
    metrics: createPipelineMetrics("v16"),
  };
}

function input(message: string, extra: Partial<ChatTurnInput> = {}): ChatTurnInput {
  return {
    messages: [{ role: "user", content: message }],
    clientKey: "test-client",
    ...extra,
  };
}

function types(events: RockoV16Event[]): string[] {
  return events.map((event) => event.type);
}

function displayStrings(events: RockoV16Event[]): string[] {
  const strings: string[] = [];
  for (const event of events) {
    switch (event.type) {
      case "task.started":
        strings.push(event.task.title);
        for (const step of event.task.steps) {
          strings.push(step.display.title, step.display.titleDone ?? "");
        }
        break;
      case "tasks.planned":
      case "task.added": {
        const tasks = event.type === "tasks.planned" ? event.tasks : [event.task];
        for (const task of tasks) strings.push(task.title);
        break;
      }
      case "step.started":
        strings.push(event.step.display.title, event.step.display.titleDone ?? "");
        break;
      case "step.completed":
        strings.push(event.display.title, event.display.titleDone ?? "");
        break;
      case "commentary.completed":
        strings.push(event.text);
        break;
      case "answer.completed":
        strings.push(event.text);
        break;
      case "notice":
        strings.push(event.text);
        break;
      default:
        break;
    }
  }
  return strings;
}

test("a work turn plans tasks, executes a step, closes it, and answers last", async () => {
  const { bodies } = installFetch([
    {
      reasoning: "I need to look at the saved skills.",
      toolCalls: [
        {
          name: "task_plan",
          arguments: {
            tasks: [
              {
                title: "Check your saved skills",
                goal: "List the saved skills",
                done_when: "The skill list is known",
              },
            ],
          },
        },
      ],
    },
    {
      content: "I’ll check your saved skills first.",
      toolCalls: [{ name: "list_skills", arguments: {} }],
    },
    {
      toolCalls: [
        {
          name: "task_complete",
          arguments: {
            status: "done",
            summary: "Skill list checked",
            handoff: "Found your saved skills.",
          },
        },
      ],
    },
    { content: "You have one saved skill: Weekly report." },
  ]);

  const events: RockoV16Event[] = [];
  const result = await runV16Pipeline(
    input("Look through my saved skills and tell me what I have.", {
      researchMode: true,
      skillCapabilities: [
        {
          id: "skill-1",
          name: "Weekly report",
          description: "Build the weekly report",
          instructions: "Collect the numbers and format the report.",
          enabled: true,
        },
      ],
    }),
    { ...context(events), write: (event) => events.push(event as RockoV16Event) },
  );

  assert.equal(result.completed, true);
  assert.equal(bodies.length, 4);
  assert.equal(events[0].type, "turn.started");
  assert.equal(events[0].type === "turn.started" && events[0].lane, "work");
  assert.equal(events[0].type === "turn.started" && events[0].model, "deepseek-v4-1-flash-1017");

  const plannedAt = events.findIndex((event) => event.type === "tasks.planned");
  const firstStep = events.findIndex((event) => event.type === "step.started");
  assert.ok(plannedAt >= 0 && firstStep > plannedAt);

  const started = events.filter((event) => event.type === "task.started");
  const completed = events.filter((event) => event.type === "task.completed");
  assert.equal(started.length, 1);
  assert.equal(completed.length, 1);
  assert.equal(completed[0].type === "task.completed" && completed[0].status, "done");

  assert.ok(events.some((event) => event.type === "commentary.completed"));
  const answerAt = events.findIndex((event) => event.type === "answer.started");
  const lastTaskClose = events.findIndex((event) => event.type === "task.completed");
  assert.ok(answerAt > lastTaskClose);
  assert.equal(events[events.length - 1].type, "turn.completed");

  const answer = events.find((event) => event.type === "answer.completed");
  assert.equal(answer?.type === "answer.completed" && answer.text, "You have one saved skill: Weekly report.");
  assert.equal(answer?.type === "answer.completed" && answer.verification, "verified");

  const planBody = bodies[0];
  const planTools = planBody.tools as { function: { name: string } }[];
  assert.deepEqual(planTools.map((tool) => tool.function.name), ["task_plan"]);
  assert.deepEqual(planBody.tool_choice, {
    type: "function",
    function: { name: "task_plan" },
  });
  assert.equal(planBody.reasoning_effort, "low");

  const workBody = bodies[1];
  const workTools = (workBody.tools as { function: { name: string } }[]).map(
    (tool) => tool.function.name,
  );
  assert.ok(workTools.includes("task_complete"));
  assert.ok(workTools.includes("list_skills"));
  assert.ok(!workTools.some((name) => /composio_|mcp_|COMPOSIO_/i.test(name)));
  assert.equal(workBody.reasoning_effort, "high");

  const answerBody = bodies[3];
  assert.equal(answerBody.tools, undefined);
  assert.equal(answerBody.tool_choice, undefined);

  for (const strings of displayStrings(events)) {
    assert.ok(!/COMPOSIO_|mcp_|GOOGLECALENDAR_|tool_slug/i.test(strings), strings);
  }
});

test("a direct turn has no tasks and only the answer", async () => {
  const { bodies } = installFetch([
    { reasoning: "Just a greeting.", content: "Hi — what can I help you with?" },
  ]);
  const events: RockoV16Event[] = [];
  const result = await runV16Pipeline(
    input("hello"),
    { ...context(events), write: (event) => events.push(event as RockoV16Event) },
  );

  assert.equal(result.completed, true);
  assert.equal(bodies.length, 1);
  assert.equal(events[0].type, "turn.started");
  assert.equal(events[0].type === "turn.started" && events[0].lane, "direct");
  assert.ok(!events.some((event) => event.type === "tasks.planned"));
  assert.ok(!events.some((event) => event.type === "task.started"));
  assert.ok(events.some((event) => event.type === "answer.completed"));
  assert.equal(events.filter((event) => event.type === "turn.completed").length, 1);
  assert.equal(events[events.length - 1].type, "turn.completed");
});

test("the primary model falls back with an explicit notice", async () => {
  const { bodies } = installFetch([
    { status: 503 },
    { content: "Hello from the fallback model." },
  ]);
  const events: RockoV16Event[] = [];
  const result = await runV16Pipeline(
    input("hello"),
    { ...context(events), write: (event) => events.push(event as RockoV16Event) },
  );

  assert.equal(result.completed, true);
  assert.equal(bodies.length, 2);
  assert.equal(bodies[0].model, "deepseek-v4-1-flash-1017");
  assert.equal(bodies[1].model, "mistral-medium-3-5");
  assert.equal(bodies[1].reasoning_effort, "low");
  const notice = events.find(
    (event) => event.type === "notice" && event.code === "model.fallback",
  );
  assert.ok(notice);
  const answer = events.find((event) => event.type === "answer.completed");
  assert.equal(
    answer?.type === "answer.completed" && answer.text,
    "Hello from the fallback model.",
  );
});

test("an aborted turn closes cleanly", async () => {
  const controller = new AbortController();
  controller.abort();
  globalThis.fetch = (async () => {
    throw new Error("The model must not be called for an aborted turn.");
  }) as typeof fetch;

  const events: RockoV16Event[] = [];
  const ctx = context(events);
  await runV16Pipeline(input("hello"), {
    ...ctx,
    signal: controller.signal,
    abort: () => controller.abort(),
  });
  const completed = events.find((event) => event.type === "turn.completed");
  assert.ok(completed);
  assert.equal(completed.type === "turn.completed" && completed.status, "cancelled");
  assert.ok(!events.some((event) => event.type === "answer.completed"));
});

test("a required app with no loaded actions fails the task without duplicate text", async () => {
  const { bodies } = installFetch([
    {
      toolCalls: [
        {
          name: "task_plan",
          arguments: {
            tasks: [
              {
                title: "Check your calendar",
                goal: "Read the user's calendar",
                done_when: "The calendar is checked",
              },
            ],
          },
        },
      ],
    },
    { content: "I hit a connection problem with Google Calendar. Try again in a moment." },
  ]);
  const events: RockoV16Event[] = [];
  const result = await runV16Pipeline(
    input("Check my calendar for Thursday.", {
      researchMode: true,
      requiredToolkits: ["Google Calendar"],
    }),
    { ...context(events), write: (event) => events.push(event as RockoV16Event) },
  );

  assert.equal(result.completed, true);
  assert.equal(bodies.length, 2);
  const task = events.find((event) => event.type === "task.completed");
  assert.equal(task?.type === "task.completed" && task.status, "error");
  assert.match(
    task?.type === "task.completed" ? task.error ?? "" : "",
    /Google Calendar/,
  );
  assert.ok(
    !events.some(
      (event) =>
        event.type === "notice" && event.code === "app.tools_unavailable",
    ),
  );
  const answer = events.find((event) => event.type === "answer.completed");
  assert.ok(answer);
  const text = answer?.type === "answer.completed" ? answer.text : "";
  assert.match(text, /Google Calendar/);
  assert.ok(!/no access/i.test(text));
});
