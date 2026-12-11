import assert from "node:assert/strict";
import { chmodSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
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
import { runV9Pipeline } from "../lib/rocko/v9/kernel";

const savedEnv: Record<string, string | undefined> = {};

function setEnv(name: string, value: string): void {
  if (!(name in savedEnv)) savedEnv[name] = process.env[name];
  process.env[name] = value;
}

beforeEach(() => {
  delete process.env.ROCKO_PIPELINE;
});

after(() => {
  for (const [name, value] of Object.entries(savedEnv)) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
  delete process.env.ROCKO_PIPELINE;
});

/**
 * A stand-in python executable: it records the prompt it was spawned with
 * and replays canned harness JSONL on stdout. argv for the fake script is
 * [execPath, scriptPath, "rocko.py", "--json", "--prompt", <prompt>], so
 * the prompt lands at process.argv[5].
 */
function fakeHarness(
  events: string[],
  options: { exitCode?: number } = {},
): { dir: string; promptFile: string; script: string } {
  const dir = mkdtempSync(path.join(tmpdir(), "rocko-v9-test-"));
  const promptFile = path.join(dir, "prompt.txt");
  const script = path.join(dir, "fake-python.cjs");
  const body = `#!/usr/bin/env node
const { writeFileSync } = require("node:fs");
const lines = ${JSON.stringify(events)};
const prompt = process.argv[5] ?? "";
try { writeFileSync(${JSON.stringify(promptFile)}, prompt); } catch {}
for (const line of lines) process.stdout.write(line + "\\n");
process.exit(${options.exitCode ?? 0});
`;
  writeFileSync(script, body);
  chmodSync(script, 0o755);
  return { dir, promptFile, script };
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
    metrics: createPipelineMetrics("v9"),
  };
  return { ctx, events };
}

function chatInput(
  messages: { role: "user" | "assistant"; content: string }[],
): ChatTurnInput {
  return { messages, clientKey: "test" };
}

test("v9 runs the harness subprocess and streams its answer", async () => {
  const harness = fakeHarness([
    '{"t":0.2,"kind":"triage","useful":true,"mode":"agentic","p_useful":0.97,"p_mode":"agentic 97%"}',
    '{"t":0.3,"kind":"decision_call","tokens":1800,"questions":["action","skill"]}',
    '{"t":0.4,"kind":"deliberation","turn":1,"text":"considering next action: search 74%"}',
    '{"t":0.5,"kind":"say","turn":1,"text":"I will look that up."}',
    '{"t":1.0,"kind":"tool","name":"web_search","ok":true,"chars":900,"arg":"benchmarks 2026","sources":[{"title":"Bench mark","url":"https://example.com/bench","excerpt":"Mock snippet"}]}',
    '{"t":1.1,"kind":"skill","name":"researching-web"}',
    '{"t":2.0,"kind":"result","text":"The answer is **42** with sources [1].","summary":{"mode":"agentic","turns":2,"actions":["search","finish"],"queries":["benchmarks"],"skills":["researching-web"],"says":["I will look that up."],"cost":0.0123,"cost_report":"$0.01"}}',
  ]);
  setEnv("ROCKO_PYTHON", harness.script);
  setEnv("ROCKO_V9_DIR", harness.dir);
  const { ctx, events } = makeContext();

  const result = await runV9Pipeline(
    chatInput([{ role: "user", content: "what is the answer?" }]),
    ctx,
  );

  assert.equal(result.completed, true);

  const plan = events.find((event) => event.type === "plan");
  if (plan?.type !== "plan") throw new Error("plan event missing");
  assert.equal(plan.pipeline, "v9");
  assert.equal(plan.route, "web");
  assert.equal(plan.lane, "agentic");
  assert.equal(plan.deliverable, "answer");

  const reasoning = events
    .filter((event) => event.type === "reasoning")
    .map((event) => (event.type === "reasoning" ? event.delta : ""))
    .join("");
  assert.match(reasoning, /Considering next action: search 74%/);

  const order = events.map((event) => event.type);
  const firstReasoning = order.indexOf("reasoning");
  const firstCommentary = order.indexOf("commentary");
  const firstSearch = order.indexOf("search_started");
  assert.ok(firstReasoning >= 0 && firstReasoning < firstCommentary);
  assert.ok(firstCommentary < firstSearch);

  const commentaries = events.filter(
    (event): event is Extract<PipelineWireEvent, { type: "commentary" }> =>
      event.type === "commentary",
  );
  assert.ok(commentaries.some((event) => event.text === "I will look that up."));
  assert.equal(events.some((event) => event.type === "activity"), false);

  const startedSearches = events.filter(
    (event): event is Extract<PipelineWireEvent, { type: "search_started" }> =>
      event.type === "search_started",
  );
  assert.equal(startedSearches.length, 1);
  assert.equal(startedSearches[0].query, "benchmarks 2026");
  assert.equal(startedSearches[0].kind, "web");
  const searchResults = events.find(
    (event): event is Extract<PipelineWireEvent, { type: "search_results" }> =>
      event.type === "search_results",
  );
  assert.equal(searchResults?.sources.length, 1);
  assert.equal(searchResults?.sources[0].url, "https://example.com/bench");
  assert.equal(searchResults?.sources[0].title, "Bench mark");
  assert.equal(events.some((event) => event.type === "notice"), false);

  const content = events
    .filter((event) => event.type === "content")
    .map((event) => (event.type === "content" ? event.delta : ""))
    .join("");
  assert.equal(content, "The answer is **42** with sources [1].");

  const done = events.find((event) => event.type === "done");
  if (done?.type !== "done") throw new Error("done event missing");
  assert.equal(done.pipeline, "v9");
  assert.equal(done.turns, 2);
  assert.deepEqual(done.skillIds, ["researching-web"]);
  assert.equal(done.verification, "verified");

  assert.ok(Math.abs(ctx.metrics.costUsd - 0.0123) < 1e-9);
  assert.equal(ctx.metrics.decisionCalls, 1);
  assert.equal(ctx.metrics.totalTokens, 1800);
  assert.equal(ctx.metrics.toolCalls, 1);
  assert.equal(ctx.metrics.outputChars, "The answer is **42** with sources [1].".length);
  assert.deepEqual(ctx.metrics.skillIds, ["researching-web"]);
});

