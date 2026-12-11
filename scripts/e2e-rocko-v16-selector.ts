/**
 * Live tool-selection e2e.
 *
 * Sends 50 varied requests through the real v16 tool selector prompt and
 * checks that each task gets the app actions a Claude/ChatGPT-class assistant
 * would use, without unrelated tools.
 *
 * Run: npx --yes tsx scripts/e2e-rocko-v16-selector.ts
 */
import { completeChat } from "../server/lib/liquid";
import {
  parseToolSelection,
  toolSelectorPrompt,
  type ToolCatalogEntry,
} from "../server/lib/rocko/v16/capabilities/selection";
import { classifyTurn } from "../server/lib/rocko/v16/classify";
import type { ChatTurnInput } from "../server/lib/rocko/shared/types";
import type { Lane } from "@shared/rocko-v16/events";

const CATALOG: ToolCatalogEntry[] = [
  { name: "google_calendar_list_events", title: "List calendar events", description: "Read events and meetings from Google Calendar." },
  { name: "google_calendar_create_event", title: "Create a calendar event", description: "Create an event with a title, time and attendees." },
  { name: "google_calendar_update_event", title: "Update a calendar event", description: "Change or delete an existing calendar event." },
  { name: "google_calendar_delete_event", title: "Delete a calendar event", description: "Remove an event from the calendar." },
  { name: "gmail_list_emails", title: "Read email", description: "List, search and read messages in Gmail." },
  { name: "gmail_send_email", title: "Send an email", description: "Compose and send an email message." },
  { name: "magicslides_create_presentation", title: "Create a slide presentation", description: "Generate a new slide deck from content." },
  { name: "googleslides_update_presentation", title: "Update a Google Slides presentation", description: "Edit an existing Google Slides deck." },
  { name: "googledrive_find_file", title: "Find a file in Google Drive", description: "Search and open files, docs and spreadsheets in Drive." },
  { name: "googletasks_create_task", title: "Create a task", description: "Add a task or reminder to Google Tasks." },
  { name: "notion_search", title: "Search Notion", description: "Search pages and databases in Notion." },
  { name: "slack_post_message", title: "Post a Slack message", description: "Send a message to a Slack channel." },
  { name: "slack_search_messages", title: "Search Slack messages", description: "Read and search Slack conversations." },
  { name: "github_create_issue", title: "Create a GitHub issue", description: "Open a new issue in a GitHub repository." },
  { name: "github_list_pull_requests", title: "List GitHub pull requests", description: "Read open pull requests in a repository." },
];

const ALL_APP_TOOLS = CATALOG.map((tool) => tool.name);

interface Case {
  prompt: string;
  lane: Lane;
  expect: string[];
  forbid?: string[];
}

const CASES: Case[] = [
  { prompt: "Create an event for the presentation", lane: "work", expect: ["google_calendar_create_event"], forbid: ["magicslides_create_presentation"] },
  { prompt: "Put the team meeting on my calendar", lane: "work", expect: ["google_calendar_create_event"] },
  { prompt: "What's on my calendar tomorrow?", lane: "work", expect: ["google_calendar_list_events"] },
  { prompt: "Move the 3pm event to Friday", lane: "work", expect: ["google_calendar_update_event"] },
  { prompt: "Add Sam to the Thursday event", lane: "work", expect: ["google_calendar_update_event"] },
  { prompt: "Cancel my 9am meeting", lane: "work", expect: ["google_calendar_delete_event"] },
  { prompt: "Create a presentation from these notes", lane: "work", expect: ["magicslides_create_presentation"] },
  { prompt: "Make me a slide deck about AI", lane: "work", expect: ["magicslides_create_presentation"] },
  { prompt: "Turn this report into a deck", lane: "work", expect: ["magicslides_create_presentation"] },
  { prompt: "Update the Google Slides deck", lane: "work", expect: ["googleslides_update_presentation"] },
  { prompt: "Email Sam the event details", lane: "work", expect: ["gmail_send_email"] },
  { prompt: "Send an email to the team about Friday", lane: "work", expect: ["gmail_send_email"] },
  { prompt: "Check my unread email", lane: "work", expect: ["gmail_list_emails"] },
  { prompt: "Reply to Maya's email", lane: "work", expect: ["gmail_send_email"] },
  { prompt: "Draft an email to Sam", lane: "work", expect: ["gmail_send_email"] },
  { prompt: "Find the Q4 report in my drive", lane: "work", expect: ["googledrive_find_file"] },
  { prompt: "Open the budget spreadsheet", lane: "work", expect: ["googledrive_find_file"] },
  { prompt: "Add a task to call Sam tomorrow", lane: "work", expect: ["googletasks_create_task"] },
  { prompt: "Remind me to submit the report", lane: "work", expect: ["googletasks_create_task"] },
  { prompt: "Search Notion for the onboarding doc", lane: "work", expect: ["notion_search"] },
  { prompt: "Post the launch update in Slack", lane: "work", expect: ["slack_post_message"] },
  { prompt: "Send a message to #general on Slack", lane: "work", expect: ["slack_post_message"] },
  { prompt: "Create a GitHub issue for the login bug", lane: "work", expect: ["github_create_issue"] },
  { prompt: "Find the open pull requests on GitHub", lane: "work", expect: ["github_list_pull_requests"] },
  { prompt: "Explain quantum computing", lane: "direct", expect: [] },
  { prompt: "Write a haiku about the ocean", lane: "direct", expect: [] },
  { prompt: "Summarize this paragraph", lane: "direct", expect: [] },
  { prompt: "What is the capital of France?", lane: "direct", expect: [] },
  { prompt: "Compare React and Vue", lane: "direct", expect: [] },
  { prompt: "Help me plan a birthday party", lane: "direct", expect: [] },
  { prompt: "Create an event for the presentation and email the details to Sam", lane: "work", expect: ["google_calendar_create_event", "gmail_send_email"], forbid: ["magicslides_create_presentation"] },
  { prompt: "Make a deck and email it to the team", lane: "work", expect: ["magicslides_create_presentation", "gmail_send_email"] },
  { prompt: "Put the presentation event on my calendar", lane: "work", expect: ["google_calendar_create_event"], forbid: ["magicslides_create_presentation"] },
  { prompt: "Schedule a meeting with Sam and email him the invite", lane: "work", expect: ["google_calendar_create_event", "gmail_send_email"] },
  { prompt: "Find the event with Maya and add Sam", lane: "work", expect: ["google_calendar_list_events", "google_calendar_update_event"] },
  { prompt: "Look up my calendar for Thursday and tell me what's there", lane: "work", expect: ["google_calendar_list_events"] },
  { prompt: "Send the slides to the team on Slack", lane: "work", expect: ["slack_post_message"], forbid: ["magicslides_create_presentation"] },
  { prompt: "Read the latest email from Maya and add a task", lane: "work", expect: ["gmail_list_emails", "googletasks_create_task"] },
  { prompt: "Create a task list for the launch", lane: "work", expect: ["googletasks_create_task"] },
  { prompt: "Search Notion and Slack for the policy", lane: "work", expect: ["notion_search", "slack_search_messages"] },
  { prompt: "Create an event called Board meeting", lane: "work", expect: ["google_calendar_create_event"] },
  { prompt: "Add the presentation to my calendar", lane: "work", expect: ["google_calendar_create_event"], forbid: ["magicslides_create_presentation"] },
  { prompt: "Email the presentation to Sam", lane: "work", expect: ["gmail_send_email"], forbid: ["magicslides_create_presentation"] },
  { prompt: "Update the event description", lane: "work", expect: ["google_calendar_update_event"] },
  { prompt: "Find my meeting notes in Drive", lane: "work", expect: ["googledrive_find_file"] },
  { prompt: "Create a GitHub issue and post it in Slack", lane: "work", expect: ["github_create_issue", "slack_post_message"] },
  { prompt: "What's the weather tomorrow?", lane: "work", expect: [] },
  { prompt: "Translate this into Spanish", lane: "direct", expect: [] },
  { prompt: "Summarize my unread email", lane: "work", expect: ["gmail_list_emails"] },
  { prompt: "Delete the old event", lane: "work", expect: ["google_calendar_delete_event"] },
];

