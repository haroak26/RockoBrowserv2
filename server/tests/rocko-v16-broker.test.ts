import assert from "node:assert/strict";
import test from "node:test";
import { ToolBroker } from "../lib/rocko/v16/capabilities/broker";
import { createComposioCapabilities } from "../lib/rocko/v16/capabilities/sources/composio";
import { detectRequiredComposioToolkits } from "../lib/composio";
import type { Capability } from "../lib/rocko/v16/capabilities/types";
import {
  cleanModelName,
  confirmationRequired,
  inferRisk,
} from "../lib/rocko/v16/capabilities/policy";
import {
  missingInputFields,
  validateArguments,
} from "../lib/rocko/v16/capabilities/schema";

function capability(
  modelName: string,
  overrides: Partial<Capability> = {},
): Capability {
  return {
    id: `id:${modelName}`,
    source: "composio",
    modelName,
    display: { title: modelName.replace(/_/g, " ") },
    description: `${modelName} connected app action`,
    parameters: { type: "object", properties: {} },
    kind: "action",
    risk: "read",
    async execute() {
      return { ok: true, summary: "ok", content: "ok", evidence: [] };
    },
    ...overrides,
  };
}

const CORE = [
  "web_search",
  "read_page",
  "view_image",
  "inspect_file",
  "list_attachments",
  "use_skill",
  "list_skills",
].map((name) =>
  capability(name, {
    id: `builtin:${name}`,
    source: "builtin",
    display: { title: name.replace(/_/g, " ") },
  }),
);

test("shortlist always includes the core built-ins", () => {
  const others = Array.from({ length: 24 }, (_, index) =>
    capability(`connected_app_${index}`, {
      display: { title: `Connected app ${index}` },
    }),
  );
  const broker = new ToolBroker();
  const short = broker.shortlist(
    [...CORE, ...others],
    { title: "Check the event", goal: "calendar" },
    "Add Sam to the event",
    16,
  );
  assert.ok(short.length <= 16);
  for (const core of CORE) {
    assert.ok(short.some((entry) => entry.modelName === core.modelName), core.modelName);
  }
});

test("shortlist favors task-relevant capabilities", () => {
  const broker = new ToolBroker();
  const relevant = capability("send_calendar_invite", {
    display: { title: "Send calendar invite" },
    description: "Invite an attendee to a calendar event",
  });
  const noise = Array.from({ length: 20 }, (_, index) =>
    capability(`unrelated_${index}`, { display: { title: `Unrelated ${index}` } }),
  );
  const short = broker.shortlist(
    [...CORE, noise[0], relevant, ...noise.slice(1)],
    { title: "Add Sam as an attendee", goal: "invite Sam to the event" },
    "Add Sam to the event on my calendar",
    10,
  );
  assert.ok(short.some((entry) => entry.modelName === "send_calendar_invite"));
});

test("tool specs expose clean aliases only", () => {
  const broker = new ToolBroker();
  const specs = broker.specs([
    capability("mcp_GOOGLECALENDAR_list_events", {
      display: { title: "Read events from your calendar" },
    }),
    capability("COMPOSIO_GMAIL_SEND_EMAIL", {
      display: { title: "Send an email" },
    }),
  ]);
  assert.deepEqual(
    specs.map((spec) => spec.function.name),
    ["list_events", "send_email"],
  );
  for (const spec of specs) {
    assert.match(spec.function.description, /connected app action/);
  }
});

test("clean model names strip provider prefixes and stay snake case", () => {
  assert.equal(cleanModelName("mcp_GOOGLECALENDAR_list_events"), "list_events");
  assert.equal(cleanModelName("COMPOSIO_GMAIL_SEND_EMAIL"), "send_email");
  assert.equal(cleanModelName("googledrive_Find file"), "find_file");
  assert.equal(cleanModelName(""), "connected_app");
  assert.ok(cleanModelName("x".repeat(200)).length <= 64);
});

