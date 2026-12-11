import assert from "node:assert/strict";
import test from "node:test";
import { ConnectorRegistry } from "../../rockbot/connectors/registry";
import { builtinTools } from "../../rockbot/index";
import { ToolRegistry } from "../../rockbot/tools/registry";
import {
  ComposioSource,
  findComposioMeta,
} from "../lib/rocko/rockbot/composio";

const tools = [
  {
    wireName: "mcp_0_composio_search_tools",
    server: "Composio apps",
    name: "COMPOSIO_SEARCH_TOOLS",
    description: "Search app tools",
    inputSchema: { type: "object", properties: {} },
  },
  {
    wireName: "mcp_0_composio_get_tool_schemas",
    server: "Composio apps",
    name: "COMPOSIO_GET_TOOL_SCHEMAS",
    description: "Get schemas",
    inputSchema: { type: "object", properties: {} },
  },
  {
    wireName: "mcp_0_composio_multi_execute_tool",
    server: "Composio apps",
    name: "COMPOSIO_MULTI_EXECUTE_TOOL",
    description: "Execute tools",
    inputSchema: { type: "object", properties: {} },
  },
];

const sandbox = {
  tools,
  async call(wireName: string, args: Record<string, unknown>) {
    if (wireName.includes("search_tools")) {
      return {
        text: JSON.stringify({
          successful: true,
          data: {
            results: [
              {
                primary_tool_slugs: ["GOOGLECALENDAR_CREATE_EVENT"],
                related_tool_slugs: ["GOOGLECALENDAR_EVENTS_LIST"],
              },
            ],
            session: { id: "session_1" },
          },
        }),
        isError: false,
      };
    }
    if (wireName.includes("get_tool_schema")) {
      return {
        text: JSON.stringify({
          successful: true,
          data: {
            tool_schemas: {
              GOOGLECALENDAR_CREATE_EVENT: {
                toolkit: "GOOGLECALENDAR",
                tool_slug: "GOOGLECALENDAR_CREATE_EVENT",
                description: "Create a calendar event.",
                input_schema: {
                  type: "object",
                  properties: {
                    summary: { type: "string" },
                    start_datetime: { type: "string" },
                  },
                  required: ["summary"],
                },
              },
            },
          },
        }),
        isError: false,
      };
    }
    assert.match(JSON.stringify(args), /GOOGLECALENDAR_CREATE_EVENT/);
    return {
      text: JSON.stringify({
        successful: true,
        data: {
          results: [
            {
              response: {
                successful: true,
                data: { event_id: "evt_1" },
              },
              tool_slug: "GOOGLECALENDAR_CREATE_EVENT",
            },
          ],
          session: { id: "session_1" },
        },
      }),
      isError: false,
    };
  },
};

test("Composio exposes concrete app tools and hides meta-tools", async () => {
  const { findComposioMeta } = await import("../lib/rocko/rockbot/composio");
  const source = new ComposioSource(sandbox, findComposioMeta(sandbox), "owner", () => {});
  const discovered = await source.searchTools("create a calendar event and invite a guest");
  const aliases = discovered.map((tool) => tool.alias);
  assert.ok(aliases.includes("googlecalendar__create_event"));
  assert.equal(aliases.some((alias) => alias?.includes("composio")), false);
  assert.equal(discovered[0]?.readOnly, false);
  assert.match(discovered[0]?.label ?? "", /Create event in Google Calendar/);

  const registry = new ConnectorRegistry();
  await registry.register(source);
  assert.equal(registry.find("googlecalendar__create_event")?.sourceName, "GOOGLECALENDAR_CREATE_EVENT");
  assert.equal(registry.find("composio__composio_search_tools"), undefined);
  const loaded = registry.load(["googlecalendar__create_event"]);
  assert.deepEqual(loaded.loaded, ["googlecalendar__create_event"]);
  const toolRegistry = new ToolRegistry(registry);
  const tool = toolRegistry.get("googlecalendar__create_event");
  assert.ok(tool);
  const result = await tool.run(
    { summary: "EPQ Deck Meeting" },
    {
      sandbox: {
        id: "s",
        root: "/workspace",
        run: async () => ({ exitCode: 0, stdout: "", stderr: "", durationMs: 0 }),
        readFile: async () => "",
        writeFile: async () => {},
        list: async () => [],
        download: async () => "memory://x",
      },
      workspaceRoot: "/workspace",
      emitter: {} as never,
      taskId: "t1",
      callId: "c1",
      signal: new AbortController().signal,
      permissions: {} as never,
      connectors: registry,
      files: { read: new Set(), written: new Set() },
      maxOutputChars: 5_000,
      maxOutputLines: 100,
      replan: () => {},
      askUser: async () => "",
    },
  );
  assert.equal(result.ok, true);
  assert.match(result.output, /evt_1/);
});


