import assert from "node:assert/strict";
import test from "node:test";
import type {
  CodePart,
  CodeServerEvent,
} from "@shared/rocko-code/types";
import {
  parseCodeRepoFullName,
  parseGitHubRepoUrl,
} from "@shared/rocko-code/types";
import {
  codeModel,
  codeModels,
  normalizeCodeModelId,
  signCodeLlmToken,
  verifyCodeLlmToken,
} from "../lib/rocko-code/config";
import { buildOpencodeConfig, CODE_INSTRUCTIONS_PATH } from "../lib/rocko-code/opencode-config";
import { CodeLlmError, normalizeCodeChatBody } from "../lib/rocko-code/llm";
import {
  applyCodeEvent,
  codeMessageText,
  createCodeView,
} from "../../client/src/pages/chat/code/code-turn-machine";

function event(seq: number, body: Omit<CodeServerEvent, "seq">): CodeServerEvent {
  return { ...body, seq } as CodeServerEvent;
}

test("repo names reject traversal and malformed values", () => {
  assert.deepEqual(parseCodeRepoFullName("acme/rocket"), { owner: "acme", repo: "rocket" });
  assert.equal(parseCodeRepoFullName("acme"), null);
  assert.equal(parseCodeRepoFullName("acme/rocket/extra"), null);
  assert.equal(parseCodeRepoFullName("../rocket"), null);
  assert.equal(parseCodeRepoFullName("acme/.."), null);
  assert.equal(parseCodeRepoFullName("acme/rocket shell"), null);
});

test("pasted GitHub URLs resolve to owner, repo and branch", () => {
  assert.deepEqual(parseGitHubRepoUrl("https://github.com/acme/rocket"), {
    owner: "acme",
    repo: "rocket",
  });
  assert.deepEqual(parseGitHubRepoUrl("github.com/acme/rocket.git"), {
    owner: "acme",
    repo: "rocket",
  });
  assert.deepEqual(parseGitHubRepoUrl("git@github.com:acme/rocket.git"), {
    owner: "acme",
    repo: "rocket",
  });
  assert.deepEqual(
    parseGitHubRepoUrl("https://github.com/acme/rocket/tree/feature/ui"),
    { owner: "acme", repo: "rocket", branch: "feature/ui" },
  );
  assert.equal(parseGitHubRepoUrl("https://gitlab.com/acme/rocket"), null);
  assert.equal(parseGitHubRepoUrl("acme"), null);
});

test("LLM tokens round-trip and reject tampering", () => {
  const previous = process.env.ROCKO_CODE_TOKEN_SECRET;
  process.env.ROCKO_CODE_TOKEN_SECRET = "test-secret";
  try {
    const token = signCodeLlmToken("workspace-1", "user-1", 60_000);
    assert.deepEqual(verifyCodeLlmToken(token), {
      workspaceId: "workspace-1",
      userId: "user-1",
    });
    assert.equal(verifyCodeLlmToken(`${token}x`), null);
    assert.equal(
      verifyCodeLlmToken("v1.other.user-1.9999999999.signature"),
      null,
    );
    assert.equal(
      verifyCodeLlmToken(signCodeLlmToken("w", "u", -1_000)),
      null,
    );
  } finally {
    if (previous === undefined) delete process.env.ROCKO_CODE_TOKEN_SECRET;
    else process.env.ROCKO_CODE_TOKEN_SECRET = previous;
  }
});

