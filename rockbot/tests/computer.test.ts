import assert from "node:assert/strict";
import test from "node:test";
import {
  ConnectorRegistry,
  EventBus,
  FakeModelClient,
  MemoryEventStore,
  MemorySandbox,
  PermissionGate,
  runComputerOperator,
  toolDefaultRisk,
  type ComputerController,
  type ComputerSnapshot,
  type RockbotEvent,
  type ToolContext,
} from "../index";
import { computerTool, type ComputerToolDeps } from "../tools/builtin/computer";
import { TurnEmitter } from "../events/bus";

const PNG_DATA_URL = "data:image/jpeg;base64,AA==";

class FakeComputer implements ComputerController {
  readonly sessionId = "cmp_test";
  opened: string[] = [];
  clicks: { x: number; y: number; kind: string }[] = [];
  moves: { x: number; y: number }[] = [];
  typed: string[] = [];
  pressed: (string | string[])[] = [];
  scrolls = 0;
  stopped = false;
  private frameIndex = 0;

  constructor(private readonly frames: string[] = [PNG_DATA_URL]) {}

  async acquire(): Promise<ComputerSnapshot> {
    return {
      sessionId: this.sessionId,
      status: "live",
      startedAt: Date.now(),
      pageTitle: "Example Domain",
    };
  }

  async viewUrl(): Promise<string> {
    return "https://example.daytona.app/vnc.html?autoconnect=true";
  }

  async pageTitle(): Promise<string | null> {
    return "Example Domain";
  }

  async screenSize(): Promise<{ width: number; height: number }> {
    return { width: 1280, height: 800 };
  }

  async screenshot(): Promise<Uint8Array> {
    return new Uint8Array([1, 2, 3]);
  }

  async screenshotDataUrl() {
    const dataUrl =
      this.frames[Math.min(this.frameIndex, this.frames.length - 1)] ??
      PNG_DATA_URL;
    this.frameIndex += 1;
    return {
      dataUrl,
      width: 1280,
      height: 800,
      screenWidth: 1280,
      screenHeight: 800,
    };
  }

  async open(url: string): Promise<void> {
    this.opened.push(url);
  }

  async moveMouse(x: number, y: number): Promise<void> {
    this.moves.push({ x, y });
  }

  async click(x: number, y: number, kind: "left" | "double" | "right"): Promise<void> {
    this.clicks.push({ x, y, kind });
  }

  async type(text: string): Promise<void> {
    this.typed.push(text);
  }

  async press(keys: string | string[]): Promise<void> {
    this.pressed.push(keys);
  }

  async scroll(): Promise<void> {
    this.scrolls += 1;
  }

  async wait(): Promise<void> {}

  async stop(): Promise<void> {
    this.stopped = true;
  }
}

function model(rounds: ConstructorParameters<typeof FakeModelClient>[0]): FakeModelClient {
  return new FakeModelClient(rounds);
}

function context(events: RockbotEvent[]): {
  context: ToolContext;
  emitter: TurnEmitter;
} {
  const bus = new EventBus("computer-test", new MemoryEventStore());
  bus.subscribe((event) => events.push(event));
  const emitter = new TurnEmitter(bus, "turn_computer");
  const context: ToolContext = {
    sandbox: new MemorySandbox("/workspace"),
    workspaceRoot: "/workspace",
    emitter,
    taskId: "t1",
    callId: "call_1",
    signal: new AbortController().signal,
    permissions: new PermissionGate(async () => ({ decision: "allow_once" })),
    connectors: new ConnectorRegistry(),
    files: { read: new Set(), written: new Set() },
    maxOutputChars: 20_000,
    maxOutputLines: 2_000,
    replan: () => {},
    askUser: async () => "yes",
  };
  return { context, emitter };
}

