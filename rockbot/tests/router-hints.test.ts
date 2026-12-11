import assert from "node:assert/strict";
import test from "node:test";
import { ConnectorRegistry } from "../connectors/registry";
import { Router } from "../core/router";
import { FakeModelClient } from "../models/fake";
import { rockbotConfig } from "../config";
import { ToolRegistry } from "../tools/registry";
import { connectorsStatusTool } from "../tools/builtin/control";
import type { ToolContext } from "../tools/base";

const context = {
  files: [],
  skills: [],
  connectors: [
    { name: "Waitimo", description: "Waitimo MCP tools.", connected: true },
    { name: "ElevenLabs", description: "ElevenLabs MCP tools.", connected: true },
  ],
  workspace: "/workspace",
};

test("system tasks cannot hint an unrelated connected app", async () => {
  const client = new FakeModelClient([
    {
      text: JSON.stringify({
        needs_tools: true,
        tasks: [
          {
            id: "t1",
            title: "Look up the Waitimo MCP server configuration",
            depends_on: [],
            tools_hint: [
              "elevenlabs__get_convai_mcp_server",
              "waitimo__get_stack",
              "tool_search",
            ],
          },
        ],
      }),
    },
  ]);
  const router = new Router({
    client,
    config: { ...rockbotConfig(), verifyEnabled: false },
    tools: new ToolRegistry(),
    signal: new AbortController().signal,
  });
  const plan = await router.plan({
    latest: "connect to the waitimo mcp",
    context,
    turnSummaries: [],
  });
  assert.deepEqual(plan.tasks[0]?.tools_hint, ["waitimo__get_stack", "tool_search"]);
});

test("connectors_status lists configured sources and tools without credentials", async () => {
  const connectors = new ConnectorRegistry();
  await connectors.register({
    id: "mcp:waitimo",
    name: "Waitimo",
    description: "3 tools from Waitimo.",
    namespace: "waitimo",
    connected: true,
    async listTools() {
      return [
        { name: "get_stack", description: "Stack", parameters: {} },
        { name: "get_launch", description: "Launch", parameters: {} },
      ];
    },
    async callTool() {
      return { text: "ok", isError: false };
    },
  });
  const result = await connectorsStatusTool(connectors).run({}, {} as ToolContext);
  assert.equal(result.ok, true);
  assert.match(result.output, /Waitimo \(connected\)/);
  assert.match(result.output, /waitimo__get_stack/);
  assert.doesNotMatch(result.output, /authorization:\s|sk-[a-z0-9]{8,}/i);
});

test("a notification task depends on the verification task for the same change", async () => {
  const client = new FakeModelClient([
    {
      text: JSON.stringify({
        needs_tools: true,
        tasks: [
          {
            id: "t1",
            title: "Create the calendar event and invite Sam",
            depends_on: [],
            tools_hint: ["googlecalendar__create_event"],
          },
          {
            id: "t2",
            title: "Verify the event exists with the guest added",
            depends_on: ["t1"],
            tools_hint: ["googlecalendar__events_list"],
          },
          {
            id: "t3",
            title: "Email Sam to let them know the event is set up",
            depends_on: ["t1"],
            tools_hint: ["gmail__send_email"],
          },
        ],
      }),
    },
  ]);
  const router = new Router({
    client,
    config: { ...rockbotConfig(), verifyEnabled: false },
    tools: new ToolRegistry(),
    signal: new AbortController().signal,
  });
  const plan = await router.plan({
    latest: "create the event, verify it, then email Sam",
    context,
    turnSummaries: [],
  });
  assert.deepEqual(plan.tasks.find((task) => task.id === "t3")?.depends_on, [
    "t1",
    "t2",
  ]);
});

test("the router sees recent user messages for follow-ups", async () => {
  const client = new FakeModelClient([
    { text: JSON.stringify({ needs_tools: false, tasks: [] }) },
  ]);
  const router = new Router({
    client,
    config: { ...rockbotConfig(), verifyEnabled: false },
    tools: new ToolRegistry(),
    signal: new AbortController().signal,
  });
  await router.plan({
    latest: "what about the second one?",
    context,
    turnSummaries: ["I found two receipts."],
    recentRequests: ["find my domain receipts", "any new mail?"],
    routingHint: "personal-record",
  });
  const prompt = String(client.seen[0]?.messages[0]?.content ?? "");
  assert.match(prompt, /RECENT USER MESSAGES:/);
  assert.match(prompt, /find my domain receipts/);
  assert.match(prompt, /any new mail\?/);
  assert.match(prompt, /ROUTING SIGNAL: .*personal-record/);
});
