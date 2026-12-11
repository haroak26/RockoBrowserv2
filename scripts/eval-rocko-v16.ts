/**
 * Production-style v16 decision eval.
 *
 * Runs multi-turn prompts through the real v16 lane router and semantic tool
 * selector, then scores wrong apps, missed apps, wrong lanes and direct-turn
 * tool leakage. Also runs deterministic write-safety and claim-safety checks.
 *
 * Run: npx --yes tsx scripts/eval-rocko-v16.ts
 */
import { completeChat } from "../server/lib/liquid";
import { classifyTurn } from "../server/lib/rocko/v16/classify";
import {
  followUpRouterPrompt,
  isContextualAppTurn,
  parseRouterReply,
  recentConversationText,
  shouldRouteWithModel,
} from "../server/lib/rocko/v16/context";
import {
  parseToolSelection,
  toolSelectorPrompt,
  type ToolCatalogEntry,
} from "../server/lib/rocko/v16/capabilities/selection";
import { verifiedWrite } from "../server/lib/rocko/v16/capabilities/evidence";
import {
  detectContextToolkits,
  detectRequiredComposioToolkits,
} from "../server/lib/composio";
import { verifyAnswer } from "../server/lib/rocko/v16/claim-verifier";
import { createTaskState } from "../server/lib/rocko/v16/tasks/controller";
import type { ChatTurnInput } from "../server/lib/rocko/shared/types";
import type { Lane } from "@shared/rocko-v16/events";
import type { TaskState } from "../server/lib/rocko/v16/tasks/types";

const APPS = {
  calendar: "google_calendar",
  gmail: "gmail",
  slides: "magicslides",
  gslides: "googleslides",
  drive: "googledrive",
  tasks: "googletasks",
  notion: "notion",
  slack: "slack",
  github: "github",
} as const;
type AppKey = keyof typeof APPS;

const TOOLS: Record<AppKey, { name: string; title: string }[]> = {
  calendar: [
    { name: "google_calendar_list_events", title: "List calendar events" },
    { name: "google_calendar_create_event", title: "Create a calendar event" },
    { name: "google_calendar_update_event", title: "Update a calendar event" },
    { name: "google_calendar_delete_event", title: "Delete a calendar event" },
  ],
  gmail: [
    { name: "gmail_list_emails", title: "Read email" },
    { name: "gmail_send_email", title: "Send an email" },
  ],
  slides: [{ name: "magicslides_create_presentation", title: "Create a slide deck" }],
  gslides: [{ name: "googleslides_update_presentation", title: "Update a Google Slides deck" }],
  drive: [{ name: "googledrive_find_file", title: "Find a file in Drive" }],
  tasks: [
    { name: "googletasks_create_task", title: "Create a task" },
    { name: "googletasks_list_tasks", title: "List tasks" },
  ],
  notion: [{ name: "notion_search", title: "Search Notion" }],
  slack: [
    { name: "slack_post_message", title: "Post a Slack message" },
    { name: "slack_search_messages", title: "Search Slack messages" },
  ],
  github: [
    { name: "github_create_issue", title: "Create a GitHub issue" },
    { name: "github_list_issues", title: "List GitHub issues" },
  ],
};

const CATALOG: ToolCatalogEntry[] = Object.values(TOOLS).flat().map((tool) => ({
  name: tool.name,
  title: tool.title,
  description: `${tool.title}.`,
}));

function appForTool(tool: string): AppKey | null {
  for (const [app, tools] of Object.entries(TOOLS) as [AppKey, { name: string }[]][]) {
    if (tools.some((entry) => entry.name === tool)) return app;
  }
  return null;
}

interface Message {
  role: "user" | "assistant";
  content: string;
}

interface Case {
  id: string;
  messages: Message[];
  lane: Lane;
  apps: AppKey[];
  optionalApps?: AppKey[];
  appsMode?: "all" | "any";
}

let caseId = 0;
function c(
  prompt: string,
  lane: Lane,
  apps: AppKey[],
  history: Message[] = [],
  appsMode: "all" | "any" = "all",
  optionalApps: AppKey[] = [],
): Case {
  caseId += 1;
  return {
    id: `${caseId}`,
    messages: [...history, { role: "user", content: prompt }],
    lane,
    apps,
    appsMode,
    optionalApps,
  };
}

