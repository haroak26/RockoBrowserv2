import assert from "node:assert/strict";
import test, { afterEach, beforeEach } from "node:test";
import { createDefaultToolRegistry } from "../lib/rocko/v15/tools";
import sharp from "sharp";
import { parseComposioExecution } from "../lib/rocko/v15/composio-result";
import { composioRequiredQuestion } from "../lib/rocko/v15/kernel";
import type { ToolRunContext } from "../lib/rocko/v15/types";

const realFetch = globalThis.fetch;

beforeEach(() => {
  process.env.PARALLEL_API_KEY = "parallel-test";
  process.env.DAYTONA_API_KEY = "";
});

afterEach(() => {
  globalThis.fetch = realFetch;
});

function toolContext(): ToolRunContext {
  return {
    signal: new AbortController().signal,
    objective: "test",
    emit: () => {},
    nextId: (() => {
      let index = 0;
      return () => `tool_${++index}`;
    })(),
    sources: [],
    pages: [],
    seenQueries: new Set(),
    seenPages: new Set(),
    log: () => {},
  };
}

const PNG = await sharp({
  create: { width: 2, height: 2, channels: 3, background: { r: 255, g: 0, b: 0 } },
})
  .png()
  .toBuffer();

test("composio execution rejects a failed create even when the envelope says successful", () => {
  const parsed = parseComposioExecution(
    JSON.stringify({
      successful: true,
      data: {
        error_count: 1,
        success_count: 0,
        total_count: 1,
        results: [
          {
            tool_slug: "GOOGLECALENDAR_CREATE_EVENT",
            error: "missing required parameter start_time",
            response: null,
          },
        ],
      },
    }),
  );
  assert.ok(parsed);
  assert.equal(parsed.ok, false);
  assert.equal(parsed.failure, true);
  assert.match(parsed.summary, /could not complete/i);
});

test("composio execution accepts a create only with a verified id", () => {
  const parsed = parseComposioExecution(
    JSON.stringify({
      successful: true,
      data: {
        error_count: 0,
        success_count: 1,
        total_count: 1,
        results: [
          {
            tool_slug: "GOOGLECALENDAR_CREATE_EVENT",
            response: {
              id: "evt_123",
              htmlLink: "https://calendar.google.com/event?eid=evt_123",
            },
          },
        ],
      },
    }),
  );
  assert.ok(parsed);
  assert.equal(parsed.ok, true);
  assert.match(parsed.summary, /completed/i);
});

test("composio execution reports partial multi-action results", () => {
  const parsed = parseComposioExecution(
    JSON.stringify({
      successful: true,
      data: {
        error_count: 1,
        success_count: 1,
        total_count: 2,
        results: [
          { tool_slug: "GOOGLECALENDAR_LIST_EVENTS", response: { items: [] } },
          { tool_slug: "GOOGLECALENDAR_CREATE_EVENT", error: "invalid time" },
        ],
      },
    }),
  );
  assert.ok(parsed);
  assert.equal(parsed.ok, false);
  assert.equal(parsed.actions.length, 2);
  assert.match(parsed.content, /FAILED/);
});

test("view_image returns an image part to the model", async () => {
  globalThis.fetch = (async () =>
    new Response(PNG, { status: 200, headers: { "content-type": "image/png" } })) as typeof fetch;
  const tools = createDefaultToolRegistry({
    searchBudget: 1,
    pageBudget: 1,
    toolBudget: 4,
    plannedTools: false,
    includeSandbox: false,
    workspaceFiles: [
      {
        id: "img-1",
        name: "logo.png",
        type: "image/png",
        size: PNG.length,
        kind: "image",
        url: "https://8.8.8.8/logo.png",
        turn: 1,
        path: "/home/user/rocko/files/1-img-1-logo.png",
      },
    ],
  });
  const outcome = await tools.execute(
    "view_image",
    { file: "logo.png" },
    toolContext(),
  );
  assert.equal(outcome.ok, true);
  assert.equal(outcome.parts?.length, 1);
  assert.match(outcome.parts?.[0]?.image_url.url ?? "", /^data:image\/jpeg;base64,/);
  assert.match(outcome.content, /logo\.png/);
});

test("use_skill loads the saved instructions on demand", async () => {
  const tools = createDefaultToolRegistry({
    searchBudget: 1,
    pageBudget: 1,
    toolBudget: 4,
    plannedTools: false,
    includeSandbox: false,
    skills: [
      {
        name: "Launch writer",
        instructions: "Write launch copy in a calm, concrete voice.",
      },
    ],
  });
  const outcome = await tools.execute(
    "use_skill",
    { name: "launch writer" },
    toolContext(),
  );
  assert.equal(outcome.ok, true);
  assert.match(outcome.content, /calm, concrete voice/);
});

test("web_search forwards max_results and defaults to five", async () => {
  const bodies: Record<string, unknown>[] = [];
  globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
    bodies.push(JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>);
    return new Response(
      JSON.stringify({
        results: [
          {
            title: "One",
            url: "https://example.com/one",
            excerpts: ["one"],
          },
        ],
      }),
      { status: 200, headers: { "content-type": "application/json" } },
    );
  }) as typeof fetch;
  const tools = createDefaultToolRegistry({
    searchBudget: 3,
    pageBudget: 1,
    toolBudget: 4,
    plannedTools: false,
    includeSandbox: false,
    searchDefaultResults: 5,
  });
  await tools.execute("web_search", { query: "one" }, toolContext());
  await tools.execute("web_search", { query: "two", max_results: 3 }, toolContext());
  assert.deepEqual(
    bodies[0]?.advanced_settings as Record<string, unknown>,
    { max_results: 5 },
  );
  assert.deepEqual(
    bodies[1]?.advanced_settings as Record<string, unknown>,
    { max_results: 3 },
  );
});

test("calendar creates ask for a missing date instead of executing", () => {
  const question = composioRequiredQuestion("mcp_0_composio_multi_execute_tool", {
    tools: [
      {
        tool_slug: "GOOGLECALENDAR_CREATE_EVENT",
        arguments: { summary: "Post birthday card" },
      },
    ],
  });
  assert.equal(question, "What date and time should I put the event on?");
  assert.equal(
    composioRequiredQuestion("mcp_0_composio_multi_execute_tool", {
      tools: [
        {
          tool_slug: "GOOGLECALENDAR_CREATE_EVENT",
          arguments: {
            summary: "Post birthday card",
            start_time: "2026-11-26T09:00:00+00:00",
          },
        },
      ],
    }),
    null,
  );
});
