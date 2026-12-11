import assert from "node:assert/strict";
import test from "node:test";
import type { UserMcpServerConfig } from "@shared/schema";
import { detectMissingMcpRequest } from "../lib/mcp/connect-request";

function server(overrides: Partial<UserMcpServerConfig>): UserMcpServerConfig {
  return {
    id: "s1",
    name: "Notion",
    url: "https://mcp.notion.com/mcp",
    enabled: true,
    createdAt: "2026-11-22T00:00:00.000Z",
    updatedAt: "2026-11-22T00:00:00.000Z",
    ...overrides,
  };
}

test("asks for setup for any named MCP, not just a fixed list", () => {
  for (const [prompt, expected] of [
    ["Connect to Resend MCP.", "Resend"],
    ["connect to resend", "Resend"],
    ["Use my Notion connector to list my pages.", "Notion"],
    ["Set up PostHog MCP.", "PostHog"],
    ["Hook up Acme Robotics MCP.", "Acme Robotics"],
    ["Can you add the Foobar server as an MCP?", "Foobar"],
    ["Integrate Sentry mcp for me.", "Sentry"],
    ["Resend MCP", "Resend"],
    ["Use the MCP for Notion.", "Notion"],
    ["Set up an MCP server for Acme Robotics.", "Acme Robotics"],
  ] as const) {
    const missing = detectMissingMcpRequest(prompt, []);
    assert.equal(missing?.name, expected, prompt);
  }
});

test("does not ask for setup when a matching server is enabled", () => {
  assert.equal(
    detectMissingMcpRequest("Search my Notion pages for launch notes.", [server({})]),
    null,
  );
  assert.equal(
    detectMissingMcpRequest("Use Google Drive to find the deck.", [
      server({ id: "g", name: "Drive", url: "https://mcp.example.com/drive" }),
    ]),
    null,
  );
  assert.equal(
    detectMissingMcpRequest("Connect to Resend MCP.", [
      server({ id: "r", name: "Resend", url: "https://mcp.resend.com/mcp" }),
    ]),
    null,
  );
  assert.equal(
    detectMissingMcpRequest("Use my Acme connector.", [
      server({ id: "a", name: "Acme Tools", url: "https://mcp.acme.dev/mcp" }),
    ]),
    null,
  );
});

test("offers to enable a matching server that is turned off", () => {
  const missing = detectMissingMcpRequest("Use my Notion connector.", [
    server({ enabled: false }),
  ]);
  assert.equal(missing?.name, "Notion");
  assert.equal(missing?.serverId, "s1");
  assert.match(missing?.reason ?? "", /turned off/);
});

test("ignores informational MCP and connector questions", () => {
  assert.equal(detectMissingMcpRequest("What is MCP?", []), null);
  assert.equal(detectMissingMcpRequest("How do connectors work?", []), null);
  assert.equal(detectMissingMcpRequest("Why does my GitHub action fail?", []), null);
  assert.equal(detectMissingMcpRequest("How do I connect to Resend MCP?", []), null);
  assert.equal(detectMissingMcpRequest("Use linear regression to predict sales.", []), null);
  assert.equal(detectMissingMcpRequest("Create a neon sign design.", []), null);
});

test("asks for setup on an explicit MCP request with no name", () => {
  assert.equal(detectMissingMcpRequest("Use MCP to list my pages.", [])?.name, "MCP server");
  assert.equal(
    detectMissingMcpRequest("Use MCP to list my pages.", [server({ name: "Acme" })]),
    null,
  );
  assert.equal(detectMissingMcpRequest("MCP is great", []), null);
});

test("distinguishes explicit setup from using a named app", () => {
  assert.equal(
    detectMissingMcpRequest("Use Gmail connector to find the receipt.", [])?.kind,
    "usage",
  );
  assert.equal(
    detectMissingMcpRequest("Use my Notion connector to list my pages.", [])?.kind,
    "usage",
  );
  assert.equal(detectMissingMcpRequest("Connect to Resend MCP.", [])?.kind, "setup");
  assert.equal(detectMissingMcpRequest("Set up PostHog MCP.", [])?.kind, "setup");
});
