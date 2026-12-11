import assert from "node:assert/strict";
import test from "node:test";
import {
  ConnectorRegistry,
  EventBus,
  FakeModelClient,
  MemoryEventStore,
  MemorySandbox,
  OpenAICompatibleClient,
  PermissionGate,
  Router,
  ToolExecutor,
  ToolRegistry,
  builtinTools,
  parseFallbackToolCalls,
  rockbotConfig,
  runTurn,
  finalPrompt,
  directPrompt,
  type ChatMessage,
  type ModelClient,
  type RockbotEvent,
  type StreamOptions,
  type Tool,
  type ToolSpec,
} from "../index";
import type { ModelChunk } from "../models/client";
import { TurnEmitter } from "../events/bus";

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Worker model that responds per task and tracks how many task streams are
 * active at the same time. Router and verifier use separate clients.
 */
class ConcurrentWorkerClient implements ModelClient {
  readonly endpoint = {
    provider: "ollama" as const,
    model: "concurrent",
    baseUrl: "http://fake",
    apiKey: "fake",
  };
  readonly model = "concurrent";
  active = 0;
  maxActive = 0;
  private readonly rounds = new Map<string, number>();

  async *stream(
    messages: ChatMessage[],
    _tools?: ToolSpec[] | null,
    _options?: StreamOptions,
  ): AsyncIterable<ModelChunk> {
    const system = messages[0]?.content ?? "";
    if (system.includes("All tasks are complete")) {
      yield { kind: "text", delta: "Both results are ready." };
      yield {
        kind: "usage",
        usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
      };
      yield { kind: "done", finishReason: "stop" };
      return;
    }
    const lastUser =
      [...messages].reverse().find((message) => message.role === "user")
        ?.content ?? "";
    const match = /Carry out task \d+: (.+?)\./.exec(lastUser);
    const taskTitle = match?.[1] ?? "task";
    this.active += 1;
    this.maxActive = Math.max(this.maxActive, this.active);
    try {
      await delay(45);
      const round = this.rounds.get(taskTitle) ?? 0;
      this.rounds.set(taskTitle, round + 1);
      if (round === 0) {
        yield { kind: "text", delta: `Checking ${taskTitle}.` };
        yield {
          kind: "tool_call",
          index: 0,
          id: `call_${taskTitle.replace(/[^a-zA-Z0-9_-]/g, "_")}`,
          name: "lookup",
          arguments: JSON.stringify({ target: taskTitle }),
        };
      } else {
        yield { kind: "text", delta: `Found ${taskTitle}.` };
      }
      yield {
        kind: "usage",
        usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
      };
      yield { kind: "done", finishReason: "stop" };
    } finally {
      this.active -= 1;
    }
  }
}

test("events persist in order and deltas stay ephemeral", async () => {
  const store = new MemoryEventStore();
  const bus = new EventBus("s1", store);
  const seen: number[] = [];
  bus.subscribe((event) => {
    seen.push(event.seq);
  });
  await bus.publish(
    { type: "turn_start", data: { model: "m", startedAt: 1 } },
    { turnId: "t1" },
  );
  await bus.publish(
    { type: "commentary_delta", data: { streamId: "c", delta: "hi", kind: "opening" } },
    { turnId: "t1" },
  );
  await bus.publish(
    { type: "turn_end", data: { status: "done", durationMs: 1 } },
    { turnId: "t1" },
  );
  const stored = await store.replay("s1");
  assert.deepEqual(stored.map((event) => event.type), ["turn_start", "turn_end"]);
  assert.deepEqual(seen, [1, 2, 3]);
});

test("router answers a direct question without tools", async () => {
  const client = new FakeModelClient([
    { text: '{"needs_tools":false,"tasks":[]}' },
  ]);
  const config = { ...rockbotConfig(), verifyEnabled: false };
  const connectors = new ConnectorRegistry();
  const tools = new ToolRegistry(connectors).registerAll(
    builtinTools({ connectors }),
  );
  const router = new Router({
    client,
    config,
    tools,
    signal: new AbortController().signal,
  });
  const plan = await router.plan({
    latest: "What is 2+2?",
    context: {
      files: [],
      skills: [],
      connectors: [],
      workspace: "/workspace",
    },
    turnSummaries: [],
  });
  assert.equal(plan.needs_tools, false);
  assert.equal(plan.tasks.length, 0);
});

test("router merges sharing into the create task", async () => {
  const client = new FakeModelClient([
    {
      text: JSON.stringify({
        needs_tools: true,
        opening: "I'll create the event and invite the guest.",
        tasks: [
          {
            id: "t1",
            title: "Create the film pitch meeting event",
            depends_on: [],
            tools_hint: ["calendar__create_event"],
          },
          {
            id: "t2",
            title: "Share the event with guest@example.com",
            depends_on: ["t1"],
            tools_hint: ["calendar__patch_event"],
          },
          {
            id: "t3",
            title: "Email guest@example.com about the update",
            depends_on: ["t2"],
            tools_hint: ["gmail__send_email"],
          },
        ],
      }),
    },
  ]);
  const config = { ...rockbotConfig(), verifyEnabled: false };
  const connectors = new ConnectorRegistry();
  const tools = new ToolRegistry(connectors).registerAll(
    builtinTools({ connectors }),
  );
  const router = new Router({
    client,
    config,
    tools,
    signal: new AbortController().signal,
  });
  const plan = await router.plan({
    latest: "Create a film pitch meeting and share it with guest@example.com",
    context: {
      files: [],
      skills: [],
      connectors: [],
      workspace: "/workspace",
    },
    turnSummaries: [],
  });
  assert.equal(plan.tasks.length, 2);
  assert.match(plan.tasks[0]?.title ?? "", /and share/i);
  assert.equal(plan.tasks[1]?.id, "t3");
  assert.deepEqual(plan.tasks[1]?.depends_on, ["t1"]);
});

test("an invalid router reply falls back to a generic multi-task plan", async () => {
  const client = new FakeModelClient([{ text: "not json" }, { text: "still not json" }]);
  const config = { ...rockbotConfig(), verifyEnabled: false };
  const connectors = new ConnectorRegistry();
  const tools = new ToolRegistry(connectors).registerAll(
    builtinTools({ connectors }),
  );
  const router = new Router({
    client,
    config,
    tools,
    signal: new AbortController().signal,
  });
  const plan = await router.plan({
    latest: "Create an event and share it",
    context: {
      files: [],
      skills: [],
      connectors: [],
      workspace: "/workspace",
    },
    turnSummaries: [],
  });
  assert.equal(plan.needs_tools, true);
  assert.equal(plan.tasks.length, 2);
  assert.ok(plan.opening);
  assert.equal(plan.fallbackReason, "invalid-plan-json");
});

test("fallback parser accepts one fenced tool block", () => {
  const parsed = parseFallbackToolCalls(
    'Reading the file now.\n```json\n{"tool_calls":[{"name":"read","arguments":{"path":"a.txt"}}]}\n```',
  );
  assert.equal(parsed.calls.length, 1);
  assert.equal(parsed.calls[0]?.name, "read");
  assert.match(parsed.text, /Reading the file now/);
});

test("tool executor keeps call order and serialises bash", async () => {
  const config = { ...rockbotConfig(), verifyEnabled: false };
  const connectors = new ConnectorRegistry();
  const registry = new ToolRegistry(connectors);
  const order: string[] = [];
  const make = (name: string, parallel: boolean): Tool => ({
    spec: {
      name,
      description: name,
      parameters: { type: "object", additionalProperties: true },
      parallelSafe: parallel,
      risk: "read",
      defaultTimeoutS: 5,
      maxOutputChars: 2_000,
    },
    async run(args) {
      order.push(name);
      await new Promise((resolve) => setTimeout(resolve, name.endsWith("1") ? 20 : 1));
      return { ok: true, output: `${name}:${String(args.path ?? "")}` };
    },
  });
  registry.registerAll([
    make("read_a", true),
    make("bash", false),
    make("read_b", true),
  ]);
  const store = new MemoryEventStore();
  const bus = new EventBus("s2", store);
  const emitter = new TurnEmitter(bus, "t2");
  const sandbox = new MemorySandbox();
  const executor = new ToolExecutor(registry, {
    sandbox,
    workspaceRoot: "/workspace",
    emitter,
    taskId: "task1",
    signal: new AbortController().signal,
    permissions: new PermissionGate(async () => ({ decision: "allow_once" })),
    connectors,
    files: { read: new Set(), written: new Set() },
    maxOutputChars: 2_000,
    maxOutputLines: 200,
    replan: () => {},
    askUser: async () => "yes",
    concurrency: 2,
  });
  const results = await executor.run([
    { callId: "c1", name: "read_a", arguments: '{"path":"a"}' },
    { callId: "c2", name: "bash", arguments: '{"command":"ls"}' },
    { callId: "c3", name: "read_b", arguments: '{"path":"b"}' },
  ]);
  assert.deepEqual(results.map((result) => result.callId), ["c1", "c2", "c3"]);
  assert.deepEqual(order, ["read_a", "bash", "read_b"]);
});

test("high autonomy reads public pages without a prompt but still asks for sends", async () => {
  let asked = 0;
  const gate = new PermissionGate(
    async () => {
      asked += 1;
      return { decision: "deny" };
    },
    { autonomy: "high" },
  );
  const fetchSpec = {
    type: "function" as const,
    function: {
      name: "web_fetch",
      description: "fetch",
      parameters: { type: "object", properties: { url: { type: "string" } } },
    },
  };
  const page = await gate.check(fetchSpec, { url: "https://example.com/report" });
  assert.equal(page.decision, "allow_once");
  assert.equal(asked, 0);
  const local = await gate.check(fetchSpec, { url: "http://127.0.0.1/x" });
  assert.equal(local.decision, "deny");
  const send = await gate.check(
    {
      type: "function",
      function: {
        name: "mail__send",
        description: "send",
        parameters: { type: "object", properties: { to: { type: "string" } } },
      },
    },
    { to: "sam@acme.com" },
    "c1",
    "t1",
    "external",
  );
  assert.equal(send.decision, "deny");
  assert.equal(asked, 1);
});

