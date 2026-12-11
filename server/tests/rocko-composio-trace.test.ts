import assert from "node:assert/strict";
import test from "node:test";
import {
  composioTrace,
  composioTraceSummary,
  isComposioTool,
} from "../lib/rocko/v11/engine/composio-trace";

test("composio multi execute names the real Gmail action", () => {
  const trace = composioTrace("COMPOSIO_MULTI_EXECUTE_TOOL", {
    tools: [
      {
        tool_slug: "GMAIL_FETCH_EMAILS",
        arguments: { q: "is:unread" },
      },
    ],
  });
  assert.ok(trace);
  assert.equal(trace.label, "Searching unread emails in Gmail");
  assert.equal(trace.doneLabel, "Searched unread emails in Gmail");
  assert.equal(trace.app, "Gmail");
});

test("composio schema lookup names the app instead of the plumbing", () => {
  const trace = composioTrace("COMPOSIO_GET_TOOL_SCHEMAS", {
    tool_slugs: ["GMAIL_SEND_EMAIL"],
  });
  assert.ok(trace);
  assert.equal(trace.label, "Checking the Gmail action");
  assert.equal(trace.doneLabel, "Checked the Gmail action");
});

test("gmail queries keep the right noun for threads", () => {
  const trace = composioTrace("COMPOSIO_MULTI_EXECUTE_TOOL", {
    tools: [
      {
        tool_slug: "GMAIL_LIST_THREADS",
        arguments: { q: "is:unread" },
      },
    ],
  });
  assert.ok(trace);
  assert.equal(trace.label, "Listing unread threads in Gmail");
});

test("composio search uses the app named in the use case", () => {
  const trace = composioTrace("COMPOSIO_SEARCH_TOOLS", {
    queries: [{ use_case: "find unread gmail emails from the last day" }],
  });
  assert.ok(trace);
  assert.equal(trace.label, "Searching for the right Gmail action");
  assert.equal(trace.doneLabel, "Found the right Gmail action");
});

test("composio search does not match an app name inside another word", () => {
  const trace = composioTrace("COMPOSIO_SEARCH_TOOLS", {
    queries: [{ use_case: "compare notions of fairness" }],
  });
  assert.ok(trace);
  assert.equal(trace.label, "Searching your connected apps");
});

test("composio multi execute describes a single Slack action", () => {
  const trace = composioTrace("COMPOSIO_MULTI_EXECUTE_TOOL", {
    tools: [
      {
        tool_slug: "SLACK_SEND_MESSAGE",
        arguments: { channel: "general", text: "hello" },
      },
    ],
  });
  assert.ok(trace);
  assert.equal(trace.label, "Sending a message in Slack");
  assert.equal(trace.doneLabel, "Sent a message in Slack");
});

test("composio multi execute describes a Google Drive file search", () => {
  const trace = composioTrace("COMPOSIO_MULTI_EXECUTE_TOOL", {
    tools: [
      {
        tool_slug: "GOOGLEDRIVE_FIND_FILE",
        arguments: { q: "pitch deck" },
      },
    ],
  });
  assert.ok(trace);
  assert.equal(trace.label, "Finding a file in Google Drive");
});

test("composio multi execute describes a Google Slides deck", () => {
  const trace = composioTrace("COMPOSIO_MULTI_EXECUTE_TOOL", {
    tools: [
      {
        tool_slug: "GOOGLESLIDES_CREATE_PRESENTATION",
        arguments: { title: "Q4 review" },
      },
    ],
  });
  assert.ok(trace);
  assert.equal(trace.label, "Creating a presentation in Google Slides");
  assert.equal(trace.doneLabel, "Created a presentation in Google Slides");
});

test("composio multi execute does not repeat the verb preposition", () => {
  const trace = composioTrace("COMPOSIO_MULTI_EXECUTE_TOOL", {
    tools: [
      {
        tool_slug: "GMAIL_REPLY_TO_THREAD",
        arguments: { thread_id: "abc" },
      },
    ],
  });
  assert.ok(trace);
  assert.equal(trace.label, "Replying to a thread in Gmail");
  assert.equal(trace.doneLabel, "Replied to a thread in Gmail");
});

test("composio single execute accepts a top-level tool slug", () => {
  const trace = composioTrace("COMPOSIO_PROXY_EXECUTE", {
    tool_slug: "GOOGLECALENDAR_CREATE_EVENT",
    arguments: { summary: "Design review" },
  });
  assert.ok(trace);
  assert.equal(trace.label, "Creating an event in Google Calendar");
});

test("composio multi execute keeps mixed apps generic but specific about count", () => {
  const trace = composioTrace("COMPOSIO_MULTI_EXECUTE_TOOL", {
    tools: [
      { tool_slug: "GMAIL_FETCH_EMAILS", arguments: { q: "is:unread" } },
      { tool_slug: "SLACK_SEND_MESSAGE", arguments: { channel: "general" } },
    ],
  });
  assert.ok(trace);
  assert.equal(trace.label, "Running 2 connected app actions");
  assert.equal(trace.doneLabel, "Ran 2 connected app actions");
  assert.equal(trace.app, null);
});

test("composio error summaries name the app", () => {
  const trace = composioTrace("COMPOSIO_MULTI_EXECUTE_TOOL", {
    tools: [{ tool_slug: "GMAIL_SEND_EMAIL", arguments: {} }],
  });
  assert.ok(trace);
  assert.equal(composioTraceSummary(trace, true), "Could not finish the Gmail action");
  assert.equal(composioTraceSummary(trace, false), undefined);
});

test("composio detection only claims the composio meta tools", () => {
  assert.equal(isComposioTool("COMPOSIO_SEARCH_TOOLS"), true);
  assert.equal(isComposioTool("SLACK_SEND_MESSAGE"), false);
  assert.equal(composioTrace("SLACK_SEND_MESSAGE", {}), null);
});