test("v9 opens a search on tool_start and pairs the later result to it", async () => {
  const harness = fakeHarness([
    '{"t":0.1,"kind":"triage","useful":true,"mode":"agentic","p_useful":0.9,"p_mode":"agentic 90%"}',
    '{"t":0.2,"kind":"say","turn":1,"text":"I will search for that."}',
    '{"t":0.3,"kind":"tool_start","name":"web_search","arg":"benchmarks 2026"}',
    '{"t":1.0,"kind":"tool","name":"web_search","ok":true,"chars":100,"arg":"benchmarks 2026","sources":[{"title":"Bench","url":"https://example.com/bench"}]}',
    '{"t":1.2,"kind":"result","text":"Answer.","summary":{"mode":"agentic","turns":1,"actions":["search","finish"],"queries":["benchmarks 2026"],"skills":[],"says":[],"cost":0,"cost_report":"$0.00"}}',
  ]);
  setEnv("ROCKO_PYTHON", harness.script);
  setEnv("ROCKO_V9_DIR", harness.dir);
  const { ctx, events } = makeContext();

  const result = await runV9Pipeline(
    chatInput([{ role: "user", content: "answer it" }]),
    ctx,
  );

  assert.equal(result.completed, true);
  const started = events.filter(
    (event): event is Extract<PipelineWireEvent, { type: "search_started" }> =>
      event.type === "search_started",
  );
  assert.equal(started.length, 1);
  const finished = events.find(
    (event): event is Extract<PipelineWireEvent, { type: "search_results" }> =>
      event.type === "search_results",
  );
  assert.equal(finished?.id, started[0].id);
  assert.equal(finished?.sources.length, 1);
  const order = events.map((event) => event.type);
  assert.ok(order.indexOf("search_started") < order.indexOf("search_results"));
});

test("v9 forwards writer deltas as they arrive and does not resend the answer", async () => {
  const harness = fakeHarness([
    '{"t":0.1,"kind":"triage","useful":true,"mode":"agentic","p_useful":0.9,"p_mode":"agentic 90%"}',
    '{"t":0.2,"kind":"deliberation","turn":1,"text":"considering the next action: search 70%."}',
    '{"t":0.3,"kind":"say","turn":1,"text":"I will look that up."}',
    '{"t":0.9,"kind":"answer_start"}',
    '{"t":1.0,"kind":"content_delta","text":"The answer "}',
    '{"t":1.1,"kind":"content_delta","text":"is 42."}',
    '{"t":1.2,"kind":"result","text":"The answer is 42.","summary":{"mode":"agentic","turns":1,"actions":["search","finish"],"queries":[],"skills":[],"says":[],"cost":0,"cost_report":"$0.00"}}',
  ]);
  setEnv("ROCKO_PYTHON", harness.script);
  setEnv("ROCKO_V9_DIR", harness.dir);
  const { ctx, events } = makeContext();

  const result = await runV9Pipeline(
    chatInput([{ role: "user", content: "answer it" }]),
    ctx,
  );

  assert.equal(result.completed, true);
  const content = events
    .filter((event) => event.type === "content")
    .map((event) => (event.type === "content" ? event.delta : ""))
    .join("");
  assert.equal(content, "The answer is 42.");
  assert.equal(events.some((event) => event.type === "replace"), false);
  assert.ok(ctx.metrics.firstContentAt !== undefined);
  const commentaries = events.filter(
    (event): event is Extract<PipelineWireEvent, { type: "commentary" }> =>
      event.type === "commentary",
  );
  assert.ok(commentaries.some((event) => event.text === "I will look that up."));
  assert.equal(events.some((event) => event.type === "activity"), false);
});