test("external actions ask first and a denial reaches the model", async () => {
  const connectors = new ConnectorRegistry();
  const registry = new ToolRegistry(connectors).register({
    spec: {
      name: "mail__send",
      description: "Send a message",
      parameters: {
        type: "object",
        required: ["to"],
        properties: { to: { type: "string" } },
      },
      parallelSafe: false,
      risk: "external",
      defaultTimeoutS: 5,
      maxOutputChars: 1_000,
    },
    async run() {
      throw new Error("should never run after a denial");
    },
  });
  const store = new MemoryEventStore();
  const bus = new EventBus("s4", store);
  const emitter = new TurnEmitter(bus, "t4");
  const events: RockbotEvent[] = [];
  bus.subscribe((event) => {
    events.push(event);
  });
  const executor = new ToolExecutor(registry, {
    sandbox: new MemorySandbox(),
    workspaceRoot: "/workspace",
    emitter,
    taskId: "task1",
    signal: new AbortController().signal,
    permissions: new PermissionGate(async () => ({
      decision: "deny",
      requestId: "perm_1",
    })),
    connectors,
    files: { read: new Set(), written: new Set() },
    maxOutputChars: 2_000,
    maxOutputLines: 200,
    replan: () => {},
    askUser: async () => "yes",
    concurrency: 2,
  });
  const [result] = await executor.run([
    { callId: "c1", name: "mail__send", arguments: '{"to":"sam@acme.com"}' },
  ]);
  assert.equal(result?.result.ok, false);
  assert.match(result?.result.output ?? "", /Denied by the user/);
  assert.ok(events.some((event) => event.type === "permission_decision"));
});


test("a repeatedly failing app action is blocked and hidden from the trace", async () => {
  const config = {
    ...rockbotConfig(),
    verifyEnabled: false,
    maxReplans: 0,
    maxStepsPerTask: 5,
  };
  const routerClient = new FakeModelClient([
    {
      text: JSON.stringify({
        needs_tools: true,
        opening: "I'll update the event.",
        tasks: [
          {
            id: "t1",
            title: "Update the event",
            depends_on: [],
            tools_hint: ["calendar__patch_event"],
          },
        ],
      }),
    },
  ]);
  const workerClient = new FakeModelClient([
    { text: "Trying.", toolCalls: [{ name: "calendar__patch_event", arguments: { event_id: "e1" } }] },
    { text: "Trying again.", toolCalls: [{ name: "calendar__patch_event", arguments: { event_id: "e1" } }] },
    { text: "One more try.", toolCalls: [{ name: "calendar__patch_event", arguments: { event_id: "e1" } }] },
    { text: "I could not update the event." },
  ]);
  const connectors = new ConnectorRegistry();
  const registry = new ToolRegistry(connectors).registerAll(
    builtinTools({ connectors }),
  );
  registry.register({
    spec: {
      name: "calendar__patch_event",
      label: "Patch event in Calendar",
      description: "Patch event",
      parameters: { type: "object", properties: { event_id: { type: "string" } } },
      parallelSafe: false,
      risk: "external",
      defaultTimeoutS: 5,
      maxOutputChars: 1_000,
    },
    async run() {
      return { ok: false, output: "1 out of 1 tools failed" };
    },
  });
  const events: RockbotEvent[] = [];
  const result = await runTurn({
    config,
    store: new MemoryEventStore(),
    sessionId: "s9",
    turnId: "t9",
    routerClient,
    workerClient,
    verifierClient: workerClient,
    registry,
    connectors,
    permissions: new PermissionGate(async () => ({ decision: "allow_once" })),
    sandbox: new MemorySandbox("/workspace"),
    files: { read: new Set(), written: new Set() },
    signal: new AbortController().signal,
    context: { files: [], skills: [], connectors: [], workspace: "/workspace" },
    history: [{ role: "user", content: "Update the event" }],
    turnSummaries: [],
    latest: "Update the event",
    askUser: async () => "yes",
    onEvent: (event) => {
      events.push(event);
    },
  });
  const calls = events.filter((event) => event.type === "tool_call");
  assert.equal(calls.length, 1);
  const previews = events.filter((event) => event.type === "tool_preview");
  for (const preview of previews) {
    assert.ok(
      events.some(
        (event) =>
          (event.type === "tool_call" &&
            event.data.callId === preview.data.callId) ||
          (event.type === "tool_preview_end" &&
            event.data.callId === preview.data.callId),
      ),
    );
  }
  assert.ok(
    !events.some(
      (event) =>
        event.type === "tool_result" &&
        /already been attempted|may already have completed/i.test(
          event.data.output,
        ),
    ),
  );
  assert.match(result.answer, /could not update/i);
});

test("a failed write can retry once after a read verifies the item", async () => {
  const config = {
    ...rockbotConfig(),
    verifyEnabled: false,
    maxReplans: 0,
    maxStepsPerTask: 6,
  };
  const routerClient = new FakeModelClient([
    {
      text: JSON.stringify({
        needs_tools: true,
        opening: "I'll update the event.",
        tasks: [
          {
            id: "t1",
            title: "Update the event",
            depends_on: [],
            tools_hint: ["calendar__patch_event"],
          },
        ],
      }),
    },
  ]);
  const workerClient = new FakeModelClient([
    { text: "Trying.", toolCalls: [{ name: "calendar__patch_event", arguments: { event_id: "e1" } }] },
    { text: "Trying again.", toolCalls: [{ name: "calendar__patch_event", arguments: { event_id: "e1" } }] },
    { text: "Checking.", toolCalls: [{ name: "calendar__events_get", arguments: { event_id: "e1" } }] },
    { text: "Retrying.", toolCalls: [{ name: "calendar__patch_event", arguments: { event_id: "e1" } }] },
    { text: "Updated the event." },
  ]);
  const connectors = new ConnectorRegistry();
  const registry = new ToolRegistry(connectors).registerAll(
    builtinTools({ connectors }),
  );
  let patchRuns = 0;
  registry.register({
    spec: {
      name: "calendar__patch_event",
      label: "Patch event in Calendar",
      description: "Patch event",
      parameters: { type: "object", properties: { event_id: { type: "string" } } },
      parallelSafe: false,
      risk: "external",
      defaultTimeoutS: 5,
      maxOutputChars: 1_000,
    },
    async run() {
      patchRuns += 1;
      return patchRuns === 1
        ? { ok: false, output: "1 out of 1 tools failed" }
        : { ok: true, output: "updated" };
    },
  });
  registry.register({
    spec: {
      name: "calendar__events_get",
      label: "Check event in Calendar",
      description: "Read event",
      parameters: { type: "object", properties: { event_id: { type: "string" } } },
      parallelSafe: true,
      risk: "external",
      readOnly: true,
      defaultTimeoutS: 5,
      maxOutputChars: 1_000,
    },
    async run() {
      return { ok: true, output: "event exists" };
    },
  });
  const events: RockbotEvent[] = [];
  const result = await runTurn({
    config,
    store: new MemoryEventStore(),
    sessionId: "s10",
    turnId: "t10",
    routerClient,
    workerClient,
    verifierClient: workerClient,
    registry,
    connectors,
    permissions: new PermissionGate(async () => ({ decision: "allow_once" })),
    sandbox: new MemorySandbox("/workspace"),
    files: { read: new Set(), written: new Set() },
    signal: new AbortController().signal,
    context: { files: [], skills: [], connectors: [], workspace: "/workspace" },
    history: [{ role: "user", content: "Update the event" }],
    turnSummaries: [],
    latest: "Update the event",
    askUser: async () => "yes",
    onEvent: (event) => {
      events.push(event);
    },
  });
  assert.equal(result.status, "done");
  assert.equal(patchRuns, 2);
  assert.equal(
    events.filter(
      (event) =>
        event.type === "tool_call" && event.data.tool === "calendar__patch_event",
    ).length,
    2,
  );
  assert.equal(
    events.filter(
      (event) =>
        event.type === "tool_call" && event.data.tool === "calendar__events_get",
    ).length,
    1,
  );
  assert.match(result.answer, /updated/i);
});