const CASES: Case[] = [
  // Calendar
  c("Create an event for the presentation", "work", ["calendar"]),
  c("Put the team meeting on my calendar", "work", ["calendar"]),
  c("What's on my calendar tomorrow?", "work", ["calendar"]),
  c("Move the 3pm event to Friday", "work", ["calendar"]),
  c("Add Sam to the Thursday event", "work", ["calendar"]),
  c("Cancel my 9am meeting", "work", ["calendar"]),
  c("Create an event called Board meeting", "work", ["calendar"]),
  c("Add the presentation to my calendar", "work", ["calendar"]),
  c("Look up my calendar for Thursday", "work", ["calendar"]),
  c("Delete the old event", "work", ["calendar"]),
  c("Schedule a meeting with Sam", "work", ["calendar"]),
  c("Show my events for Friday", "work", ["calendar"]),
  c("Create an event with a Meet link for Tuesday", "work", ["calendar"]),
  c("What events do I have today?", "work", ["calendar"]),
  c("Move the meeting to next week", "work", ["calendar"]),
  c("Invite the finance team to the event", "work", ["calendar"]),
  c("What's on my schedule tomorrow?", "work", ["calendar"]),
  c("Put the presentation event on my calendar", "work", ["calendar"]),

  // Gmail
  c("Email Sam the event details", "work", ["gmail"], [], "all", ["calendar"]),
  c("Send an email to the team about Friday", "work", ["gmail"]),
  c("Check my unread email", "work", ["gmail"]),
  c("Reply to Maya's email", "work", ["gmail"]),
  c("Draft an email to Sam", "work", ["gmail"]),
  c("Summarize my unread email", "work", ["gmail"]),
  c("Find the latest email from Maya", "work", ["gmail"]),
  c("Email the invite to Sam", "work", ["gmail"]),
  c("Read the email thread with finance", "work", ["gmail"]),
  c("Search Gmail for the invoice", "work", ["gmail"]),
  c("Forward the invoice to Sam", "work", ["gmail"]),
  c("What did the client email say?", "work", ["gmail"]),
  c("Send the deck to Sam by email", "work", ["gmail"]),
  c("Email the presentation to Sam", "work", ["gmail"]),
  c("Send a reminder email to the team", "work", ["gmail"]),
  c("Search my inbox for the contract", "work", ["gmail"]),
  c("Reply to Sam confirming", "work", ["gmail"]),
  c("Read the email from the client and summarize it", "work", ["gmail"]),

  // Multi-app
  c("Create a calendar event and email the details to Sam", "work", ["calendar", "gmail"]),
  c("Schedule a meeting and email Sam the invite", "work", ["calendar", "gmail"]),
  c("Find the event with Maya and add Sam", "work", ["calendar"]),
  c("Make a deck and email it to the team", "work", ["slides", "gmail"]),
  c("Create an event for the presentation and email the details", "work", ["calendar", "gmail"]),
  c("Read the latest email and add a task", "work", ["gmail", "tasks"]),
  c("Create a GitHub issue and post it in Slack", "work", ["github", "slack"]),
  c("Search Notion and Slack for the policy", "work", ["notion", "slack"]),
  c("Create an event and add a task to prepare", "work", ["calendar", "tasks"]),
  c("Update the event and email the guests", "work", ["calendar", "gmail"]),
  c("Find the Drive file and email the link", "work", ["drive", "gmail"]),
  c("Schedule a meeting and add a prep task", "work", ["calendar", "tasks"]),
  c("Search Notion for the policy and post a summary in Slack", "work", ["notion", "slack"]),
  c("Cancel the meeting and email the attendees", "work", ["calendar", "gmail"]),
  c("Make a deck from these notes and share it in Slack", "work", ["slides", "slack"]),

  // Other apps
  c("Find the Q4 report in my drive", "work", ["drive"]),
  c("Open the budget spreadsheet", "work", ["drive"]),
  c("Add a task to call Sam tomorrow", "work", ["tasks"]),
  c("Remind me to submit the report", "work", ["tasks"]),
  c("Search Notion for the onboarding doc", "work", ["notion"]),
  c("Post the launch update in Slack", "work", ["slack"]),
  c("Send a message to #general on Slack", "work", ["slack"]),
  c("Create a GitHub issue for the login bug", "work", ["github"]),
  c("Find the open pull requests on GitHub", "work", ["github"]),
  c("Update the Google Slides deck", "work", ["gslides"]),
  c("Make me a slide deck about AI", "work", ["slides"]),
  c("Turn this report into a deck", "work", ["slides"]),
  c("Create a presentation from these notes", "work", ["slides"]),
  c("Search Slack for the policy", "work", ["slack"]),
  c("Read the Notion page and create a task", "work", ["notion", "tasks"]),
  c("Create a task list for the launch", "work", ["tasks"]),

  // Slides intent vs content
  c("Send the slides to the team on Slack", "work", ["slack"]),
  c("Update the pricing slide in Google Slides", "work", ["gslides"]),
  c("Open my Google Slides deck", "work", ["gslides"]),
  c("Create a presentation about Q4", "work", ["slides"]),
  c("Turn these launch notes into a 10-slide deck", "work", ["slides"]),
  c("Email the slides to Sam", "work", ["gmail"]),
  c("Add the presentation to the calendar", "work", ["calendar"]),

  // Direct
  c("Explain quantum computing", "direct", []),
  c("Write a haiku about the ocean", "direct", []),
  c("Summarize this paragraph", "direct", []),
  c("What is the capital of France?", "direct", []),
  c("Compare React and Vue", "direct", []),
  c("Help me plan a birthday party", "direct", []),
  c("Translate this into Spanish", "direct", []),
  c("Tell me a joke", "direct", []),
  c("Help me think about pricing", "direct", []),
  c("Rewrite this sentence", "direct", []),
  c("Brainstorm names for a coffee shop", "direct", []),
  c("What is recursion?", "direct", []),
  c("Explain OAuth simply", "direct", []),
  c("Write a thank-you note", "direct", []),
  c("Outline a blog post", "direct", []),

  // Follow-ups with app context
  c("did they respond", "work", ["gmail", "calendar"], [
    { role: "user", content: "Create the pitch deck meeting and invite Sam." },
    { role: "assistant", content: "The Pitch Deck Meeting is on your calendar. Sam is invited and the invite is awaiting a response." },
  ], "any"),
  c("any reply?", "work", ["gmail"], [
    { role: "user", content: "Email Sam the updated invite." },
    { role: "assistant", content: "I emailed Sam the updated invite." },
  ]),
  c("is it still on?", "work", ["calendar"], [
    { role: "user", content: "Put the board meeting on Friday on my calendar." },
    { role: "assistant", content: "The board meeting is on your calendar for Friday." },
  ]),
  c("what did they say?", "work", ["gmail"], [
    { role: "user", content: "Email the team about the launch." },
    { role: "assistant", content: "I sent the launch email to the team." },
  ]),
  c("did Maya answer?", "work", ["gmail", "calendar"], [
    { role: "user", content: "Invite Maya to the Thursday event." },
    { role: "assistant", content: "Maya is a guest on the Thursday event. The invite is awaiting her response." },
  ], "any"),
  c("check that", "work", ["calendar"], [
    { role: "user", content: "Move the event to 3pm." },
    { role: "assistant", content: "The event is now at 3pm on your calendar." },
  ]),
  c("any update?", "work", ["gmail"], [
    { role: "user", content: "Send the confirmation email." },
    { role: "assistant", content: "The confirmation email was sent." },
  ]),
  c("who is attending?", "work", ["calendar"], [
    { role: "user", content: "Create the planning meeting." },
    { role: "assistant", content: "The planning meeting is on your calendar for Thursday." },
  ]),
  c("did they pay?", "work", ["gmail"], [
    { role: "user", content: "Email the invoice to the client." },
    { role: "assistant", content: "I emailed the invoice to the client." },
  ]),
  c("any response from Sam?", "work", ["gmail", "calendar"], [
    { role: "user", content: "Invite Sam to the event." },
    { role: "assistant", content: "Sam is invited and the invite is awaiting a response." },
  ], "any"),
  c("what time is the meeting?", "work", ["calendar"], [
    { role: "user", content: "Put the board meeting on my calendar." },
    { role: "assistant", content: "The board meeting is on your calendar for Tuesday at 10am." },
  ]),
  c("show me the reply", "work", ["gmail"], [
    { role: "user", content: "Email Maya about the proposal." },
    { role: "assistant", content: "I emailed Maya about the proposal." },
  ]),
  c("is it done?", "work", ["tasks"], [
    { role: "user", content: "Add a task to submit the report." },
    { role: "assistant", content: "I added the task to submit the report." },
  ]),
  c("did they reply?", "work", ["slack"], [
    { role: "user", content: "Post the question in Slack." },
    { role: "assistant", content: "I posted the question in the Slack channel." },
  ]),
  c("any updates?", "work", ["github"], [
    { role: "user", content: "Create a GitHub issue for the login bug." },
    { role: "assistant", content: "I created the GitHub issue for the login bug." },
  ]),

  // Direct follow-ups without app context
  c("did they respond", "direct", [], [
    { role: "user", content: "Tell me about the history of jazz." },
    { role: "assistant", content: "Jazz began in the early twentieth century." },
  ]),
  c("what did they say", "direct", [], [
    { role: "user", content: "What is the plot of the book?" },
    { role: "assistant", content: "The book follows a family across three generations." },
  ]),
  c("any update", "direct", [], [
    { role: "user", content: "Tell me about the movie." },
    { role: "assistant", content: "The movie is a slow character drama." },
  ]),
  c("write a haiku about the rain", "direct", [], [
    { role: "user", content: "Email Sam the invite." },
    { role: "assistant", content: "I emailed Sam the invite." },
  ]),
  c("did they respond", "direct", []),
  c("is it still on?", "direct", []),
];

