import assert from "node:assert/strict";
import test from "node:test";
import type { UserMcpServerConfig } from "@shared/schema";
import {
  createUserMcpServer,
  deleteUserMcpServer,
  enabledUserMcpServers,
  normalizeMcpHeaders,
  normalizeMcpServerName,
  normalizeMcpServerUrl,
  updateUserMcpServer,
} from "../lib/mcp/user-servers";
import { storage } from "../storage";
import {
  parseMcpSelection,
  selectMcpServers,
  wantsMcpTools,
} from "../lib/rocko/v12/mcp-select";

function server(overrides: Partial<UserMcpServerConfig>): UserMcpServerConfig {
  return {
    id: "s1",
    name: "Notion",
    url: "https://mcp.example.com/mcp",
    enabled: true,
    createdAt: "2026-11-21T00:00:00.000Z",
    updatedAt: "2026-11-21T00:00:00.000Z",
    ...overrides,
  };
}

test("user MCP server validation accepts public http(s) URLs", () => {
  assert.equal(normalizeMcpServerUrl("https://mcp.notion.com/mcp"), "https://mcp.notion.com/mcp");
  assert.equal(normalizeMcpServerUrl("http://localhost:3000/mcp"), "http://localhost:3000/mcp");
  assert.equal(normalizeMcpServerUrl("ftp://example.com"), null);
  assert.equal(normalizeMcpServerUrl("https://user:pass@example.com"), null);
  assert.equal(normalizeMcpServerUrl("not a url"), null);
});

test("user MCP headers and names are bounded and cleaned", () => {
  assert.deepEqual(normalizeMcpHeaders({ Authorization: "Bearer token", Empty: "" }), {
    Authorization: "Bearer token",
  });
  assert.equal(normalizeMcpHeaders("x"), undefined);
  assert.equal(normalizeMcpServerName("  Notion  ", "https://x.dev"), "Notion");
  assert.equal(normalizeMcpServerName("", "https://mcp.example.com/mcp"), "mcp.example.com");
});

test("only enabled user MCP servers reach the chat pipeline", () => {
  const enabled = enabledUserMcpServers({
    uiPreferences: {
      mcpServers: [
        server({ id: "on" }),
        server({ id: "off", name: "Linear", enabled: false }),
      ],
    },
  });
  assert.deepEqual(enabled.map((entry) => entry.id), ["on"]);
});

test("user MCP servers can be created, toggled and removed", async () => {
  let prefs: Record<string, unknown> = {};
  const originalGet = storage.getUserById;
  const originalUpdate = storage.updateUser;
  (storage as any).getUserById = async () => ({
    id: "u1",
    uiPreferences: prefs,
  });
  (storage as any).updateUser = async (_id: string, data: { uiPreferences?: Record<string, unknown> }) => {
    if (data.uiPreferences) prefs = data.uiPreferences;
    return { id: "u1", uiPreferences: prefs };
  };
  try {
    const created = await createUserMcpServer("u1", {
      name: "Notion",
      url: "https://mcp.example.com/mcp",
      headers: { Authorization: "Bearer token" },
    });
    assert.equal(created.name, "Notion");
    assert.equal(created.enabled, true);
    assert.deepEqual(created.headers, { Authorization: "Bearer token" });
    const updated = await updateUserMcpServer("u1", created.id, { enabled: false });
    assert.equal(updated.enabled, false);
    assert.equal(enabledUserMcpServers({ uiPreferences: prefs as any }).length, 0);
    await deleteUserMcpServer("u1", created.id);
    assert.deepEqual(prefs.mcpServers, []);
  } finally {
    (storage as any).getUserById = originalGet;
    (storage as any).updateUser = originalUpdate;
  }
});

test("MCP intent recognises explicit MCP and configured server names", () => {
  assert.equal(wantsMcpTools("use MCP to list my pages", [server({})]).explicit, true);
  assert.equal(wantsMcpTools("list my Notion pages", [server({})]).wanted, true);
  assert.equal(wantsMcpTools("write a haiku", [server({})]).wanted, false);
});

test("MCP selection parsing only accepts configured ids", () => {
  const servers = [server({ id: "a" }), server({ id: "b", name: "Linear" })];
  assert.deepEqual(
    parseMcpSelection('{"servers":["b","missing"]}', servers).map((entry) => entry.id),
    ["b"],
  );
  assert.deepEqual(parseMcpSelection("not json", servers), []);
});

test("MCP selection does not call a model when only one server is enabled", async () => {
  const selection = await selectMcpServers({
    message: "Use MCP",
    servers: [server({})],
    explicit: true,
    signal: new AbortController().signal,
  });
  assert.equal(selection.called, false);
  assert.deepEqual(selection.servers.map((entry) => entry.id), ["s1"]);
});
