import fs from "node:fs";
import path from "node:path";
import type { PlannedTaskWire } from "../../shared/rockbot/events";

function load(name: string, fallback: string): string {
  try {
    return fs.readFileSync(
      path.join(process.cwd(), "rockbot", "prompts", name),
      "utf8",
    );
  } catch {
    return fallback;
  }
}

const ROUTER_FALLBACK = `You are the RockBot router. Plan only. Return one JSON object with needs_tools and tasks. Prefer 1-6 outcome tasks. Questions answerable without tools use needs_tools=false. Begin app requests with "Search connected tools".`;

const WORKER_FALLBACK = `You are RockBot, a direct agent. Finish the work. Act instead of asking: choose the best-supported path and only ask when truly blocked. When something fails, change approach or replan and keep going. The harness shows the transition into each task; do not write an opening or transition. Think briefly between tool rounds. Batch only independent calls. Read before editing. Run what you build. End a task with one short outcome line and no tool calls. Never fabricate tool results. Use concrete app tool names from the tool list; never guess provider slugs. Never repeat a failing app action more than once; replan instead.`;

const VERIFIER_FALLBACK = `You are an independent verifier. Return {"ok":boolean,"issues":string[],"fix_tasks":[{"title":string}]} after checking the artifacts against the request.`;

const COMPACTION_FALLBACK = `Summarise the oldest turns densely: goals, decisions, paths, identifiers, produced files, failures and next actions.`;

export const ROUTER_PROMPT = load("router.md", ROUTER_FALLBACK);
export const WORKER_PROMPT = load("worker_system.md", WORKER_FALLBACK);
export const VERIFIER_PROMPT = load("verifier.md", VERIFIER_FALLBACK);
export const COMPACTION_PROMPT = load("compaction.md", COMPACTION_FALLBACK);

export interface PromptContext {
  userName?: string;
  timeZone?: string;
  files: { name: string; path: string; kind?: string; size?: number }[];
  skills: {
    id?: string;
    name: string;
    description?: string;
    instructions?: string;
    temperature?: number;
  }[];
  connectors: { name: string; description: string; connected: boolean }[];
  workspace: string;
  date?: string;
  researchMode?: boolean;
  /** A cloud computer with a real browser is available this turn. */
  computer?: boolean;
  /** The user explicitly asked for the computer. */
  computerRequested?: boolean;
  /** State of the chat's existing computer session, for follow-up turns. */
  computerSession?: {
    active: boolean;
    pageTitle?: string;
    lastSummary?: string;
  };
  /** Preformatted attachment manifest and image notes. */
  attachmentContext?: string;
}

