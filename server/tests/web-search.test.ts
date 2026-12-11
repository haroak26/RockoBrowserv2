import assert from "node:assert/strict";
import test from "node:test";
import { searchImages, searchWeb } from "../lib/web-search";

const originalFetch = globalThis.fetch;

function capture() {
  const calls: { url: string; body: Record<string, unknown> }[] = [];
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    calls.push({
      url,
      body: JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>,
    });
    if (url.includes("/v1/images/search")) {
      return new Response(
        JSON.stringify({
          results: [
            {
              title: "Bernard Arnault portrait",
              image_url: "https://example.com/portrait.jpg",
              source_page_url: "https://example.com/profile",
              width: 1200,
              height: 800,
            },
          ],
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    }
    return new Response(
      JSON.stringify({
        results: [
          {
            url: "https://example.com/profile",
            title: "Profile",
            excerpts: ["Bernard Arnault chairs LVMH."],
            publish_date: "2026-11-16",
          },
        ],
      }),
      { status: 200, headers: { "content-type": "application/json" } },
    );
  }) as typeof fetch;
  return calls;
}

test.after(() => {
  globalThis.fetch = originalFetch;
  delete process.env.PARALLEL_API_KEY;
  delete process.env.ROCKO_DECISION_MODEL;
});

test("image search uses the Parallel Images API with location and client model", async () => {
  process.env.PARALLEL_API_KEY = "parallel-test";
  process.env.ROCKO_DECISION_MODEL = "d1.2-ultra";
  delete process.env.PARALLEL_IMAGE_SEARCH_MODE;
  delete process.env.PARALLEL_IMAGE_SEARCH_MAX_RESULTS;
  const calls = capture();

  const images = await searchImages({
    objective: "A clear portrait of Bernard Arnault",
    queries: ["Bernard Arnault portrait"],
    location: "gb",
  });

  assert.equal(calls.length, 1);
  assert.match(calls[0].url, /\/v1\/images\/search$/);
  assert.deepEqual(calls[0].body.search_queries, ["Bernard Arnault portrait"]);
  assert.equal(calls[0].body.client_model, "d1.2-ultra");
  assert.equal(calls[0].body.mode, "fast");
  assert.deepEqual(calls[0].body.advanced_settings, {
    max_results: 5,
    location: "gb",
  });
  assert.equal(images.length, 1);
  assert.equal(images[0].imageUrl, "https://example.com/portrait.jpg");
  assert.equal(images[0].url, "https://example.com/profile");
  assert.equal(images[0].width, 1200);
  assert.equal(images[0].height, 800);
});

test("web search uses a five-result default and accepts a per-call count", async () => {
  process.env.PARALLEL_API_KEY = "parallel-test";
  process.env.ROCKO_DECISION_MODEL = "d1.2-ultra";
  delete process.env.PARALLEL_SEARCH_MODE;
  delete process.env.PARALLEL_SEARCH_MAX_RESULTS;
  const calls = capture();

  await searchWeb({
    objective: "Quick fact",
    queries: ["quick fact"],
    maxResults: 3,
  });

  assert.deepEqual(calls[0].body.advanced_settings, { max_results: 3 });
});

test("web search uses v1 search with the same client model and location", async () => {
  process.env.PARALLEL_API_KEY = "parallel-test";
  process.env.ROCKO_DECISION_MODEL = "d1.2-ultra";
  delete process.env.PARALLEL_SEARCH_MODE;
  delete process.env.PARALLEL_SEARCH_MAX_RESULTS;
  const calls = capture();

  const results = await searchWeb({
    objective: "Latest LVMH news",
    queries: ["LVMH latest news"],
    location: "fr",
  });

  assert.equal(calls.length, 1);
  assert.match(calls[0].url, /\/v1\/search$/);
  assert.equal(calls[0].body.client_model, "d1.2-ultra");
  assert.deepEqual(calls[0].body.advanced_settings, {
    max_results: 5,
    location: "fr",
  });
  assert.equal(results[0].url, "https://example.com/profile");
});
