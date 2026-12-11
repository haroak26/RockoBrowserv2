import assert from "node:assert/strict";
import test, { afterEach } from "node:test";
import { streamMarcoReply } from "../../client/src/pages/chat/marco-stream";

const realFetch = globalThis.fetch;

afterEach(() => {
  globalThis.fetch = realFetch;
});

function sse(events: Record<string, unknown>[]): string {
  return events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join("");
}

function responseFromChunks(chunks: string[]): Response {
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(encoder.encode(chunk));
      controller.close();
    },
  });
  return new Response(stream, {
    status: 200,
    headers: { "content-type": "text/event-stream" },
  });
}

test("client stream renders work-lane commentary, reset and live final content", async () => {
  const payload = sse([
    {
      type: "plan",
      route: "web",
      thinking: true,
      adaptiveUi: false,
      source: "fallback",
      searchBudget: 6,
      verifyPremise: false,
      latencyMs: 1,
      deliverable: "answer",
      pipeline: "v15",
      lane: "work",
    },
    { type: "content", delta: "I’ll check the latest sources." },
    { type: "answer_reset", turn: 1 },
    { type: "commentary", text: "I’ll check the latest sources.", turn: 1 },
    { type: "commentary_meta", turn: 1, hasTools: true },
    { type: "search_started", id: "s1", query: "latest Mars mission", kind: "web", turn: 1 },
    {
      type: "search_results",
      id: "s1",
      query: "latest Mars mission",
      kind: "web",
      sources: [
        {
          title: "Mock source",
          url: "https://example.com/source",
          excerpt: "A mocked source.",
          publishDate: null,
        },
      ],
      turn: 1,
    },
    { type: "content", delta: "The mission " },
    { type: "content", delta: "launched successfully [1]." },
    { type: "done", turns: 2, durationMs: 10, pipeline: "v15" },
  ]);
  const cut = Math.floor(payload.length * 0.6);
  globalThis.fetch = (async () =>
    responseFromChunks([payload.slice(0, cut), payload.slice(cut)])) as typeof fetch;

  const order: string[] = [];
  let content = "";
  let commentary = "";
  const events: Record<string, unknown>[] = [];
  const sources: unknown[] = [];

  await streamMarcoReply([{ role: "user", content: "hi" }], new AbortController().signal, {
    onContent: (delta) => {
      content += delta;
      order.push("content");
    },
    onCommentary: (text) => {
      commentary += text;
      order.push("commentary");
    },
    onCommentaryMeta: () => order.push("commentary_meta"),
    onAnswerReset: () => {
      content = "";
      order.push("answer_reset");
    },
    onPlan: (decision) => {
      events.push({ type: "plan", lane: decision.lane });
      order.push("plan");
    },
    onSearchStart: () => order.push("search_started"),
    onSearchResults: (_id, found) => {
      sources.push(...found);
      order.push("search_results");
    },
    onDone: () => order.push("done"),
    onReasoning: () => {},
    onNotice: () => {},
    onSearchError: () => {},
    onToolStart: () => {},
    onToolResult: () => {},
    onTerminal: () => {},
  });

  assert.match(commentary, /latest sources/);
  assert.equal(content, "The mission launched successfully [1].");
  assert.equal(sources.length, 1);
  assert.equal(events[0]?.lane, "work");
  assert.deepEqual(order, [
    "plan",
    "content",
    "answer_reset",
    "commentary",
    "commentary_meta",
    "search_started",
    "search_results",
    "content",
    "content",
    "done",
  ]);
});

test("client stream handles commentary-only fallbacks and replace", async () => {
  const payload = sse([
    { type: "commentary", text: "Draft answer.", turn: 1 },
    { type: "replace", text: "Final answer.", final: true, turn: 1 },
    { type: "done" },
  ]);
  globalThis.fetch = (async () => responseFromChunks([payload])) as typeof fetch;

  let content = "";
  let commentary = "";
  await streamMarcoReply([{ role: "user", content: "hi" }], new AbortController().signal, {
    onContent: (delta) => {
      content += delta;
    },
    onCommentary: (text) => {
      commentary += text;
    },
    onReplace: (text) => {
      content = text;
    },
    onDone: () => {},
    onReasoning: () => {},
    onNotice: () => {},
    onSearchStart: () => {},
    onSearchResults: () => {},
    onSearchError: () => {},
    onToolStart: () => {},
    onToolResult: () => {},
    onTerminal: () => {},
  });

  assert.equal(commentary, "Draft answer.");
  assert.equal(content, "Final answer.");
});