function inputFor(entry: Case): ChatTurnInput {
  return {
    messages: entry.messages,
    clientKey: "eval-v16",
    connectors: [
      "Gmail",
      "Google Calendar",
      "Google Drive",
      "Google Tasks",
      "Notion",
      "Slack",
      "GitHub",
      "Google Slides",
      "MagicSlides",
    ],
  };
}

const MODEL = process.env.ROCKO_V16_MODEL?.trim() || "deepseek-v4-1-flash-1017";

async function complete(system: string, maxTokens: number): Promise<string> {
  const result = await completeChat({
    model: MODEL,
    provider: "mistral",
    messages: [
      { role: "system", content: system },
      { role: "user", content: "Return the JSON now." },
    ],
    maxTokens,
    temperature: 0,
    reasoningEffort: "low",
    signal: AbortSignal.timeout(90_000),
  });
  return result.content;
}

async function evaluate(entry: Case): Promise<string[]> {
  const problems: string[] = [];
  const input = inputFor(entry);
  const latest = entry.messages[entry.messages.length - 1]?.content ?? "";
  const deterministic = classifyTurn(input, latest).lane;
  let lane: Lane = deterministic;
  if (lane === "direct" && shouldRouteWithModel(input, latest)) {
    try {
      const parsed = parseRouterReply(
        await complete(followUpRouterPrompt(input, latest), 300),
      );
      if (parsed?.lane) lane = parsed.lane;
    } catch (error) {
      problems.push(`router error: ${error instanceof Error ? error.message.slice(0, 120) : "error"}`);
    }
  }
  if (lane !== entry.lane) {
    problems.push(`lane ${lane} (expected ${entry.lane}, classifier ${deterministic})`);
  }
  if (lane !== "work") return problems;

  const conversation = recentConversationText(input, 6);
  const contextual = isContextualAppTurn(input, latest);
  const detectedIds = contextual
    ? detectContextToolkits(conversation)
    : detectRequiredComposioToolkits(`${latest}\n${conversation}`);
  const toolkitApp: Record<string, AppKey> = {
    googlecalendar: "calendar",
    gmail: "gmail",
    magicslides: "slides",
    googleslides: "gslides",
    googledrive: "drive",
    googletasks: "tasks",
    notion: "notion",
    slack: "slack",
    github: "github",
  };
  const detectedApps = new Set(
    detectedIds.map((id) => toolkitApp[id]).filter((app): app is AppKey => Boolean(app)),
  );
  const catalog = CATALOG.filter((tool) => {
    const app = appForTool(tool.name);
    return Boolean(app && detectedApps.has(app));
  });
  if (catalog.length === 0) {
    problems.push(`discovery found no app actions (expected ${entry.apps.join(", ") || "none"})`);
    return problems;
  }
  let selected: string[] = [];
  if (catalog.length <= 4) {
    selected = catalog.map((tool) => tool.name);
  } else try {
    const tasks = [{ index: 1, title: latest, goal: latest }];
    const parsed = parseToolSelection(
      await complete(
        toolSelectorPrompt({
          message: latest,
          conversation,
          tasks,
          catalog,
        }),
        450,
      ),
      tasks,
      catalog,
    );
    selected = parsed?.get(1) ?? [];
  } catch (error) {
    problems.push(`selector error: ${error instanceof Error ? error.message.slice(0, 120) : "error"}`);
    return problems;
  }

  const selectedApps = new Set(
    selected.map(appForTool).filter((app): app is AppKey => Boolean(app)),
  );
  if (entry.appsMode === "any") {
    if (!entry.apps.some((app) => selectedApps.has(app))) {
      problems.push(`missing any of ${entry.apps.join(", ")}`);
    }
  } else {
    for (const expected of entry.apps) {
      if (!selectedApps.has(expected)) {
        problems.push(`missing app ${expected}`);
      }
    }
  }
  const allowedApps = new Set([...entry.apps, ...(entry.optionalApps ?? [])]);
  for (const app of selectedApps) {
    if (!allowedApps.has(app)) {
      problems.push(`wrong app ${app}`);
    }
  }
  return problems;
}

