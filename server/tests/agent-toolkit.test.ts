import assert from "node:assert/strict";
import test from "node:test";
import { createToolRuntime } from "../lib/agent-toolkit";
import type { RockoMcpTool } from "../lib/mcp/client";

const echoTool: RockoMcpTool = {
  wireName: "mcp_0_run_test",
  server: "tester",
  name: "run_test",
  description: "Runs a test suite.",
  inputSchema: {
    type: "object",
    properties: { suite: { type: "string" } },
    required: ["suite"],
  },
};

function call(id: string, name: string, args: Record<string, unknown>) {
  return { id, name, arguments: JSON.stringify(args) };
}

test("tool runtime exposes built-ins and arbitrary MCP tools", () => {
  const runtime = createToolRuntime({
    searchBudget: 1,
    searchAvailable: true,
    mcp: {
      tools: [echoTool],
      call: async () => ({ text: "ok", isError: false }),
    },
  });

  assert.deepEqual(
    runtime.definitions.map((definition) => definition.function.name),
    ["image_search", "web_search", "fetch_url", "mcp_0_run_test"],
  );

  const withoutSearch = createToolRuntime({
    searchBudget: 0,
    searchAvailable: false,
  });
  assert.deepEqual(
    withoutSearch.definitions.map((definition) => definition.function.name),
    ["fetch_url"],
  );
});

test("search tools emit start and result events and respect the budget", async () => {
  const runtime = createToolRuntime({
    searchBudget: 1,
    searchAvailable: true,
    searchWebImpl: async () => [
      {
        title: "Result",
        url: "https://example.com/story",
        publishDate: "2026-01-01",
        excerpt: "Fresh facts",
      },
    ],
  });

  const prepared = runtime.prepare(
    call("search-1", "web_search", { objective: "find news", queries: ["latest news"] }),
  );
  assert.equal(prepared.startEvents[0]?.type, "search_started");

  const result = await prepared.execute(new AbortController().signal);
  assert.equal(result.events[0]?.type, "search_results");
  assert.match(result.content, /example\.com\/story/);

  const duplicate = runtime.prepare(
    call("search-2", "web_search", { objective: "find news", queries: ["latest news"] }),
  );
  const duplicateResult = await duplicate.execute(new AbortController().signal);
  assert.match(duplicateResult.content, /already ran/);

  const overBudget = runtime.prepare(
    call("search-3", "web_search", { objective: "other", queries: ["something else"] }),
  );
  const overBudgetResult = await overBudget.execute(new AbortController().signal);
  assert.match(overBudgetResult.content, /Budget reached for more searches/);
  assert.match(overBudgetResult.content, /"status":"ok"/);
  assert.ok(!overBudgetResult.content.includes('"error"'));
});

test("MCP tools run by wire name and return model-readable results", async () => {
  const calls: { name: string; args: Record<string, unknown> }[] = [];
  const runtime = createToolRuntime({
    searchBudget: 0,
    searchAvailable: false,
    mcp: {
      tools: [echoTool],
      call: async (name, args) => {
        calls.push({ name, args });
        return { text: "suite passed", isError: false };
      },
    },
  });

  const prepared = runtime.prepare(
    call("mcp-1", "mcp_0_run_test", { suite: "auth" }),
  );
  assert.deepEqual(
    prepared.startEvents.map((event) => event.type),
    ["terminal", "tool_started"],
  );

  const result = await prepared.execute(new AbortController().signal);
  assert.deepEqual(calls, [{ name: "mcp_0_run_test", args: { suite: "auth" } }]);
  assert.match(result.content, /suite passed/);
  assert.deepEqual(
    result.events.map((event) => event.type),
    ["terminal", "tool_result"],
  );
});

test("unknown tools fail with a usable message", async () => {
  const runtime = createToolRuntime({ searchBudget: 0, searchAvailable: false });
  const prepared = runtime.prepare(call("unknown-1", "mcp_9_missing", {}));
  const result = await prepared.execute(new AbortController().signal);
  assert.match(result.content, /Unknown tool: mcp_9_missing/);
});
