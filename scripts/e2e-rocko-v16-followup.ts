/**
 * Live follow-up e2e: checks that Rocko uses conversation context instead of
 * taking short follow-ups literally, and that the tool selector picks the app
 * that owns the referenced event/email/guest.
 *
 * Run: npx --yes tsx scripts/e2e-rocko-v16-followup.ts
 */
import { completeChat } from "../server/lib/liquid";
import {
  followUpRouterPrompt,
  parseRouterReply,
  recentConversationText,
} from "../server/lib/rocko/v16/context";
import { classifyTurn } from "../server/lib/rocko/v16/classify";
import {
  parseToolSelection,
  toolSelectorPrompt,
  type ToolCatalogEntry,
} from "../server/lib/rocko/v16/capabilities/selection";
import type { ChatTurnInput } from "../server/lib/rocko/shared/types";
import type { Lane } from "@shared/rocko-v16/events";

const CATALOG: ToolCatalogEntry[] = [
  { name: "google_calendar_list_events", title: "List calendar events", description: "Read events and guest lists." },
  { name: "google_calendar_update_event", title: "Update a calendar event", description: "Change an event or its guests." },
  { name: "gmail_list_emails", title: "Read email", description: "Search and read Gmail messages." },
  { name: "gmail_send_email", title: "Send an email", description: "Compose and send an email." },
];

interface Case {
  history: { role: "user" | "assistant"; content: string }[];
  latest: string;
  lane: Lane;
  expectAny: string[];
  forbid?: string[];
}

const CASES: Case[] = [
  {
    history: [
      { role: "user", content: "Create the pitch deck meeting and invite Sam." },
      { role: "assistant", content: "The Pitch Deck Meeting is on your calendar. Sam is invited and the invite is awaiting a response." },
    ],
    latest: "did they respond",
    lane: "work",
    expectAny: ["gmail_list_emails", "google_calendar_list_events"],
  },
  {
    history: [
      { role: "user", content: "Email Sam the updated invite." },
      { role: "assistant", content: "I emailed Sam the updated invite." },
    ],
    latest: "any reply?",
    lane: "work",
    expectAny: ["gmail_list_emails"],
  },
  {
    history: [
      { role: "user", content: "Put the board meeting on Friday on my calendar." },
      { role: "assistant", content: "The board meeting is on your calendar for Friday." },
    ],
    latest: "is it still on?",
    lane: "work",
    expectAny: ["google_calendar_list_events"],
  },
  {
    history: [
      { role: "user", content: "Email the team about the launch." },
      { role: "assistant", content: "I sent the launch email to the team." },
    ],
    latest: "what did they say?",
    lane: "work",
    expectAny: ["gmail_list_emails"],
  },
  {
    history: [
      { role: "user", content: "Invite Maya to the Thursday event." },
      { role: "assistant", content: "Maya is a guest on the Thursday event. The invite is awaiting her response." },
    ],
    latest: "did Maya answer?",
    lane: "work",
    expectAny: ["gmail_list_emails", "google_calendar_list_events"],
  },
  {
    history: [
      { role: "user", content: "Move the event to 3pm." },
      { role: "assistant", content: "The event is now at 3pm on your calendar." },
    ],
    latest: "check that",
    lane: "work",
    expectAny: ["google_calendar_list_events"],
  },
  {
    history: [
      { role: "user", content: "Send the confirmation email." },
      { role: "assistant", content: "The confirmation email was sent." },
    ],
    latest: "any update?",
    lane: "work",
    expectAny: ["gmail_list_emails"],
  },
  {
    history: [
      { role: "user", content: "Tell me about the history of jazz." },
      { role: "assistant", content: "Jazz began in the early twentieth century." },
    ],
    latest: "did they respond",
    lane: "direct",
    expectAny: [],
    forbid: ["gmail_list_emails", "google_calendar_list_events"],
  },
  {
    history: [
      { role: "user", content: "Email Sam the invite." },
      { role: "assistant", content: "The invite was emailed to Sam." },
    ],
    latest: "write a haiku about the rain",
    lane: "direct",
    expectAny: [],
    forbid: ["gmail_list_emails", "gmail_send_email"],
  },
];

function turn(entry: Case): ChatTurnInput {
  return {
    messages: [...entry.history, { role: "user", content: entry.latest }],
    clientKey: "e2e-followup",
    connectors: ["Gmail", "Google Calendar"],
  };
}

async function route(entry: Case): Promise<string> {
  const input = turn(entry);
  const model = process.env.ROCKO_V16_MODEL?.trim() || "deepseek-v4-1-flash-1017";
  const result = await completeChat({
    model,
    provider: "mistral",
    messages: [
      { role: "system", content: followUpRouterPrompt(input, entry.latest) },
      { role: "user", content: "Return the JSON now." },
    ],
    maxTokens: 300,
    temperature: 0,
    reasoningEffort: "low",
    signal: AbortSignal.timeout(90_000),
  });
  return parseRouterReply(result.content)?.lane ?? "parse-failed";
}

async function select(entry: Case): Promise<string[]> {
  const input = turn(entry);
  const model = process.env.ROCKO_V16_MODEL?.trim() || "deepseek-v4-1-flash-1017";
  const tasks = [{ index: 1, title: entry.latest, goal: entry.latest }];
  const result = await completeChat({
    model,
    provider: "mistral",
    messages: [
      {
        role: "system",
        content: toolSelectorPrompt({
          message: entry.latest,
          conversation: recentConversationText(input, 6),
          tasks,
          catalog: CATALOG,
        }),
      },
      { role: "user", content: "Return the JSON now." },
    ],
    maxTokens: 400,
    temperature: 0.1,
    reasoningEffort: "low",
    signal: AbortSignal.timeout(90_000),
  });
  const selection = parseToolSelection(result.content, tasks, CATALOG);
  return selection?.get(1) ?? [];
}

async function runCase(entry: Case) {
  const input = turn(entry);
  const deterministic = classifyTurn(input, entry.latest).lane;
  const problems: string[] = [];
  if (deterministic !== entry.lane) {
    problems.push(`classifier=${deterministic}, expected ${entry.lane}`);
  }
  if (entry.lane === "work") {
    const routed = await route(entry);
    if (routed !== "work") problems.push(`router=${routed}, expected work`);
    const tools = await select(entry);
    if (!tools.some((tool) => entry.expectAny.includes(tool))) {
      problems.push(`selector=[${tools.join(", ")}], expected one of [${entry.expectAny.join(", ")}]`);
    }
    for (const forbidden of entry.forbid ?? []) {
      if (tools.includes(forbidden)) problems.push(`forbidden ${forbidden}`);
    }
  }
  return { latest: entry.latest, pass: problems.length === 0, problems };
}

async function main(): Promise<void> {
  if (!process.env.MISTRAL_API_KEY?.trim()) {
    console.error("MISTRAL_API_KEY is required.");
    process.exit(1);
  }
  const results = [];
  for (const entry of CASES) results.push(await runCase(entry));
  let failed = 0;
  for (const result of results) {
    if (!result.pass) failed += 1;
    console.log(`${result.pass ? "PASS" : "FAIL"}  ${result.latest}`);
    for (const problem of result.problems) console.log(`      - ${problem}`);
  }
  console.log(`\n${results.length - failed}/${results.length} passed`);
  if (failed > 0) process.exitCode = 1;
}

await main();
