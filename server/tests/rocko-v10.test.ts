import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test, { after, beforeEach } from "node:test";
import { getChatPipeline, selectedPipelineId } from "../lib/rocko";
import {
  createPipelineMetrics,
  type ChatTurnInput,
  type PipelineContext,
} from "../lib/rocko/shared/types";
import type { PipelineWireEvent } from "../lib/rocko/shared/events";
import { runV10Pipeline } from "../lib/rocko/v10/kernel";

const savedEnv: Record<string, string | undefined> = {};

function setEnv(name: string, value: string): void {
  if (!(name in savedEnv)) savedEnv[name] = process.env[name];
  process.env[name] = value;
}

beforeEach(() => {
  delete process.env.ROCKO_PIPELINE;
  delete process.env.ROCKO_V10_MODE;
  delete process.env.ROCKO_V10_RUNNER;
  delete process.env.ROCKO_V10_DIR;
});

after(() => {
  for (const [name, value] of Object.entries(savedEnv)) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
});

function fakeRunner(events: string[]): { dir: string; script: string } {
  const dir = mkdtempSync(path.join(tmpdir(), "rocko-v10-test-"));
  const script = path.join(dir, "fake-runner.mjs");
  const body = `const lines = ${JSON.stringify(events)};
for (const line of lines) process.stdout.write(line + "\\n");
process.exit(0);
`;
  writeFileSync(script, body);
  return { dir, script };
}

function makeContext(): { ctx: PipelineContext; events: PipelineWireEvent[] } {
  const events: PipelineWireEvent[] = [];
  const controller = new AbortController();
  const ctx: PipelineContext = {
    signal: controller.signal,
    write: (event) => {
      events.push(event);
    },
    abort: () => controller.abort(),
    log: () => {},
    recordBlock: () => {},
    metrics: createPipelineMetrics("v10"),
  };
  return { ctx, events };
}

function chatInput(
  messages: { role: "user" | "assistant"; content: string }[],
): ChatTurnInput {
  return { messages, clientKey: "test" };
}

