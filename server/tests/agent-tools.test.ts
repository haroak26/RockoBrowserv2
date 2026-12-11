import assert from "node:assert/strict";
import test from "node:test";
import { AgentToolError, fetchPageText } from "../lib/agent-tools";

const originalFetch = globalThis.fetch;

function restoreFetch(): void {
  globalThis.fetch = originalFetch;
}

function htmlResponse(html: string): Response {
  return new Response(html, {
    status: 200,
    headers: { "content-type": "text/html; charset=utf-8" },
  });
}

test("fetchPageText reads a public page and strips it to text", async (t) => {
  t.after(restoreFetch);
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    assert.equal(String(input), "https://93.184.216.34/story");
    return htmlResponse(
      "<html><head><title>Quarterly update</title><style>.x{}</style></head><body><h1>Revenue up</h1><p>Revenue grew 18% this quarter.</p><script>alert(1)</script></body></html>",
    );
  }) as typeof fetch;

  const page = await fetchPageText("https://93.184.216.34/story");

  assert.equal(page.title, "Quarterly update");
  assert.match(page.text, /Revenue up/);
  assert.match(page.text, /Revenue grew 18% this quarter\./);
  assert.doesNotMatch(page.text, /alert\(1\)/);
  assert.doesNotMatch(page.text, /\.x\{\}/);
});

test("fetchPageText follows a public redirect", async (t) => {
  t.after(restoreFetch);
  let calls = 0;
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    calls += 1;
    if (String(input) === "https://93.184.216.34/start") {
      return new Response(null, {
        status: 302,
        headers: { location: "/final" },
      });
    }
    assert.equal(String(input), "https://93.184.216.34/final");
    return htmlResponse("<title>Final page</title><p>Done.</p>");
  }) as typeof fetch;

  const page = await fetchPageText("https://93.184.216.34/start");

  assert.equal(calls, 2);
  assert.equal(page.title, "Final page");
  assert.equal(page.url, "https://93.184.216.34/final");
  assert.match(page.text, /Done\./);
});

test("fetchPageText blocks private and local addresses", async (t) => {
  t.after(restoreFetch);
  let calls = 0;
  globalThis.fetch = (async () => {
    calls += 1;
    throw new Error("should not fetch");
  }) as typeof fetch;

  for (const url of [
    "http://localhost/",
    "http://127.0.0.1/",
    "http://169.254.169.254/latest/meta-data",
    "http://192.168.1.1/",
    "file:///etc/passwd",
  ]) {
    await assert.rejects(() => fetchPageText(url), AgentToolError, url);
  }
  assert.equal(calls, 0);
});

test("fetchPageText rejects pages that are not readable text", async (t) => {
  t.after(restoreFetch);
  globalThis.fetch = (async () =>
    new Response("%PDF-1.7", {
      status: 200,
      headers: { "content-type": "application/pdf" },
    })) as typeof fetch;

  await assert.rejects(
    () => fetchPageText("https://93.184.216.34/file.pdf"),
    AgentToolError,
  );
});