test("opencode config points the harness at Rocko and keeps secrets out", () => {
  const previousOrigin = process.env.ROCKO_CODE_API_ORIGIN;
  const previousModel = process.env.ROCKO_CODE_MODEL;
  process.env.ROCKO_CODE_API_ORIGIN = "https://rocko.test";
  process.env.ROCKO_CODE_MODEL = "deepseek-v4.1-flash";
  try {
    const config = buildOpencodeConfig() as {
      model: string;
      small_model: string;
      provider: {
        rocko: {
          options: { baseURL: string; apiKey: string };
          models: Record<string, { tool_call?: boolean; reasoning?: boolean }>;
        };
      };
      permission: Record<string, string>;
      agent: Record<string, { permission?: Record<string, string>; prompt?: string }>;
      instructions: string[];
      share: string;
      autoupdate: boolean;
    };
    assert.equal(config.model, "rocko/deepseek-v4.1-flash");
    assert.equal(config.small_model, "rocko/deepseek-v4.1-flash");
    assert.equal(
      config.provider.rocko.options.baseURL,
      "https://rocko.test/api/code/llm/openai/v1",
    );
    assert.equal(config.provider.rocko.options.apiKey, "{env:ROCKO_CODE_LLM_TOKEN}");
    assert.equal(config.provider.rocko.models["deepseek-v4.1-flash"]?.tool_call, true);
    assert.equal(config.provider.rocko.models["deepseek-v4.1-flash"]?.reasoning, true);
    assert.equal(config.permission.question, "deny");
    assert.equal(config.agent.ask?.permission?.edit, "deny");
    assert.match(config.agent.ask?.prompt ?? "", /Ask mode/);
    assert.deepEqual(config.instructions, [CODE_INSTRUCTIONS_PATH]);
    assert.equal(config.share, "disabled");
    assert.equal(config.autoupdate, false);
    assert.equal(JSON.stringify(config).includes("sk-"), false);
  } finally {
    if (previousOrigin === undefined) delete process.env.ROCKO_CODE_API_ORIGIN;
    else process.env.ROCKO_CODE_API_ORIGIN = previousOrigin;
    if (previousModel === undefined) delete process.env.ROCKO_CODE_MODEL;
    else process.env.ROCKO_CODE_MODEL = previousModel;
  }
});

test("legacy Rocko Code model ids map to the OpenCode Go catalog", () => {
  const previous = process.env.ROCKO_CODE_MODEL;
  process.env.ROCKO_CODE_MODEL = "deepseek-v4-1-flash-1017";
  try {
    assert.equal(codeModel(), "deepseek-v4.1-flash");
    assert.equal(normalizeCodeModelId("mistral-medium-3-5"), "deepseek-v4-pro");
    assert.ok(codeModels().includes("deepseek-v4.1-flash"));
  } finally {
    if (previous === undefined) delete process.env.ROCKO_CODE_MODEL;
    else process.env.ROCKO_CODE_MODEL = previous;
  }
});

test("the OpenCode bridge normalizes DeepSeek reasoning and enforces the model allowlist", () => {
  const body = normalizeCodeChatBody({
    model: codeModels()[0],
    messages: [{ role: "user", content: "hello" }],
    stream: true,
    reasoning_effort: "medium",
  });
  assert.equal(body.reasoning_effort, "high");
  assert.deepEqual(body.stream_options, { include_usage: true });
  assert.throws(
    () =>
      normalizeCodeChatBody({
        model: "not-a-model",
        messages: [{ role: "user", content: "hello" }],
      }),
    (error: unknown) => error instanceof CodeLlmError && error.status === 400,
  );
  assert.throws(
    () => normalizeCodeChatBody({ model: codeModels()[0], messages: [] }),
    (error: unknown) => error instanceof CodeLlmError && error.status === 400,
  );
});

test("code turn events update messages, plans, diffs and permissions", () => {
  let view = createCodeView({ messages: [] });
  view = applyCodeEvent(
    view,
    event(1, {
      type: "message.updated",
      properties: {
        info: {
          id: "msg_1",
          sessionID: "ses_1",
          role: "user",
          time: { created: 1_000 },
        },
      },
    }),
  );
  const textPart: CodePart = {
    id: "part_1",
    sessionID: "ses_1",
    messageID: "msg_1",
    type: "text",
    text: "Add tests",
  };
  view = applyCodeEvent(
    view,
    event(2, {
      type: "message.part.updated",
      properties: { part: textPart },
    }),
  );
  assert.equal(view.messages.length, 1);
  assert.equal(codeMessageText(view.messages[0]), "Add tests");

  view = applyCodeEvent(
    view,
    event(3, {
      type: "todo.updated",
      properties: {
        sessionID: "ses_1",
        todos: [
          { id: "t1", content: "Read the suite", status: "completed", priority: "high" },
        ],
      },
    }),
  );
  assert.equal(view.todos.length, 1);

  view = applyCodeEvent(
    view,
    event(4, {
      type: "session.diff",
      properties: {
        sessionID: "ses_1",
        diff: [{ file: "src/index.ts", additions: 4, deletions: 1 }],
      },
    }),
  );
  assert.deepEqual(view.diff, [
    { file: "src/index.ts", additions: 4, deletions: 1 },
  ]);

  view = applyCodeEvent(
    view,
    event(5, {
      type: "permission.updated",
      properties: {
        id: "perm_1",
        type: "bash",
        sessionID: "ses_1",
        messageID: "msg_1",
        title: "Run tests",
        metadata: {},
        time: { created: 2_000 },
      },
    }),
  );
  assert.equal(view.permission?.id, "perm_1");
  view = applyCodeEvent(
    view,
    event(6, {
      type: "permission.replied",
      properties: { sessionID: "ses_1", permissionID: "perm_1", response: "once" },
    }),
  );
  assert.equal(view.permission, null);

  view = applyCodeEvent(view, event(7, { type: "session.idle", properties: { sessionID: "ses_1" } }));
  assert.equal(view.status, "idle");
});

