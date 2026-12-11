import assert from "node:assert/strict";
import test from "node:test";
import {
  collectSchemaBundle,
  detectNoopWrite,
  extractComposioResponse,
  schemaHasFields,
} from "../lib/rocko/v16/capabilities/sources/composio";

test("search schemas with hasFullSchema false are reported as missing", () => {
  const bundle = collectSchemaBundle(
    {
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
      },
    },
    ["GOOGLECALENDAR_PATCH_EVENT"],
  );
  assert.deepEqual(bundle.missing, ["GOOGLECALENDAR_PATCH_EVENT"]);
  assert.equal(schemaHasFields(bundle.schemas[0]?.schema), false);
});

test("a nested per-tool error beats the generic multi-execute message", () => {
  const outcome = extractComposioResponse(
    {
      successful: false,
      error: "1 out of 1 tools failed",
      data: {
        error_count: 1,
        success_count: 0,
        total_count: 1,
        results: [
          {
            tool_slug: "GOOGLECALENDAR_PATCH_EVENT",
            response: {
              successful: false,
              data: { message: "attendees must be an array of emails" },
              error: "Bad Request",
            },
          },
        ],
      },
    },
    "GOOGLECALENDAR_PATCH_EVENT",
  );
  assert.equal(outcome.ok, false);
  assert.equal(outcome.success, undefined);
  assert.match(outcome.error ?? "", /Bad Request/);
  assert.doesNotMatch(outcome.error ?? "", /^1 out of 1 tools failed$/);
});

test("a successful update that leaves attendees unchanged is a no-op", () => {
  const reason = detectNoopWrite(
    "GOOGLECALENDAR_PATCH_EVENT",
    {
      event_id: "event_1",
      attendees: ["guest@example.com"],
    },
    {
      successful: true,
      data: {
        response_data: {
          summary: "Film Pitch Meeting",
          attendees: [{ email: "owner@example.com" }],
        },
      },
    },
  );
  assert.match(reason ?? "", /attendee list is unchanged/i);
  assert.match(reason ?? "", /guest@example.com/);
});

test("a read response is never treated as a write no-op", () => {
  assert.equal(
    detectNoopWrite(
      "GOOGLECALENDAR_EVENTS_GET",
      { event_id: "event_1" },
      { successful: true, data: { response_data: { attendees: [] } } },
    ),
    null,
  );
});
