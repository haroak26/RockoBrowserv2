import test from "node:test";
import assert from "node:assert/strict";

/**
 * Unit coverage for the Resend product-updates segment sync. The Resend SDK
 * talks to the global fetch, so each test stubs it and inspects the requests
 * rather than touching the real API.
 */

process.env.RESEND_API_KEY = "";
delete process.env.RESEND_PRODUCT_UPDATES_SEGMENT_ID;

const { addToProductUpdatesAudience, isProductUpdatesAudienceConfigured, removeFromProductUpdatesAudience } =
  await import("../resend");

interface CapturedCall {
  url: string;
  method: string;
  body: unknown;
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function captureFetch(responder: (call: CapturedCall, index: number) => Response) {
  const calls: CapturedCall[] = [];
  const original = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const call: CapturedCall = {
      url,
      method: (init?.method ?? "GET").toUpperCase(),
      body: init?.body ? JSON.parse(String(init.body)) : undefined,
    };
    calls.push(call);
    return responder(call, calls.length - 1);
  }) as typeof fetch;
  return {
    calls,
    restore: () => {
      globalThis.fetch = original;
    },
  };
}

test("audience sync is a no-op when the segment id is not configured", async () => {
  process.env.RESEND_API_KEY = "re_test";
  delete process.env.RESEND_PRODUCT_UPDATES_SEGMENT_ID;

  const { calls, restore } = captureFetch(() => json({}));
  try {
    assert.equal(isProductUpdatesAudienceConfigured(), false);
    assert.equal(await addToProductUpdatesAudience("ada@example.com"), false);
    assert.equal(await removeFromProductUpdatesAudience("ada@example.com"), false);
    assert.equal(calls.length, 0);
  } finally {
    restore();
  }
});

test("a new contact is created straight into the segment", async () => {
  process.env.RESEND_API_KEY = "re_test";
  process.env.RESEND_PRODUCT_UPDATES_SEGMENT_ID = "seg_test";

  const { calls, restore } = captureFetch(() => json({ id: "contact_1" }));
  try {
    assert.equal(isProductUpdatesAudienceConfigured(), true);
    assert.equal(await addToProductUpdatesAudience("ada@example.com", { firstName: "Ada" }), true);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].method, "POST");
    assert.match(calls[0].url, /\/contacts$/);
    assert.deepEqual(calls[0].body, {
      email: "ada@example.com",
      first_name: "Ada",
      segments: [{ id: "seg_test" }],
    });
  } finally {
    restore();
  }
});

test("an existing contact falls back to linking the segment", async () => {
  process.env.RESEND_API_KEY = "re_test";
  process.env.RESEND_PRODUCT_UPDATES_SEGMENT_ID = "seg_test";

  const { calls, restore } = captureFetch((_call, index) =>
    index === 0
      ? json({ name: "validation_error", message: "Contact already exists" }, 409)
      : json({ id: "contact_1" }),
  );
  try {
    assert.equal(await addToProductUpdatesAudience("ada@example.com"), true);
    assert.equal(calls.length, 2);
    assert.equal(calls[0].method, "POST");
    assert.match(calls[0].url, /\/contacts$/);
    assert.equal(calls[1].method, "POST");
    assert.match(calls[1].url, /\/contacts\/ada@example\.com\/segments\/seg_test$/);
  } finally {
    restore();
  }
});

test("toggling off removes only the segment link", async () => {
  process.env.RESEND_API_KEY = "re_test";
  process.env.RESEND_PRODUCT_UPDATES_SEGMENT_ID = "seg_test";

  const { calls, restore } = captureFetch(() =>
    json({ id: "contact_1", audienceId: "seg_test", deleted: true }),
  );
  try {
    assert.equal(await removeFromProductUpdatesAudience("ada@example.com"), true);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].method, "DELETE");
    assert.match(calls[0].url, /\/contacts\/ada@example\.com\/segments\/seg_test$/);
  } finally {
    restore();
  }
});
