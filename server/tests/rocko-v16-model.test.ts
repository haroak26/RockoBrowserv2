import assert from "node:assert/strict";
import test, { after, beforeEach } from "node:test";
import {
  addUsage,
  createV16ModelClient,
  parseToolArguments,
  readUsage,
} from "../lib/rocko/v16/model";
import { mapReasoningEffort } from "../lib/rocko/v16/config";
import { taskPlanSpec } from "../lib/rocko/v16/tasks/schema";

const realFetch = globalThis.fetch;

beforeEach(() => {
  process.env.MISTRAL_API_KEY = "test-key";
  process.env.MISTRAL_BASE_URL = "https://mistral.test";
});

after(() => {
  globalThis.fetch = realFetch;
});

test("DeepSeek never receives the unsupported medium effort", () => {
  assert.equal(mapReasoningEffort("deepseek-v4-1-flash-1017", "medium"), "high");
  assert.equal(mapReasoningEffort("deepseek-v4-1-flash-1017", "none"), "none");
  assert.equal(mapReasoningEffort("deepseek-v4-1-flash-1017", "low"), "low");
  assert.equal(mapReasoningEffort("deepseek-v4-1-flash-1017", "max"), "max");
});

test("the fallback model is clamped to its supported ladder", () => {
  assert.equal(mapReasoningEffort("mistral-medium-3-5", "max"), "high");
  assert.equal(mapReasoningEffort("mistral-medium-3-5", "none"), "low");
  assert.equal(mapReasoningEffort("mistral-medium-3-5", "high"), "high");
  assert.equal(mapReasoningEffort("mistral-medium-3-5", undefined), undefined);
});

test("usage pricing covers DeepSeek input, cached and output tokens", () => {
  const usage = readUsage(
    {
      prompt_tokens: 1_000_000,
      completion_tokens: 1_000_000,
      total_tokens: 2_000_000,
    },
    "deepseek-v4-1-flash-1017",
  );
  assert.equal(usage.totalTokens, 2_000_000);
  assert.ok(Math.abs(usage.costUsd - 1.5) < 1e-9);

  const cached = readUsage(
    {
      prompt_tokens: 1_000_000,
      completion_tokens: 0,
      cached_tokens: 1_000_000,
    },
    "deepseek-v4-1-flash-1017",
  );
  assert.equal(cached.cachedTokens, 1_000_000);
  assert.ok(Math.abs(cached.costUsd - 0.007) < 1e-9);

  const missing = readUsage(null, "deepseek-v4-1-flash-1017");
  assert.deepEqual(missing, {
    promptTokens: 0,
    completionTokens: 0,
    totalTokens: 0,
    costUsd: 0,
  });

  const sum = addUsage(usage, cached);
  assert.equal(sum.totalTokens, 3_000_000);
  assert.equal(sum.cachedTokens, 1_000_000);
});

test("tool arguments parse defensively", () => {
  assert.deepEqual(parseToolArguments('{"tasks":[]}'), { args: { tasks: [] } });
  assert.deepEqual(parseToolArguments(""), { args: {} });
  assert.equal(parseToolArguments("[1,2]").error, "Arguments must be a JSON object.");
  assert.equal(parseToolArguments("{nope").error, "Arguments are not valid JSON.");
});

test("model requests carry the phase tool choice, strict schema and effort", async () => {
  const bodies: Record<string, unknown>[] = [];
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    assert.match(url, /chat\/completions/);
    bodies.push(
      init?.body && typeof init.body === "string"
        ? (JSON.parse(init.body) as Record<string, unknown>)
        : {},
    );
    return new Response(
      JSON.stringify({
        choices: [
          {
            message: {
              content: "",
              tool_calls: [
                {
                  id: "call_1",
                  type: "function",
                  function: { name: "task_plan", arguments: '{"tasks":[]}' },
                },
              ],
            },
            finish_reason: "tool_calls",
          },
        ],
        usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
      }),
      { status: 200, headers: { "content-type": "application/json" } },
    );
  }) as typeof fetch;

  const client = createV16ModelClient("deepseek-v4-1-flash-1017");
  const result = await client.complete({
    messages: [{ role: "user", content: "Plan this." }],
    tools: [taskPlanSpec],
    toolChoice: { name: "task_plan" },
    maxTokens: 2_000,
    temperature: 0.2,
    reasoningEffort: "high",
    signal: new AbortController().signal,
  });

  assert.equal(bodies.length, 1);
  const body = bodies[0];
  assert.equal(body.model, "deepseek-v4-1-flash-1017");
  assert.equal(body.reasoning_effort, "high");
  assert.deepEqual(body.tool_choice, {
    type: "function",
    function: { name: "task_plan" },
  });
  const tools = body.tools as { function: { name: string; strict?: boolean } }[];
  assert.equal(tools[0].function.name, "task_plan");
  assert.equal(tools[0].function.strict, true);
  assert.equal(result.toolCalls[0].name, "task_plan");
});
