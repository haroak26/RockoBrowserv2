import assert from "node:assert/strict";
import test from "node:test";
import { ConnectorRegistry } from "../connectors/registry";
import { EventBus, TurnEmitter } from "../events/bus";
import { MemoryEventStore } from "../events/store";
import { PermissionGate } from "../permissions/gate";
import { MemorySandbox } from "../sandbox/memory";
import type { ToolContext } from "../tools/base";
import { appendTool } from "../tools/builtin/fs";

function context(sandbox: MemorySandbox): ToolContext {
  return {
    sandbox,
    workspaceRoot: sandbox.root,
    emitter: new TurnEmitter(new EventBus("append", new MemoryEventStore()), "t"),
    taskId: "t1",
    callId: "c1",
    signal: new AbortController().signal,
    permissions: new PermissionGate(async () => ({ decision: "allow_once" })),
    connectors: new ConnectorRegistry(),
    files: { read: new Set(), written: new Set() },
    maxOutputChars: 2_000,
    maxOutputLines: 200,
    replan: () => {},
    askUser: async () => "yes",
  };
}

test("append adds a section without replacing existing content", async () => {
  const sandbox = new MemorySandbox("/workspace");
  await sandbox.writeFile("script.md", "ACT ONE\n");
  const result = await appendTool().run(
    { path: "script.md", content: "ACT TWO\n" },
    context(sandbox),
  );
  assert.equal(result.ok, true);
  assert.equal(await sandbox.readFile("script.md"), "ACT ONE\nACT TWO\n");
});

test("append creates a missing file", async () => {
  const sandbox = new MemorySandbox("/workspace");
  const result = await appendTool().run(
    { path: "notes.md", content: "first line\n" },
    context(sandbox),
  );
  assert.equal(result.ok, true);
  assert.equal(await sandbox.readFile("notes.md"), "first line\n");
});