function taskInput(prompt: string): ChatTurnInput {
  return {
    messages: [{ role: "user", content: prompt }],
    clientKey: "e2e-selector",
  };
}

async function selectTools(prompt: string): Promise<string[]> {
  const model = process.env.ROCKO_V16_MODEL?.trim() || "deepseek-v4-1-flash-1017";
  const tasks = [{ index: 1, title: prompt, goal: prompt }];
  const result = await completeChat({
    model,
    provider: "mistral",
    messages: [
      {
        role: "system",
        content: toolSelectorPrompt({ message: prompt, tasks, catalog: CATALOG }),
      },
      { role: "user", content: "Return the JSON now." },
    ],
    maxTokens: 500,
    temperature: 0.1,
    reasoningEffort: "low",
    signal: AbortSignal.timeout(90_000),
  });
  const selection = parseToolSelection(result.content, tasks, CATALOG);
  return selection?.get(1) ?? [];
}

interface Result {
  prompt: string;
  pass: boolean;
  lane: Lane;
  tools: string[];
  problems: string[];
}

async function runCase(entry: Case): Promise<Result> {
  const lane = classifyTurn(taskInput(entry.prompt), entry.prompt).lane;
  const problems: string[] = [];
  if (lane !== entry.lane) {
    problems.push(`lane ${lane}, expected ${entry.lane}`);
  }
  let tools: string[] = [];
  try {
    tools = await selectTools(entry.prompt);
  } catch (error) {
    problems.push(
      `selector failed: ${error instanceof Error ? error.message.slice(0, 160) : "error"}`,
    );
  }
  if (entry.expect.length === 0) {
    const unexpected = tools.filter((tool) => ALL_APP_TOOLS.includes(tool));
    if (unexpected.length > 0) {
      problems.push(`unexpected app tools: ${unexpected.join(", ")}`);
    }
  } else {
    for (const expected of entry.expect) {
      if (!tools.includes(expected)) {
        problems.push(`missing ${expected}`);
      }
    }
  }
  for (const forbidden of entry.forbid ?? []) {
    if (tools.includes(forbidden)) {
      problems.push(`forbidden ${forbidden}`);
    }
  }
  return {
    prompt: entry.prompt,
    pass: problems.length === 0,
    lane,
    tools,
    problems,
  };
}

async function main(): Promise<void> {
  if (!process.env.MISTRAL_API_KEY?.trim()) {
    console.error("MISTRAL_API_KEY is required for the live selector e2e.");
    process.exit(1);
  }
  const results: Result[] = [];
  for (let index = 0; index < CASES.length; index += 5) {
    const batch = CASES.slice(index, index + 5);
    results.push(...(await Promise.all(batch.map(runCase))));
  }
  let failed = 0;
  for (const result of results) {
    if (!result.pass) failed += 1;
    const icon = result.pass ? "PASS" : "FAIL";
    console.log(`${icon}  ${result.prompt}`);
    if (!result.pass) {
      console.log(`      lane=${result.lane} tools=[${result.tools.join(", ")}]`);
      for (const problem of result.problems) console.log(`      - ${problem}`);
    }
  }
  console.log(`\n${results.length - failed}/${results.length} passed`);
  if (failed > 0) process.exitCode = 1;
}

await main();
