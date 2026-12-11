import assert from "node:assert/strict";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import test, { after, beforeEach } from "node:test";
import {
  isSandboxConfigured,
  sandboxIdleTimeoutMs,
  sandboxStatus,
  startSandbox,
  runSandboxCommand,
} from "../lib/sandbox";
import { cloudflareSandboxId } from "../lib/sandbox/cloudflare";

const saved = { ...process.env };
const savedKeys = [
  "DAYTONA_API_KEY",
  "ROCKO_DAYTONA_API_KEY",
  "DAYTONA_API_URL",
  "DAYTONA_V2_API_URL",
  "DAYTONA_TARGET",
  "DAYTONA_REGION",
  "ROCKO_DAYTONA_IDLE_SECONDS",
  "SANDBOX_API_URL",
  "SANDBOX_API_KEY",
  "CLOUDFLARE_ACCOUNT_ID",
  "CLOUDFLARE_API_TOKEN",
  "ROCKO_SANDBOX_API_URL",
  "ROCKO_SANDBOX_API_KEY",
  "ROCKO_SANDBOX_CLOUDFLARE_API_URL",
  "ROCKO_SANDBOX_CLOUDFLARE_API_TOKEN",
  "ROCKO_SANDBOX_CLOUDFLARE_ACCOUNT_ID",
  "ROCKO_SANDBOX_CLOUDFLARE_WORKER",
  "ROCKO_SANDBOX_CLOUDFLARE_SUBDOMAIN",
  "ROCKO_SANDBOX_CLOUDFLARE_WORKERS_SUBDOMAIN",
  "ROCKO_SANDBOX_CLOUDFLARE_TIMEOUT_MS",
  "ROCKO_SANDBOX_CLOUDFLARE_IDLE_TIMEOUT_MS",
  "ROCKO_SANDBOX_CLOUDFLARE_TUNNEL",
  "ROCKO_CLOUDFLARE_API",
  "ROCKO_CLOUDFLARE_API_URL",
  "ROCKO_CLOUDFLARE_ACCOUNT_TOKEN",
  "ROCKO_CLOUDFLARE_BRIDGE_KEY",
  "ROCKO_CLOUDFLARE_KEY",
  "ROCKO_CLOUDFLARE_ACCOUNT_ID",
  "ROCKO_CLOUDFLARE_SUBDOMAIN",
  "ROCKO_CLOUDFLARE_WORKERS_SUBDOMAIN",
  "ROCKO_CLOUDFLARE_TIMEOUT_MS",
  "ROCKO_CLOUDFLARE_IDLE_TIMEOUT_MS",
  "ROCKO_CLOUDFLARE_TUNNEL",
  "ROCKO_SANDBOX_PROVIDER",
  "PUBLIC_URL",
];

function clearSandboxEnv(): void {
  for (const key of savedKeys) delete process.env[key];
}

beforeEach(clearSandboxEnv);

after(() => {
  for (const key of savedKeys) {
    if (saved[key] === undefined) delete process.env[key];
    else process.env[key] = saved[key];
  }
});

function sse(res: ServerResponse, events: [string, string][]): void {
  res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-cache" });
  for (const [event, data] of events) res.write(`event: ${event}\ndata: ${data}\n\n`);
  res.end();
}

