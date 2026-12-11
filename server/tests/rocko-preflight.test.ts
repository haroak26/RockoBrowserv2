import assert from "node:assert/strict";
import test, { after, beforeEach } from "node:test";
import { createTurnDecisionClient } from "../lib/rocko/v11/engine/decisions";

const realFetch = globalThis.fetch;
const savedEnv: Record<string, string | undefined> = {};

beforeEach(() => {
  for (const name of ["LIQUID_API_KEY", "LIQUID_BASE_URL", "LIQUID_DECISION_MODEL"]) {
    if (!(name in savedEnv)) savedEnv[name] = process.env[name];
  }
  process.env.LIQUID_API_KEY = "test-key";
  process.env.LIQUID_BASE_URL = "https://liquid.test";
  delete process.env.LIQUID_DECISION_MODEL;
});

after(() => {
  globalThis.fetch = realFetch;
  for (const [name, value] of Object.entries(savedEnv)) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
});

test("preflight batches tool needs and MCP server choices in one decision call", async () => {
  let requestBody: Record<string, unknown> = {};
  let calls = 0;
  globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
    calls += 1;
    requestBody = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
    return new Response(
      JSON.stringify({
        answers: {
          useful: { type: "noul", noul: 0.9 },
          mode: { type: "choice", choice: "agentic" },
          depth: { type: "choice", choice: "thorough" },
          needs_search: { type: "noul", noul: 0.81 },
          needs_sandbox: { type: "noul", noul: 0.1 },
          needs_apps: { type: "noul", noul: 0.77 },
          mcp_server_0: { type: "noul", noul: 0.88 },
          mcp_server_1: { type: "noul", noul: 0.2 },
        },
        usage: { input_tokens: 10, output_tokens: 0 },
      }),
      { status: 200, headers: { "content-type": "application/json" } },
    );
  }) as typeof fetch;

  const client = createTurnDecisionClient({
    routeTimeoutMs: 500,
    briefTimeoutMs: 500,
    completenessTimeoutMs: 500,
    preflightTimeoutMs: 500,
  });
  const result = await client.preflight({
    message: "Check my unread email and summarise it",
    prior: [],
    today: "2026-11-22",
    newChat: true,
    servers: [
      { id: "gmail", name: "Gmail MCP", url: "https://gmail.example" },
      { id: "jira", name: "Jira", url: "https://jira.example" },
    ],
    signal: new AbortController().signal,
  });

  assert.equal(calls, 1);
  assert.equal(result?.mode, "agentic");
  assert.equal(result?.depth, "thorough");
  assert.equal(result?.needsSearch, true);
  assert.equal(result?.needsSandbox, false);
  assert.equal(result?.needsApps, true);
  assert.deepEqual(result?.mcpServerIds, ["gmail"]);
  const questions = requestBody.questions as Record<string, unknown>;
  assert.ok("needs_search" in questions);
  assert.ok("needs_sandbox" in questions);
  assert.ok("needs_apps" in questions);
  assert.ok("mcp_server_0" in questions);
  assert.ok("mcp_server_1" in questions);
});