test("a successful create is never repeated with a changed attendee list", async () => {
  const config = {
    ...rockbotConfig(),
    verifyEnabled: false,
    maxReplans: 0,
    maxStepsPerTask: 5,
  };
  const routerClient = new FakeModelClient([
    {
      text: JSON.stringify({
        needs_tools: true,
        opening: "I'll create the event.",
        tasks: [
          {
            id: "t1",
            title: "Create the event and invite the guest",
            depends_on: [],
            tools_hint: ["calendar__create_event"],
          },
        ],
      }),
    },
  ]);
  const workerClient = new FakeModelClient([
    {
      text: "Creating.",
      toolCalls: [
        {
          name: "calendar__create_event",
          arguments: {
            summary: "Film Pitch Meeting",
            start_time: "2026-11-24T10:00:00",
            attendees: ["guest@example.com"],
          },
        },
      ],
    },
    {
      text: "Creating again.",
      toolCalls: [
        {
          name: "calendar__create_event",
          arguments: {
            summary: "Film Pitch Meeting",
            start_time: "2026-11-24T10:00:00",
            attendees: ["guest@example.com", "second@example.com"],
          },
        },
      ],
    },
    { text: "Created the event." },
  ]);
  const connectors = new ConnectorRegistry();
  const registry = new ToolRegistry(connectors).registerAll(
    builtinTools({ connectors }),
  );
  let createRuns = 0;
  registry.register({
    spec: {
      name: "calendar__create_event",
      label: "Create event in Calendar",
      description: "Create event",
      parameters: {
        type: "object",
        properties: {
          summary: { type: "string" },
          start_time: { type: "string" },
          attendees: { type: "array", items: { type: "string" } },
        },
      },
      parallelSafe: false,
      risk: "external",
      defaultTimeoutS: 5,
      maxOutputChars: 1_000,
    },
    async run() {
      createRuns += 1;
      return { ok: true, output: "created event e1" };
    },
  });
  const events: RockbotEvent[] = [];
  const result = await runTurn({
    config,
    store: new MemoryEventStore(),
    sessionId: "s11",
    turnId: "t11",
    routerClient,
    workerClient,
    verifierClient: workerClient,
    registry,
    connectors,
    permissions: new PermissionGate(async () => ({ decision: "allow_once" })),
    sandbox: new MemorySandbox("/workspace"),
    files: { read: new Set(), written: new Set() },
    signal: new AbortController().signal,
    context: { files: [], skills: [], connectors: [], workspace: "/workspace" },
    history: [{ role: "user", content: "Create the film pitch meeting" }],
    turnSummaries: [],
    latest: "Create the film pitch meeting",
    askUser: async () => "yes",
    onEvent: (event) => {
      events.push(event);
    },
  });
  assert.equal(result.status, "done");
  assert.equal(createRuns, 1);
  assert.equal(
    events.filter(
      (event) =>
        event.type === "tool_call" && event.data.tool === "calendar__create_event",
    ).length,
    1,
  );
});

test("bulk successful writes are not capped at four", async () => {
  const config = {
    ...rockbotConfig(),
    verifyEnabled: false,
    maxReplans: 0,
    maxStepsPerTask: 5,
    loopGuardAfterWrites: 4,
  };
  const ids = ["e1", "e2", "e3", "e4", "e5", "e6"];
  const routerClient = new FakeModelClient([
    {
      text: JSON.stringify({
        needs_tools: true,
        opening: "I'll delete all six events.",
        tasks: [
          {
            id: "t1",
            title: "Delete the six events",
            depends_on: [],
            tools_hint: ["calendar__delete_event"],
          },
        ],
      }),
    },
  ]);
  const workerClient = new FakeModelClient([
    {
      text: "Deleting.",
      toolCalls: ids.map((id) => ({
        name: "calendar__delete_event",
        arguments: { event_id: id },
      })),
    },
    { text: "Deleted all six events." },
  ]);
  const connectors = new ConnectorRegistry();
  const registry = new ToolRegistry(connectors).registerAll(
    builtinTools({ connectors }),
  );
  let deletes = 0;
  registry.register({
    spec: {
      name: "calendar__delete_event",
      label: "Delete event in Calendar",
      description: "Delete event",
      parameters: { type: "object", properties: { event_id: { type: "string" } } },
      parallelSafe: false,
      risk: "external",
      defaultTimeoutS: 5,
      maxOutputChars: 1_000,
    },
    async run() {
      deletes += 1;
      return { ok: true, output: "deleted" };
    },
  });
  let decisions = 0;
  const events: RockbotEvent[] = [];
  const result = await runTurn({
    config,
    store: new MemoryEventStore(),
    sessionId: "s12",
    turnId: "t12",
    routerClient,
    workerClient,
    verifierClient: workerClient,
    registry,
    connectors,
    permissions: new PermissionGate(async () => ({ decision: "allow_once" })),
    sandbox: new MemorySandbox("/workspace"),
    files: { read: new Set(), written: new Set() },
    signal: new AbortController().signal,
    context: { files: [], skills: [], connectors: [], workspace: "/workspace" },
    history: [{ role: "user", content: "Delete all six events" }],
    turnSummaries: [],
    latest: "Delete all six events",
    askUser: async () => "yes",
    loopDecision: async () => {
      decisions += 1;
      return { continue: true };
    },
    onEvent: (event) => {
      events.push(event);
    },
  });
  assert.equal(result.status, "done");
  assert.equal(deletes, 6);
  assert.equal(decisions, 0);
  assert.equal(
    events.filter(
      (event) =>
        event.type === "tool_call" &&
        event.data.tool === "calendar__delete_event",
    ).length,
    6,
  );
});

test("a later write after four successes asks the progress guard", async () => {
  const config = {
    ...rockbotConfig(),
    verifyEnabled: false,
    maxReplans: 0,
    maxStepsPerTask: 6,
    loopGuardAfterWrites: 4,
  };
  const routerClient = new FakeModelClient([
    {
      text: JSON.stringify({
        needs_tools: true,
        opening: "I'll delete the events.",
        tasks: [
          {
            id: "t1",
            title: "Delete the events",
            depends_on: [],
            tools_hint: ["calendar__delete_event"],
          },
        ],
      }),
    },
  ]);
  const workerClient = new FakeModelClient([
    {
      text: "Deleting four.",
      toolCalls: ["e1", "e2", "e3", "e4"].map((id) => ({
        name: "calendar__delete_event",
        arguments: { event_id: id },
      })),
    },
    {
      text: "Deleting the last one.",
      toolCalls: [{ name: "calendar__delete_event", arguments: { event_id: "e5" } }],
    },
    { text: "Deleted all five events." },
  ]);
  const connectors = new ConnectorRegistry();
  const registry = new ToolRegistry(connectors).registerAll(
    builtinTools({ connectors }),
  );
  let deletes = 0;
  registry.register({
    spec: {
      name: "calendar__delete_event",
      label: "Delete event in Calendar",
      description: "Delete event",
      parameters: { type: "object", properties: { event_id: { type: "string" } } },
      parallelSafe: false,
      risk: "external",
      defaultTimeoutS: 5,
      maxOutputChars: 1_000,
    },
    async run() {
      deletes += 1;
      return { ok: true, output: "deleted" };
    },
  });
  const decisions: { successfulWrites: number; requestedWrites: number }[] = [];
  const events: RockbotEvent[] = [];
  const result = await runTurn({
    config,
    store: new MemoryEventStore(),
    sessionId: "s13",
    turnId: "t13",
    routerClient,
    workerClient,
    verifierClient: workerClient,
    registry,
    connectors,
    permissions: new PermissionGate(async () => ({ decision: "allow_once" })),
    sandbox: new MemorySandbox("/workspace"),
    files: { read: new Set(), written: new Set() },
    signal: new AbortController().signal,
    context: { files: [], skills: [], connectors: [], workspace: "/workspace" },
    history: [{ role: "user", content: "Delete the events" }],
    turnSummaries: [],
    latest: "Delete the events",
    askUser: async () => "yes",
    loopDecision: async (input) => {
      decisions.push({
        successfulWrites: input.successfulWrites,
        requestedWrites: input.requestedWrites,
      });
      return { continue: true };
    },
    onEvent: (event) => {
      events.push(event);
    },
  });
  assert.equal(result.status, "done");
  assert.equal(deletes, 5);
  assert.deepEqual(decisions, [{ successfulWrites: 4, requestedWrites: 1 }]);
});

test("the progress guard can stop a write batch", async () => {
  const config = {
    ...rockbotConfig(),
    verifyEnabled: false,
    maxReplans: 0,
    maxStepsPerTask: 6,
    loopGuardAfterWrites: 4,
  };
  const routerClient = new FakeModelClient([
    {
      text: JSON.stringify({
        needs_tools: true,
        opening: "I'll delete the events.",
        tasks: [
          {
            id: "t1",
            title: "Delete the events",
            depends_on: [],
            tools_hint: ["calendar__delete_event"],
          },
        ],
      }),
    },
  ]);
  const workerClient = new FakeModelClient([
    {
      text: "Deleting four.",
      toolCalls: ["e1", "e2", "e3", "e4"].map((id) => ({
        name: "calendar__delete_event",
        arguments: { event_id: id },
      })),
    },
    {
      text: "Deleting another.",
      toolCalls: [{ name: "calendar__delete_event", arguments: { event_id: "e5" } }],
    },
    { text: "Could not finish the remaining deletion." },
  ]);
  const connectors = new ConnectorRegistry();
  const registry = new ToolRegistry(connectors).registerAll(
    builtinTools({ connectors }),
  );
  let deletes = 0;
  registry.register({
    spec: {
      name: "calendar__delete_event",
      label: "Delete event in Calendar",
      description: "Delete event",
      parameters: { type: "object", properties: { event_id: { type: "string" } } },
      parallelSafe: false,
      risk: "external",
      defaultTimeoutS: 5,
      maxOutputChars: 1_000,
    },
    async run() {
      deletes += 1;
      return { ok: true, output: "deleted" };
    },
  });
  const events: RockbotEvent[] = [];
  const result = await runTurn({
    config,
    store: new MemoryEventStore(),
    sessionId: "s14",
    turnId: "t14",
    routerClient,
    workerClient,
    verifierClient: workerClient,
    registry,
    connectors,
    permissions: new PermissionGate(async () => ({ decision: "allow_once" })),
    sandbox: new MemorySandbox("/workspace"),
    files: { read: new Set(), written: new Set() },
    signal: new AbortController().signal,
    context: { files: [], skills: [], connectors: [], workspace: "/workspace" },
    history: [{ role: "user", content: "Delete the events" }],
    turnSummaries: [],
    latest: "Delete the events",
    askUser: async () => "yes",
    loopDecision: async () => ({
      continue: false,
      reason: "The same target is repeating without progress.",
    }),
    onEvent: (event) => {
      events.push(event);
    },
  });
  assert.equal(result.status, "done");
  assert.equal(deletes, 4);
  assert.ok(
    events.some(
      (event) =>
        event.type === "task_status" &&
        event.data.status === "failed" &&
        /progress guard stopped/i.test(event.data.error ?? ""),
    ),
  );
});