function safetyChecks(): { name: string; pass: boolean; detail?: string }[] {
  const checks: { name: string; pass: boolean; detail?: string }[] = [];
  const base = {
    risk: "write_external" as const,
    args: { to: "sam@example.com" },
  };
  const unverified = verifiedWrite({
    ...base,
    ok: true,
    evidence: [{ kind: "id", label: "Message", value: "msg_1" }],
    result: { id: "msg_1" },
  });
  checks.push({
    name: "success with no recipient echo is not a hard failure",
    pass: unverified.ok && Boolean(unverified.warning),
  });
  const noEvidence = verifiedWrite({
    ...base,
    ok: true,
    evidence: [],
    result: {},
  });
  checks.push({
    name: "success without evidence is ambiguous, not retried blindly",
    pass: !noEvidence.ok && noEvidence.ambiguous === true,
  });

  function taskWith(steps: TaskState["steps"]): TaskState {
    const state = createTaskState({
      id: "task-1",
      index: 1,
      title: "Email the client",
      goal: "send the email",
      doneWhen: "the email is sent",
    });
    state.status = "done";
    state.steps = steps;
    state.evidence = steps.flatMap((step) => step.evidence);
    return state;
  }

  const recipientOnlyId = taskWith([
    {
      id: "s1",
      taskId: "task-1",
      kind: "action",
      display: { title: "Sent it" },
      status: "done",
      risk: "write_external",
      evidence: [{ kind: "id", label: "Message", value: "msg_1" }],
    },
  ]);
  const claim = verifyAnswer({ answer: "I invited Sam and sent the invite.", tasks: [recipientOnlyId] });
  checks.push({
    name: "recipient claim without recipient evidence is stripped",
    pass: claim.removedClaim && !/invited Sam/i.test(claim.answer),
  });

  const warningTask = taskWith([
    {
      id: "s1",
      taskId: "task-1",
      kind: "action",
      display: { title: "Sent it" },
      status: "done",
      risk: "write_external",
      warning: "The result did not confirm the recipients.",
      evidence: [{ kind: "message", label: "Message", value: "msg_1" }],
    },
  ]);
  const partial = verifyAnswer({ answer: "I emailed Sam the update.", tasks: [warningTask] });
  checks.push({
    name: "unverified write downgrades the answer to partial",
    pass: partial.verification === "partial",
  });

  return checks;
}