test("computer operator opens, clicks and returns a verified result", async () => {
  const controller = new FakeComputer();
  const cursors: { x: number; y: number }[] = [];
  const result = await runComputerOperator({
    controller,
    clients: [
      model([
        {
          text: JSON.stringify({
            thought: "Open the page",
            action: "open_url",
            url: "https://example.com",
          }),
        },
        {
          text: JSON.stringify({
            thought: "Click the link",
            action: "click",
            x: 100,
            y: 200,
          }),
        },
        {
          text: JSON.stringify({
            thought: "Done",
            action: "done",
            result: "The heading is Example Domain",
            verified: true,
          }),
        },
      ]),
    ],
    instruction: "Open example.com and read the heading.",
    maxSteps: 6,
    maxWallMs: 20_000,
    signal: new AbortController().signal,
    onCursor: (cursor) => cursors.push({ x: cursor.x, y: cursor.y }),
  });

  assert.equal(result.status, "done");
  assert.equal(result.verified, true);
  assert.equal(result.summary, "The heading is Example Domain");
  assert.equal(result.steps, 3);
  assert.deepEqual(controller.opened, ["https://example.com/"]);
  assert.deepEqual(controller.clicks, [{ x: 100, y: 200, kind: "left" }]);
  assert.deepEqual(cursors, [{ x: 100, y: 200 }]);
});

test("computer operator rejects a repeated result and asks for distinct items", async () => {
  const controller = new FakeComputer();
  const result = await runComputerOperator({
    controller,
    clients: [
      model([
        {
          text: JSON.stringify({
            thought: "First list",
            action: "done",
            result: "- Same Christmas ornament\n- Same Christmas ornament",
            verified: true,
          }),
        },
        {
          text: JSON.stringify({
            thought: "Distinct list",
            action: "done",
            result:
              "- Snowflake ornament\n- Reindeer stocking\n- Christmas tree topper",
            verified: true,
          }),
        },
      ]),
    ],
    instruction: "Find the top 5 distinct Christmas decorations.",
    maxSteps: 5,
    maxWallMs: 20_000,
    signal: new AbortController().signal,
  });

  assert.equal(result.status, "done");
  assert.equal(result.steps, 2);
  assert.match(result.summary, /Snowflake ornament/);
  assert.doesNotMatch(result.summary, /Same Christmas ornament/);
});

test("legitimate repeated scrolling is not treated as a stuck action", async () => {
  const controller = new FakeComputer();
  const result = await runComputerOperator({
    controller,
    clients: [
      model([
        {
          text: JSON.stringify({
            thought: "Scroll down",
            action: "scroll",
            direction: "down",
            amount: 4,
          }),
        },
        {
          text: JSON.stringify({
            thought: "Scroll further",
            action: "scroll",
            direction: "down",
            amount: 4,
          }),
        },
        {
          text: JSON.stringify({
            thought: "Done",
            action: "done",
            result: "Scrolled through the results.",
            verified: true,
          }),
        },
      ]),
    ],
    instruction: "Scroll through the results.",
    maxSteps: 6,
    maxWallMs: 20_000,
    signal: new AbortController().signal,
  });

  assert.equal(result.status, "done");
  assert.equal(controller.scrolls, 2);
});

test("a repeated click is allowed while the page keeps changing", async () => {
  const controller = new FakeComputer([
    "data:image/jpeg;base64,AA==",
    "data:image/jpeg;base64,BB==",
    "data:image/jpeg;base64,CC==",
    "data:image/jpeg;base64,DD==",
  ]);
  const result = await runComputerOperator({
    controller,
    clients: [
      model([
        {
          text: JSON.stringify({ thought: "Next page", action: "click", x: 100, y: 200 }),
        },
        {
          text: JSON.stringify({ thought: "Next page again", action: "click", x: 100, y: 200 }),
        },
        {
          text: JSON.stringify({
            thought: "Done",
            action: "done",
            result: "Reached the second page.",
            verified: true,
          }),
        },
      ]),
    ],
    instruction: "Go to the next page twice.",
    maxSteps: 6,
    maxWallMs: 20_000,
    signal: new AbortController().signal,
  });

  assert.equal(result.status, "done");
  assert.equal(controller.clicks.length, 2);
});

