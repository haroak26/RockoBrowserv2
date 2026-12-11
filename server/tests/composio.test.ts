import assert from "node:assert/strict";
import test, { after, beforeEach } from "node:test";
import {
  composioAppMatches,
  composioConnectedToolkits,
  composioConnections,
  composioConnectorServer,
  composioMode,
  disconnectComposioToolkit,
  resetComposioCachesForTests,
  startComposioConnection,
  wantsComposioTools,
} from "../lib/composio";

const savedKey = process.env.COMPOSIO_API_KEY;
const savedBase = process.env.COMPOSIO_API_BASE;
const originalFetch = globalThis.fetch;

interface Call {
  url: string;
  method: string;
  body: unknown;
  headers: Record<string, string>;
}

function mockFetch(
  handler: (call: Call) => { status?: number; body: unknown },
): Call[] {
  const calls: Call[] = [];
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    const headers = new Headers(init?.headers);
    const call: Call = {
      url,
      method: init?.method ?? "GET",
      body: init?.body ? JSON.parse(String(init.body)) : undefined,
      headers: Object.fromEntries(headers.entries()),
    };
    calls.push(call);
    const result = handler(call);
    return new Response(JSON.stringify(result.body), {
      status: result.status ?? 200,
      headers: { "Content-Type": "application/json" },
    });
  }) as typeof fetch;
  return calls;
}

beforeEach(() => {
  process.env.COMPOSIO_API_KEY = "test-composio-key";
  process.env.COMPOSIO_API_BASE = "https://composio.test/api/v3.1";
  resetComposioCachesForTests();
});

after(() => {
  globalThis.fetch = originalFetch;
  if (savedKey === undefined) delete process.env.COMPOSIO_API_KEY;
  else process.env.COMPOSIO_API_KEY = savedKey;
  if (savedBase === undefined) delete process.env.COMPOSIO_API_BASE;
  else process.env.COMPOSIO_API_BASE = savedBase;
});

test("app intent picks up common connector requests", () => {
  assert.equal(wantsComposioTools("Check my email and reply", ["gmail"]), true);
  assert.equal(wantsComposioTools("What's on my calendar tomorrow?", ["googlecalendar"]), true);
  assert.equal(wantsComposioTools("Summarize the latest issues in my repo", ["github"]), true);
  assert.equal(wantsComposioTools("Explain quantum tunnelling", ["gmail"]), false);
  assert.equal(wantsComposioTools("Check my email", []), false);
});

test("consumer keys use the Composio Connect MCP endpoint", async () => {
  process.env.COMPOSIO_API_KEY = "ck_test";
  resetComposioCachesForTests();
  assert.equal(composioMode(), "consumer");
  const server = await composioConnectorServer("user-1", ["gmail"]);
  assert.ok(server);
  assert.equal(server.url, "https://connect.composio.dev/mcp");
  assert.equal(server.headers?.["x-consumer-api-key"], "ck_test");
});

test("connections only include active supported toolkits", async () => {
  mockFetch((call) => {
    assert.match(call.url, /\/connected_accounts\?/);
    assert.equal(call.headers["x-api-key"], "test-composio-key");
    return {
      body: {
        items: [
          { id: "ca_1", toolkit: { slug: "gmail" }, status: "ACTIVE", alias: "work" },
          { id: "ca_2", toolkit: { slug: "googledrive" }, status: "INITIATED" },
          { id: "ca_3", toolkit: { slug: "unknown_app" }, status: "ACTIVE" },
          { id: "ca_4", toolkit: { slug: "slack" }, status: "ACTIVE", is_disabled: true },
        ],
      },
    };
  });

  const connections = await composioConnections("user-1");
  assert.deepEqual(connections, [
    { toolkit: "gmail", status: "ACTIVE", accountId: "ca_1", alias: "work" },
    {
      toolkit: "hackernews",
      status: "ACTIVE",
      accountId: "hackernews:no-auth",
      alias: null,
    },
  ]);

  resetComposioCachesForTests();
  mockFetch(() => ({
    body: {
      items: [
        { id: "ca_1", toolkit: { slug: "gmail" }, status: "ACTIVE" },
        { id: "ca_2", toolkit: { slug: "github" }, status: "ACTIVE" },
      ],
    },
  }));
  assert.deepEqual(await composioConnectedToolkits("user-1"), [
    "gmail",
    "github",
    "hackernews",
  ]);
});

test("connect reuses a managed auth config and returns the OAuth link", async () => {
  const calls = mockFetch((call) => {
    if (call.url.includes("/auth_configs?")) {
      return { body: { items: [{ id: "ac_gmail", status: "ENABLED" }] } };
    }
    if (call.url.endsWith("/connected_accounts/link")) {
      return {
        status: 201,
        body: { redirect_url: "https://connect.composio.dev/link/abc", connected_account_id: "ca_9" },
      };
    }
    throw new Error(`Unexpected URL ${call.url}`);
  });

  const link = await startComposioConnection(
    "user-1",
    "gmail",
    "https://rocko.test/build/connectors?connected=gmail",
  );
  assert.equal(link.redirectUrl, "https://connect.composio.dev/link/abc");
  assert.equal(link.connectedAccountId, "ca_9");
  const linkCall = calls.find((call) => call.url.endsWith("/connected_accounts/link"));
  assert.ok(linkCall);
  assert.deepEqual(linkCall.body, {
    auth_config_id: "ac_gmail",
    user_id: "user-1",
    callback_url: "https://rocko.test/build/connectors?connected=gmail",
  });
});

test("a Composio session becomes an authenticated MCP server", async () => {
  const calls = mockFetch((call) => {
    assert.ok(call.url.endsWith("/tool_router/session"));
    assert.deepEqual(call.body, {
      user_id: "user-1",
      toolkits: { enable: ["gmail", "slack"] },
    });
    return {
      status: 201,
      body: { mcp: { url: "https://mcp.composio.test/session/1" } },
    };
  });

  const server = await composioConnectorServer("user-1", ["slack", "gmail"]);
  assert.ok(server);
  assert.equal(server.url, "https://mcp.composio.test/session/1");
  assert.equal(server.headers?.["x-api-key"], "test-composio-key");

  await composioConnectorServer("user-1", ["gmail", "slack"]);
  assert.equal(calls.length, 1, "session is cached");
});

test("connected app names match requested connectors", () => {
  assert.equal(composioAppMatches("Gmail", ["gmail"]), true);
  assert.equal(composioAppMatches("Google Calendar", ["googlecalendar"]), true);
  assert.equal(composioAppMatches("Drive", ["googledrive"]), true);
  assert.equal(composioAppMatches("Notion", ["gmail", "googlecalendar"]), false);
  assert.equal(composioAppMatches("MCP server", []), false);
});

test("disconnect removes every account for the toolkit", async () => {
  const calls = mockFetch((call) => {
    if (call.method === "GET") {
      return {
        body: {
          items: [
            { id: "ca_1", toolkit: { slug: "gmail" }, status: "ACTIVE" },
            { id: "ca_2", toolkit: { slug: "gmail" }, status: "ACTIVE" },
          ],
        },
      };
    }
    return { body: { ok: true } };
  });

  await disconnectComposioToolkit("user-1", "gmail");
  const deletes = calls.filter((call) => call.method === "DELETE").map((call) => call.url);
  assert.deepEqual(deletes.sort(), [
    "https://composio.test/api/v3.1/connected_accounts/ca_1",
    "https://composio.test/api/v3.1/connected_accounts/ca_2",
  ]);
});