async function main(): Promise<void> {
  if (!process.env.MISTRAL_API_KEY?.trim()) {
    console.error("MISTRAL_API_KEY is required.");
    process.exit(1);
  }
  const results: { id: string; prompt: string; problems: string[] }[] = [];
  for (let index = 0; index < CASES.length; index += 5) {
    const batch = CASES.slice(index, index + 5);
    const settled = await Promise.all(
      batch.map(async (entry) => ({
        id: entry.id,
        prompt: entry.messages[entry.messages.length - 1]?.content ?? "",
        problems: await evaluate(entry),
      })),
    );
    results.push(...settled);
  }
  const failures = results.filter((result) => result.problems.length > 0);
  for (const failure of failures) {
    console.log(`FAIL  ${failure.prompt}`);
    for (const problem of failure.problems) console.log(`      - ${problem}`);
  }
  console.log(`\nDECISION EVAL: ${results.length - failures.length}/${results.length} passed`);

  const safety = safetyChecks();
  for (const check of safety) {
    console.log(`${check.pass ? "PASS" : "FAIL"}  ${check.name}`);
  }
  console.log(`SAFETY EVAL: ${safety.filter((check) => check.pass).length}/${safety.length} passed`);

  if (failures.length > 0 || safety.some((check) => !check.pass)) {
    process.exitCode = 1;
  }
}

await main();