test("risk policy uses annotations and infers from verbs", () => {
  assert.equal(
    inferRisk({ name: "list_events", description: "read", annotations: { readOnly: true } }),
    "read",
  );
  assert.equal(
    inferRisk({ name: "remove_attendee", description: "", annotations: { destructive: true } }),
    "destructive",
  );
  assert.equal(inferRisk({ name: "list_events", description: "list events" }), "read");
  assert.equal(inferRisk({ name: "draft_reply", description: "preview" }), "write_local");
  assert.equal(inferRisk({ name: "send_email", description: "send a message" }), "write_external");
  assert.equal(inferRisk({ name: "delete_file", description: "remove it" }), "destructive");
  assert.equal(inferRisk({ name: "mystery", description: "no verbs here" }), "write_external");
  assert.equal(confirmationRequired("read"), false);
  assert.equal(confirmationRequired("write_local"), false);
  assert.equal(confirmationRequired("write_external"), true);
  assert.equal(confirmationRequired("destructive"), true);
});

test("schema validation catches types and required fields", () => {
  const parameters = {
    type: "object",
    required: ["to", "subject"],
    properties: {
      to: { type: "string", format: "email", title: "Recipient" },
      subject: { type: "string", description: "What the email is about. Keep it short." },
      count: { type: "integer" },
    },
  };
  assert.equal(validateArguments(parameters, { to: "a@b.com", subject: "Hi" }).ok, true);
  const invalid = validateArguments(parameters, { to: "a@b.com", count: "two" });
  assert.equal(invalid.ok, false);

  const missing = missingInputFields(parameters, {});
  assert.deepEqual(
    missing.map((field) => ({ name: field.name, label: field.label, type: field.type })),
    [
      { name: "to", label: "Recipient", type: "email" },
      { name: "subject", label: "What the email is about", type: "text" },
    ],
  );
  assert.equal(
    missingInputFields(parameters, { to: "a@b.com" }).some((field) => field.name === "to"),
    false,
  );
});

test("required app tools are never dropped from the shortlist", () => {
  const broker = new ToolBroker();
  (
    broker as unknown as { preferredToolkits: string[] }
  ).preferredToolkits = ["google calendar"];
  const appTools = Array.from({ length: 12 }, (_, index) =>
    capability(`calendar_tool_${index}`, {
      display: { title: "Checking Google Calendar", subtitle: `action ${index}` },
      description: "Google Calendar event action",
    }),
  );
  const noise = Array.from({ length: 20 }, (_, index) =>
    capability(`noise_${index}`, { display: { title: `Noise ${index}` } }),
  );
  const short = broker.shortlist(
    [...CORE, ...noise, ...appTools],
    { title: "Check the calendar", goal: "list events" },
    "Check my calendar",
    10,
  );
  assert.equal(
    short.filter((entry) => /calendar_tool_/.test(entry.modelName)).length,
    12,
  );
});

test("composio discovery searches the required app first", async () => {
  const calls: { wire: string; args: Record<string, unknown> }[] = [];
  const tools = [
    {
      wireName: "mcp_0_composio_search_tools",
      server: "composio",
      name: "COMPOSIO_SEARCH_TOOLS",
      description: "search",
      inputSchema: { type: "object", properties: {} },
    },
    {
      wireName: "mcp_0_composio_get_tool_schemas",
      server: "composio",
      name: "COMPOSIO_GET_TOOL_SCHEMAS",
      description: "schemas",
      inputSchema: { type: "object", properties: {} },
    },
    {
      wireName: "mcp_0_composio_multi_execute_tool",
      server: "composio",
      name: "COMPOSIO_MULTI_EXECUTE_TOOL",
      description: "execute",
      inputSchema: { type: "object", properties: {} },
    },
  ];
  const sandbox = {
    tools,
    async call(wire: string, args: Record<string, unknown>) {
      calls.push({ wire, args });
      if (wire.includes("search_tools")) {
        const query = String(
          (args.queries as { use_case?: string }[] | undefined)?.[0]?.use_case ?? "",
        ).toLowerCase();
        const slugs = query.includes("google calendar")
          ? ["GOOGLECALENDAR_LIST_EVENTS", "GOOGLECALENDAR_CREATE_EVENT"]
          : ["GMAIL_SEND_EMAIL"];
        return { text: JSON.stringify({ primary_tool_slugs: slugs }), isError: false };
      }
      if (wire.includes("get_tool_schema")) {
        return {
          text: JSON.stringify({
            tools: [
              {
                tool_slug: "GOOGLECALENDAR_LIST_EVENTS",
                description: "List calendar events",
                input_schema: { type: "object", properties: {} },
              },
              {
                tool_slug: "GOOGLECALENDAR_CREATE_EVENT",
                description: "Create a calendar event",
                input_schema: { type: "object", properties: {} },
              },
              {
                tool_slug: "GMAIL_SEND_EMAIL",
                description: "Send an email",
                input_schema: { type: "object", properties: {} },
              },
            ],
          }),
          isError: false,
        };
      }
      return { text: "{}", isError: false };
    },
  };
  const capabilities = await createComposioCapabilities({
    sandbox: sandbox as never,
    owner: "user-1",
    useCase: "Check my calendar for Thursday",
    requiredToolkits: ["Google Calendar"],
    signal: new AbortController().signal,
    log: () => {},
  });
  const searches = calls.filter((call) => call.wire.includes("search_tools"));
  assert.ok(searches.length >= 1);
  assert.match(
    String((searches[0].args.queries as { use_case?: string }[])[0]?.use_case),
    /Google Calendar/,
  );
  const names = capabilities.map((capability) => capability.modelName);
  assert.ok(names.includes("google_calendar_list_events"), names.join(","));
  assert.ok(!names.includes("send_email"), names.join(","));
});