test("GitHub App JWTs are RS256 and carry the app id", async () => {
  const { generateKeyPairSync } = await import("node:crypto");
  const keys = generateKeyPairSync("rsa", {
    modulusLength: 2048,
    publicKeyEncoding: { type: "spki", format: "pem" },
    privateKeyEncoding: { type: "pkcs1", format: "pem" },
  });
  const previousId = process.env.GITHUB_APP_ID;
  const previousKey = process.env.GITHUB_APP_PRIVATE_KEY;
  const previousBase64 = process.env.GITHUB_APP_PRIVATE_KEY_BASE64;
  process.env.GITHUB_APP_ID = "123456";
  process.env.GITHUB_APP_PRIVATE_KEY = keys.privateKey;
  delete process.env.GITHUB_APP_PRIVATE_KEY_BASE64;
  try {
    const { appJwt } = await import("../lib/rocko-code/github-app");
    const token = appJwt();
    const [header, payload, signature] = token.split(".");
    assert.ok(header && payload && signature);
    const decodedHeader = JSON.parse(
      Buffer.from(header, "base64url").toString("utf8"),
    ) as { alg?: string };
    const decodedPayload = JSON.parse(
      Buffer.from(payload, "base64url").toString("utf8"),
    ) as { iss?: string; exp?: number; iat?: number };
    assert.equal(decodedHeader.alg, "RS256");
    assert.equal(decodedPayload.iss, "123456");
    assert.ok((decodedPayload.exp ?? 0) > (decodedPayload.iat ?? 0));
  } finally {
    if (previousId === undefined) delete process.env.GITHUB_APP_ID;
    else process.env.GITHUB_APP_ID = previousId;
    if (previousKey === undefined) delete process.env.GITHUB_APP_PRIVATE_KEY;
    else process.env.GITHUB_APP_PRIVATE_KEY = previousKey;
    if (previousBase64 === undefined) delete process.env.GITHUB_APP_PRIVATE_KEY_BASE64;
    else process.env.GITHUB_APP_PRIVATE_KEY_BASE64 = previousBase64;
  }
});

test("part deltas append to streaming text", () => {
  let view = createCodeView({ messages: [] });
  view = applyCodeEvent(
    view,
    event(1, {
      type: "message.updated",
      properties: {
        info: {
          id: "msg_1",
          sessionID: "ses_1",
          role: "assistant",
          time: { created: 1_000 },
        },
      },
    }),
  );
  const part: CodePart = {
    id: "part_1",
    sessionID: "ses_1",
    messageID: "msg_1",
    type: "text",
    text: "Hello",
  };
  view = applyCodeEvent(
    view,
    event(2, { type: "message.part.updated", properties: { part } }),
  );
  view = applyCodeEvent(
    view,
    event(3, {
      type: "message.part.delta",
      properties: {
        sessionID: "ses_1",
        messageID: "msg_1",
        partID: "part_1",
        field: "text",
        delta: " world",
      },
    }),
  );
  assert.equal(codeMessageText(view.messages[0]), "Hello world");
});

test("tool parts stream into assistant messages without a message event first", () => {
  let view = createCodeView({ messages: [] });
  const toolPart: CodePart = {
    id: "tool_1",
    sessionID: "ses_1",
    messageID: "msg_assistant",
    type: "tool",
    callID: "call_1",
    tool: "bash",
    state: {
      status: "completed",
      input: { command: "npm test" },
      output: "ok",
    },
  };
  view = applyCodeEvent(
    view,
    event(1, {
      type: "message.part.updated",
      properties: { part: toolPart },
    }),
  );
  assert.equal(view.messages.length, 1);
  assert.equal(view.messages[0]?.parts.length, 1);
});