test("computer operator discards an action when the user takes control during a model call", async () => {
  const controller = new FakeComputer();
  let gates = 0;
  const result = await runComputerOperator({
    controller,
    clients: [
      model([
        {
          text: JSON.stringify({
            thought: "Click the old tab",
            action: "click",
            x: 20,
            y: 20,
          }),
        },
        {
          text: JSON.stringify({
            thought: "Continue from the current page",
            action: "done",
            result: "Used the current page.",
            verified: true,
          }),
        },
      ]),
    ],
    instruction: "Continue the task.",
    maxSteps: 4,
    maxWallMs: 20_000,
    signal: new AbortController().signal,
    beforeStep: async () => {
      gates += 1;
      if (gates === 2) {
        return {
          waited: false,
          changed: true,
          note: "The user changed the browser. Use the current page.",
        };
      }
      return { waited: false, changed: false };
    },
  });

  assert.equal(result.status, "done");
  assert.equal(controller.clicks.length, 0);
});

test("computer operator blocks a sensitive action when approval is denied", async () => {
  const controller = new FakeComputer();
  let confirmed = false;
  const result = await runComputerOperator({
    controller,
    clients: [
      model([
        {
          text: JSON.stringify({
            thought: "Submit the form",
            action: "click",
            x: 50,
            y: 60,
            sensitive: true,
            reason: "Click Submit application",
          }),
        },
      ]),
    ],
    instruction: "Submit the application.",
    maxSteps: 4,
    maxWallMs: 20_000,
    signal: new AbortController().signal,
    confirm: async () => {
      confirmed = true;
      return false;
    },
  });

  assert.equal(confirmed, true);
  assert.equal(result.status, "blocked");
  assert.equal(controller.clicks.length, 0);
  assert.match(result.summary, /did not approve/i);
});

test("computer tool emits session and step events without leaking the stream URL", async () => {
  const events: RockbotEvent[] = [];
  const { context: toolContext } = context(events);
  const controller = new FakeComputer();
  const deps: ComputerToolDeps = {
    configured: () => true,
    signedIn: () => true,
    sessionId: controller.sessionId,
    ownerKey: "owner",
    chatId: "chat-1",
    acquire: async () => controller,
    release: () => {},
    sessionMeta: () => ({
      exists: false,
      reused: false,
      manualChangeAt: null,
      control: "agent",
    }),
    waitForAgent: async () => ({ waited: false }),
    clients: [
      model([
        {
          text: JSON.stringify({
            thought: "Open",
            action: "open_url",
            url: "https://example.com",
          }),
        },
        {
          text: JSON.stringify({
            thought: "Point at the heading",
            action: "move",
            x: 640,
            y: 200,
          }),
        },
        {
          text: JSON.stringify({
            thought: "Done",
            action: "done",
            result: "The heading is Example Domain",
            verified: true,
          }),
        },
      ]),
    ],
    maxSteps: 5,
    maxWallMs: 20_000,
  };

  const result = await computerTool(deps).run(
    { instruction: "Open example.com and tell me the heading." },
    toolContext,
  );

  assert.equal(result.ok, true);
  assert.match(result.output, /Example Domain/);
  const types = events.map((event) => event.type);
  assert.ok(types.includes("computer_session"));
  assert.ok(types.includes("computer_step"));
  assert.ok(types.includes("computer_cursor"));
  assert.equal(
    events.some((event) => JSON.stringify(event).includes("vnc.html")),
    false,
  );
  const live = events.find(
    (event) => event.type === "computer_session" && event.data.status === "live",
  );
  assert.ok(live && live.type === "computer_session");
  assert.equal(live.data.chatId, "chat-1");
});

test("the computer tool always asks for permission", () => {
  const assessment = toolDefaultRisk(
    "computer",
    "exec",
    { instruction: "search flights" },
    "high",
    { forceAsk: true, forceAskReason: "Rocko will control a browser." },
  );
  assert.equal(assessment.action, "ask");
  assert.match(assessment.reason, /control a browser/i);
});
