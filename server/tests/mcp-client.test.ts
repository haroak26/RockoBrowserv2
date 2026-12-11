import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import test from "node:test";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import {
  configuredMcpServers,
  openMcpSandbox,
  parseMcpServerConfig,
} from "../lib/mcp/client";

test("parseMcpServerConfig keeps valid remote servers and caps the list", () => {
  const configs = parseMcpServerConfig(
    JSON.stringify([
      {
        name: "Notion",
        url: "https://mcp.notion.com/mcp",
        headers: { Authorization: "Bearer test", ignored: 3 },
      },
      { name: "Notion", url: "https://mcp.example.com/mcp" },
      { url: "http://localhost:3000/mcp" },
      { name: "fourth", url: "https://mcp.fourth.com/mcp" },
    ]),
  );

  assert.equal(configs.length, 3);
  assert.deepEqual(configs[0], {
    name: "notion",
    url: "https://mcp.notion.com/mcp",
    headers: { Authorization: "Bearer test" },
  });
  assert.equal(configs[1].name, "notion_2");
  assert.equal(configs[2].name, "localhost");
});

test("parseMcpServerConfig ignores malformed and non-http entries", () => {
  assert.deepEqual(parseMcpServerConfig(""), []);
  assert.deepEqual(parseMcpServerConfig("not json"), []);
  assert.deepEqual(parseMcpServerConfig('{"url":"https://x.com"}'), []);
  assert.deepEqual(
    parseMcpServerConfig(
      JSON.stringify([
        { url: "file:///etc/passwd" },
        { url: "ftp://example.com" },
        { name: "missing-url" },
      ]),
    ),
    [],
  );
});

test("configuredMcpServers reads ROCKO_MCP_SERVERS", () => {
  const previous = process.env.ROCKO_MCP_SERVERS;
  process.env.ROCKO_MCP_SERVERS = JSON.stringify([
    { name: "docs", url: "https://mcp.example.com/mcp" },
  ]);
  try {
    const configs = configuredMcpServers();
    assert.equal(configs.length, 1);
    assert.equal(configs[0].name, "docs");
  } finally {
    if (previous === undefined) delete process.env.ROCKO_MCP_SERVERS;
    else process.env.ROCKO_MCP_SERVERS = previous;
  }
});

test("openMcpSandbox is a no-op without configured servers", async () => {
  const previous = process.env.ROCKO_MCP_SERVERS;
  delete process.env.ROCKO_MCP_SERVERS;
  try {
    assert.equal(await openMcpSandbox(() => {}), null);
  } finally {
    if (previous !== undefined) process.env.ROCKO_MCP_SERVERS = previous;
  }
});

test("openMcpSandbox calls tools on a loopback MCP server", async () => {
  const server = new McpServer({ name: "test-mcp", version: "1.0.0" });
  server.tool("ping", "Ping the test server", async () => ({
    content: [{ type: "text" as const, text: "pong" }],
  }));
  const transport = new StreamableHTTPServerTransport({
    sessionIdGenerator: () => randomUUID(),
  });
  await server.connect(transport);
  const httpServer = createServer((req, res) => {
    void transport.handleRequest(req, res);
  });
  await new Promise<void>((resolve) => httpServer.listen(0, "127.0.0.1", resolve));
  const address = httpServer.address();
  const port = typeof address === "object" && address ? address.port : 0;

  const previous = process.env.ROCKO_MCP_SERVERS;
  process.env.ROCKO_MCP_SERVERS = JSON.stringify([
    { name: "local", url: `http://127.0.0.1:${port}/mcp` },
  ]);

  try {
    const sandbox = await openMcpSandbox(() => {});
    assert.ok(sandbox);
    assert.equal(sandbox.tools.length, 1);
    assert.equal(sandbox.tools[0].wireName, "mcp_0_ping");
    const result = await sandbox.call("mcp_0_ping", {});
    assert.equal(result.isError, false);
    assert.equal(result.text, "pong");
    await sandbox.close();
  } finally {
    if (previous === undefined) delete process.env.ROCKO_MCP_SERVERS;
    else process.env.ROCKO_MCP_SERVERS = previous;
    await new Promise<void>((resolve) => httpServer.close(() => resolve()));
    await transport.close();
    await server.close();
  }
});