export function dateLabel(timeZone?: string): string {
  try {
    return new Intl.DateTimeFormat("en-CA", {
      timeZone: timeZone || "UTC",
      weekday: "long",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(new Date());
  } catch {
    return new Date().toISOString().slice(0, 10);
  }
}

export function contextBlock(context: PromptContext): string {
  const lines = [
    `Today: ${context.date ?? dateLabel(context.timeZone)}${
      context.timeZone ? ` (${context.timeZone})` : ""
    }.`,
    `Workspace: ${context.workspace}.`,
  ];
  if (context.userName) lines.push(`The user's name is ${context.userName}.`);
  if (context.files.length > 0) {
    lines.push(
      `FILES: ${context.files
        .slice(0, 60)
        .map((file) => `${file.name} (${file.path}${file.size ? `, ${file.size} bytes` : ""})`)
        .join("; ")}`,
    );
  }
  if (context.attachmentContext?.trim()) {
    lines.push(context.attachmentContext.trim());
  }
  if (context.skills.length > 0) {
    lines.push(
      `SAVED SKILLS: ${context.skills
        .slice(0, 20)
        .map((skill) => `${skill.name}${skill.description ? ` — ${skill.description}` : ""}`)
        .join("; ")}`,
    );
  }
  const connectors = context.connectors.filter((connector) => connector.connected);
  if (connectors.length > 0) {
    lines.push(
      `CONNECTED APPS: ${connectors
        .map((connector) => `${connector.name} (${connector.description})`)
        .join("; ")}. Use tool_search to discover their tools; never claim the user lacks access without checking.`,
    );
  }
  const broken = context.connectors.filter((connector) => !connector.connected);
  if (broken.length > 0) {
    lines.push(
      `NEEDS RECONNECTING: ${broken.map((connector) => connector.name).join(", ")}.`,
    );
  }
  if (context.researchMode) {
    lines.push("Deep research is requested. Be thorough and cite real sources.");
  }
  if (context.computer) {
    lines.push(
      `COMPUTER: a cloud Chrome browser is available through the computer tool.${
        context.computerRequested
          ? " The user explicitly asked to use the computer, so plan a computer task."
          : " Use it only for website work that has no connected-app tool."
      }${
        context.computerSession?.active
          ? ` The chat already has a live computer${
              context.computerSession.pageTitle
                ? ` showing ${context.computerSession.pageTitle}`
                : ""
            }.`
          : ""
      }`,
    );
  }
  return lines.join("\n");
}

export function routerPrompt(input: {
  context: string;
  tools: { name: string; description: string }[];
  turnSummaries: string[];
  recentRequests?: string[];
  routingHint?: string;
  latest: string;
}): string {
  const systemTools = input.tools.filter((tool) => !tool.name.includes("__"));
  const appTools = input.tools.filter((tool) => tool.name.includes("__"));
  return [
    ROUTER_PROMPT,
    input.context,
    input.recentRequests && input.recentRequests.length > 0
      ? `RECENT USER MESSAGES:\n${input.recentRequests
          .slice(-3)
          .map((message) => `- ${message}`)
          .join("\n")}`
      : "",
    input.turnSummaries.length > 0
      ? `EARLIER TURNS:\n${input.turnSummaries.slice(-6).join("\n")}`
      : "",
    `SYSTEM TOOLS:\n${systemTools
      .map((tool) => `${tool.name} — ${tool.description}`)
      .join("\n")}`,
    appTools.length > 0
      ? `CONNECTED APP TOOLS (use only when the user names that app or its service):\n${appTools
          .map((tool) => `${tool.name} — ${tool.description}`)
          .join("\n")}`
      : "",
    input.routingHint
      ? `ROUTING SIGNAL: local rules marked this turn as needing tools or external data (${input.routingHint}). Plan the tool work instead of answering from memory when the fact lives in an app, the web, a file or the user's records.`
      : "",
    `USER MESSAGE:\n${input.latest}`,
    "Return the JSON plan now.",
  ]
    .filter(Boolean)
    .join("\n\n");
}

export function workerPrompt(input: {
  context: string;
  plan: PlannedTaskWire[];
  task: PlannedTaskWire;
  index: number;
  total: number;
  step: number;
  previous?: { title: string; status: string; summary?: string };
  connectorTools: string[];
}): string {
  const remaining = input.plan
    .slice(input.index - 1)
    .map((task) => `${task.id}. ${task.title}`)
    .join("\n");
  const transition =
    input.index > 1
      ? `The harness already showed the transition into this task. Do not repeat it; start with the first action.${
          input.previous?.status === "failed"
            ? ` The task "${input.previous.title}" failed; use a different approach.`
            : input.previous?.summary
              ? ` Context from "${input.previous.title}": ${input.previous.summary}`
              : ""
        }`
      : "This is the first task. Do not write an opening; the harness already showed it.";
  return [
    WORKER_PROMPT,
    input.context,
    `PLAN:\n${remaining}`,
    `CURRENT TASK ${input.index} of ${input.total}: ${input.task.title}${
      input.task.difficulty ? ` (${input.task.difficulty})` : ""
    }\nHints: ${input.task.tools_hint.join(", ") || "none"}`,
    transition,
    input.step > 0
      ? `Step ${input.step + 1}. Use the results already in this conversation; do not repeat calls.`
      : "Begin now. Remember: no final answer inside a task.",
    input.connectorTools.length > 0
      ? `LOADED APP TOOLS: ${input.connectorTools.join(", ")}. Use them when the task needs the app.`
      : "",
    "Continue the task. When it is genuinely finished, reply with one short outcome line and no tool calls.",
  ]
    .filter(Boolean)
    .join("\n\n");
}

const DIRECT_RULES = [
  "This is a direct answer turn. All work is done; no tools are available.",
  "Answer the user's request completely and honestly.",
  "Sound like a sharp, friendly person: warm, direct and conversational. Contractions are natural. Short paragraphs. No corporate filler.",
  "Lead with the answer. Do not describe a plan, steps, tools or anything you are about to do.",
  "Never begin with 'I'll', 'Let me', 'I will', 'First, I' or 'Next'.",
  "Never use em dashes or en dashes. Use commas, full stops or parentheses.",
].join(" ");

const FINAL_RULES = [
  "All tasks are complete. Write the final answer to the user's original request now.",
  "Use the task outcomes, evidence and delivered files. Do not invent anything.",
  "Sound like a sharp, friendly person: warm, direct and conversational. Contractions are natural. Short paragraphs. No corporate filler.",
  "Start with the outcome. No plan, no future tense, no narration of work you are about to do.",
  "Never begin with 'I'll', 'Let me', 'I will', 'First, I' or 'Next'.",
  "Do not mention tasks, steps, tools, internal phases or this instruction.",
  "If something failed or is unverified, say so plainly in one sentence.",
  "If a computer tool failed, say the computer session could not finish and give the reason. Never claim Rocko cannot browse websites in general.",
  "Keep it concise and do not repeat commentary the user already saw.",
  "Never use em dashes or en dashes. Use commas, full stops or parentheses.",
].join(" ");

export function directPrompt(context: string, request?: string): string {
  return [
    DIRECT_RULES,
    context,
    request ? `USER REQUEST:\n${request}` : "",
    "Answer now.",
  ]
    .filter(Boolean)
    .join("\n\n");
}

export function finalPrompt(input: {
  context: string;
  request: string;
  tasks: { title: string; status: string; summary?: string; error?: string }[];
  artifacts: { name: string; path: string }[];
  toolResults?: string[];
  verification?: { ok: boolean; issues: string[] };
}): string {
  return [
    FINAL_RULES,
    input.context,
    `USER REQUEST:\n${input.request}`,
    `TASK OUTCOMES:\n${input.tasks
      .map(
        (task) =>
          `- ${task.title}: ${task.status}${
            task.summary ? ` — ${task.summary}` : ""
          }${task.error ? ` — error: ${task.error}` : ""}`,
      )
      .join("\n")}`,
    input.artifacts.length > 0
      ? `DELIVERED FILES:\n${input.artifacts
          .map((file) => `${file.name} (${file.path})`)
          .join("\n")}`
      : "",
    input.toolResults && input.toolResults.length > 0
      ? `EVIDENCE FROM TOOLS:\n${input.toolResults.slice(-10).join("\n---\n")}`
      : "",
    input.verification && !input.verification.ok
      ? `VERIFIER ISSUES:\n${input.verification.issues.join("\n")}`
      : "",
    "Write the final answer to the user's request now. Do not repeat commentary. Do not mention tasks, tools or internal phases. Lead with the outcome.",
  ]
    .filter(Boolean)
    .join("\n\n");
}

export function verifierUserPrompt(input: {
  request: string;
  tasks: { title: string; status: string; summary?: string }[];
  finalDraft: string;
  artifacts: { name: string; path: string; preview: string }[];
  toolResults: string[];
}): string {
  return [
    VERIFIER_PROMPT,
    `USER REQUEST:\n${input.request}`,
    `PLAN OUTCOMES:\n${input.tasks
      .map((task) => `- ${task.title}: ${task.status}${task.summary ? ` — ${task.summary}` : ""}`)
      .join("\n")}`,
    `DELIVERED FILES:\n${
      input.artifacts.length > 0
        ? input.artifacts
            .map((file) => `- ${file.path}\n${file.preview.slice(0, 1_500)}`)
            .join("\n\n")
        : "(none)"
    }`,
    `FINAL TOOL RESULTS:\n${input.toolResults.slice(-8).join("\n---\n") || "(none)"}`,
    `DRAFT ANSWER:\n${input.finalDraft || "(not written yet)"}`,
    'Return the JSON verdict only, e.g. {"ok":true,"issues":[],"fix_tasks":[]}.',
  ].join("\n\n");
}

export function compactionPrompt(text: string): string {
  return `${COMPACTION_PROMPT}\n\nSESSION:\n${text}`;
}