test("multi-app requests require every app they name", () => {
  assert.deepEqual(
    detectRequiredComposioToolkits(
      "Create a calendar event for Thursday and then email the details to Sam",
    ),
    ["gmail", "googlecalendar"],
  );
  assert.deepEqual(
    detectRequiredComposioToolkits("Email the invite out"),
    ["gmail"],
  );
});

test("intent detection separates content words from app actions", () => {
  assert.deepEqual(
    detectRequiredComposioToolkits("Create an event for the presentation"),
    ["googlecalendar"],
  );
  assert.deepEqual(
    detectRequiredComposioToolkits("Create a presentation from these notes"),
    ["magicslides"],
  );
  assert.deepEqual(
    detectRequiredComposioToolkits("Put the deck into Google Slides"),
    ["googleslides"],
  );
  assert.deepEqual(detectRequiredComposioToolkits("Explain what a calendar is"), []);
});

test("composio discovery retries a failed search once", async () => {
  let searches = 0;
  const tools = [
    {
      wireName: "mcp_0_composio_search_tools",
      server: "composio",
      name: "COMPOSIO_SEARCH_TOOLS",
      description: "search",
      inputSchema: { type: "object", properties: {} },
    },
    {
      wireName: "mcp_0_composio_get_tool_schemas",
      server: "composio",
      name: "COMPOSIO_GET_TOOL_SCHEMAS",
      description: "schemas",
      inputSchema: { type: "object", properties: {} },
    },
    {
      wireName: "mcp_0_composio_multi_execute_tool",
      server: "composio",
      name: "COMPOSIO_MULTI_EXECUTE_TOOL",
      description: "execute",
      inputSchema: { type: "object", properties: {} },
    },
  ];
  const sandbox = {
    tools,
    async call(wire: string) {
      if (wire.includes("search_tools")) {
        searches += 1;
        if (searches === 1) throw new Error("temporary search failure");
        return {
          text: JSON.stringify({ primary_tool_slugs: ["GMAIL_SEND_EMAIL"] }),
          isError: false,
        };
      }
      if (wire.includes("get_tool_schema")) {
        return {
          text: JSON.stringify({
            tools: [
              {
                tool_slug: "GMAIL_SEND_EMAIL",
                description: "Send an email",
                input_schema: { type: "object", properties: {} },
              },
            ],
          }),
          isError: false,
        };
      }
      return { text: "{}", isError: false };
    },
  };
  const capabilities = await createComposioCapabilities({
    sandbox: sandbox as never,
    owner: "retry-user",
    useCase: "Email the invoice",
    requiredToolkits: ["Gmail"],
    signal: new AbortController().signal,
    log: () => {},
  });
  assert.equal(searches, 2);
  assert.ok(capabilities.some((capability) => capability.modelName === "send_email"));
});