test("v10 maps the Claude Agent SDK runner into the chat wire format", async () => {
  const runner = fakeRunner([
    '{"kind":"commentary","text":"I will check the sources."}',
    '{"kind":"tool_start","name":"web_search","arg":"benchmarks 2026"}',
    '{"kind":"tool","name":"web_search","ok":true,"arg":"benchmarks 2026","chars":900,"preview":"SEARCH RESULTS","sources":[{"title":"Bench mark","url":"https://example.com/bench","excerpt":"Mock snippet"}]}',
    '{"kind":"commentary","text":"I searched the web and found 1 source."}',
    '{"kind":"tool_start","name":"fetch_url","arg":"https://example.com/bench"}',
    '{"kind":"tool","name":"fetch_url","ok":true,"arg":"https://example.com/bench","chars":700,"preview":"PAGE CONTENT from https://example.com/bench"}',
    '{"kind":"content_delta","text":"The answer is **42** [1]."}',
    '{"kind":"result","text":"The answer is **42** [1].","summary":{"mode":"agentic","model":"mistral-small-2603","turns":2,"duration_ms":1200,"input_tokens":123,"output_tokens":45,"cost":0.0001,"cost_report":"$0.0001"}}',
  ]);
  setEnv("ROCKO_V10_MODE", "agentic");
  setEnv("ROCKO_V10_RUNNER", runner.script);
  setEnv("ROCKO_V10_DIR", runner.dir);
  setEnv("MISTRAL_API_KEY", "test-key");
  const { ctx, events } = makeContext();

  const result = await runV10Pipeline(
    chatInput([{ role: "user", content: "what is the answer?" }]),
    ctx,
  );

  assert.equal(result.completed, true);
  const plan = events.find((event) => event.type === "plan");
  if (plan?.type !== "plan") throw new Error("plan event missing");
  assert.equal(plan.pipeline, "v10");
  assert.equal(plan.route, "web");
  assert.equal(plan.lane, "agentic");

  const started = events.find(
    (event): event is Extract<PipelineWireEvent, { type: "search_started" }> =>
      event.type === "search_started",
  );
  assert.equal(started?.query, "benchmarks 2026");
  const results = events.find(
    (event): event is Extract<PipelineWireEvent, { type: "search_results" }> =>
      event.type === "search_results",
  );
  assert.equal(results?.sources.length, 1);
  assert.equal(results?.sources[0].url, "https://example.com/bench");

  const commentary = events
    .filter((event) => event.type === "commentary")
    .map((event) => (event.type === "commentary" ? event.text : ""));
  assert.ok(commentary.includes("I searched the web and found 1 source."));

  const toolResult = events.find(
    (event): event is Extract<PipelineWireEvent, { type: "tool_result" }> =>
      event.type === "tool_result",
  );
  assert.match(toolResult?.summary ?? "", /PAGE CONTENT/);

  const content = events
    .filter((event) => event.type === "content")
    .map((event) => (event.type === "content" ? event.delta : ""))
    .join("");
  assert.equal(content, "The answer is **42** [1].");

  const verification = events.find((event) => event.type === "verification");
  if (verification?.type !== "verification") throw new Error("verification missing");
  assert.equal(verification.label, "Claude Agent SDK · Mistral Small 4");
  assert.ok(verification.checks.some((check) => check.id === "agent_loop"));

  const done = events.find((event) => event.type === "done");
  if (done?.type !== "done") throw new Error("done event missing");
  assert.equal(done.pipeline, "v10");
  assert.equal(done.turns, 2);
  assert.deepEqual(done.skillIds, ["claude-agent-sdk"]);

  assert.equal(ctx.metrics.toolCalls, 2);
  assert.equal(ctx.metrics.totalTokens, 168);
  assert.deepEqual(ctx.metrics.skillIds, ["claude-agent-sdk"]);
});

test("v10 streams the final answer live and promotes it into content", async () => {
  const runner = fakeRunner([
    '{"kind":"commentary_delta","text":"Hello"}',
    '{"kind":"commentary_delta","text":" world."}',
    '{"kind":"promote_commentary","text":"Hello world."}',
    '{"kind":"result","text":"Hello world.","summary":{"mode":"agentic","model":"mistral-small-2603","turns":1,"duration_ms":300,"input_tokens":10,"output_tokens":3,"cost":0.00001,"cost_report":"$0.00001"}}',
  ]);
  setEnv("ROCKO_V10_MODE", "agentic");
  setEnv("ROCKO_V10_RUNNER", runner.script);
  setEnv("ROCKO_V10_DIR", runner.dir);
  setEnv("MISTRAL_API_KEY", "test-key");
  const { ctx, events } = makeContext();

  const result = await runV10Pipeline(
    chatInput([{ role: "user", content: "say hello" }]),
    ctx,
  );

  assert.equal(result.completed, true);
  const deltas = events
    .filter((event) => event.type === "commentary_delta")
    .map((event) => (event.type === "commentary_delta" ? event.delta : ""))
    .join("");
  assert.equal(deltas, "Hello world.");
  const promote = events.find((event) => event.type === "promote_commentary");
  if (promote?.type !== "promote_commentary") throw new Error("promote event missing");
  assert.equal(promote.text, "Hello world.");
  assert.equal(events.some((event) => event.type === "content"), false);
  assert.equal(events.some((event) => event.type === "replace"), false);
  assert.ok(ctx.metrics.firstContentAt !== undefined);
});

test("ROCKO_PIPELINE=v10 selects the Claude Agent SDK pipeline", () => {
  process.env.ROCKO_PIPELINE = "v10";
  assert.equal(selectedPipelineId(), "v10");
  assert.equal(getChatPipeline("v10").id, "v10");
});
