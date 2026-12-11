import assert from "node:assert/strict";
import test from "node:test";
import {
  capabilitiesForSelection,
  parseToolSelection,
  toolSelectionCatalog,
  toolSelectorPrompt,
} from "../lib/rocko/v16/capabilities/selection";
import type { Capability } from "../lib/rocko/v16/capabilities/types";

function capability(name: string, title: string, description = ""): Capability {
  return {
    id: `id:${name}`,
    source: "composio",
    modelName: name,
    display: { title },
    description,
    parameters: { type: "object", properties: {} },
    kind: "action",
    risk: "read",
    async execute() {
      return { ok: true, summary: "ok", content: "ok", evidence: [] };
    },
  };
}

const tasks = [
  { index: 1, title: "Create the event", goal: "put it on the calendar" },
  { index: 2, title: "Email the details", goal: "send it to Sam" },
];

const catalog = [
  { name: "google_calendar_create_event", title: "Create a calendar event", description: "" },
  { name: "gmail_send_email", title: "Send an email", description: "" },
  { name: "magicslides_make_deck", title: "Create a slide deck", description: "" },
];

test("selector prompt names the tasks, catalog and JSON shape", () => {
  const prompt = toolSelectorPrompt({
    message: "Create an event for the presentation and email it out",
    tasks,
    catalog,
  });
  assert.match(prompt, /Create the event/);
  assert.match(prompt, /google_calendar_create_event/);
  assert.match(prompt, /"tasks":\[\{"index":1/);
  assert.match(prompt, /subject or content/);
});

test("catalog excludes core tools and keeps unique clean names", () => {
  const capabilities = [
    capability("web_search", "Search the web"),
    capability("google_calendar_create_event", "Create a calendar event"),
    capability("google_calendar_create_event", "Duplicate"),
    capability("gmail_send_email", "Send an email"),
  ];
  const result = toolSelectionCatalog(capabilities, new Set(["web_search"]));
  assert.deepEqual(
    result.map((entry) => entry.name),
    ["google_calendar_create_event", "gmail_send_email"],
  );
});

test("tool selection parses valid names and drops unknown ones", () => {
  const selection = parseToolSelection(
    JSON.stringify({
      tasks: [
        { index: 1, tools: ["google_calendar_create_event", "made_up_tool"] },
        { index: 2, tools: ["gmail_send_email"] },
        { index: 9, tools: ["gmail_send_email"] },
      ],
    }),
    tasks,
    catalog,
  );
  assert.ok(selection);
  assert.deepEqual(selection.get(1), ["google_calendar_create_event"]);
  assert.deepEqual(selection.get(2), ["gmail_send_email"]);
  assert.equal(selection.has(9), false);
});

test("tool selection keeps an explicit empty task and handles fenced JSON", () => {
  const selection = parseToolSelection(
    '```json\n{"tasks":[{"index":1,"tools":[]},{"index":2,"tools":["gmail_send_email"]}]}\n```',
    tasks,
    catalog,
  );
  assert.ok(selection);
  assert.deepEqual(selection.get(1), []);
  assert.deepEqual(selection.get(2), ["gmail_send_email"]);
});

test("unusable selector replies fall back", () => {
  assert.equal(parseToolSelection("no json here", tasks, catalog), null);
  assert.equal(parseToolSelection('{"tasks":[]}', tasks, catalog), null);
});

test("selected capabilities resolve by clean name", () => {
  const capabilities = [
    capability("google_calendar_create_event", "Create a calendar event"),
    capability("gmail_send_email", "Send an email"),
  ];
  assert.deepEqual(
    capabilitiesForSelection(capabilities, ["gmail_send_email"])?.map(
      (entry) => entry.modelName,
    ),
    ["gmail_send_email"],
  );
  assert.deepEqual(capabilitiesForSelection(capabilities, []), []);
  assert.equal(capabilitiesForSelection(capabilities, undefined), null);
});