async function bridgeServer(): Promise<{
  url: string;
  close: () => Promise<void>;
  requests: string[];
  authorizations: string[];
}> {
  const requests: string[] = [];
  const authorizations: string[] = [];
  const server = createServer((req: IncomingMessage, res: ServerResponse) => {
    requests.push(`${req.method} ${req.url}`);
    if (req.headers.authorization) authorizations.push(req.headers.authorization);
    if (req.url === "/v1/sandbox/rocko-test/running") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ running: true }));
      return;
    }
    if (req.url?.endsWith("/exec")) {
      let body = "";
      req.on("data", (chunk) => (body += chunk.toString()));
      req.on("end", () => {
        const command = JSON.parse(body).argv?.[2] ?? "";
        const stdout = command.includes("echo hi") ? "hi\n" : "";
        sse(res, [
          ["stdout", Buffer.from(stdout).toString("base64")],
          ["exit", JSON.stringify({ exit_code: 0 })],
        ]);
      });
      return;
    }
    if (req.url?.includes("/file/")) {
      if (req.method === "PUT") {
        req.resume();
        req.on("end", () => {
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: true }));
        });
        return;
      }
      res.writeHead(200, { "Content-Type": "application/octet-stream" });
      res.end("file contents");
      return;
    }
    if (req.url?.endsWith("/tunnel/4096")) {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ url: "https://code.example.test" }));
      return;
    }
    res.writeHead(404, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ error: "not found", code: "not_found" }));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  const port = typeof address === "object" && address ? address.port : 0;
  return {
    url: `http://127.0.0.1:${port}`,
    close: () => new Promise((resolve) => server.close(() => resolve())),
    requests,
    authorizations,
  };
}

test("no provider is reported when Daytona and Cloudflare are unconfigured", async () => {
  assert.equal(isSandboxConfigured(), false);
  const status = await sandboxStatus("user-1");
  assert.equal(status.configured, false);
  assert.equal(status.sandboxId, null);
});

test("starting or running a sandbox never pretends to work without a provider", async () => {
  await assert.rejects(() => startSandbox("user-1"), /sandbox is not configured/i);
  await assert.rejects(
    () => runSandboxCommand("user-1", { command: "echo hello" }),
    /sandbox is not configured/i,
  );
});

test("the sandbox idle window is provider-specific", () => {
  process.env.SANDBOX_API_URL = "https://bridge.example";
  process.env.SANDBOX_API_KEY = "sandbox-secret";
  assert.equal(sandboxIdleTimeoutMs(), 900_000);
  process.env.ROCKO_SANDBOX_CLOUDFLARE_IDLE_TIMEOUT_MS = "45000";
  assert.equal(sandboxIdleTimeoutMs(), 45_000);
  process.env.ROCKO_SANDBOX_CLOUDFLARE_IDLE_TIMEOUT_MS = "1000";
  assert.equal(sandboxIdleTimeoutMs(), 900_000);

  delete process.env.SANDBOX_API_URL;
  delete process.env.SANDBOX_API_KEY;
  process.env.DAYTONA_API_KEY = "test-key";
  assert.equal(sandboxIdleTimeoutMs(), 900_000);
  process.env.ROCKO_DAYTONA_IDLE_SECONDS = "120";
  assert.equal(sandboxIdleTimeoutMs(), 120_000);
});

test("a dedicated sandbox bridge key does not require the Rocko Cloudflare account", async () => {
  const bridge = await bridgeServer();
  try {
    process.env.SANDBOX_API_URL = bridge.url;
    process.env.SANDBOX_API_KEY = "sandbox-secret";
    process.env.CLOUDFLARE_ACCOUNT_ID = "rocko-account";
    process.env.CLOUDFLARE_API_TOKEN = "rocko-token";
    process.env.ROCKO_SANDBOX_PROVIDER = "cloudflare";

    assert.equal(isSandboxConfigured(), true);
    const result = await runSandboxCommand("user-1", {
      command: "echo hi",
      sandboxId: "rocko-test",
    });
    assert.equal(result.exitCode, 0);
    assert.ok(
      bridge.authorizations.every((value) => value === "Bearer sandbox-secret"),
      "the bridge must only receive the sandbox key",
    );
  } finally {
    await bridge.close();
  }
});

test("the Rocko Pages account never configures the sandbox by itself", () => {
  process.env.CLOUDFLARE_ACCOUNT_ID = "rocko-account";
  process.env.CLOUDFLARE_API_TOKEN = "rocko-token";
  assert.equal(isSandboxConfigured(), false);
});

