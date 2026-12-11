import assert from "node:assert/strict";
import test from "node:test";
import sharp from "sharp";
import type { ChatMessage, ModelChunk, ModelClient, ToolSpec } from "../models/client";
import { clearImageNoteCache, RockbotImageReader } from "../../server/lib/rocko/rockbot/images";
import { createPipelineMetrics } from "../../server/lib/rocko/shared/types";

class NotesClient implements ModelClient {
  readonly endpoint = {
    provider: "ollama" as const,
    model: "notes",
    baseUrl: "http://fake",
    apiKey: "fake",
  };
  readonly model = "notes";
  seen: ChatMessage[][] = [];

  async *stream(messages: ChatMessage[], _tools?: ToolSpec[] | null): AsyncIterable<ModelChunk> {
    this.seen.push(messages);
    yield { kind: "text", delta: "A green circle with no visible text." };
    yield {
      kind: "usage",
      usage: { prompt_tokens: 20, completion_tokens: 8, total_tokens: 28 },
    };
    yield { kind: "done", finishReason: "stop" };
  }
}

function context() {
  return {
    signal: new AbortController().signal,
    write: () => {},
    abort: () => {},
    log: () => {},
    recordBlock: () => {},
    metrics: createPipelineMetrics("rockbot"),
  };
}

test("image reader sends a compressed data URL and caches notes", async () => {
  clearImageNoteCache();
  const png = await sharp({
    create: {
      width: 2,
      height: 2,
      channels: 3,
      background: { r: 40, g: 140, b: 60 },
    },
  })
    .png()
    .toBuffer();
  const originalFetch = globalThis.fetch;
  let fetches = 0;
  globalThis.fetch = (async () => {
    fetches += 1;
    return new Response(new Uint8Array(png), {
      status: 200,
      headers: {
        "content-type": "image/png",
        "content-length": String(png.length),
      },
    });
  }) as typeof fetch;

  try {
    const client = new NotesClient();
    const ctx = context();
    const reader = new RockbotImageReader({
      client,
      signal: ctx.signal,
      context: ctx as never,
    });
    const image = {
      id: "image-1",
      name: "sample-brand.png",
      type: "image/png",
      size: png.length,
      kind: "image" as const,
      url: "https://example.test/sample-brand.png",
      turn: 1,
    };
    const first = await reader.read(image);
    assert.match(first ?? "", /green circle/i);
    assert.equal(fetches, 1);
    assert.equal(client.seen.length, 1);
    const content = client.seen[0]?.[1]?.content;
    assert.ok(Array.isArray(content));
    const imagePart = content.find((part) => part.type === "image_url");
    assert.ok(imagePart && imagePart.type === "image_url");
    assert.match(imagePart.image_url.url, /^data:image\/jpeg;base64,/);
    assert.doesNotMatch(imagePart.image_url.url, /example\.test/);

    const second = await reader.read(image);
    assert.equal(second, first);
    assert.equal(client.seen.length, 1);
    assert.equal(fetches, 1);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
