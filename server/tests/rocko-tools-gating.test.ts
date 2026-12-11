import assert from "node:assert/strict";
import test from "node:test";
import { createDefaultToolRegistry } from "../lib/rocko/v11/engine/tools";
import type { ToolRunContext } from "../lib/rocko/v11/engine/types";

function registry(input: {
  includeSearch?: boolean;
  includeRead?: boolean;
  includeSandbox?: boolean;
}) {
  return createDefaultToolRegistry({
    searchBudget: 1,
    pageBudget: 1,
    toolBudget: 1,
    plannedTools: false,
    sandboxKey: "tool-gating-test",
    ...input,
  });
}

function context(): ToolRunContext {
  return {
    signal: new AbortController().signal,
    objective: "test",
    emit: () => {},
    nextId: () => "test_1",
    sources: [],
    pages: [],
    log: () => {},
  };
}

test("tool gating removes unused tool categories from the schema list", () => {
  const saved = process.env.DAYTONA_API_KEY;
  process.env.DAYTONA_API_KEY = "test-key";
  try {
    const full = registry({});
    const fullNames = full.specs().map((spec) => spec.name);
    assert.ok(fullNames.includes("web_search"));
    assert.ok(fullNames.includes("read_page"));
    assert.ok(fullNames.includes("sandbox_exec"));

    const gated = registry({
      includeSearch: false,
      includeRead: false,
      includeSandbox: false,
    });
    const gatedNames = gated.specs().map((spec) => spec.name);
    assert.equal(gatedNames.includes("web_search"), false);
    assert.equal(gatedNames.includes("read_page"), false);
    assert.equal(gatedNames.some((name) => name.startsWith("sandbox_")), false);
    assert.ok(gatedNames.includes("calculator"));
  } finally {
    if (saved === undefined) delete process.env.DAYTONA_API_KEY;
    else process.env.DAYTONA_API_KEY = saved;
  }
});

test("a gated tool refuses execution instead of silently running", async () => {
  const gated = registry({ includeSearch: false });
  const outcome = await gated.execute("web_search", { query: "anything" }, context());
  assert.equal(outcome.ok, false);
  assert.equal(outcome.summary, "Not enabled");
  assert.match(outcome.content, /not enabled/);
});