test("Composio hydrates a schemaRef through get_tool_schemas", async () => {
  const calls: string[] = [];
  const hydrationTools = [
    {
      wireName: "mcp_0_composio_search_tools",
      server: "Composio apps",
      name: "COMPOSIO_SEARCH_TOOLS",
      description: "Search app tools",
      inputSchema: { type: "object", properties: {} },
    },
    {
      wireName: "mcp_0_composio_get_tool_schemas",
      server: "Composio apps",
      name: "COMPOSIO_GET_TOOL_SCHEMAS",
      description: "Get schemas",
      inputSchema: { type: "object", properties: {} },
    },
    {
      wireName: "mcp_0_composio_multi_execute_tool",
      server: "Composio apps",
      name: "COMPOSIO_MULTI_EXECUTE_TOOL",
      description: "Execute tools",
      inputSchema: { type: "object", properties: {} },
    },
  ];
  const hydrationSandbox = {
    tools: hydrationTools,
    async call(wireName: string, args: Record<string, unknown>) {
      calls.push(wireName);
      if (wireName.includes("search_tools")) {
        return {
          text: JSON.stringify({
            successful: true,
            data: {
              results: [
                {
                  primary_tool_slugs: ["GOOGLECALENDAR_PATCH_EVENT"],
                  related_tool_slugs: [],
                },
              ],
              tool_schemas: {
                GOOGLECALENDAR_PATCH_EVENT: {
                  toolkit: "GOOGLECALENDAR",
                  tool_slug: "GOOGLECALENDAR_PATCH_EVENT",
                  description: "Patch an event",
                  hasFullSchema: false,
                  schemaRef: {
                    tool: "COMPOSIO_GET_TOOL_SCHEMAS",
                    args: { tool_slugs: ["GOOGLECALENDAR_PATCH_EVENT"] },
                  },
                },
              },
              session: { id: "session_1" },
            },
          }),
          isError: false,
        };
      }
      if (wireName.includes("get_tool_schema")) {
        assert.deepEqual(args.tool_slugs, ["GOOGLECALENDAR_PATCH_EVENT"]);
        return {
          text: JSON.stringify({
            successful: true,
            data: {
              tool_schemas: {
                GOOGLECALENDAR_PATCH_EVENT: {
                  toolkit: "GOOGLECALENDAR",
                  tool_slug: "GOOGLECALENDAR_PATCH_EVENT",
                  description: "Patch an event",
                  input_schema: {
                    type: "object",
                    properties: {
                      event_id: { type: "string" },
                      calendar_id: { type: "string" },
                      attendees: { type: "array", items: { type: "string" } },
                    },
                    required: ["event_id", "calendar_id"],
                  },
                },
              },
            },
          }),
          isError: false,
        };
      }
      throw new Error("unexpected execute");
    },
  };
  const source = new ComposioSource(
    hydrationSandbox,
    findComposioMeta(hydrationSandbox),
    "owner",
    () => {},
  );
  const discovered = await source.searchTools("invite a guest to an event");
  const tool = discovered.find(
    (entry) => entry.alias === "googlecalendar__patch_event",
  );
  assert.ok(tool);
  const properties = tool.parameters.properties as Record<string, unknown>;
  assert.ok(properties.event_id);
  assert.ok(properties.attendees);
  assert.ok(calls.some((call) => call.includes("get_tool_schema")));

  const registry = new ConnectorRegistry();
  await registry.register(source);
  registry.load(["googlecalendar__patch_event"]);
  const tools = new ToolRegistry(registry).registerAll(
    builtinTools({ connectors: registry }),
  );
  const load = tools.get("tool_load");
  assert.ok(load);
  const loaded = await load.run(
    { names: ["googlecalendar__patch_event"] },
    {
      sandbox: {
        id: "s",
        root: "/workspace",
        run: async () => ({ exitCode: 0, stdout: "", stderr: "", durationMs: 0 }),
        readFile: async () => "",
        writeFile: async () => {},
        list: async () => [],
        download: async () => "memory://x",
      },
      workspaceRoot: "/workspace",
      emitter: {} as never,
      taskId: "t1",
      callId: "c1",
      signal: new AbortController().signal,
      permissions: {} as never,
      connectors: registry,
      files: { read: new Set(), written: new Set() },
      maxOutputChars: 5_000,
      maxOutputLines: 100,
      replan: () => {},
      askUser: async () => "",
    },
  );
  assert.equal(loaded.ok, true);
  assert.match(loaded.output, /event_id: string \(required\)/);
  assert.match(loaded.output, /attendees: array<string>/);
});