test("the sandbox bridge key takes precedence over a Cloudflare account token", async () => {
  const bridge = await bridgeServer();
  try {
    process.env.SANDBOX_API_URL = bridge.url;
    process.env.SANDBOX_API_KEY = "sandbox-secret";
    process.env.ROCKO_SANDBOX_CLOUDFLARE_API_TOKEN = "account-token";
    process.env.ROCKO_SANDBOX_PROVIDER = "cloudflare";

    await runSandboxCommand("user-1", {
      command: "echo hi",
      sandboxId: "rocko-test",
    });
    assert.ok(bridge.authorizations.length > 0);
    assert.ok(
      bridge.authorizations.every((value) => value === "Bearer sandbox-secret"),
    );
  } finally {
    await bridge.close();
  }
});

test("Cloudflare sandbox ids are stable and bridge-safe", () => {
  const first = cloudflareSandboxId("user-1");
  assert.equal(first, cloudflareSandboxId("user-1"));
  assert.match(first, /^[a-z2-7]{1,128}$/);
  assert.notEqual(first, cloudflareSandboxId("user-2"));
});

test("Cloudflare exec streams stdout, stderr and the exit code", async () => {
  const bridge = await bridgeServer();
  try {
    process.env.SANDBOX_API_URL = bridge.url;
    process.env.SANDBOX_API_KEY = "sandbox-secret";
    process.env.ROCKO_SANDBOX_PROVIDER = "cloudflare";
    const chunks: string[] = [];
    const result = await runSandboxCommand("user-1", {
      command: "echo hi",
      sandboxId: "rocko-test",
      onStdout: (data) => chunks.push(data),
    });
    assert.equal(result.exitCode, 0);
    assert.equal(result.stdout, "hi\n");
    assert.deepEqual(chunks, ["hi\n"]);
    assert.equal(result.sandboxId, "rocko-test");
    assert.ok(bridge.requests.some((entry) => entry.endsWith("/exec")));
  } finally {
    await bridge.close();
  }
});

test("legacy ROCKO_CLOUDFLARE_* keys still reach the bridge", async () => {
  const bridge = await bridgeServer();
  try {
    process.env.ROCKO_CLOUDFLARE_API = bridge.url;
    process.env.ROCKO_CLOUDFLARE_ACCOUNT_TOKEN = "legacy-token";
    process.env.ROCKO_SANDBOX_PROVIDER = "cloudflare";
    const result = await runSandboxCommand("user-1", {
      command: "echo hi",
      sandboxId: "rocko-test",
    });
    assert.equal(result.exitCode, 0);
    assert.ok(
      bridge.authorizations.every((value) => value === "Bearer legacy-token"),
    );
  } finally {
    await bridge.close();
  }
});

test("Cloudflare file writes and reads use the workspace API", async () => {
  const bridge = await bridgeServer();
  try {
    process.env.SANDBOX_API_URL = bridge.url;
    process.env.SANDBOX_API_KEY = "sandbox-secret";
    process.env.ROCKO_SANDBOX_PROVIDER = "cloudflare";
    const { writeSandboxFile, readSandboxFile } = await import("../lib/sandbox");
    await writeSandboxFile("user-1", "/workspace/note.txt", "hello", "rocko-test");
    const read = await readSandboxFile("user-1", "/workspace/note.txt", "rocko-test");
    assert.equal(read.content, "file contents");
    assert.ok(bridge.requests.some((entry) => entry.startsWith("PUT /v1/sandbox/rocko-test/file/")));
    assert.ok(bridge.requests.some((entry) => entry.startsWith("GET /v1/sandbox/rocko-test/file/")));
  } finally {
    await bridge.close();
  }
});

test("Cloudflare download links go through the authenticated Rocko route", async () => {
  process.env.SANDBOX_API_URL = "https://bridge.example";
  process.env.SANDBOX_API_KEY = "sandbox-secret";
  process.env.PUBLIC_URL = "https://askrocko.com";
  process.env.ROCKO_SANDBOX_PROVIDER = "cloudflare";
  const { downloadSandboxFile } = await import("../lib/sandbox");
  const download = await downloadSandboxFile("user-1", "/workspace/report.csv", "rocko-test");
  assert.equal(
    download.url,
    "https://askrocko.com/api/rocko/files/download?path=%2Fworkspace%2Freport.csv&sandbox=rocko-test",
  );
});
