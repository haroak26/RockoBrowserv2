import test from "node:test";
import assert from "node:assert/strict";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import worker from "../../workers/mcp/index";

function readBody(req: IncomingMessage): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on("data", (chunk) => chunks.push(Buffer.from(chunk)));
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", reject);
  });
}

function sendJson(res: ServerResponse, status: number, value: unknown): void {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify(value));
}

async function callJson(
  client: Client,
  name: string,
  args: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  const result = await client.callTool({ name, arguments: args });
  assert.equal(result.isError, undefined);
  const first = result.content[0];
  assert.equal(first?.type, "text");
  return JSON.parse((first as { text: string }).text) as Record<string, unknown>;
}

test("MCP server lists tools and creates workspaces with an API key", async () => {
  let base = "";
  const upstream: {
    method: string;
    path: string;
    authorization: string;
    body?: Record<string, unknown>;
  }[] = [];

  const server = createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", `http://${req.headers.host ?? "127.0.0.1"}`);
    const body = await readBody(req);

    if (
      url.pathname === "/mcp" ||
      url.pathname === "/health" ||
      url.pathname.startsWith("/.well-known/oauth-protected-resource")
    ) {
      const headers = new Headers();
      for (const [key, value] of Object.entries(req.headers)) {
        if (typeof value === "string") headers.set(key, value);
        else if (Array.isArray(value)) headers.set(key, value.join(", "));
      }
      const init: RequestInit & { duplex?: "half" } = {
        method: req.method,
        headers,
      };
      if (body.length > 0) {
        init.body = body;
        init.duplex = "half";
      }
      const response = await worker.fetch(new Request(url, init), {
        WAITIMO_API_ORIGIN: base,
        WAITIMO_SITE_ORIGIN: base,
      });
      response.headers.forEach((value, key) => res.setHeader(key, value));
      res.writeHead(response.status);
      res.end(Buffer.from(await response.arrayBuffer()));
      return;
    }

    const payload = body.length > 0 ? (JSON.parse(body.toString()) as Record<string, unknown>) : undefined;
    upstream.push({
      method: req.method ?? "GET",
      path: url.pathname,
      authorization: String(req.headers.authorization ?? ""),
      body: payload,
    });

    if (url.pathname === "/api/featured") {
      return sendJson(res, 200, {
        launches: [
          {
            id: "launch-1",
            waitlistId: "waitlist-1",
            waitlistName: "Acme waitlist",
            waitlistSlug: "acme",
            workspaceName: "Acme",
            workspaceSlug: "acme",
            title: "Acme is live",
            description: "A launch",
            usersNeeded: 100,
            joined: 10,
            votes: 3,
            comments: 1,
            createdAt: new Date().toISOString(),
          },
        ],
      });
    }

    if (url.pathname === "/api/projects" && req.method === "GET") {
      return sendJson(res, 200, [
        {
          id: "6a3f5fdc-5f67-4d1b-a6a1-0f8f3c5f3f01",
          name: "Acme",
          slug: "acme",
          role: "owner",
        },
      ]);
    }

    if (url.pathname === "/api/projects" && req.method === "POST") {
      return sendJson(res, 201, {
        id: "6a3f5fdc-5f67-4d1b-a6a1-0f8f3c5f3f01",
        name: payload?.name ?? "Acme",
        slug: "acme",
        role: "owner",
        domain: "acme.com",
        tagline: payload?.tagline ?? null,
        description: null,
        brandColor: "#aabbcc",
      });
    }

    return sendJson(res, 404, { message: "Not found" });
  });

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  const transport = new StreamableHTTPClientTransport(
    new URL(`${base}/mcp?key=wmcp_test_key`),
  );
  const client = new Client({ name: "waitimo-mcp-test", version: "1.0.0" });

  try {
    const resourceMetadata = (await (
      await fetch(`${base}/.well-known/oauth-protected-resource`)
    ).json()) as {
      resource: string;
      authorization_servers: string[];
      scopes_supported: string[];
    };
    assert.equal(resourceMetadata.resource, base);
    assert.deepEqual(resourceMetadata.authorization_servers, [base]);
    assert.deepEqual(resourceMetadata.scopes_supported, ["read", "write"]);

    await client.connect(transport);

    const tools = await client.listTools();
    const names = tools.tools.map((tool) => tool.name);
    assert.ok(names.includes("create_workspace"));
    assert.ok(names.includes("create_waitlist"));
    assert.ok(names.includes("list_workspaces"));
    assert.ok(names.includes("get_stack"));

    const created = await callJson(client, "create_workspace", {
      name: "Acme",
      domain: "https://www.acme.com",
      tagline: "Launch early access",
      brandColor: "#ABC",
    });
    assert.equal(created.created, true);
    assert.equal(created.name, "Acme");
    assert.equal(created.slug, "acme");
    assert.equal(created.siteUrl, "https://acme.askrocko.site");

    const createCall = upstream.find(
      (entry) => entry.method === "POST" && entry.path === "/api/projects",
    );
    assert.ok(createCall);
    assert.equal(createCall.authorization, "Bearer wmcp_test_key");
    assert.equal(createCall.body?.tagline, "Launch early access");

    const workspaces = await callJson(client, "list_workspaces", {});
    assert.equal(workspaces.count, 1);

    const stack = await callJson(client, "get_stack", {});
    assert.equal(stack.count, 1);

    const missingKey = new Client({ name: "waitimo-mcp-test", version: "1.0.0" });
    await missingKey.connect(
      new StreamableHTTPClientTransport(new URL(`${base}/mcp`)),
    );
    const denied = await missingKey.callTool({
      name: "create_workspace",
      arguments: { name: "No key" },
    });
    assert.equal(denied.isError, true);
    await missingKey.close();
  } finally {
    await client.close();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test("ChatGPT plugin manifest and OpenAPI stay in sync", async () => {
  const fs = await import("node:fs/promises");
  const path = await import("node:path");

  const publicManifest = JSON.parse(
    await fs.readFile(path.resolve("client/public/.well-known/ai-plugin.json"), "utf8"),
  ) as { api?: { url?: string }; auth?: { type?: string; client_url?: string } };
  const pluginManifest = JSON.parse(
    await fs.readFile(path.resolve("chatgpt-plugin/.well-known/ai-plugin.json"), "utf8"),
  ) as unknown;
  assert.deepEqual(pluginManifest, publicManifest);
  assert.equal(publicManifest.api?.url, "https://askrocko.com/openapi.json");
  assert.equal(publicManifest.auth?.type, "oauth");
  assert.equal(publicManifest.auth?.client_url, "https://askrocko.com/oauth/authorize");

  const publicSpec = JSON.parse(
    await fs.readFile(path.resolve("client/public/openapi.json"), "utf8"),
  ) as {
    paths: Record<string, Record<string, { operationId?: string }>>;
    components: { schemas: Record<string, unknown> };
  };
  const pluginSpec = JSON.parse(
    await fs.readFile(path.resolve("chatgpt-plugin/openapi.json"), "utf8"),
  ) as unknown;
  assert.deepEqual(pluginSpec, publicSpec);
  assert.equal(publicSpec.paths["/api/projects"]?.post?.operationId, "createWorkspace");
  assert.ok(publicSpec.components.schemas.CreateWorkspaceInput);
  assert.ok(publicSpec.paths["/api/waitlists"]?.post);
  assert.equal(
    publicSpec.paths["/api/waitlists/{waitlistId}/status"]?.patch?.operationId,
    "updateWaitlistStatus",
  );

  for (const asset of ["chatgptlogo.svg", "opencode-logo.svg", "opencode-icon.png"]) {
    await fs.access(path.resolve("client/public", asset));
  }
});
