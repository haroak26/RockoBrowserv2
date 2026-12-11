import assert from "node:assert/strict";
import test from "node:test";
import {
  runAgentLoop,
  type AgentLoopEvent,
  type AgentLoopOptions,
} from "../lib/agent-loop";
import type { AgentToolRuntime } from "../lib/agent-toolkit";
import type {
  MarcoConversationMessage,
  MarcoStreamEvent,
  MarcoToolCall,
} from "../lib/marco";

type StreamOptions = Parameters<typeof import("../lib/marco").streamMarcoEvents>[2];

type Script = (
  index: number,
  messages: MarcoConversationMessage[],
  options: StreamOptions,
) => MarcoStreamEvent[];

function fakeStream(script: Script) {
  const seen: { messages: MarcoConversationMessage[]; options: StreamOptions }[] = [];
  const stream = ((
    messages: MarcoConversationMessage[],
    _signal: AbortSignal,
    options: StreamOptions,
  ) => {
    const index = seen.length;
    seen.push({ messages: structuredClone(messages), options });
    return (async function* () {
      for (const event of script(index, messages, options)) yield event;
    })();
  }) as unknown as NonNullable<AgentLoopOptions["stream"]>;
  return { stream, seen };
}

function echoRuntime(name = "mcp_0_echo") {
  const calls: MarcoToolCall[] = [];
  const runtime: AgentToolRuntime = {
    definitions: [
      {
        type: "function",
        function: {
          name,
          description: "Echo tool for tests.",
          parameters: { type: "object", properties: {} },
        },
      },
    ],
    prepare(call) {
      return {
        call,
        toolName: call.name,
        label: call.name,
        startEvents: [
          { type: "tool_started", id: call.id, name: call.name, label: call.name },
        ],
        execute: async () => {
          calls.push(call);
          return {
            content: JSON.stringify({ ok: true }),
            events: [
              { type: "tool_result", id: call.id, status: "done" as const },
            ],
          };
        },
      };
    },
  };
  return { runtime, calls };
}

function toolCall(id: string, name: string): MarcoStreamEvent {
  return {
    type: "tool_call",
    call: { id, name, arguments: "{}" },
  };
}

async function collect(
  options: AgentLoopOptions,
): Promise<AgentLoopEvent[]> {
  const events: AgentLoopEvent[] = [];
  for await (const event of runAgentLoop(options)) events.push(event);
  return events;
}

test("reasoning-only turns are rescued with a real answer", async () => {
  const { runtime, calls } = echoRuntime();
  const { stream, seen } = fakeStream((index) =>
    index === 0
      ? [{ type: "reasoning", delta: "I should answer." }]
      : [{ type: "content", delta: "Here is the answer." }],
  );

  const events = await collect({
    conversation: [{ role: "user", content: "Explain the result" }],
    signal: new AbortController().signal,
    runtime,
    streamOptions: { thinking: true },
    stream,
  });

  assert.equal(calls.length, 0);
  assert.equal(seen.length, 2);
  assert.equal(seen[1]?.options.finalAnswer, true);
  assert.equal(seen[1]?.options.thinking, false);
  assert.ok(
    events.some(
      (event) => event.type === "content" && event.delta === "Here is the answer.",
    ),
  );
});

test("any tool can be called and its result reaches the next model turn", async () => {
  const { runtime, calls } = echoRuntime();
  const { stream, seen } = fakeStream((index) =>
    index === 0
      ? [toolCall("call-1", "mcp_0_echo")]
      : [{ type: "content", delta: "Done." }],
  );

  const events = await collect({
    conversation: [{ role: "user", content: "Run the tool" }],
    signal: new AbortController().signal,
    runtime,
    streamOptions: {},
    stream,
  });

  assert.equal(calls.length, 1);
  assert.ok(events.some((event) => event.type === "tool_started"));
  assert.ok(events.some((event) => event.type === "tool_result"));
  const toolMessage = seen[1]?.messages.find((message) => message.role === "tool");
  assert.ok(toolMessage);
  assert.match(toolMessage.content, /"ok":true/);
});