test("v9 replaces a streamed draft with the cleaned final answer", async () => {
  const harness = fakeHarness([
    '{"t":0.1,"kind":"triage","useful":true,"mode":"agentic","p_useful":0.9,"p_mode":"agentic 90%"}',
    '{"t":1.0,"kind":"content_delta","text":"The answer is 42.\\n\\n## Sources\\n- https://example.com"}',
    '{"t":1.2,"kind":"result","text":"The answer is 42.","summary":{"mode":"agentic","turns":1,"actions":["finish"],"queries":[],"skills":[],"says":[],"cost":0,"cost_report":"$0.00"}}',
  ]);
  setEnv("ROCKO_PYTHON", harness.script);
  setEnv("ROCKO_V9_DIR", harness.dir);
  const { ctx, events } = makeContext();

  const result = await runV9Pipeline(
    chatInput([{ role: "user", content: "answer it" }]),
    ctx,
  );

  assert.equal(result.completed, true);
  const replace = events.find((event) => event.type === "replace");
  if (replace?.type !== "replace") throw new Error("replace event missing");
  assert.equal(replace.text, "The answer is 42.");
  assert.equal(replace.final, true);
});

test("v9 folds conversation history into the harness prompt", async () => {
  const harness = fakeHarness([
    '{"t":0.1,"kind":"triage","useful":true,"mode":"direct","p_useful":0.9,"p_mode":"direct 90%"}',
    '{"t":0.2,"kind":"result","text":"Follow-up answered.","summary":{"mode":"direct","turns":0,"actions":[],"queries":[],"skills":[],"says":[],"cost":0.001,"cost_report":"$0.00"}}',
  ]);
  setEnv("ROCKO_PYTHON", harness.script);
  setEnv("ROCKO_V9_DIR", harness.dir);
  const { ctx } = makeContext();

  const result = await runV9Pipeline(
    chatInput([
      { role: "user", content: "first question" },
      { role: "assistant", content: "earlier answer" },
      { role: "user", content: "latest question" },
    ]),
    ctx,
  );

  assert.equal(result.completed, true);
  const prompt = readFileSync(harness.promptFile, "utf-8");
  assert.match(prompt, /CONVERSATION SO FAR:/);
  assert.match(prompt, /User: first question/);
  assert.match(prompt, /Rocko: earlier answer/);
  assert.match(prompt, /CURRENT REQUEST:\nlatest question/);
});

test("v9 reports a harness failure without completing", async () => {
  const harness = fakeHarness([], { exitCode: 1 });
  setEnv("ROCKO_PYTHON", harness.script);
  setEnv("ROCKO_V9_DIR", harness.dir);
  const { ctx, events } = makeContext();

  const result = await runV9Pipeline(
    chatInput([{ role: "user", content: "hello" }]),
    ctx,
  );

  assert.equal(result.completed, false);
  assert.ok(ctx.metrics.fallbackReasons.includes("harness-error"));
  const error = events.find((event) => event.type === "error");
  if (error?.type !== "error") throw new Error("error event missing");
  assert.equal(typeof error.message, "string");
  assert.ok((error.message ?? "").length > 0);
  assert.equal(events.some((event) => event.type === "done"), false);
});

test("ROCKO_PIPELINE selects v9 and the registry maps it", () => {
  process.env.ROCKO_PIPELINE = "v9";
  assert.equal(selectedPipelineId(), "v9");
  process.env.ROCKO_PIPELINE = "v9.0";
  assert.equal(selectedPipelineId(), "v9");
  process.env.ROCKO_PIPELINE = "v8.5";
  assert.equal(selectedPipelineId(), "v8.5");
  assert.equal(getChatPipeline("v9").id, "v9");
});