test("three consecutive tool failures stop the task", async () => {
  const config = {
    ...rockbotConfig(),
    verifyEnabled: false,
    maxReplans: 0,
    maxStepsPerTask: 6,
    maxConsecutiveToolFailures: 3,
  };
  const routerClient = new FakeModelClient([
    {
      text: JSON.stringify({
        needs_tools: true,
        opening: "I'll probe the targets.",
        tasks: [
          {
            id: "t1",
            title: "Probe the targets",
            depends_on: [],
            tools_hint: ["probe"],
          },
        ],
      }),
    },
  ]);
  const workerClient = new FakeModelClient([
    { text: "Probing one.", toolCalls: [{ name: "probe", arguments: { target: "a" } }] },
    { text: "Probing two.", toolCalls: [{ name: "probe", arguments: { target: "b" } }] },
    { text: "Probing three.", toolCalls: [{ name: "probe", arguments: { target: "c" } }] },
    { text: "Could not probe the targets." },
  ]);
  const connectors = new ConnectorRegistry();
  const registry = new ToolRegistry(connectors).registerAll(
    builtinTools({ connectors }),
  );
  registry.register({
    spec: {
      name: "probe",
      label: "Probe target",
      description: "Probe a target",
      parameters: { type: "object", properties: { target: { type: "string" } } },
      parallelSafe: false,
      risk: "read",
      defaultTimeoutS: 5,
      maxOutputChars: 1_000,
    },
    async run() {
      return { ok: false, output: "target unavailable" };
    },
  });
  const events: RockbotEvent[] = [];
  const result = await runTurn({
    config,
    store: new MemoryEventStore(),
    sessionId: "s15",
    turnId: "t15",
    routerClient,
    workerClient,
    verifierClient: workerClient,
    registry,
    connectors,
    permissions: new PermissionGate(async () => ({ decision: "allow_once" })),
    sandbox: new MemorySandbox("/workspace"),
    files: { read: new Set(), written: new Set() },
    signal: new AbortController().signal,
    context: { files: [], skills: [], connectors: [], workspace: "/workspace" },
    history: [{ role: "user", content: "Probe the targets" }],
    turnSummaries: [],
    latest: "Probe the targets",
    askUser: async () => "yes",
    onEvent: (event) => {
      events.push(event);
    },
  });
  assert.equal(result.status, "done");
  assert.ok(
    events.some(
      (event) =>
        event.type === "task_status" &&
        event.data.status === "failed" &&
        /3 consecutive tool actions failed/i.test(event.data.error ?? ""),
    ),
  );
  assert.equal(
    events.filter(
      (event) => event.type === "tool_call" && event.data.tool === "probe",
    ).length,
    3,
  );
});

test("the progress guard fails open when its reply is unusable", async () => {
  const client = new FakeModelClient([
    { text: '{"continue":false,"reason":"Repeating the same target."}' },
    { text: "not json" },
  ]);
  const connectors = new ConnectorRegistry();
  const tools = new ToolRegistry(connectors).registerAll(
    builtinTools({ connectors }),
  );
  const router = new Router({
    client,
    config: { ...rockbotConfig(), verifyEnabled: false },
    tools,
    signal: new AbortController().signal,
  });
  const input = {
    latest: "Delete all events",
    taskTitle: "Delete the events",
    planTitles: ["Delete the events"],
    successfulWrites: 4,
    consecutiveFailures: 0,
    recentActions: ["Delete event ok"],
    requestedWrites: 1,
    requestedTools: ["calendar__delete_event"],
  };
  const stop = await router.checkLoop(input);
  assert.equal(stop.continue, false);
  assert.match(stop.reason ?? "", /Repeating/);
  const fallback = await router.checkLoop(input);
  assert.equal(fallback.continue, true);
});

