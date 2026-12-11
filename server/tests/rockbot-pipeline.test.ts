import assert from "node:assert/strict";
import test, { after, beforeEach } from "node:test";
import type { RockbotEvent } from "@shared/rockbot/events";
import {
  createPipelineMetrics,
  type ChatTurnInput,
  type PipelineContext,
} from "../lib/rocko/shared/types";
import { runRockbotPipeline } from "../lib/rocko/rockbot/pipeline";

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
  setEnv("LIQUID_API_KEY", undefined);
  setEnv("DAYTONA_API_KEY", undefined);
  setEnv("PARALLEL_API_KEY", undefined);
  setEnv("ROCKBOT_ROUTER_MODEL", "test-router");
  setEnv("ROCKBOT_WORKER_MODEL", "test-worker");
  setEnv("ROCKBOT_FALLBACK_MODEL", "test-fallback");
  setEnv("ROCKBOT_VERIFY", "0");
});

after(() => {
  globalThis.fetch = realFetch;
  for (const [name, value] of Object.entries(savedEnv)) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
});

function sse(content: string): string {
  const payloads = [
    { choices: [{ delta: { content } }] },
    {
      choices: [{ delta: {}, finish_reason: "stop" }],
      usage: { prompt_tokens: 20, completion_tokens: 8, total_tokens: 28 },
    },
  ];
  return `${payloads
    .map((payload) => `data: ${JSON.stringify(payload)}\n\n`)
    .join("")}data: [DONE]\n\n`;
}

function installFetch(replies: string[]): void {
  globalThis.fetch = (async () =>
    new Response(sse(replies.shift() ?? ""), {
      status: 200,
      headers: { "content-type": "text/event-stream" },
    })) as typeof fetch;
}

function context(events: RockbotEvent[]): PipelineContext {
  return {
    signal: new AbortController().signal,
    write: (event) => events.push(event as RockbotEvent),
    abort: () => {},
    log: () => {},
    recordBlock: () => {},
    metrics: createPipelineMetrics("rockbot"),
  };
}

function input(message: string): ChatTurnInput {
  return {
    messages: [{ role: "user", content: message }],
    clientKey: "rockbot-test",
  };
}

test("RockBot direct turns stream plan, answer and turn_end events", async () => {
  installFetch(['{"needs_tools":false,"tasks":[]}', "The answer is 4."]);
  const events: RockbotEvent[] = [];
  const result = await runRockbotPipeline(input("What is 2+2?"), context(events));
  assert.equal(result.completed, true);
  const types = events.map((event) => event.type);
  assert.deepEqual(types, [
    "turn_start",
    "plan",
    "final_delta",
    "final",
    "turn_end",
  ]);
  assert.equal(events[1]?.type, "plan");
  if (events[1]?.type === "plan") {
    assert.equal(events[1].data.needs_tools, false);
  }
  const final = events.find((event) => event.type === "final");
  assert.ok(final && final.type === "final" && /4/.test(final.data.text));
});

test("RockBot work turns emit task cards and a separate final answer", async () => {
  installFetch([
    JSON.stringify({
      needs_tools: true,
      opening: "I'll work on that now.",
      tasks: [
        {
          id: "t1",
          title: "Write the note",
          depends_on: [],
          tools_hint: ["write"],
          difficulty: "easy",
        },
      ],
    }),
    "The note is written.",
    "I wrote the note.",
  ]);
  const events: RockbotEvent[] = [];
  const result = await runRockbotPipeline(input("Write a note"), context(events));
  assert.equal(result.completed, true);
  const types = events.map((event) => event.type);
  assert.ok(types.includes("plan"));
  assert.ok(types.includes("task_status"));
  assert.ok(types.includes("commentary"));
  assert.ok(types.includes("final"));
  assert.equal(types[types.length - 1], "turn_end");
  const firstCommentary = types.indexOf("commentary");
  const plan = types.indexOf("plan");
  assert.ok(firstCommentary >= 0 && plan > firstCommentary);
  const task = events.find(
    (event) => event.type === "task_status" && event.data.status === "running",
  );
  assert.ok(task);
  const answer = events.find((event) => event.type === "final");
  assert.ok(answer && answer.type === "final" && /wrote the note/.test(answer.data.text));
});

test("workspace auto-delivery picks user-facing files without duplicating scratch output", async () => {
  const { collectDeliverables } = await import("../lib/rocko/rockbot/pipeline");
  const { MemorySandbox } = await import("../../rockbot/sandbox/memory");
  const sandbox = new MemorySandbox("/home/user/workspace");
  sandbox.run = async () => ({
    exitCode: 0,
    stdout:
      "./probably-worth-a-conversation.md\t56815\n./notes.txt\t1200\n./debug.log\t20\n./.harness/outputs/x.md\t10\n./files/a.md\t10\n",
    stderr: "",
    durationMs: 1,
  });
  sandbox.download = async (target: string) => `memory://${target}`;
  const files = await collectDeliverables(sandbox, ".harness/turn.marker");
  assert.deepEqual(files.map((file) => file.path), [
    "probably-worth-a-conversation.md",
    "notes.txt",
  ]);
  assert.equal(files[0]?.mime, "text/markdown");
  assert.equal(files[0]?.display_name, "probably-worth-a-conversation.md");
});

test("quick lane streams a direct answer without planning or tools", async () => {
  installFetch(["The lighthouse keeper listened to the sea."]);
  const events: RockbotEvent[] = [];
  const result = await runRockbotPipeline(
    { ...input("write a short story about a lighthouse"), lane: "quick" },
    context(events),
  );
  assert.equal(result.completed, true);
  assert.deepEqual(
    events.map((event) => event.type),
    ["turn_start", "plan", "final_delta", "final", "turn_end"],
  );
  const plan = events.find((event) => event.type === "plan");
  assert.ok(plan && plan.type === "plan");
  assert.equal(plan.data.needs_tools, false);
  assert.equal(plan.data.tasks.length, 0);
  assert.equal(events.some((event) => event.type === "tool_call"), false);
  const final = events.find((event) => event.type === "final");
  assert.ok(final && final.type === "final");
  assert.match(final.data.text, /lighthouse keeper/i);
});

test("a quick hint cannot drop tools for a personal-record request", async () => {
  installFetch([
    JSON.stringify({ needs_tools: false, tasks: [] }),
    "No matching domain purchase came up.",
  ]);
  const events: RockbotEvent[] = [];
  const ctx = context(events);
  const result = await runRockbotPipeline(
    {
      ...input("did i recntly purchase any domains? i may have deleted the emails"),
      lane: "quick",
    },
    ctx,
  );
  assert.equal(result.completed, true);
  assert.equal(ctx.metrics.lane, "agentic");
  const final = events.find((event) => event.type === "final");
  assert.ok(final && final.type === "final");
  assert.match(final.data.text, /No matching domain purchase/i);
});