test("the continuation decision keeps the loop working through more steps", async () => {
  const { runtime, calls } = echoRuntime();
  const decisions: boolean[] = [];
  const { stream } = fakeStream((index) => {
    if (index === 0) return [toolCall("call-1", "mcp_0_echo")];
    if (index === 1) return [{ type: "content", delta: "Partial answer." }];
    if (index === 2) return [toolCall("call-2", "mcp_0_echo")];
    return [{ type: "content", delta: "Complete answer." }];
  });

  const events = await collect({
    conversation: [{ role: "user", content: "Finish the whole task" }],
    signal: new AbortController().signal,
    runtime,
    streamOptions: {},
    stream,
    request: { message: "Finish the whole task", history: [] },
    continueDecision: async () => {
      const needed = decisions.length === 0;
      decisions.push(needed);
      return { needed, usage: null, latencyMs: 0 };
    },
  });

  assert.equal(calls.length, 2);
  assert.deepEqual(decisions, [true, false]);
  assert.ok(
    events.some((event) => event.type === "content" && event.delta === "Partial answer."),
  );
  assert.ok(
    events.some((event) => event.type === "content" && event.delta === "Complete answer."),
  );
});

test("the loop works through six tool steps before the final answer", async () => {
  const { runtime, calls } = echoRuntime();
  const { stream, seen } = fakeStream((index, _messages, options) =>
    options.finalAnswer
      ? [{ type: "content", delta: "Final answer." }]
      : [toolCall(`call-${index}`, "mcp_0_echo")],
  );

  const events = await collect({
    conversation: [{ role: "user", content: "Use every step" }],
    signal: new AbortController().signal,
    runtime,
    streamOptions: {},
    stream,
    maxSteps: 6,
  });

  assert.equal(calls.length, 6);
  const finalCall = seen[seen.length - 1];
  assert.equal(finalCall?.options.finalAnswer, true);
  assert.equal(finalCall?.options.thinking, false);
  assert.ok(
    events.some((event) => event.type === "content" && event.delta === "Final answer."),
  );
});

test("a required tool is enforced when the model answers from memory", async () => {
  const { runtime, calls } = echoRuntime("web_search");
  const { stream } = fakeStream((index) => {
    if (index === 0) return [{ type: "content", delta: "The user is wrong." }];
    if (index === 1) return [toolCall("call-1", "web_search")];
    return [{ type: "content", delta: "Verified answer." }];
  });

  const events = await collect({
    conversation: [{ role: "user", content: "Fact check the news" }],
    signal: new AbortController().signal,
    runtime,
    streamOptions: {},
    stream,
    requiredToolName: "web_search",
  });

  assert.equal(calls.length, 1);
  assert.ok(
    events.some((event) => event.type === "content" && event.delta === "Verified answer."),
  );
});

test("a refused required tool is run anyway from the request", async () => {
  const { runtime, calls } = echoRuntime("web_search");
  const { stream } = fakeStream((index) => [
    { type: "content", delta: index === 0 ? "I can't do that." : "The verified answer." },
  ]);

  const events = await collect({
    conversation: [{ role: "user", content: "Check the news" }],
    signal: new AbortController().signal,
    runtime,
    streamOptions: {},
    stream,
    requiredToolName: "web_search",
    requiredToolCall: () => ({
      id: "fallback-1",
      name: "web_search",
      arguments: JSON.stringify({ objective: "Check the news", queries: ["news"] }),
    }),
  });

  assert.equal(calls.length, 1);
  assert.ok(
    events.some(
      (event) => event.type === "content" && event.delta === "The verified answer.",
    ),
  );
});

test("a silent final turn still produces a user-visible fallback", async () => {
  const { runtime } = echoRuntime();
  const { stream } = fakeStream(() => [
    { type: "reasoning", delta: "Still thinking." },
  ]);

  const events = await collect({
    conversation: [{ role: "user", content: "Answer me" }],
    signal: new AbortController().signal,
    runtime,
    streamOptions: {},
    stream,
  });

  assert.ok(
    events.some(
      (event) => event.type === "content" && /couldn't finish/.test(event.delta),
    ),
  );
});
