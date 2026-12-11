import assert from "node:assert/strict";
import test from "node:test";
import { ConnectorRegistry } from "../connectors/registry";
import { EventBus, TurnEmitter } from "../events/bus";
import { MemoryEventStore } from "../events/store";
import { PermissionGate } from "../permissions/gate";
import { MemorySandbox } from "../sandbox/memory";
import { skillLoadTool } from "../tools/builtin/control";
import { ToolExecutor } from "../tools/executor";
import { ToolRegistry } from "../tools/registry";
import type { ToolContext } from "../tools/base";

test("skill_load returns full skill instructions", async () => {
  const tool = skillLoadTool([
    {
      id: "user_style",
      name: "User style",
      description: "Writing style learned from you.",
      instructions: "Use short sentences and UK spelling.",
    },
  ]);
  const result = await tool.run({ name: "User style" }, {} as ToolContext);
  assert.equal(result.ok, true);
  assert.match(result.output, /short sentences and UK spelling/);
  assert.match(tool.spec.description, /User style/);
});

test("external content args lose em dashes and known typos", async () => {
  let seen: Record<string, unknown> = {};
  const connectors = new ConnectorRegistry();
  const registry = new ToolRegistry(connectors).register({
    spec: {
      name: "mail__send",
      description: "Send a message",
      parameters: {
        type: "object",
        required: ["body"],
        properties: { body: { type: "string" } },
      },
      parallelSafe: false,
      risk: "external",
      defaultTimeoutS: 5,
      maxOutputChars: 1_000,
    },
    async run(args) {
      seen = args;
      return { ok: true, output: "sent" };
    },
  });
  const executor = new ToolExecutor(registry, {
    sandbox: new MemorySandbox(),
    workspaceRoot: "/workspace",
    emitter: new TurnEmitter(new EventBus("skills", new MemoryEventStore()), "t"),
    taskId: "task1",
    signal: new AbortController().signal,
    permissions: new PermissionGate(async () => ({ decision: "allow_once" })),
    connectors,
    files: { read: new Set(), written: new Set() },
    maxOutputChars: 2_000,
    maxOutputLines: 200,
    replan: () => {},
    askUser: async () => "yes",
    concurrency: 1,
  });
  const [result] = await executor.run([
    {
      callId: "c1",
      name: "mail__send",
      arguments: JSON.stringify({ body: "Thanks — I will recieve it." }),
    },
  ]);
  assert.equal(result?.result.ok, true);
  assert.equal(seen.body, "Thanks - I will receive it.");
});