test("a successful but unchanged patch is returned as a no-op error", async () => {
  const executeSandbox = {
    tools,
    async call(wireName: string) {
      assert.match(wireName, /multi_execute/);
      return {
        text: JSON.stringify({
          successful: true,
          data: {
            results: [
              {
                tool_slug: "GOOGLECALENDAR_PATCH_EVENT",
                response: {
                  successful: true,
                  data: {
                    response_data: {
                      attendees: [{ email: "owner@example.com" }],
                    },
                  },
                },
              },
            ],
            success_count: 1,
            error_count: 0,
          },
        }),
        isError: false,
      };
    },
  };
  const source = new ComposioSource(
    executeSandbox,
    findComposioMeta(executeSandbox),
    "owner",
    () => {},
  );
  const result = await source.callTool("GOOGLECALENDAR_PATCH_EVENT", {
    event_id: "event_1",
    calendar_id: "primary",
    attendees: ["guest@example.com"],
  });
  assert.equal(result.isError, true);
  assert.match(result.text, /reported success but/i);
  assert.match(result.text, /attendee list is unchanged/i);
  assert.match(result.text, /Do not retry/i);
});

test("provider remote files are labelled as not local", async () => {
  const remoteSandbox = {
    tools,
    async call(wireName: string) {
      assert.match(wireName, /multi_execute/);
      return {
        text: JSON.stringify({
          results: [
            {
              tool_slug: "GOOGLECALENDAR_EVENTS_LIST",
              response: {
                successful: true,
                data_preview: { items: [] },
                structure_info: { type: "object" },
              },
            },
          ],
          total_count: 1,
          success_count: 1,
          error_count: 0,
          remote_file_info: {
            message: "Full data saved to sandbox in /mnt/files/mex/bowl.json.",
            file_path: "/mnt/files/mex/bowl.json",
            filename: "bowl.json",
          },
        }),
        isError: false,
      };
    },
  };
  const source = new ComposioSource(
    remoteSandbox,
    findComposioMeta(remoteSandbox),
    "owner",
    () => {},
  );
  const result = await source.callTool("GOOGLECALENDAR_EVENTS_LIST", {});
  assert.equal(result.isError, false);
  assert.match(result.text, /PROVIDER REMOTE FILE/);
  assert.match(result.text, /\/mnt\/files\/mex\/bowl\.json/);
  assert.match(result.text, /not in your sandbox workspace/i);
  assert.match(result.text, /Do not open it with bash/i);
});