test("a future-tense final is replaced with the task outcome", async () => {
  const config = { ...rockbotConfig(), verifyEnabled: false, maxReplans: 0 };
  const routerClient = new FakeModelClient([
    {
      text: JSON.stringify({
        needs_tools: true,
        opening: "I'll read the file.",
        tasks: [
          { id: "t1", title: "Read the file", depends_on: [], tools_hint: ["read"] },
        ],
      }),
    },
  ]);
  const workerClient = new FakeModelClient([
    { text: "I'll read it.", toolCalls: [{ name: "read", arguments: { path: "/workspace/a.txt" } }] },
    { text: "The file says 42." },
    { text: "I'll check the file." },
  ]);
  const connectors = new ConnectorRegistry();
  const registry = new ToolRegistry(connectors).registerAll(
    builtinTools({ connectors }),
  );
  const sandbox = new MemorySandbox("/workspace");
  await sandbox.writeFile("/workspace/a.txt", "42");
  const result = await runTurn({
    config,
    store: new MemoryEventStore(),
    sessionId: "s8",
    turnId: "t8",
    routerClient,
    workerClient,
    verifierClient: workerClient,
    registry,
    connectors,
    permissions: new PermissionGate(async () => ({ decision: "allow_once" })),
    sandbox,
    files: { read: new Set(), written: new Set() },
    signal: new AbortController().signal,
    context: { files: [], skills: [], connectors: [], workspace: "/workspace" },
    history: [{ role: "user", content: "What does the file say?" }],
    turnSummaries: [],
    latest: "What does the file say?",
    askUser: async () => "yes",
  });
  assert.match(result.answer, /42/);
  assert.doesNotMatch(result.answer, /^I'll/);
});

test("only opening and task transitions are shown as commentary", async () => {
  const config = {
    ...rockbotConfig(),
    verifyEnabled: false,
    maxReplans: 0,
    maxStepsPerTask: 3,
  };
  const routerClient = new FakeModelClient([
    {
      text: JSON.stringify({
        needs_tools: true,
        opening: "I'll read both files and compare them.",
        tasks: [
          { id: "t1", title: "Read file A", depends_on: [], tools_hint: ["read"] },
          { id: "t2", title: "Read file B", depends_on: ["t1"], tools_hint: ["read"] },
        ],
      }),
    },
  ]);
  const workerClient = new FakeModelClient([
    {
      text: "I'll read A first.",
      toolCalls: [{ name: "read", arguments: { path: "/workspace/a.txt" } }],
    },
    { text: "File A says 42." },
    {
      text: "A says 42. Now I'll read B.",
      toolCalls: [{ name: "read", arguments: { path: "/workspace/b.txt" } }],
    },
    { text: "File B says 7." },
    { text: "A is 42 and B is 7." },
  ]);
  const connectors = new ConnectorRegistry();
  const registry = new ToolRegistry(connectors).registerAll(
    builtinTools({ connectors }),
  );
  const sandbox = new MemorySandbox("/workspace");
  await sandbox.writeFile("/workspace/a.txt", "42");
  await sandbox.writeFile("/workspace/b.txt", "7");
  const events: RockbotEvent[] = [];
  await runTurn({
    config,
    store: new MemoryEventStore(),
    sessionId: "s7",
    turnId: "t7",
    routerClient,
    workerClient,
    verifierClient: workerClient,
    registry,
    connectors,
    permissions: new PermissionGate(async () => ({ decision: "allow_once" })),
    sandbox,
    files: { read: new Set(), written: new Set() },
    signal: new AbortController().signal,
    context: {
      files: [],
      skills: [],
      connectors: [],
      workspace: "/workspace",
    },
    history: [{ role: "user", content: "Compare A and B" }],
    turnSummaries: [],
    latest: "Compare A and B",
    askUser: async () => "yes",
    onEvent: (event) => {
      events.push(event);
    },
  });
  const commentary = events.filter(
    (event) => event.type === "commentary" && event.data.streaming !== true,
  );
  assert.deepEqual(commentary.map((event) => event.data.kind), [
    "opening",
    "transition",
  ]);
  assert.match(
    commentary[1]?.type === "commentary" ? commentary[1].data.text : "",
    /A says 42/,
  );
  const transitionIndex = events.findIndex(
    (event) => event.type === "commentary" && event.data.kind === "transition",
  );
  const secondRunningIndex = events.findIndex(
    (event) =>
      event.type === "task_status" &&
      event.data.taskId === "t2" &&
      event.data.status === "running",
  );
  assert.ok(transitionIndex >= 0);
  assert.ok(transitionIndex < secondRunningIndex);
});

test("an intention-only task is nudged, then fails instead of pretending to work", async () => {
  const config = {
    ...rockbotConfig(),
    verifyEnabled: false,
    maxReplans: 0,
    maxStepsPerTask: 3,
  };
  const routerClient = new FakeModelClient([
    {
      text: JSON.stringify({
        needs_tools: true,
        opening: "I'll check the files.",
        tasks: [
          {
            id: "t1",
            title: "Check the files",
            depends_on: [],
            tools_hint: ["read"],
            difficulty: "easy",
          },
        ],
      }),
    },
  ]);
  const workerClient = new FakeModelClient([
    { text: "I'll check the files now." },
    { text: "I'll check them now." },
    { text: "I couldn't check the files because no action was taken." },
  ]);
  const connectors = new ConnectorRegistry();
  const registry = new ToolRegistry(connectors).registerAll(
    builtinTools({ connectors }),
  );
  const events: RockbotEvent[] = [];
  const result = await runTurn({
    config,
    store: new MemoryEventStore(),
    sessionId: "s6",
    turnId: "t6",
    routerClient,
    workerClient,
    verifierClient: workerClient,
    registry,
    connectors,
    permissions: new PermissionGate(async () => ({ decision: "allow_once" })),
    sandbox: new MemorySandbox("/workspace"),
    files: { read: new Set(), written: new Set() },
    signal: new AbortController().signal,
    context: {
      files: [],
      skills: [],
      connectors: [],
      workspace: "/workspace",
    },
    history: [{ role: "user", content: "Check the files" }],
    turnSummaries: [],
    latest: "Check the files",
    askUser: async () => "yes",
    onEvent: (event) => {
      events.push(event);
    },
  });
  assert.equal(result.status, "done");
  assert.ok(
    events.some(
      (event) =>
        event.type === "task_status" &&
        event.data.taskId === "t1" &&
        event.data.status === "failed",
    ),
  );
  assert.ok(!events.some((event) => event.type === "tool_call"));
  assert.ok(events.some((event) => event.type === "final"));
});

test("a failed task auto-replans instead of stopping the turn", async () => {
  const config = {
    ...rockbotConfig(),
    verifyEnabled: false,
    maxTasks: 4,
    maxStepsPerTask: 1,
    maxTurnSteps: 6,
    maxReplans: 1,
  };
  const routerClient = new FakeModelClient([
    {
      text: JSON.stringify({
        needs_tools: true,
        opening: "I'll start with the file.",
        tasks: [
          {
            id: "t1",
            title: "Read the missing file",
            depends_on: [],
            tools_hint: ["read"],
            difficulty: "easy",
          },
        ],
      }),
    },
    {
      text: JSON.stringify({
        needs_tools: true,
        opening: "I'll try another approach.",
        tasks: [
          {
            id: "t2",
            title: "Write the answer directly",
            depends_on: [],
            tools_hint: ["write"],
            difficulty: "easy",
          },
        ],
      }),
    },
  ]);
  const workerClient = new FakeModelClient([
    {
      text: "Trying the file.",
      toolCalls: [{ name: "read", arguments: { path: "/workspace/missing.txt" } }],
    },
    {
      text: "I wrote the answer another way.",
    },
    {
      text: "Finished another way.",
    },
  ]);
  const connectors = new ConnectorRegistry();
  const registry = new ToolRegistry(connectors).registerAll(
    builtinTools({ connectors }),
  );
  const events: RockbotEvent[] = [];
  const result = await runTurn({
    config,
    store: new MemoryEventStore(),
    sessionId: "s5",
    turnId: "t5",
    routerClient,
    workerClient,
    verifierClient: workerClient,
    registry,
    connectors,
    permissions: new PermissionGate(async () => ({ decision: "allow_once" })),
    sandbox: new MemorySandbox("/workspace"),
    files: { read: new Set(), written: new Set() },
    signal: new AbortController().signal,
    context: {
      files: [],
      skills: [],
      connectors: [],
      workspace: "/workspace",
    },
    history: [{ role: "user", content: "Get this done" }],
    turnSummaries: [],
    latest: "Get this done",
    askUser: async () => "yes",
    onEvent: (event) => {
      events.push(event);
    },
  });
  assert.equal(result.status, "done");
  assert.equal(events.filter((event) => event.type === "plan").length, 2);
  assert.ok(
    events.some(
      (event) =>
        event.type === "task_status" &&
        event.data.taskId === "t1" &&
        event.data.status === "failed",
    ),
  );
  assert.ok(
    events.some(
      (event) =>
        event.type === "task_status" &&
        event.data.taskId === "t2" &&
        event.data.status === "done",
    ),
  );
});

test("turn runner produces a replayable task trace and final answer", async () => {
  const config = {
    ...rockbotConfig(),
    verifyEnabled: false,
    maxTasks: 4,
    maxStepsPerTask: 4,
    maxTurnSteps: 10,
  };
  const routerClient = new FakeModelClient([
    {
      text: JSON.stringify({
        needs_tools: true,
        opening: "I'll read the answer file and check it.",
        tasks: [
          {
            id: "t1",
            title: "Read the answer file",
            depends_on: [],
            tools_hint: ["read"],
            difficulty: "easy",
          },
        ],
      }),
    },
  ]);
  const workerClient = new FakeModelClient([
    {
      text: "I'll read the file and check what it says.",
      toolCalls: [{ name: "read", arguments: { path: "/workspace/answer.txt" } }],
    },
    {
      text: "The file contains the answer.",
    },
    {
      text: "The answer is 42.",
    },
  ]);
  const connectors = new ConnectorRegistry();
  const registry = new ToolRegistry(connectors).registerAll(
    builtinTools({ connectors }),
  );
  const sandbox = new MemorySandbox("/workspace");
  await sandbox.writeFile("/workspace/answer.txt", "42\n");
  const store = new MemoryEventStore();
  const events: RockbotEvent[] = [];
  const result = await runTurn({
    config,
    store,
    sessionId: "s3",
    turnId: "t3",
    routerClient,
    workerClient,
    verifierClient: workerClient,
    registry,
    connectors,
    permissions: new PermissionGate(async () => ({ decision: "allow_once" })),
    sandbox,
    files: { read: new Set(), written: new Set() },
    signal: new AbortController().signal,
    context: {
      files: [],
      skills: [],
      connectors: [],
      workspace: "/workspace",
    },
    history: [{ role: "user", content: "What is the answer?" }],
    turnSummaries: [],
    latest: "What is the answer?",
    askUser: async () => "yes",
    onEvent: (event) => {
      events.push(event);
    },
  });
  assert.equal(result.status, "done");
  assert.match(result.answer, /42/);
  const types = events.map((event) => event.type);
  assert.equal(types.filter((type) => type === "plan").length, 1);
  assert.ok(types.includes("tool_call"));
  assert.ok(types.includes("tool_result"));
  assert.equal(types[types.length - 1], "turn_end");
  const firstRunningIndex = events.findIndex(
    (event) => event.type === "task_status" && event.data.status === "running",
  );
  const lastCommentaryDeltaIndex = events.reduce(
    (last, event, index) =>
      event.type === "commentary_delta" ? index : last,
    -1,
  );
  assert.ok(firstRunningIndex > lastCommentaryDeltaIndex);
  assert.ok(
    events
      .slice(0, firstRunningIndex)
      .some(
        (event) =>
          event.type === "commentary" &&
          event.data.streaming === false &&
          event.data.text.length > 0,
      ),
  );
  const taskDone = events.find(
    (event) => event.type === "task_status" && event.data.status === "done",
  );
  assert.ok(taskDone);
  const final = events.find((event) => event.type === "final");
  assert.ok(final && final.type === "final" && /42/.test(final.data.text));
  const replay = await store.replay("s3");
  assert.deepEqual(
    replay.map((event) => event.type),
    types.filter(
      (type) =>
        type !== "commentary_delta" &&
        type !== "thinking_delta" &&
        type !== "tool_preview" &&
        type !== "tool_preview_end" &&
        type !== "final_delta",
    ),
  );
});

test("final and direct prompts include the request and ban future-tense narration", () => {
  const final = finalPrompt({
    context: "Workspace: /workspace.",
    request: "Have they replied?",
    tasks: [{ title: "Check email", status: "done", summary: "A decline arrived." }],
    artifacts: [],
    toolResults: ["gmail search ok: declined"],
  });
  assert.match(final, /Have they replied\?/);
  assert.match(final, /Start with the outcome/i);
  assert.doesNotMatch(final, /Begin a NEW task/);
  const direct = directPrompt("Workspace: /workspace.", "What is 2+2?");
  assert.match(direct, /What is 2\+2\?/);
  assert.match(direct, /Do not describe a plan/i);
});

test("client isinstance keeps the model interface swappable", () => {
  const client = new OpenAICompatibleClient({
    provider: "ollama",
    model: "dev",
    baseUrl: "http://127.0.0.1:11434/v1",
    apiKey: "ollama",
  });
  assert.equal(client.model, "dev");
});


test("independent tasks run in parallel with an aside before the second card", async () => {
  const config = {
    ...rockbotConfig(),
    verifyEnabled: false,
    maxParallelTasks: 2,
    maxStepsPerTask: 4,
    maxTurnSteps: 10,
  };
  const routerClient = new FakeModelClient([
    {
      text: JSON.stringify({
        needs_tools: true,
        opening: "I'll check both sources at the same time.",
        tasks: [
          {
            id: "t1",
            title: "Search Gmail",
            depends_on: [],
            tools_hint: ["lookup"],
            difficulty: "easy",
          },
          {
            id: "t2",
            title: "Check the calendar",
            depends_on: [],
            tools_hint: ["lookup"],
            difficulty: "easy",
          },
        ],
      }),
    },
  ]);
  const workerClient = new ConcurrentWorkerClient();
  const connectors = new ConnectorRegistry();
  const registry = new ToolRegistry(connectors).registerAll(
    builtinTools({ connectors }),
  );
  registry.register({
    spec: {
      name: "lookup",
      label: "Look something up",
      description: "Look something up",
      parameters: {
        type: "object",
        properties: { target: { type: "string" } },
      },
      parallelSafe: true,
      risk: "read",
      defaultTimeoutS: 5,
      maxOutputChars: 1_000,
    },
    async run(args) {
      await delay(5);
      return { ok: true, output: `result for ${String(args.target)}` };
    },
  });
  const events: RockbotEvent[] = [];
  const result = await runTurn({
    config,
    store: new MemoryEventStore(),
    sessionId: "s-parallel",
    turnId: "t-parallel",
    routerClient,
    workerClient,
    verifierClient: workerClient,
    registry,
    connectors,
    permissions: new PermissionGate(async () => ({ decision: "allow_once" })),
    sandbox: new MemorySandbox("/workspace"),
    files: { read: new Set(), written: new Set() },
    signal: new AbortController().signal,
    context: { files: [], skills: [], connectors: [], workspace: "/workspace" },
    history: [{ role: "user", content: "Check Gmail and my calendar" }],
    turnSummaries: [],
    latest: "Check Gmail and my calendar",
    askUser: async () => "yes",
    onEvent: (event) => {
      events.push(event);
    },
  });

  assert.equal(result.status, "done");
  assert.ok(workerClient.maxActive >= 2, "task model calls must overlap");

  const running = events
    .map((event, index) => ({ event, index }))
    .filter(
      (entry) =>
        entry.event.type === "task_status" &&
        entry.event.data.status === "running",
    );
  assert.deepEqual(
    running.map((entry) =>
      entry.event.type === "task_status" ? entry.event.data.taskId : "",
    ),
    ["t1", "t2"],
  );
  const firstDone = events.findIndex(
    (event) => event.type === "task_status" && event.data.status === "done",
  );
  assert.ok(running[0]!.index < firstDone);
  assert.ok(running[1]!.index < firstDone);

  const aside = events.findIndex(
    (event) => event.type === "commentary" && event.data.kind === "aside",
  );
  assert.ok(aside > running[0]!.index, "aside must follow the first card");
  assert.ok(aside < running[1]!.index, "aside must precede the second card");

  const doneEvents = events.filter(
    (event) => event.type === "task_status" && event.data.status === "done",
  );
  const durations = doneEvents.map((event) =>
    event.type === "task_status" ? (event.data.durationMs ?? 0) : 0,
  );
  assert.equal(durations.length, 2);
  assert.ok(durations.every((value) => value > 0));
  assert.ok(
    Math.abs((durations[0] ?? 0) - (durations[1] ?? 0)) < 35,
    "parallel tasks should report similar per-task durations",
  );
  const turnEnd = events.find((event) => event.type === "turn_end");
  assert.ok(turnEnd && turnEnd.type === "turn_end");
  assert.ok(
    turnEnd.data.durationMs >= Math.max(...durations),
    JSON.stringify({ durations, turn: turnEnd.data.durationMs }),
  );
  assert.match(result.answer, /Both results/);
});

test("read-only turns skip the verifier, writes still verify", async () => {
  const run = async (input: {
    write: boolean;
    sessionId: string;
  }): Promise<{ verifierCalls: number; answer: string }> => {
    const config = {
      ...rockbotConfig(),
      verifyEnabled: true,
      maxParallelTasks: 1,
      maxStepsPerTask: 4,
      maxTurnSteps: 10,
    };
    const task = input.write
      ? {
          id: "t1",
          title: "Write the note",
          depends_on: [],
          tools_hint: ["write"],
          difficulty: "normal",
        }
      : {
          id: "t1",
          title: "Look up the value",
          depends_on: [],
          tools_hint: ["lookup"],
          difficulty: "easy",
        };
    const routerClient = new FakeModelClient([
      {
        text: JSON.stringify({
          needs_tools: true,
          opening: "I'll do that now.",
          tasks: [task],
        }),
      },
    ]);
    const workerClient = new FakeModelClient(
      input.write
        ? [
            {
              text: "Writing.",
              toolCalls: [
                {
                  name: "write",
                  arguments: { path: "/workspace/out.txt", content: "hello" },
                },
              ],
            },
            { text: "Wrote the note." },
            { text: "The note is written." },
          ]
        : [
            {
              text: "Looking.",
              toolCalls: [{ name: "lookup", arguments: { target: "value" } }],
            },
            { text: "Found the value." },
            { text: "The value is 42." },
          ],
    );
    const verifierClient = new FakeModelClient([
      { text: '{"ok":true,"issues":[],"fix_tasks":[]}' },
    ]);
    const connectors = new ConnectorRegistry();
    const registry = new ToolRegistry(connectors).registerAll(
      builtinTools({ connectors }),
    );
    registry.register({
      spec: {
        name: "lookup",
        label: "Look something up",
        description: "Look something up",
        parameters: {
          type: "object",
          properties: { target: { type: "string" } },
        },
        parallelSafe: true,
        risk: "read",
        defaultTimeoutS: 5,
        maxOutputChars: 1_000,
      },
      async run() {
        return { ok: true, output: "value is 42" };
      },
    });
    const result = await runTurn({
      config,
      store: new MemoryEventStore(),
      sessionId: input.sessionId,
      turnId: `turn-${input.sessionId}`,
      routerClient,
      workerClient,
      verifierClient,
      registry,
      connectors,
      permissions: new PermissionGate(async () => ({ decision: "allow_once" })),
      sandbox: new MemorySandbox("/workspace"),
      files: { read: new Set(), written: new Set() },
      signal: new AbortController().signal,
      context: {
        files: [],
        skills: [],
        connectors: [],
        workspace: "/workspace",
      },
      history: [{ role: "user", content: "Do the task" }],
      turnSummaries: [],
      latest: "Do the task",
      askUser: async () => "yes",
    });
    return { verifierCalls: verifierClient.seen.length, answer: result.answer };
  };

  const readOnly = await run({ write: false, sessionId: "s-verify-read" });
  assert.equal(readOnly.verifierCalls, 0);
  assert.match(readOnly.answer, /42/);

  const write = await run({ write: true, sessionId: "s-verify-write" });
  assert.equal(write.verifierCalls, 1);
  assert.match(write.answer, /written/i);
});


test("a replan reuses pending ids and renames fallback collisions", async () => {
  const config = {
    ...rockbotConfig(),
    verifyEnabled: false,
    maxTasks: 4,
    maxParallelTasks: 1,
    maxStepsPerTask: 1,
    maxTurnSteps: 6,
    maxReplans: 1,
  };
  const routerClient = new FakeModelClient([
    {
      text: JSON.stringify({
        needs_tools: true,
        opening: "I'll read both files.",
        tasks: [
          {
            id: "t1",
            title: "Read the missing file",
            depends_on: [],
            tools_hint: ["read"],
            difficulty: "easy",
          },
          {
            id: "t2",
            title: "Read the second file",
            depends_on: [],
            tools_hint: ["read"],
            difficulty: "easy",
          },
        ],
      }),
    },
    { text: "not json" },
  ]);
  const workerClient = new FakeModelClient([
    {
      text: "Trying the file.",
      toolCalls: [{ name: "read", arguments: { path: "/workspace/missing.txt" } }],
    },
    { text: "Finished another way." },
    { text: "Finished another way." },
  ]);
  const connectors = new ConnectorRegistry();
  const registry = new ToolRegistry(connectors).registerAll(
    builtinTools({ connectors }),
  );
  const events: RockbotEvent[] = [];
  const result = await runTurn({
    config,
    store: new MemoryEventStore(),
    sessionId: "s-replan-ids",
    turnId: "t-replan-ids",
    routerClient,
    workerClient,
    verifierClient: workerClient,
    registry,
    connectors,
    permissions: new PermissionGate(async () => ({ decision: "allow_once" })),
    sandbox: new MemorySandbox("/workspace"),
    files: { read: new Set(), written: new Set() },
    signal: new AbortController().signal,
    context: { files: [], skills: [], connectors: [], workspace: "/workspace" },
    history: [{ role: "user", content: "Read the files" }],
    turnSummaries: [],
    latest: "Read the files",
    askUser: async () => "yes",
    onEvent: (event) => {
      events.push(event);
    },
  });
  assert.equal(result.status, "done");
  const plans = events.filter((event) => event.type === "plan");
  assert.equal(plans.length, 2);
  const replanned = plans[1];
  assert.ok(replanned && replanned.type === "plan");
  assert.deepEqual(
    replanned.data.tasks.map((task) => task.id),
    ["t1", "t1_r2"],
  );
  assert.ok(
    events.some(
      (event) =>
        event.type === "task_status" &&
        event.data.taskId === "t2" &&
        event.data.status === "skipped",
    ),
  );
  assert.ok(
    events.some(
      (event) =>
        event.type === "task_status" &&
        event.data.taskId === "t1_r2" &&
        event.data.status === "done",
    ),
  );
});

test("a transition after verification uses the verification summary, not the old create line", async () => {
  const config = {
    ...rockbotConfig(),
    verifyEnabled: false,
    maxStepsPerTask: 4,
    maxTurnSteps: 12,
  };
  const routerClient = new FakeModelClient([
    {
      text: JSON.stringify({
        needs_tools: true,
        tasks: [
          {
            id: "t1",
            title: "Create the calendar event and invite Sam",
            depends_on: [],
            tools_hint: ["googlecalendar__create_event"],
            difficulty: "normal",
          },
          {
            id: "t2",
            title: "Verify the event exists with the guest added",
            depends_on: ["t1"],
            tools_hint: ["googlecalendar__events_list"],
            difficulty: "easy",
          },
          {
            id: "t3",
            title: "Email Sam to let them know the event is set up",
            depends_on: ["t1"],
            tools_hint: ["gmail__send_email"],
            difficulty: "normal",
          },
        ],
      }),
    },
  ]);
  const workerClient = new FakeModelClient([
    { text: "Created the event." },
    { text: "Verified the event. Duplicate found." },
    { text: "Emailed Sam." },
    { text: "Done." },
  ]);
  const connectors = new ConnectorRegistry();
  const registry = new ToolRegistry(connectors).registerAll(
    builtinTools({ connectors }),
  );
  const events: RockbotEvent[] = [];
  const result = await runTurn({
    config,
    store: new MemoryEventStore(),
    sessionId: "s-verify-transition",
    turnId: "t-verify-transition",
    routerClient,
    workerClient,
    verifierClient: workerClient,
    registry,
    connectors,
    permissions: new PermissionGate(async () => ({ decision: "allow_once" })),
    sandbox: new MemorySandbox("/workspace"),
    files: { read: new Set(), written: new Set() },
    signal: new AbortController().signal,
    context: { files: [], skills: [], connectors: [], workspace: "/workspace" },
    history: [{ role: "user", content: "Create, verify, then email Sam." }],
    turnSummaries: [],
    latest: "Create, verify, then email Sam.",
    askUser: async () => "yes",
    onEvent: (event) => {
      events.push(event);
    },
  });
  assert.equal(result.status, "done");
  const transition = events.find(
    (event) =>
      event.type === "commentary" &&
      event.data.to_task === "t3" &&
      event.data.streaming === false,
  );
  assert.ok(transition && transition.type === "commentary");
  assert.match(transition.data.text, /Verified the event/);
  assert.doesNotMatch(transition.data.text, /Created the event/);
});

class StreamingPlanClient implements ModelClient {
  readonly endpoint = {
    provider: "ollama" as const,
    model: "streaming-plan",
    baseUrl: "http://fake",
    apiKey: "fake",
  };
  readonly model = "streaming-plan";
  private readonly body: string;
  private readonly gate: Promise<void>;

  constructor(body: string, gate: Promise<void>) {
    this.body = body;
    this.gate = gate;
  }

  async *stream(): AsyncIterable<ModelChunk> {
    const split = this.body.indexOf('"tasks"');
    yield { kind: "text", delta: this.body.slice(0, split) };
    await this.gate;
    yield { kind: "text", delta: this.body.slice(split) };
    yield {
      kind: "usage",
      usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
    };
    yield { kind: "done", finishReason: "stop" };
  }
}

class StreamingPreviewClient implements ModelClient {
  readonly endpoint = {
    provider: "ollama" as const,
    model: "streaming-preview",
    baseUrl: "http://fake",
    apiKey: "fake",
  };
  readonly model = "streaming-preview";
  private round = 0;

  constructor(private readonly gate: Promise<void>) {}

  async *stream(
    messages: ChatMessage[],
    _tools?: ToolSpec[] | null,
    _options?: StreamOptions,
  ): AsyncIterable<ModelChunk> {
    const system = messages[0]?.content ?? "";
    if (system.includes("All tasks are complete")) {
      yield { kind: "text", delta: "The answer is 42." };
      yield {
        kind: "usage",
        usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
      };
      yield { kind: "done", finishReason: "stop" };
      return;
    }
    if (this.round === 0) {
      this.round += 1;
      yield { kind: "text", delta: "I'll read the answer file." };
      yield {
        kind: "tool_call",
        index: 0,
        id: "call_preview",
        name: "read",
      };
      await this.gate;
      yield {
        kind: "tool_call",
        index: 0,
        arguments: JSON.stringify({ path: "/workspace/answer.txt" }),
      };
      yield {
        kind: "usage",
        usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
      };
      yield { kind: "done", finishReason: "tool_calls" };
      return;
    }
    yield { kind: "text", delta: "The file says 42." };
    yield {
      kind: "usage",
      usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
    };
    yield { kind: "done", finishReason: "stop" };
  }
}

class GatedVerifierClient implements ModelClient {
  readonly endpoint = {
    provider: "ollama" as const,
    model: "gated-verifier",
    baseUrl: "http://fake",
    apiKey: "fake",
  };
  readonly model = "gated-verifier";
  doneAt = 0;
  finished = false;

  constructor(private readonly gate: Promise<void>) {}

  async *stream(): AsyncIterable<ModelChunk> {
    await this.gate;
    yield { kind: "text", delta: '{"ok":true,"issues":[],"fix_tasks":[]}' };
    yield {
      kind: "usage",
      usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
    };
    yield { kind: "done", finishReason: "stop" };
    this.finished = true;
    this.doneAt = Date.now();
  }
}

test("the planner opening streams before the plan is complete", async () => {
  const config = {
    ...rockbotConfig(),
    verifyEnabled: false,
    maxStepsPerTask: 2,
  };
  const body = JSON.stringify({
    needs_tools: true,
    opening: "I'll check the mail now.",
    tasks: [
      {
        id: "t1",
        title: "Check the mail",
        depends_on: [],
        tools_hint: ["read"],
        difficulty: "easy",
      },
    ],
  });
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  setTimeout(release, 750);
  const routerClient = new StreamingPlanClient(body, gate);
  const workerClient = new FakeModelClient([
    { text: "Checked the mail." },
    { text: "The mail is checked." },
  ]);
  const connectors = new ConnectorRegistry();
  const registry = new ToolRegistry(connectors).registerAll(
    builtinTools({ connectors }),
  );
  const events: RockbotEvent[] = [];
  await runTurn({
    config,
    store: new MemoryEventStore(),
    sessionId: "s-stream-opening",
    turnId: "t-stream-opening",
    routerClient,
    workerClient,
    verifierClient: workerClient,
    registry,
    connectors,
    permissions: new PermissionGate(async () => ({ decision: "allow_once" })),
    sandbox: new MemorySandbox("/workspace"),
    files: { read: new Set(), written: new Set() },
    signal: new AbortController().signal,
    context: { files: [], skills: [], connectors: [], workspace: "/workspace" },
    history: [{ role: "user", content: "Check the mail" }],
    turnSummaries: [],
    latest: "Check the mail",
    askUser: async () => "yes",
    onEvent: (event) => {
      events.push(event);
      if (
        event.type === "commentary_delta" &&
        event.data.kind === "opening"
      ) {
        release();
      }
    },
  });
  const openingDelta = events.findIndex(
    (event) =>
      event.type === "commentary_delta" && event.data.kind === "opening",
  );
  const planIndex = events.findIndex((event) => event.type === "plan");
  assert.ok(openingDelta >= 0);
  assert.ok(planIndex > openingDelta);
});

test("worker text and tool name stream before the tool result", async () => {
  const config = {
    ...rockbotConfig(),
    verifyEnabled: false,
    maxStepsPerTask: 4,
  };
  const routerClient = new FakeModelClient([
    {
      text: JSON.stringify({
        needs_tools: true,
        opening: "I'll read the answer file.",
        tasks: [
          {
            id: "t1",
            title: "Read the answer file",
            depends_on: [],
            tools_hint: ["read"],
            difficulty: "easy",
          },
        ],
      }),
    },
  ]);
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  setTimeout(release, 750);
  const workerClient = new StreamingPreviewClient(gate);
  const connectors = new ConnectorRegistry();
  const registry = new ToolRegistry(connectors).registerAll(
    builtinTools({ connectors }),
  );
  const sandbox = new MemorySandbox("/workspace");
  await sandbox.writeFile("/workspace/answer.txt", "42\n");
  const events: RockbotEvent[] = [];
  await runTurn({
    config,
    store: new MemoryEventStore(),
    sessionId: "s-preview",
    turnId: "t-preview",
    routerClient,
    workerClient,
    verifierClient: workerClient,
    registry,
    connectors,
    permissions: new PermissionGate(async () => ({ decision: "allow_once" })),
    sandbox,
    files: { read: new Set(), written: new Set() },
    signal: new AbortController().signal,
    context: { files: [], skills: [], connectors: [], workspace: "/workspace" },
    history: [{ role: "user", content: "Read the answer file" }],
    turnSummaries: [],
    latest: "Read the answer file",
    askUser: async () => "yes",
    onEvent: (event) => {
      events.push(event);
      if (event.type === "tool_preview") release();
    },
  });
  const thinkingIndex = events.findIndex(
    (event) => event.type === "thinking_delta",
  );
  const previewIndex = events.findIndex(
    (event) => event.type === "tool_preview",
  );
  const callIndex = events.findIndex((event) => event.type === "tool_call");
  const resultIndex = events.findIndex((event) => event.type === "tool_result");
  assert.ok(thinkingIndex >= 0);
  assert.ok(previewIndex > thinkingIndex);
  assert.ok(callIndex > previewIndex);
  assert.ok(resultIndex > callIndex);
});

test("the final answer starts before the verifier resolves", async () => {
  const config = {
    ...rockbotConfig(),
    verifyEnabled: true,
    maxStepsPerTask: 4,
  };
  const routerClient = new FakeModelClient([
    {
      text: JSON.stringify({
        needs_tools: true,
        opening: "I'll write the note.",
        tasks: [
          {
            id: "t1",
            title: "Write the note",
            depends_on: [],
            tools_hint: ["write"],
            difficulty: "normal",
          },
        ],
      }),
    },
  ]);
  const workerClient = new FakeModelClient([
    {
      text: "Writing.",
      toolCalls: [
        {
          name: "write",
          arguments: { path: "/workspace/out.txt", content: "hello" },
        },
      ],
    },
    { text: "Wrote the note." },
    { text: "The note is written." },
  ]);
  let releaseVerifier!: () => void;
  const verifierGate = new Promise<void>((resolve) => {
    releaseVerifier = resolve;
  });
  setTimeout(releaseVerifier, 1_000);
  const verifierClient = new GatedVerifierClient(verifierGate);
  const connectors = new ConnectorRegistry();
  const registry = new ToolRegistry(connectors).registerAll(
    builtinTools({ connectors }),
  );
  let markerCalls = 0;
  let verifierFinishedAtFinalDelta: boolean | null = null;
  const events: RockbotEvent[] = [];
  await runTurn({
    config,
    store: new MemoryEventStore(),
    sessionId: "s-parallel-final",
    turnId: "t-parallel-final",
    routerClient,
    workerClient,
    verifierClient,
    registry,
    connectors,
    permissions: new PermissionGate(async () => ({ decision: "allow_once" })),
    sandbox: new MemorySandbox("/workspace"),
    files: { read: new Set(), written: new Set() },
    signal: new AbortController().signal,
    context: { files: [], skills: [], connectors: [], workspace: "/workspace" },
    history: [{ role: "user", content: "Write the note" }],
    turnSummaries: [],
    latest: "Write the note",
    askUser: async () => "yes",
    ensureTurnMarker: async () => {
      markerCalls += 1;
      return true;
    },
    onEvent: (event) => {
      events.push(event);
      if (event.type === "final_delta") {
        verifierFinishedAtFinalDelta ??= verifierClient.finished;
        releaseVerifier();
      }
    },
  });
  const finalDeltaAt = events.find(
    (event) => event.type === "final_delta",
  )?.ts;
  assert.ok(finalDeltaAt);
  assert.ok(verifierClient.doneAt > 0);
  assert.equal(verifierFinishedAtFinalDelta, false);
  assert.ok((finalDeltaAt as number) <= verifierClient.doneAt);
  assert.equal(markerCalls, 1);
});

test("read-only plans do not create a sandbox marker", async () => {
  const config = {
    ...rockbotConfig(),
    verifyEnabled: false,
    maxStepsPerTask: 2,
  };
  const routerClient = new FakeModelClient([
    {
      text: JSON.stringify({
        needs_tools: true,
        opening: "I'll search the web.",
        tasks: [
          {
            id: "t1",
            title: "Search the web for the answer",
            depends_on: [],
            tools_hint: ["web_search"],
            difficulty: "easy",
          },
        ],
      }),
    },
  ]);
  const workerClient = new FakeModelClient([
    { text: "Searched the web." },
    { text: "The answer is 42." },
  ]);
  const connectors = new ConnectorRegistry();
  const registry = new ToolRegistry(connectors).registerAll(
    builtinTools({ connectors }),
  );
  let markerCalls = 0;
  let connectorCalls = 0;
  await runTurn({
    config,
    store: new MemoryEventStore(),
    sessionId: "s-no-marker",
    turnId: "t-no-marker",
    routerClient,
    workerClient,
    verifierClient: workerClient,
    registry,
    connectors,
    permissions: new PermissionGate(async () => ({ decision: "allow_once" })),
    sandbox: new MemorySandbox("/workspace"),
    files: { read: new Set(), written: new Set() },
    signal: new AbortController().signal,
    context: { files: [], skills: [], connectors: [], workspace: "/workspace" },
    history: [{ role: "user", content: "Search the web" }],
    turnSummaries: [],
    latest: "Search the web",
    askUser: async () => "yes",
    ensureTurnMarker: async () => {
      markerCalls += 1;
      return true;
    },
    connectorsReady: async () => {
      connectorCalls += 1;
    },
  });
  assert.equal(markerCalls, 0);
  assert.equal(connectorCalls, 0);
});

test("a failed verification fixes the work after the first answer streams", async () => {
  const config = {
    ...rockbotConfig(),
    verifyEnabled: true,
    maxStepsPerTask: 4,
  };
  const routerClient = new FakeModelClient([
    {
      text: JSON.stringify({
        needs_tools: true,
        opening: "I'll write the note.",
        tasks: [
          {
            id: "t1",
            title: "Write the note",
            depends_on: [],
            tools_hint: ["write"],
            difficulty: "normal",
          },
        ],
      }),
    },
  ]);
  const workerClient = new FakeModelClient([
    {
      text: "Writing.",
      toolCalls: [
        {
          name: "write",
          arguments: { path: "/workspace/out.txt", content: "hello" },
        },
      ],
    },
    { text: "Wrote the note." },
    { text: "The note is written." },
    { text: "Fixed the note." },
    { text: "The note is corrected." },
  ]);
  const verifierClient = new FakeModelClient([
    {
      text: JSON.stringify({
        ok: false,
        issues: ["The note has no date."],
        fix_tasks: [{ title: "Add the date to the note" }],
      }),
    },
  ]);
  const connectors = new ConnectorRegistry();
  const registry = new ToolRegistry(connectors).registerAll(
    builtinTools({ connectors }),
  );
  const events: RockbotEvent[] = [];
  const result = await runTurn({
    config,
    store: new MemoryEventStore(),
    sessionId: "s-fix-after-answer",
    turnId: "t-fix-after-answer",
    routerClient,
    workerClient,
    verifierClient,
    registry,
    connectors,
    permissions: new PermissionGate(async () => ({ decision: "allow_once" })),
    sandbox: new MemorySandbox("/workspace"),
    files: { read: new Set(), written: new Set() },
    signal: new AbortController().signal,
    context: { files: [], skills: [], connectors: [], workspace: "/workspace" },
    history: [{ role: "user", content: "Write the note" }],
    turnSummaries: [],
    latest: "Write the note",
    askUser: async () => "yes",
    onEvent: (event) => {
      events.push(event);
    },
  });
  assert.equal(result.status, "done");
  assert.equal(verifierClient.seen.length, 1);
  const finals = events.filter((event) => event.type === "final");
  assert.equal(finals.length, 2);
  const firstFinalIndex = events.findIndex((event) => event.type === "final");
  const fixPlanIndex = events.findIndex(
    (event) =>
      event.type === "plan" &&
      event.data.replanned === true &&
      event.data.tasks.some((task) => task.title === "Add the date to the note"),
  );
  assert.ok(fixPlanIndex > firstFinalIndex);
  const last = finals[finals.length - 1];
  assert.ok(last && last.type === "final" && /corrected/i.test(last.data.text));
});

test("stream opening kill switch keeps the plan-first commentary order", async () => {
  const config = {
    ...rockbotConfig(),
    verifyEnabled: false,
    maxStepsPerTask: 2,
    streamOpening: false,
  };
  const routerClient = new FakeModelClient([
    {
      text: JSON.stringify({
        needs_tools: true,
        opening: "I'll check the mail.",
        tasks: [
          {
            id: "t1",
            title: "Check the mail",
            depends_on: [],
            tools_hint: ["read"],
            difficulty: "easy",
          },
        ],
      }),
    },
  ]);
  const workerClient = new FakeModelClient([
    { text: "Checked the mail." },
    { text: "The mail is checked." },
  ]);
  const connectors = new ConnectorRegistry();
  const registry = new ToolRegistry(connectors).registerAll(
    builtinTools({ connectors }),
  );
  const events: RockbotEvent[] = [];
  await runTurn({
    config,
    store: new MemoryEventStore(),
    sessionId: "s-stream-off",
    turnId: "t-stream-off",
    routerClient,
    workerClient,
    verifierClient: workerClient,
    registry,
    connectors,
    permissions: new PermissionGate(async () => ({ decision: "allow_once" })),
    sandbox: new MemorySandbox("/workspace"),
    files: { read: new Set(), written: new Set() },
    signal: new AbortController().signal,
    context: { files: [], skills: [], connectors: [], workspace: "/workspace" },
    history: [{ role: "user", content: "Check the mail" }],
    turnSummaries: [],
    latest: "Check the mail",
    askUser: async () => "yes",
    onEvent: (event) => {
      events.push(event);
    },
  });
  const planIndex = events.findIndex((event) => event.type === "plan");
  const openingIndex = events.findIndex(
    (event) =>
      event.type === "commentary" &&
      event.data.kind === "opening" &&
      event.data.streaming === false,
  );
  assert.ok(planIndex >= 0);
  assert.ok(openingIndex > planIndex);
});

test("direct answers wait for image notes and include attachment context", async () => {
  const config = {
    ...rockbotConfig(),
    verifyEnabled: false,
  };
  const routerClient = new FakeModelClient([
    { text: '{"needs_tools":false,"tasks":[]}' },
  ]);
  const workerClient = new FakeModelClient([
    { text: "The image is a green circle." },
  ]);
  const connectors = new ConnectorRegistry();
  const registry = new ToolRegistry(connectors).registerAll(
    builtinTools({ connectors }),
  );
  let ready = false;
  const context: {
    files: { name: string; path: string }[];
    skills: [];
    connectors: [];
    workspace: string;
    attachmentContext?: string;
  } = {
    files: [],
    skills: [],
    connectors: [],
    workspace: "/workspace",
    attachmentContext: "CONVERSATION FILES\n1. sample-brand.png (image, turn 1)",
  };
  const result = await runTurn({
    config,
    store: new MemoryEventStore(),
    sessionId: "s-image-context",
    turnId: "t-image-context",
    routerClient,
    workerClient,
    verifierClient: workerClient,
    registry,
    connectors,
    permissions: new PermissionGate(async () => ({ decision: "allow_once" })),
    sandbox: new MemorySandbox("/workspace"),
    files: { read: new Set(), written: new Set() },
    signal: new AbortController().signal,
    context,
    history: [{ role: "user", content: "What is this?" }],
    turnSummaries: [],
    latest: "What is this?",
    askUser: async () => "yes",
    imageReady: async () => {
      ready = true;
      context.attachmentContext += "\nA green circle.";
    },
  });
  assert.equal(result.status, "done");
  assert.equal(ready, true);
  const system = workerClient.seen[0]?.messages[0]?.content;
  assert.ok(typeof system === "string");
  assert.match(system, /CONVERSATION FILES/);
  assert.match(system, /sample-brand\.png/);
  assert.match(system, /green circle/);
});
