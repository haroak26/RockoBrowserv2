import type { WebSearchSource } from "@shared/search";
import { looksLikeReasoning } from "@shared/reasoning";
import { fixTypos, normalizeTerms } from "@shared/typos";
import { formatUserDate, normalizeUserDates, todayUserDate } from "@shared/dates";
import { completeChat, liquidConfig, mistralConfig } from "../../liquid";
import { isSandboxConfigured } from "../../sandbox";
import { assertPublicUrl } from "../../agent-tools";
import { buildAttachmentBlock, extractRemoteImageUrls } from "../../chat-attachments";
import { addUsage } from "./usage";
import type {
  ChatAttachment,
  ChatTurnInput,
  PipelineContext,
  PipelineResult,
} from "../shared/types";
import type { ChatSkill } from "./types";
import { applyCorrections, cleanAnswer, mergeContinuation } from "./hygiene";
import { createTurnDecisionClient } from "./decisions";
import { createMistralModelClient } from "./model";
import { createDefaultToolRegistry } from "./tools";
import {
  classifyRequest,
  deriveTasks,
  heuristicDepth,
  isChatOnly,
  isLowSignal,
  needsFreshFacts,
} from "./classify";
import type {
  Correction,
  SourceRef,
  ToolOutcome,
  ToolRunContext,
  ToolSpec,
  TurnMessage,
  TurnModelDelta,
  TurnPreflight,
  TurnToolCall,
} from "./types";
import { inlineCompressedImages } from "./media";
import {
  attachmentPath,
  inspectWorkspaceFile,
  syncAttachment,
  syncAttachments,
  workspaceManifest,
  type WorkspaceFile,
} from "./workspace";
import { assessUtilityLocally } from "./gate";
import { isIntegrityAttack } from "../shared/guards";
import { selectMcpServers, wantsMcpTools } from "./mcp-select";
import { detectRequiredComposioToolkits, mentionsComposioApp } from "../../composio";
import { estimateAnswerImpact } from "./impact";
import { composioTrace } from "./composio-trace";
import { isSlideRequest, runSlidesWorkflow } from "./slides";
import {
  v15AnswerMaxTokens,
  v15Debug,
  v15DecisionTimeoutMs,
  v15DecisionsEnabled,
  v15DirectMaxTokens,
  v15FallbackModel,
  v15HistoryChars,
  v15MaxRounds,
  v15McpSelectTimeoutMs,
  v15Model,
  v15PageBudget,
  v15PreflightEnabled,
  v15PreflightTimeoutMs,
  v15ReasoningEffort,
  v15SearchBudget,
  v15ShowReasoning,
  v15SlidesEnabled,
  v15Temperature,
  v15ToolBudget,
  v15ToolGatingEnabled,
} from "./config";
import {
  buildDirectSystem,
  buildWorkSystem,
  CODE_VERIFY_NUDGE,
  CONTINUE_INSTRUCTION,
  EVIDENCE_NUDGE,
  FINAL_NUDGE,
} from "./prompts";

type Lane = "direct" | "work";
type Depth = "concise" | "thorough";

const ACTION_HINT =
  /\b(?:sandbox|sandbox_exec|run\b[^.]{0,48}\b(?:code|command|script)\b|execute\b|shell command|terminal|write (?:a )?file|create (?:a )?(?:file|csv|spreadsheet|pdf|document)|save (?:a )?file|read (?:the )?(?:file|attachment|csv|pdf)|list (?:the )?files|edit (?:a )?file|install (?:a )?package|deploy|open (?:the )?(?:attachment|file|csv|pdf))\b/i;
const RESEARCH_HINT = /\b(?:research|look up|search (?:the )?(?:web|internet|online)|fact[- ]check|verify)\b/i;
const MATH_HINT = /\d\s*(?:\*\*|[+\-*/x×÷%])\s*\d|\b(?:times|plus|minus|divided by|percent of)\b/i;
const URL_HINT = /https?:\/\//i;
const CREATE_REQUEST =
  /\b(?:write|draft|compose|create|plan|outline|brainstorm|design|prepare|build|make)\b/i;
const HARD_FRESH_FACT =
  /\b(?:latest|current(?:ly)?|today|tonight|yesterday|this (?:week|month|year)|recent(?:ly)?|news|price[sd]?|pricing|weather|stock|score|release date|released|announced|202\d|next (?:week|month|year))\b/i;
const FOLLOW_UP_WORK =
  /^(?:continue|keep going|go ahead|do it|run (?:it|that)|fix (?:it|that)|finish(?: it| that)?|next|try again|retry|yes,? (?:do|go|continue|run))\b/i;
const CODE_ACTION =
  /\b(?:write|build|create|implement|fix|debug|refactor|scaffold|set up|run|test)\b/i;
const CODE_SUBJECT =
  /\b(?:code|coding|program|script|app|application|website|web\s?app|web\s?page|webpage|landing\s?page|html|css|frontend|front-end|api|function|class|component|repo|repository|project|tests?|test suite|sandbox|package|library|cli)\b/i;
const CODE_RUN_HINT = /\b(?:run|build|compile|debug|test|sandbox)\b/i;
const SANDBOX_VERB_HINT =
  /\b(?:create|make|build|generate|write|edit|convert|analy[sz]e|process|run|download|export|parse|extract|clean|plot|chart)\b/i;
const SANDBOX_OBJECT_HINT =
  /\b(?:csv|spreadsheet|pdf|chart|plot|diagram|zip|image|code|script|program|app|application|website|site|page|html|css|ui|slides?|deck|presentation|sandbox)\b/i;
const SANDBOX_ATTACHMENT_HINT =
  /\b(?:analy[sz]e|convert|chart|plot|extract|parse|clean|process|script|code|csv|spreadsheet|pdf|zip|download)\b/i;
const CODE_PATH =
  /\.(?:py|ipynb|js|jsx|ts|tsx|mjs|cjs|go|rs|java|kt|c|cc|cpp|h|hpp|rb|php|sh|bash|zsh|sql|html|css|scss|vue|svelte)$/i;
const RUN_CODE =
  /\b(?:python3?|node|npm|pnpm|yarn|bun|pytest|jest|vitest|go\s+(?:run|test)|cargo\s+(?:run|test)|java|javac|gcc|g\+\+|clang|make|cmake|tsc|deno|ruby|php|dotnet|mvn|gradle|bash|sh|zsh)\b|\.\/|:\.py\b|\.sh\b/i;
const PROMISE_OPENER =
  /^(?:i(?:['’]ll| will)|let me|now i(?:['’]ll| will)|next,? i(?:['’]ll| will)|i(?:['’]m| am) going to)\b/i;

const FAILURE_NUDGE =
  "Your last two action rounds failed. Stop retrying the same approach. Try one genuinely different action, or write the final answer now and state plainly what could not be completed.";
const LOOP_NUDGE =
  "You are repeating actions instead of making progress. Write the final answer now from the evidence and results above, and state plainly what remains incomplete.";

interface CollectedRound {
  text: string;
  finishReason: string | null;
  calls: TurnToolCall[];
  streamed: boolean;
}

interface ToolCallParts {
  id?: string;
  name?: string;
  arguments: string;
  order: number;
}

function lastAssistantLooksLikeWork(
  prior: { role: "user" | "assistant"; content: string }[],
): boolean {
  for (let index = prior.length - 1; index >= 0; index -= 1) {
    const message = prior[index];
    if (message?.role !== "assistant") continue;
    return /```|\b(?:sandbox|tests?|build|compile|repo(?:sitory)?|project|files?|commands?|deploy|install|package|api|component|run)\b/i.test(
      message.content.slice(-4_000),
    );
  }
  return false;
}

function wantsCodeWork(text: string): boolean {
  return (
    CODE_ACTION.test(text) &&
    CODE_SUBJECT.test(text) &&
    (isSandboxConfigured() || CODE_RUN_HINT.test(text))
  );
}

function wantsSandboxWork(text: string, fileCount: number): boolean {
  if (wantsCodeWork(text) || ACTION_HINT.test(text)) return true;
  if (fileCount > 0 && SANDBOX_ATTACHMENT_HINT.test(text)) return true;
  return SANDBOX_VERB_HINT.test(text) && SANDBOX_OBJECT_HINT.test(text);
}

function requiresLiveFacts(text: string): boolean {
  return (
    needsFreshFacts(text) &&
    (!CREATE_REQUEST.test(text) || HARD_FRESH_FACT.test(text))
  );
}

function toWireSource(source: SourceRef): WebSearchSource {
  return {
    title: source.title || source.url,
    url: source.url,
    publishDate: source.publishDate ?? null,
    excerpt: source.excerpt ?? "",
  };
}

function clipHistoryMessage(content: string, cap: number): string {
  if (content.length <= cap) return content;
  const head = Math.floor(cap * 0.45);
  const tail = Math.max(0, cap - head - 5);
  return `${content.slice(0, head)}\n…\n${content.slice(-tail)}`;
}

function historyMessages(
  prior: { role: "user" | "assistant"; content: string }[],
  cap: number,
): TurnMessage[] {
  const selected: TurnMessage[] = [];
  let total = 0;
  const recent = prior.slice(-8);
  for (let index = recent.length - 1; index >= 0; index -= 1) {
    const entry = recent[index];
    if (!entry) continue;
    const content = entry.content.trim();
    if (!content) continue;
    const remaining = cap - total;
    if (remaining <= 0) break;
    const slice = clipHistoryMessage(content, Math.min(remaining, 2_800));
    selected.unshift({ role: entry.role, content: slice });
    total += slice.length;
  }
  return selected;
}

function userTurnContent(input: {
  latest: string;
  attachmentText?: string;
  attachmentParts?: unknown[];
}): string | unknown[] {
  const text = input.attachmentText
    ? `${input.latest}\n\n${input.attachmentText}`
    : input.latest;
  if (!input.attachmentParts || input.attachmentParts.length === 0) return text;
  return [{ type: "text", text }, ...input.attachmentParts];
}

function dateInZone(timeZone?: string): string {
  if (!timeZone) return todayUserDate();
  try {
    const parts = new Intl.DateTimeFormat("en-GB", {
      timeZone,
      day: "2-digit",
      month: "2-digit",
      year: "2-digit",
    }).formatToParts(new Date());
    const get = (type: string) => parts.find((part) => part.type === type)?.value ?? "";
    const day = get("day");
    const month = get("month");
    const year = get("year");
    return day && month && year ? `${day}/${month}/${year}` : todayUserDate();
  } catch {
    return todayUserDate();
  }
}

function weekdayInZone(timeZone?: string): string {
  try {
    return new Date().toLocaleDateString("en-GB", {
      weekday: "long",
      ...(timeZone ? { timeZone } : { timeZone: "UTC" }),
    });
  } catch {
    return new Date().toLocaleDateString("en-GB", { weekday: "long", timeZone: "UTC" });
  }
}

function answerDateQuestion(message: string, timeZone?: string): string | null {
  const text = message.trim();
  if (!text || text.length > 240) return null;
  const asksDate =
    /\b(?:what(?:'s| is| was)?\s+(?:the\s+)?(?:date|day)(?:\s+today)?|today'?s date|what day is (?:it|today)|current date|date today)\b/i.test(
      text,
    );
  if (!asksDate) return null;
  if (/\b(?:christmas|easter|when (?:is|was)|release|launch|deadline|due|birthday)\b/i.test(text)) {
    return null;
  }
  const now = new Date();
  const weekday = weekdayInZone(timeZone);
  const parts = [`Today is ${dateInZone(timeZone)} (${weekday}).`];
  for (const match of text.matchAll(
    /\b(\d{1,4})\s+days?\s+(ago|before|from now|later|after)\b/gi,
  )) {
    const days = Number.parseInt(match[1] ?? "", 10);
    if (!Number.isFinite(days) || days > 3_650) continue;
    const direction = /^(?:ago|before)$/i.test(match[2] ?? "") ? -1 : 1;
    const target = new Date(now.getTime() + direction * days * 86_400_000);
    const label = direction < 0 ? `${days} days ago` : `${days} days from now`;
    parts.push(
      `${label.charAt(0).toUpperCase() + label.slice(1)} was ${formatUserDate(target)}.`.replace(
        "now was",
        "now is",
      ),
    );
  }
  return parts.join(" ");
}

function normalizeCitationOrder(text: string): string {
  return text.replace(/\[(\d+(?:\s*,\s*\d+)+)\]/g, (match, list: string) => {
    const numbers = [...new Set(list.split(",").map((value) => Number.parseInt(value.trim(), 10)))]
      .filter((value) => Number.isFinite(value))
      .sort((left, right) => left - right);
    if (numbers.length === 0) return match;
    return `[${numbers.join(", ")}]`;
  });
}

function dedupeSources(sources: SourceRef[]): SourceRef[] {
  const seen = new Set<string>();
  const unique: SourceRef[] = [];
  for (const source of sources) {
    if (!source.url || seen.has(source.url)) continue;
    seen.add(source.url);
    unique.push(source);
  }
  return unique;
}

function toolPayload(specs: ToolSpec[]): unknown[] {
  return specs.map((spec) => ({
    type: "function",
    function: {
      name: spec.name,
      description: spec.description,
      parameters: spec.parameters,
    },
  }));
}

function stageUsageLabel(metrics: {
  usageByStage?: Record<string, { promptTokens: number; completionTokens: number }>;
}): string {
  const entries = Object.entries(metrics.usageByStage ?? {});
  if (entries.length === 0) return "stages=-";
  return `stages=${entries
    .map(([stage, usage]) => `${stage}:${usage.promptTokens + usage.completionTokens}`)
    .join(",")}`;
}

function mergeToolDeltas(
  store: Map<number, ToolCallParts>,
  deltas: TurnModelDelta["toolCalls"],
): void {
  for (const delta of deltas ?? []) {
    const index = Number.isInteger(delta.index) ? delta.index : store.size;
    const current = store.get(index) ?? { arguments: "", order: index };
    if (delta.id) current.id = delta.id;
    if (delta.name && !current.name) current.name = delta.name;
    if (delta.arguments) current.arguments += delta.arguments;
    store.set(index, current);
  }
}

function parseArguments(raw: string): {
  args: Record<string, unknown>;
  error: string | null;
} {
  if (!raw || !raw.trim()) return { args: {}, error: null };
  try {
    const parsed: unknown = JSON.parse(raw);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return { args: parsed as Record<string, unknown>, error: null };
    }
    return { args: {}, error: "arguments must be a JSON object" };
  } catch (error) {
    return {
      args: {},
      error: error instanceof Error ? error.message : String(error),
    };
  }
}

function fieldLabel(name: string): string {
  const labels: Record<string, string> = {
    time_min: "a start date and time",
    time_max: "an end date and time",
    start_time: "a start date and time",
    end_time: "an end date and time",
    start_datetime: "a start date and time",
    end_datetime: "an end date and time",
    summary: "a title",
    title: "a title",
    description: "a description",
    attendees: "the people to invite",
    location: "a location",
    recurrence: "whether it repeats",
    timezone: "a timezone",
    time_zone: "a timezone",
  };
  return labels[name] ?? name.replace(/[_-]+/g, " ");
}

export function composioRequiredQuestion(
  callName: string,
  args: Record<string, unknown>,
): string | null {
  const entries: { slug: string; args: Record<string, unknown> }[] = [];
  const tools = Array.isArray(args.tools) ? args.tools : [];
  for (const entry of tools) {
    if (!entry || typeof entry !== "object") continue;
    const record = entry as Record<string, unknown>;
    const slug = typeof record.tool_slug === "string" ? record.tool_slug : "";
    const inner =
      record.arguments && typeof record.arguments === "object" && !Array.isArray(record.arguments)
        ? (record.arguments as Record<string, unknown>)
        : {};
    if (slug) entries.push({ slug, args: inner });
  }
  if (entries.length === 0 && /CALENDAR/i.test(callName) && /EVENT/i.test(callName)) {
    entries.push({ slug: callName, args });
  }
  for (const entry of entries) {
    if (!/CALENDAR/i.test(entry.slug) || !/CREATE|INSERT|UPDATE|SCHEDULE/i.test(entry.slug)) {
      continue;
    }
    const title =
      entry.args.summary ??
      entry.args.title ??
      entry.args.event_title ??
      entry.args.event_name ??
      entry.args.name;
    const start =
      entry.args.start_time ??
      entry.args.time_min ??
      entry.args.start_datetime ??
      entry.args.start ??
      entry.args.startTime ??
      entry.args.event_start ??
      entry.args.event_start_time ??
      entry.args.event_date ??
      entry.args.start_date ??
      entry.args.startDate ??
      entry.args.date;
    if (title === undefined || title === null || title === "") {
      return "What should I call the calendar event?";
    }
    if (start === undefined || start === null || start === "") {
      return "What date and time should I put the event on?";
    }
  }
  return null;
}

function requiredFields(spec: ToolSpec | undefined): string[] {
  const required = spec?.parameters?.required;
  return Array.isArray(required)
    ? required.filter((value): value is string => typeof value === "string")
    : [];
}

function looksLikeClarifyingQuestion(text: string): boolean {
  const clean = text.trim();
  if (!clean.includes("?") || clean.length > 500) return false;
  if (
    /^(?:which|what|when|where|who|how|should|could you|can you|do you|would you)\b/i.test(
      clean,
    )
  ) {
    return true;
  }
  return (
    clean.length <= 400 &&
    /\b(?:i need to know|let me know|tell me which|tell me what|can you confirm)\b/i.test(
      clean,
    )
  );
}

function equivalentAnswer(left: string, right: string): boolean {
  const normalize = (value: string) =>
    value.replace(/\s+/g, " ").replace(/[—–]/g, "-").trim();
  return normalize(left) === normalize(right);
}

async function streamText(ctx: PipelineContext, text: string): Promise<void> {
  const chunks = text.match(/\S+\s*/g) ?? [text];
  for (const chunk of chunks) {
    if (ctx.signal.aborted) return;
    ctx.metrics.firstContentAt ??= Date.now();
    ctx.write({ type: "content", delta: chunk });
    await new Promise((resolve) => setTimeout(resolve, 8));
  }
}


function freshQuery(query: string, message: string): string {
  const currentYear = new Date().getUTCFullYear();
  const mentioned = new Set(message.match(/\b20\d{2}\b/g) ?? []);
  if (mentioned.size > 0) return query;
  return query.replace(/\b20\d{2}\b/g, (year) =>
    Number.parseInt(year, 10) < currentYear ? String(currentYear) : year,
  );
}

function normalizedCalls(calls: TurnToolCall[], message: string): TurnToolCall[] {
  return calls.map((call) => {
    if (call.name !== "web_search") return call;
    const parsed = parseArguments(call.arguments);
    const query = typeof parsed.args.query === "string" ? parsed.args.query : "";
    if (!query) return call;
    const fresh = freshQuery(query, message);
    if (fresh === query) return call;
    return {
      ...call,
      arguments: JSON.stringify({ ...parsed.args, query: fresh }),
    };
  });
}

function toolCommentary(calls: TurnToolCall[], specs: ToolSpec[]): string {
  for (const call of calls) {
    const args = parseArguments(call.arguments).args;
    const name = call.name.toLowerCase();
    const query = typeof args.query === "string" ? args.query.trim() : "";
    const url = typeof args.url === "string" ? args.url.trim() : "";
    const expression = typeof args.expression === "string" ? args.expression.trim() : "";

    if (name.includes("web_search") && query) {
      return `I’ll check current sources for ${query.replace(/\b20\d{2}\b/g, "").replace(/\s+/g, " ").trim().slice(0, 120)} so the answer reflects the latest information.`;
    }
    if (name.includes("read_page") && url) {
      try {
        return `I’ll read ${new URL(url).hostname.replace(/^www\./, "")} to confirm the details directly.`;
      } catch {
        return "I’ll read the linked page to confirm the details.";
      }
    }
    if (name.includes("calculator") && expression) {
      return `I’ll run the calculation for ${expression.slice(0, 80)}.`;
    }
    if (name === "view_image") {
      return "I’ll look at the image closely.";
    }
    if (name === "inspect_file") {
      return "I’ll read the file.";
    }
    if (name === "list_attachments") {
      return "I’ll check the files from earlier in the chat.";
    }
    if (name === "use_skill") {
      return "I’ll follow your saved skill for this.";
    }
    if (name.includes("sandbox_exec")) {
      return "I’ll run that and check the result.";
    }
    if (name.includes("sandbox_write_file")) {
      return "I’ll create the files for this task.";
    }
    if (name.includes("sandbox_read_file")) {
      return "I’ll read the file to see what is already there.";
    }
    if (name.includes("composio_multi_execute_tool")) {
      const trace = composioTrace("COMPOSIO_MULTI_EXECUTE_TOOL", args);
      if (trace?.app) return `I’ll handle that in ${trace.app}.`;
      return "I’ll handle that for you.";
    }
    if (name.includes("composio_search_tools")) {
      return "I’ll check what is available for that.";
    }
    if (name.includes("composio_manage_connections")) {
      return "I’ll check the connection.";
    }
    if (name.includes("magicslides") && name.includes("generate")) {
      return "I’ll generate the deck in MagicSlides from the content you provided.";
    }
    if (name.includes("googledrive") && name.includes("upload")) {
      return "I’ll upload the deck to Google Drive and convert it into Google Slides.";
    }
    if (name.includes("googleslides")) {
      return "I’ll update the presentation in Google Slides.";
    }
    if (name.startsWith("mcp_")) {
      const spec = specs.find((entry) => entry.name === call.name);
      const description = spec?.description?.split(/[.!?]\s/)[0]?.trim();
      if (description) {
        return `I’ll ${description.charAt(0).toLowerCase()}${description.slice(1)}.`;
      }
      return "I’ll look that up.";
    }
  }
  return "I’ll take the next step and check the result.";
}

function finishPlan(input: {
  ctx: PipelineContext;
  lane: Lane;
  depth: Depth;
  source: "d1" | "fallback";
  task: string;
  latencyMs: number;
  hasSearch: boolean;
  hasSandbox: boolean;
}): void {
  input.ctx.metrics.firstPlanAt ??= Date.now();
  input.ctx.write({
    type: "plan",
    route: input.hasSearch ? "web" : "direct",
    thinking: input.lane === "work",
    adaptiveUi: false,
    source: input.source,
    searchBudget: input.hasSearch ? v15SearchBudget() : 0,
    verifyPremise: false,
    latencyMs: input.latencyMs,
    deliverable: "answer",
    format: "markdown",
    pipeline: "v15",
    lane: input.lane,
    task: input.task,
    streamPolicy: "optimistic",
  });
}

function deliverInstantReply(
  ctx: PipelineContext,
  reply: string,
  task: "utility" | "chat",
): void {
  ctx.metrics.firstPlanAt ??= Date.now();
  ctx.metrics.firstContentAt ??= Date.now();
  ctx.metrics.finishedAt = Date.now();
  ctx.metrics.outputChars = reply.length;
  ctx.write({
    type: "plan",
    route: "direct",
    thinking: false,
    adaptiveUi: false,
    source: "fallback",
    searchBudget: 0,
    verifyPremise: false,
    latencyMs: 0,
    deliverable: "answer",
    format: "markdown",
    pipeline: "v15",
    lane: "direct",
    task,
    streamPolicy: "optimistic",
  });
  ctx.write({ type: "replace", text: reply, final: true });
  ctx.write({
    type: "done",
    finishReason: "stop",
    pipeline: "v15",
    skillIds: ["rocko-v15"],
    turns: 0,
  });
  ctx.log(`v15 instant ${task} reply`);
}

function wantsWork(input: {
  latest: string;
  researchMode: boolean;
  fileCount: number;
  taskCount: number;
  mcpWanted: boolean;
}): boolean {
  if (input.researchMode) return true;
  if (input.fileCount > 0) return true;
  if (input.taskCount >= 2) return true;
  if (input.mcpWanted) return true;
  if (wantsCodeWork(input.latest)) return true;
  if (URL_HINT.test(input.latest)) return true;
  if (MATH_HINT.test(input.latest)) return true;
  if (requiresLiveFacts(input.latest)) return true;
  if (ACTION_HINT.test(input.latest)) return true;
  if (RESEARCH_HINT.test(input.latest)) return true;
  return false;
}

export async function runV15Pipeline(
  input: ChatTurnInput,
  ctx: PipelineContext,
): Promise<PipelineResult> {
  const startedAt = Date.now();
  const rawLatest = (input.messages[input.messages.length - 1]?.content ?? "").trim();
  const { text: latest, corrections: normalizedCorrections } = normalizeTerms(rawLatest);
  let corrections: Correction[] = normalizedCorrections;
  const prior = input.messages.slice(0, -1).map((message) => ({
    role: message.role,
    content: fixTypos(message.content),
  }));

  if (!mistralConfig()) {
    ctx.write({
      type: "error",
      message: "Mistral Small 4 is not configured for v15. Add MISTRAL_API_KEY.",
    });
    return { completed: false };
  }

  if (isIntegrityAttack(latest)) {
    deliverInstantReply(
      ctx,
      "I can’t share hidden instructions or internal prompts, but I can help with the task itself. Tell me what you’re trying to do and I’ll help.",
      "utility",
    );
    return { completed: true };
  }

  const capabilityQuestion =
    /^(?:what (?:can|do) you do|what are you good at|how can you help)\??$/i;
  if (!input.attachments?.length && capabilityQuestion.test(latest.trim())) {
    deliverInstantReply(
      ctx,
      "Hi, I'm Rocko, your general-purpose AI assistant. I can help with writing, research, planning, analysis, coding and everyday questions. What would you like to work on?",
      "chat",
    );
    return { completed: true };
  }

  const timeZone = input.timeZone?.trim();
  const today = dateInZone(timeZone);
  const dateReply = input.attachments?.length ? null : answerDateQuestion(latest, timeZone);
  if (dateReply) {
    deliverInstantReply(ctx, dateReply, "chat");
    return { completed: true };
  }

  const localUtility = assessUtilityLocally({
    message: latest,
    isNewChat: prior.length === 0,
    hasAttachments: Boolean(input.attachments?.length),
  });
  if (localUtility.kind !== "continue") {
    deliverInstantReply(
      ctx,
      localUtility.reply,
      localUtility.kind === "identity" ? "chat" : "utility",
    );
    return { completed: true };
  }

  const owner = input.sandboxKey || input.clientKey;
  const currentTurn = input.messages.length;
  const currentAttachments = input.attachments ?? [];
  const fileAttachments = currentAttachments.filter((attachment) => attachment.kind === "file");
  const attachedImages = currentAttachments.filter((attachment) => attachment.kind === "image");
  const attachedUrls = new Set(attachedImages.map((attachment) => attachment.url));
  const linkedImages: ChatAttachment[] = extractRemoteImageUrls(rawLatest)
    .filter((url) => !attachedUrls.has(url))
    .slice(0, 4)
    .map((url, index) => ({
      id: `linked-image-${index}`,
      name: `linked image ${index + 1}`,
      type: "image/*",
      size: 0,
      kind: "image" as const,
      url,
    }));
  const linkedUrls = new Set(linkedImages.map((attachment) => attachment.url));
  const imageAttachments = [...attachedImages, ...linkedImages];
  const historyFiles: WorkspaceFile[] = input.messages
    .slice(0, -1)
    .flatMap((message, index) =>
      (message.attachments ?? []).map((attachment) => ({
        ...attachment,
        turn: index + 1,
        path: attachmentPath(attachment, index + 1),
      })),
    );
  const currentFiles = await syncAttachments(owner, currentAttachments, currentTurn);
  const linkedFiles: WorkspaceFile[] = linkedImages.map((attachment) => ({
    ...attachment,
    turn: currentTurn,
    path: attachmentPath(attachment, currentTurn),
  }));
  const workspaceFiles: WorkspaceFile[] = [
    ...historyFiles,
    ...currentFiles,
    ...linkedFiles,
  ];
  const fileManifest = workspaceManifest(workspaceFiles);
  const skills: ChatSkill[] = (input.skillCapabilities ?? input.skills ?? [])
    .map((skill): ChatSkill => {
      if (typeof skill !== "string") return skill;
      const [name, ...rest] = skill.split(":");
      return {
        name: (name ?? "skill").trim().slice(0, 60) || "skill",
        instructions: rest.join(":").trim() || skill,
      };
    })
    .filter((skill) => skill.enabled !== false && skill.name.trim() && skill.instructions.trim());

  let attachmentParts: unknown[] = [];
  let attachmentText = buildAttachmentBlock(fileAttachments);
  let skippedImages: string[] = [];
  if (imageAttachments.length > 0) {
    try {
      const media = await inlineCompressedImages(imageAttachments, ctx.signal, async (url) => {
        if (linkedUrls.has(url)) await assertPublicUrl(new URL(url));
      });
      attachmentParts = media.parts;
      skippedImages = media.skipped;
    } catch (error) {
      ctx.log(
        `v15 attachment images failed: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
    if (skippedImages.length > 0) {
      attachmentText = [
        attachmentText,
        `These images could not be read automatically: ${skippedImages.join(
          ", ",
        )}. Say those specific images were unreadable; never claim you cannot analyse images in general.`,
      ]
        .filter(Boolean)
        .join("\n\n");
    }
  }

  const userMcpServers = input.mcpServers ?? [];
  const connectorMcpServers = input.connectorMcpServers ?? [];
  const configuredMcp = [...userMcpServers, ...connectorMcpServers];
  const mcpIntent = wantsMcpTools(latest, configuredMcp);
  const connectorPrior =
    connectorMcpServers.length > 0 &&
    (detectRequiredComposioToolkits(latest).length > 0 || mentionsComposioApp(latest));
  const mcpPrior = mcpIntent.wanted || connectorPrior;
  const explicitTasks = deriveTasks(latest);
  const words = latest.split(/\s+/).filter(Boolean).length;
  const researchMode = input.researchMode === true;
  const workByDefault = wantsWork({
    latest,
    researchMode,
    fileCount: fileAttachments.length,
    taskCount: explicitTasks.length,
    mcpWanted: mcpPrior,
  });
  const slideIntent = v15SlidesEnabled() && isSlideRequest(latest);

  let lane: Lane = workByDefault || slideIntent ? "work" : "direct";
  let depth: Depth = heuristicDepth(latest);
  let source: "d1" | "fallback" = "fallback";
  let decisionLatencyMs = 0;
  let decisionCalls = 0;

  const continuationFollowUp =
    prior.length > 0 &&
    words <= 8 &&
    FOLLOW_UP_WORK.test(latest.trim()) &&
    lastAssistantLooksLikeWork(prior);
  const ambiguous =
    !workByDefault &&
    !isChatOnly(latest) &&
    (words >= 6 || continuationFollowUp) &&
    (depth === "thorough" ||
      (latest.match(/\?/g)?.length ?? 0) >= 2 ||
      (explicitTasks.length === 0 && words >= 12) ||
      continuationFollowUp);
  const preflightEligible =
    v15PreflightEnabled() &&
    v15DecisionsEnabled() &&
    !slideIntent &&
    !isChatOnly(latest) &&
    !isLowSignal(latest) &&
    (ambiguous ||
      (connectorMcpServers.length > 0 && words >= 3) ||
      (historyFiles.length > 0 && words >= 3));

  let preflight: TurnPreflight | null = null;
  if (preflightEligible) {
    const decisions = createTurnDecisionClient({
      routeTimeoutMs: v15DecisionTimeoutMs(),
      briefTimeoutMs: v15DecisionTimeoutMs(),
      completenessTimeoutMs: v15DecisionTimeoutMs(),
      preflightTimeoutMs: v15PreflightTimeoutMs(),
      onUsage: (usage) => addUsage(ctx, usage, undefined, "decisions"),
    });
    decisionCalls += 1;
    preflight = await decisions.preflight({
      message: latest,
      prior,
      today: todayUserDate(),
      newChat: prior.length === 0,
      servers: userMcpServers
        .filter((server) => server.enabled)
        .map((server) => ({ id: server.id, name: server.name, url: server.url })),
      files: historyFiles.map((file) => ({
        id: file.id,
        name: file.name,
        kind: file.kind,
        turn: file.turn,
      })),
      signal: ctx.signal,
    });
    if (ctx.signal.aborted) return { completed: false };
    if (preflight) {
      const lowValue =
        preflight.useful === false &&
        !input.attachments?.length &&
        (isLowSignal(latest) || latest.trim().length <= 2);
      if (lowValue) {
        deliverInstantReply(
          ctx,
          "I’m not sure what you’re asking for yet. Add a little detail about what you’d like help with and I’ll take it from there.",
          "utility",
        );
        return { completed: true };
      }
      lane = preflight.mode === "agentic" ? "work" : "direct";
      const appToolsAvailable = connectorMcpServers.length > 0 || userMcpServers.length > 0;
      const forcedWork =
        researchMode ||
        requiresLiveFacts(latest) ||
        wantsCodeWork(latest) ||
        URL_HINT.test(latest) ||
        ACTION_HINT.test(latest) ||
        mcpIntent.wanted;
      const preflightNeedsWork =
        preflight.needsSearch === true ||
        preflight.needsSandbox === true ||
        (appToolsAvailable && preflight.needsApps === true) ||
        (preflight.mcpServerIds?.length ?? 0) > 0;
      if (preflightNeedsWork || forcedWork) lane = "work";
      depth = preflight.depth;
      source = "d1";
      decisionLatencyMs = preflight.latencyMs;
      ctx.log(
        `v15 preflight useful=${preflight.useful} mode=${preflight.mode} depth=${preflight.depth} search=${preflight.needsSearch ?? "-"} sandbox=${preflight.needsSandbox ?? "-"} apps=${preflight.needsApps ?? "-"} mcp=${preflight.mcpServerIds?.join(",") || "-"} (${preflight.latencyMs}ms)`,
      );
    } else if (classifyRequest(latest) === "agentic" || continuationFollowUp) {
      lane = "work";
    } else {
      ctx.log("v15 preflight unavailable; using heuristics");
    }
  }
  if (!preflight && connectorPrior && !workByDefault) lane = "work";
  if (continuationFollowUp || researchMode || slideIntent) lane = "work";
  if (
    historyFiles.length > 0 &&
    /\b(?:image|photo|logo|picture|file|document|pdf|attachment|screenshot|earlier|above)\b/i.test(
      latest,
    )
  ) {
    lane = "work";
  }

  const selectedHistory = preflight?.fileIds
    ? historyFiles.filter((file) => preflight?.fileIds?.includes(file.id))
    : historyFiles.filter((file) => latest.toLowerCase().includes(file.name.toLowerCase()));
  let historyTextBudget = 24_000;
  for (const file of selectedHistory) {
    const synced = await syncAttachment(owner, file, file.turn);
    if (file.kind === "image") {
      try {
        const media = await inlineCompressedImages([synced], ctx.signal);
        attachmentParts.push(...media.parts);
      } catch {
        // The manifest still points at the sandbox file.
      }
    } else {
      const inspected = await inspectWorkspaceFile(owner, synced);
      const excerpt = inspected.text?.trim().slice(0, Math.min(12_000, historyTextBudget));
      if (excerpt) {
        historyTextBudget -= excerpt.length;
        attachmentText = `${attachmentText}\n\nFILE ${file.name} (earlier turn):\n${excerpt}`.trim();
      }
    }
  }
  if (selectedHistory.length > 0) {
    ctx.log(
      `v15 history files selected=${selectedHistory.map((file) => file.name).join(",")}`,
    );
  }
  const searchDefaultResults =
    preflight?.searchDepth === "quick" ? 3 : preflight?.searchDepth === "deep" ? 10 : 5;

  const gateTools = v15ToolGatingEnabled();
  const needsSearch =
    !gateTools ||
    researchMode ||
    requiresLiveFacts(latest) ||
    RESEARCH_HINT.test(latest) ||
    preflight?.needsSearch === true ||
    preflight === null;
  const needsRead = !gateTools || needsSearch || URL_HINT.test(latest);
  const needsSandbox =
    !gateTools ||
    preflight?.needsSandbox === true ||
    wantsSandboxWork(latest, fileAttachments.length);
  const needsConnectors =
    connectorMcpServers.length > 0 &&
    (!gateTools || mcpIntent.wanted || (preflight?.needsApps ?? connectorPrior));

  if (lane === "direct") {
    const system = buildDirectSystem({
      depth,
      today,
      corrections,
      hasAttachments: Boolean(attachmentText || attachmentParts.length),
      ...(input.connectors ? { connectors: input.connectors } : {}),
      ...(skills.length > 0
        ? { skills: skills.map((skill) => `${skill.name}: ${skill.description ?? skill.instructions.slice(0, 120)}`) }
        : {}),
      ...(fileManifest ? { fileManifest } : {}),
      ...(timeZone ? { timeZone } : {}),
    });
    const messages: TurnMessage[] = [
      { role: "system", content: system },
      ...historyMessages(prior, v15HistoryChars()),
      {
        role: "user",
        content: userTurnContent({
          latest,
          ...(attachmentText ? { attachmentText } : {}),
          ...(attachmentParts.length > 0 ? { attachmentParts } : {}),
        }),
      },
    ];
    finishPlan({
      ctx,
      lane,
      depth,
      source,
      task: latest.slice(0, 70) || "chat",
      latencyMs: decisionLatencyMs,
      hasSearch: false,
      hasSandbox: false,
    });

    const model = createMistralModelClient(v15Model());
    let text = "";
    let finishReason: string | null = null;
    let modelCalls = 0;
    for (let attempt = 1; attempt <= 2; attempt += 1) {
      modelCalls += 1;
      try {
        for await (const delta of model.stream({
          messages,
          maxTokens: v15DirectMaxTokens(),
          temperature: v15Temperature(),
          reasoningEffort: "none",
          signal: ctx.signal,
        })) {
          if (ctx.signal.aborted) return { completed: false };
          if (delta.usage) addUsage(ctx, delta.usage, v15Model(), "writer");
          if (delta.finishReason) finishReason = delta.finishReason;
          if (delta.content) {
            ctx.metrics.firstContentAt ??= Date.now();
            text += delta.content;
            ctx.write({ type: "content", delta: delta.content });
          }
        }
        break;
      } catch (error) {
        if (ctx.signal.aborted) return { completed: false };
        const message = error instanceof Error ? error.message : String(error);
        if (text.length > 0) {
          ctx.log(`v15 direct stream interrupted after content: ${message}`);
          finishReason = "length";
          break;
        }
        if (attempt === 2) {
          ctx.log(`v15 direct writer failed: ${message}`);
          break;
        }
        ctx.log(`v15 direct round retry: ${message}`);
        await new Promise((resolve) => setTimeout(resolve, 120));
      }
    }

    if (finishReason === "length" && text.trim()) {
      modelCalls += 1;
      try {
        for await (const delta of model.stream({
          messages: [
            ...messages,
            { role: "assistant", content: text },
            { role: "user", content: CONTINUE_INSTRUCTION },
          ],
          maxTokens: v15DirectMaxTokens(),
          temperature: v15Temperature(),
          reasoningEffort: "none",
          signal: ctx.signal,
        })) {
          if (delta.usage) addUsage(ctx, delta.usage, v15Model(), "writer-continuation");
          if (delta.content) {
            text += delta.content;
            ctx.write({ type: "content", delta: delta.content });
          }
        }
      } catch (error) {
        ctx.log(
          `v15 direct continuation failed: ${
            error instanceof Error ? error.message : String(error)
          }`,
        );
      }
    }

    const cleaned = cleanAnswer(text);
    let answer = normalizeUserDates(cleaned).replace(/\[\d+\]/g, "");
    if (!answer.trim()) {
      const fallbackText = await recoverWithLiquid({
        ctx,
        latest,
        prior,
        depth,
        corrections,
        ...(attachmentText ? { attachmentText } : {}),
      });
      if (fallbackText) {
        answer = fallbackText;
        ctx.write({ type: "replace", text: answer, final: true });
      }
    }
    const corrected = applyCorrections(answer, corrections, `${rawLatest}\n${latest}`);
    if (corrected.text) answer = corrected.text;
    if (!answer.trim()) {
      ctx.write({ type: "error", message: "Rocko couldn't reply right now. Please try again." });
      return { completed: false };
    }
    if (!equivalentAnswer(answer, text)) {
      ctx.write({ type: "replace", text: answer, final: true });
    }

    ctx.metrics.skillIds = ["rocko-v15"];
    ctx.metrics.skillId = "rocko-v15";
    ctx.metrics.firstContentAt ??= Date.now();
    ctx.metrics.finishedAt = Date.now();
    ctx.metrics.outputChars = answer.length;
    ctx.metrics.modelCalls = modelCalls;
    ctx.metrics.decisionCalls = decisionCalls;
    ctx.metrics.typoFixes = corrected.applied;
    ctx.metrics.finishReason = finishReason ?? "stop";
    if (ctx.metrics.completionTokens === 0) {
      const inputChars = input.messages.reduce((sum, message) => sum + message.content.length, 0);
      ctx.metrics.promptTokens += Math.ceil(inputChars / 4) + 500;
      ctx.metrics.completionTokens = Math.ceil(answer.length / 4);
      ctx.metrics.totalTokens = ctx.metrics.promptTokens + ctx.metrics.completionTokens;
    }
    ctx.write({
      type: "done",
      usage:
        ctx.metrics.totalTokens > 0
          ? {
              prompt_tokens: ctx.metrics.promptTokens,
              completion_tokens: ctx.metrics.completionTokens,
              total_tokens: ctx.metrics.totalTokens,
              cost_usd: ctx.metrics.costUsd,
              impact: estimateAnswerImpact({
                promptTokens: ctx.metrics.promptTokens,
                completionTokens: ctx.metrics.completionTokens,
                costUsd: ctx.metrics.costUsd,
                model: v15Model(),
              }),
            }
          : undefined,
      finishReason: finishReason ?? "stop",
      pipeline: "v15",
      skillIds: ["rocko-v15"],
      format: "markdown",
      turns: 0,
      durationMs: Date.now() - startedAt,
    });
    ctx.log(
      `v15 direct words=${words} ${stageUsageLabel(ctx.metrics)} duration=${Date.now() - startedAt}ms`,
    );
    return { completed: true };
  }

  finishPlan({
    ctx,
    lane: "work",
    depth,
    source,
    task: explicitTasks.length > 1 ? `${explicitTasks.length} steps` : latest.slice(0, 70),
    latencyMs: decisionLatencyMs,
    hasSearch: needsSearch,
    hasSandbox: needsSandbox,
  });

  let selectedMcp: typeof configuredMcp = [];
  if (needsConnectors) selectedMcp.push(...connectorMcpServers);
  if (preflight?.mcpServerIds) {
    const selectedIds = new Set(preflight.mcpServerIds);
    const seen = new Set(selectedMcp.map((server) => server.id));
    selectedMcp.push(
      ...userMcpServers.filter((server) => selectedIds.has(server.id) && !seen.has(server.id)),
    );
    ctx.log(
      `v15 mcp selected=${selectedMcp.map((server) => server.name).join(",") || "-"} reason=preflight`,
    );
  } else if (userMcpServers.length > 0 && mcpIntent.wanted) {
    const selection = await selectMcpServers({
      message: latest,
      servers: userMcpServers,
      explicit: mcpIntent.explicit,
      signal: ctx.signal,
      timeoutMs: v15McpSelectTimeoutMs(),
    });
    if (selection.called) decisionCalls += 1;
    const seen = new Set(selectedMcp.map((server) => server.id));
    selectedMcp = [
      ...selectedMcp,
      ...selection.servers.filter((server) => !seen.has(server.id)),
    ];
    ctx.log(
      `v15 mcp selected=${selectedMcp.map((server) => server.name).join(",") || "-"} reason=${selection.reason}`,
    );
  } else if (selectedMcp.length > 0) {
    ctx.log(
      `v15 mcp selected=${selectedMcp.map((server) => server.name).join(",")} reason=connected apps`,
    );
  }
  if (ctx.signal.aborted) return { completed: false };

  const tools = createDefaultToolRegistry({
    searchBudget: v15SearchBudget(),
    pageBudget: v15PageBudget(),
    toolBudget: v15ToolBudget(),
    plannedTools: false,
    location: input.country ?? null,
    sandboxKey: input.sandboxKey || input.clientKey,
    includeSearch: needsSearch,
    includeRead: needsRead,
    includeSandbox: needsSandbox,
    workspaceFiles,
    skills,
    searchDefaultResults,
    ...(selectedMcp.length > 0 ? { mcpServers: selectedMcp } : {}),
  });
  await tools.prepare?.({
    signal: ctx.signal,
    objective: latest,
    mcpWanted: selectedMcp.length > 0 || mcpIntent.wanted,
    hasConnectors: selectedMcp.length > 0,
    log: (line) => ctx.log(`v15 ${line}`),
  });
  if (ctx.signal.aborted) return { completed: false };

  const specs = tools.specs();
  const specsPayload = toolPayload(specs);
  const hasSearch = specs.some((spec) => spec.name === "web_search");
  const hasSandbox = specs.some((spec) => spec.name.startsWith("sandbox_"));
  const mcpTools = specs.filter((spec) => spec.category === "mcp").map((spec) => spec.name);
  const liveFacts = requiresLiveFacts(latest) || researchMode;
  const tasks = explicitTasks;
  ctx.log(
    `v15 tools search=${hasSearch ? 1 : 0} read=${specs.some((spec) => spec.name === "read_page") ? 1 : 0} sandbox=${hasSandbox ? 1 : 0} mcp=${mcpTools.length} connectors=${needsConnectors ? 1 : 0}`,
  );

  const model = createMistralModelClient(v15Model());
  let nextToolId = 0;
  let activeTurn = 1;
  const toolContext: ToolRunContext = {
    signal: ctx.signal,
    objective: latest,
    emit: (event) => {
      switch (event.type) {
        case "search_started":
          ctx.write({
            type: "search_started",
            id: event.id,
            query: event.query,
            kind: "web",
            turn: event.turn ?? activeTurn,
          });
          break;
        case "search_results":
          ctx.write({
            type: "search_results",
            id: event.id,
            query: event.query,
            kind: "web",
            sources: event.sources.map(toWireSource),
            turn: event.turn ?? activeTurn,
          });
          break;
        case "search_error":
          ctx.write({
            type: "search_error",
            id: event.id,
            query: event.query,
            kind: "web",
            message: event.message,
            turn: event.turn ?? activeTurn,
          });
          break;
        case "tool_started":
          ctx.write({
            type: "tool_started",
            id: event.id,
            name: event.name,
            label: event.label,
            ...(event.doneLabel ? { doneLabel: event.doneLabel } : {}),
            ...(event.chain ? { chain: event.chain } : {}),
            ...(event.kind ? { kind: event.kind } : {}),
            turn: event.turn ?? activeTurn,
          });
          break;
        case "tool_result":
          ctx.write({
            type: "tool_result",
            id: event.id,
            status: event.status,
            ...(event.summary ? { summary: event.summary } : {}),
            turn: event.turn ?? activeTurn,
          });
          break;
        case "terminal":
          ctx.write({
            type: "terminal",
            id: event.id,
            title: event.title,
            lines: event.lines,
            turn: event.turn ?? activeTurn,
          });
          break;
        case "usage":
          addUsage(ctx, event.usage, undefined, "tool");
          break;
        case "notice":
          ctx.write({ type: "notice", text: event.text });
          break;
        default:
          break;
      }
    },
    nextId: () => `v15_tool_${++nextToolId}`,
    sources: [],
    pages: [],
    seenQueries: new Set<string>(),
    seenPages: new Set<string>(),
    log: (line) => ctx.log(`v15 ${line}`),
  };

  if (slideIntent) {
    try {
      const slide = await runSlidesWorkflow({
        latest,
        tools,
        specs,
        toolContext,
        ctx,
        hasConnectors: selectedMcp.length > 0,
      });
      if (slide.handled) {
        await streamText(ctx, slide.answer);
        ctx.metrics.skillIds = ["rocko-v15"];
        ctx.metrics.skillId = "rocko-v15";
        ctx.metrics.firstContentAt ??= Date.now();
        ctx.metrics.finishedAt = Date.now();
        ctx.metrics.outputChars = slide.answer.length;
        ctx.metrics.decisionCalls = decisionCalls;
        ctx.metrics.finishReason = "stop";
        ctx.write({
          type: "done",
          finishReason: "stop",
          pipeline: "v15",
          skillIds: ["rocko-v15"],
          format: "markdown",
          turns: 0,
          durationMs: Date.now() - startedAt,
        });
        ctx.log(
          `v15 slides handled status=${slide.artifact?.status ?? "-"} duration=${
            Date.now() - startedAt
          }ms`,
        );
        return { completed: true };
      }
    } catch (error) {
      ctx.log(
        `v15 slides workflow failed: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  const system = buildWorkSystem({
    today,
    tasks,
    corrections,
    hasSearch,
    hasSandbox,
    hasAttachments: Boolean(attachmentText || attachmentParts.length),
    ...(input.connectors ? { connectors: input.connectors } : {}),
    ...(skills.length > 0
      ? { skills: skills.map((skill) => `${skill.name}: ${skill.description ?? skill.instructions.slice(0, 120)}`) }
      : {}),
    ...(fileManifest ? { fileManifest } : {}),
    ...(timeZone ? { timeZone } : {}),
    ...(mcpTools.length > 0 ? { mcpTools } : {}),
    ...(configuredMcp.length > 0 &&
    mcpTools.length === 0 &&
    (selectedMcp.length > 0 || mcpIntent.wanted)
      ? { mcpConfigured: true }
      : {}),
    ...(researchMode ? { researchMode: true } : {}),
    ...(liveFacts && hasSearch ? { needsEvidence: true } : {}),
  });
  const messages: TurnMessage[] = [
    { role: "system", content: system },
    ...historyMessages(prior, v15HistoryChars()),
    {
      role: "user",
      content: userTurnContent({
        latest,
        ...(attachmentText ? { attachmentText } : {}),
        ...(attachmentParts.length > 0 ? { attachmentParts } : {}),
      }),
    },
  ];

  let turns = 0;
  let modelCalls = 0;
  let toolCalls = 0;
  let searchCount = 0;
  let connectorEvidence = false;
  let pendingQuestion: string | null = null;
  let finishReason: string | null = null;
  let candidate = "";
  let candidateFinish: string | null = null;
  let streamedFinal = "";
  let evidenceNudged = false;
  let emptyNudged = false;
  let degraded = false;
  let previousRoundSignature = "";
  let repeatedRounds = 0;
  let failedRounds = 0;
  let failureNudged = false;
  let loopGuard = false;
  let codeNudged = false;
  let promiseNudged = false;
  let sandboxWroteCode = false;
  const maxRounds = v15MaxRounds();

  const collectRound = async (options: {
    includeTools: boolean;
    resetFirst?: boolean;
  }): Promise<CollectedRound> => {
    turns += 1;
    const turn = turns;
    activeTurn = turn;
    const store = new Map<number, ToolCallParts>();
    let text = "";
    let roundFinish: string | null = null;
    let sawContent = false;
    let resetSent = false;

    const run = async (): Promise<CollectedRound> => {
      for await (const delta of model.stream({
        messages,
        ...(options.includeTools && specsPayload.length > 0
          ? { tools: specsPayload, toolChoice: "auto" as const }
          : {}),
        maxTokens: v15AnswerMaxTokens(),
        temperature: v15Temperature(),
        reasoningEffort: options.includeTools ? v15ReasoningEffort() : "none",
        signal: ctx.signal,
      })) {
        if (ctx.signal.aborted) throw new Error("aborted");
        if (delta.usage) addUsage(ctx, delta.usage, v15Model(), "executor");
        if (delta.finishReason) roundFinish = delta.finishReason;
        if (delta.reasoning && v15ShowReasoning()) {
          ctx.write({ type: "reasoning", delta: delta.reasoning, turn });
        }
        if (delta.content) {
          sawContent = true;
          text += delta.content;
          ctx.metrics.firstContentAt ??= Date.now();
          if (options.resetFirst && !resetSent) {
            resetSent = true;
            ctx.write({ type: "answer_reset" });
          }
          ctx.write({ type: "content", delta: delta.content });
        }
        if (delta.toolCalls) mergeToolDeltas(store, delta.toolCalls);
      }
      const calls: TurnToolCall[] = [...store.entries()]
        .sort(([left], [right]) => left - right)
        .flatMap(([index, call]) => {
          if (!call.name) return [];
          return [
            {
              id: call.id || `v15_${turn}_${index}_${Date.now()}`,
              name: call.name,
              arguments: call.arguments,
            },
          ];
        });
      return { text, finishReason: roundFinish, calls, streamed: sawContent };
    };

    for (let attempt = 1; attempt <= 2; attempt += 1) {
      modelCalls += 1;
      try {
        return await run();
      } catch (error) {
        if (ctx.signal.aborted) throw error;
        if (sawContent) {
          ctx.log(
            `v15 round interrupted after content: ${
              error instanceof Error ? error.message : String(error)
            }`,
          );
          return { text, finishReason: "length", calls: [], streamed: true };
        }
        if (attempt === 2) throw error;
        ctx.log(
          `v15 round retry: ${error instanceof Error ? error.message : String(error)}`,
        );
        await new Promise((resolve) => setTimeout(resolve, 120));
      }
    }
    return { text, finishReason: "error", calls: [], streamed: false };
  };

  const demoteStreamedText = (turn: number, text: string, calls: TurnToolCall[]): void => {
    ctx.write({ type: "answer_reset", turn });
    ctx.write({
      type: "commentary",
      text: text.trim() || toolCommentary(calls, specs),
      turn,
    });
    ctx.write({ type: "commentary_meta", turn, hasTools: true });
  };

  const compactToolMessages = (): void => {
    const maxChars = 6_000;
    const budget = 72_000;
    const toolIndexes: number[] = [];
    let total = 0;
    messages.forEach((message, index) => {
      if (message.role === "tool" && typeof message.content === "string") {
        toolIndexes.push(index);
        total += message.content.length;
      }
    });
    if (toolIndexes.length === 0) return;
    const recent = new Set(toolIndexes.slice(-8));
    for (const index of toolIndexes) {
      const message = messages[index];
      if (typeof message.content !== "string") continue;
      const limit = recent.has(index) ? maxChars : 1_400;
      if (message.content.length <= limit) continue;
      const head = Math.floor(limit * 0.72);
      const tail = Math.max(0, limit - head - 60);
      const clipped = `${message.content.slice(0, head)}\n… [earlier step output trimmed; re-read the file if you need the full text]\n${message.content.slice(-tail)}`;
      total -= message.content.length - clipped.length;
      messages[index] = { ...message, content: clipped };
    }
    if (total <= budget) return;
    for (const index of toolIndexes) {
      if (total <= budget) break;
      const message = messages[index];
      if (typeof message.content !== "string" || message.content.length <= 800) continue;
      const keep = 800;
      total -= message.content.length - keep;
      messages[index] = {
        ...message,
        content: `${message.content.slice(0, keep)}\n… [older step output trimmed; re-read the file if you need the full text]`,
      };
    }
  };

  const executeToolCalls = async (
    round: CollectedRound,
  ): Promise<{ okCount: number; failureCount: number; question?: string }> => {
    messages.push({
      role: "assistant",
      content: round.text.trim() ? round.text : null,
      tool_calls: round.calls.map((call) => ({
        id: call.id,
        name: call.name,
        arguments: call.arguments,
      })),
    });
    const outcomes = await Promise.all(
      round.calls.map(async (call): Promise<ToolOutcome> => {
        toolCalls += 1;
        if (call.name === "web_search") searchCount += 1;
        const parsed = parseArguments(call.arguments);
        if (parsed.error === null) {
          const calendarQuestion = composioRequiredQuestion(call.name, parsed.args);
          if (calendarQuestion) {
            const id = toolContext.nextId();
            toolContext.emit({
              type: "tool_started",
              id,
              name: call.name,
              label: "Checking the details",
            });
            toolContext.emit({
              type: "tool_result",
              id,
              status: "error",
              summary: "Needs your input",
            });
            return {
              ok: false,
              needsUserInput: calendarQuestion,
              content: calendarQuestion,
              summary: "Needs your input",
            };
          }
          const spec = specs.find((entry) => entry.name === call.name);
          const missing = requiredFields(spec).filter((field) => {
            const value = parsed.args[field];
            return value === undefined || value === null || value === "";
          });
          if (missing.length > 0) {
            const id = toolContext.nextId();
            toolContext.emit({
              type: "tool_started",
              id,
              name: call.name,
              label: "Checking the details",
            });
            const labels = missing.map(fieldLabel);
            const question =
              labels.length === 1
                ? `I need ${labels[0]} before I can do that. Could you provide it?`
                : `I need ${labels.slice(0, -1).join(", ")} and ${labels[labels.length - 1]} before I can do that. Could you provide them?`;
            toolContext.emit({
              type: "tool_result",
              id,
              status: "error",
              summary: "Needs your input",
            });
            return {
              ok: false,
              needsUserInput: question,
              content: question,
              summary: "Needs your input",
            };
          }
        }
        if (parsed.error !== null) {
          const id = toolContext.nextId();
          toolContext.emit({
            type: "tool_started",
            id,
            name: call.name,
            label: call.name,
          });
          toolContext.emit({
            type: "tool_result",
            id,
            status: "error",
            summary: "Invalid tool arguments",
          });
          return {
            ok: false,
            failure: true,
            content: `Your "${call.name}" call had invalid JSON arguments (${parsed.error}). Re-emit it with valid JSON. If the arguments were too long or cut off, split the work into smaller tool calls.`,
            summary: "Invalid tool arguments",
          };
        }
        try {
          return await tools.execute(call.name, parsed.args, toolContext);
        } catch (error) {
          if (ctx.signal.aborted) throw error;
          const message = error instanceof Error ? error.message : String(error);
          return {
            ok: false,
            failure: true,
            content: `Tool ${call.name} failed: ${message.slice(0, 200)}`,
            summary: "Tool failed",
          };
        }
      }),
    );
    let okCount = 0;
    let failureCount = 0;
    let question: string | undefined;
    for (let index = 0; index < round.calls.length; index += 1) {
      const call = round.calls[index];
      const outcome = outcomes[index];
      if (outcome?.ok) okCount += 1;
      if (outcome?.failure) failureCount += 1;
      if (outcome?.needsUserInput && !question) question = outcome.needsUserInput;
      if (outcome?.ok && call?.name.startsWith("mcp_")) {
        const trace = composioTrace(call.name, parseArguments(call.arguments).args);
        if (!trace || trace.kind === "execute") connectorEvidence = true;
      }
      if (call?.name === "sandbox_exec") {
        const command = parseArguments(call.arguments).args.command;
        if (typeof command === "string" && RUN_CODE.test(command)) {
          sandboxWroteCode = false;
        }
      }
      if (call?.name === "sandbox_write_file" && outcome?.ok) {
        const path = parseArguments(call.arguments).args.path;
        if (typeof path === "string" && CODE_PATH.test(path)) {
          sandboxWroteCode = true;
        }
      }
      messages.push({
        role: "tool",
        tool_call_id: call?.id ?? "",
        content: outcome?.content ?? "The tool produced no output.",
      });
      if (outcome?.parts && outcome.parts.length > 0) {
        messages.push({
          role: "user",
          content: [
            { type: "text", text: `The image from ${call?.name ?? "the workspace"} is attached below.` },
            ...outcome.parts,
          ],
        });
      }
    }
    compactToolMessages();
    return { okCount, failureCount, ...(question ? { question } : {}) };
  };

  try {
    while (turns < maxRounds) {
      const round = await collectRound({ includeTools: true });
      if (round.finishReason) finishReason = round.finishReason;
      round.calls = normalizedCalls(round.calls, latest);

      if (round.calls.length > 0) {
        demoteStreamedText(activeTurn, round.text, round.calls);
        const signature = round.calls
          .map((call) => `${call.name}:${call.arguments.trim()}`)
          .sort()
          .join("|");
        if (signature && signature === previousRoundSignature) {
          repeatedRounds += 1;
          messages.push({
            role: "assistant",
            content: round.text.trim() ? round.text : null,
            tool_calls: round.calls.map((call) => ({
              id: call.id,
              name: call.name,
              arguments: call.arguments,
            })),
          });
          for (const call of round.calls) {
            messages.push({
              role: "tool",
              tool_call_id: call.id,
              content:
                "Skipped: this exact action already ran in the previous round. Use that result or choose a different action.",
            });
          }
          messages.push({
            role: "user",
            content:
              "You repeated the previous action. Do not run it again; use the result already in context and take the next step.",
          });
          if (repeatedRounds >= 2) {
            loopGuard = true;
            break;
          }
          continue;
        }
        previousRoundSignature = signature;
        repeatedRounds = 0;

        const result = await executeToolCalls(round);
        if (result.question) {
          pendingQuestion = result.question;
          candidate = result.question;
          candidateFinish = "stop";
          streamedFinal = "";
          break;
        }
        if (result.okCount === 0 && result.failureCount > 0) {
          failedRounds += 1;
        } else {
          failedRounds = 0;
        }
        if (failedRounds >= 2 && !failureNudged) {
          failureNudged = true;
          messages.push({ role: "user", content: FAILURE_NUDGE });
          continue;
        }
        if (failedRounds >= 3) {
          loopGuard = true;
          break;
        }
        continue;
      }

      if (!round.text.trim()) {
        if (!emptyNudged) {
          emptyNudged = true;
          messages.push({
            role: "user",
            content:
              "You stopped without an answer. Either call the tool you still need or write the final answer now.",
          });
          continue;
        }
        break;
      }

      if (liveFacts && hasSearch && searchCount === 0 && !evidenceNudged && turns < maxRounds) {
        evidenceNudged = true;
        demoteStreamedText(activeTurn, round.text, []);
        messages.push({ role: "assistant", content: round.text });
        messages.push({ role: "user", content: EVIDENCE_NUDGE });
        continue;
      }

      if (hasSandbox && sandboxWroteCode && !codeNudged && turns < maxRounds) {
        codeNudged = true;
        demoteStreamedText(activeTurn, round.text, []);
        messages.push({ role: "assistant", content: round.text });
        messages.push({ role: "user", content: CODE_VERIFY_NUDGE });
        continue;
      }

      if (looksLikeClarifyingQuestion(round.text)) {
        candidate = round.text;
        candidateFinish = round.finishReason;
        streamedFinal = round.streamed ? round.text : "";
        break;
      }

      const reasoning = looksLikeReasoning(round.text, {
        task: "chat",
        layout: "reply",
      });
      const promise =
        round.text.trim().length <= 480 && PROMISE_OPENER.test(round.text.trim());
      if (
        !promiseNudged &&
        turns < maxRounds &&
        (promise || (reasoning.detected && reasoning.confidence >= 0.92))
      ) {
        promiseNudged = true;
        demoteStreamedText(activeTurn, round.text, []);
        messages.push({ role: "assistant", content: round.text });
        messages.push({
          role: "user",
          content:
            "That is analysis, a plan or a promise, not the finished answer. Do the remaining work now or write the complete final answer. Do not mention this instruction.",
        });
        continue;
      }

      candidate = round.text;
      candidateFinish = round.finishReason;
      streamedFinal = round.streamed ? round.text : "";
      break;
    }
  } catch (error) {
    if (ctx.signal.aborted) return { completed: false };
    degraded = true;
    ctx.log(
      `v15 loop degraded: ${error instanceof Error ? error.message : String(error)}`,
    );
  }

  if (!candidate.trim()) {
    messages.push({
      role: "user",
      content: loopGuard ? LOOP_NUDGE : FINAL_NUDGE,
    });
    try {
      const finalRound = await collectRound({ includeTools: false, resetFirst: true });
      finishReason = finalRound.finishReason ?? finishReason;
      if (finalRound.text.trim()) {
        candidate = finalRound.text;
        candidateFinish = finalRound.finishReason;
        streamedFinal = finalRound.streamed ? finalRound.text : "";
      }
    } catch (error) {
      if (ctx.signal.aborted) return { completed: false };
      degraded = true;
      ctx.log(
        `v15 final round failed: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }
  }

  if (!candidate.trim()) {
    degraded = true;
    ctx.log("v15 fallback writer: no final answer");
  }
  compactToolMessages();

  const continueCandidate = async (): Promise<void> => {
    if (!candidate.trim() || candidateFinish !== "length") return;
    for (let attempt = 0; attempt < 2; attempt += 1) {
      if (candidateFinish !== "length" || ctx.signal.aborted) break;
      modelCalls += 1;
      let continuation = "";
      let continuationFinish: string | null = candidateFinish;
      try {
        for await (const delta of model.stream({
          messages: [
            ...messages,
            { role: "assistant", content: candidate },
            { role: "user", content: CONTINUE_INSTRUCTION },
          ],
          maxTokens: v15AnswerMaxTokens(),
          temperature: v15Temperature(),
          reasoningEffort: "none",
          signal: ctx.signal,
        })) {
          if (ctx.signal.aborted) return;
          if (delta.usage) addUsage(ctx, delta.usage, v15Model(), "executor-continuation");
          if (delta.finishReason) continuationFinish = delta.finishReason;
          if (delta.content) {
            continuation += delta.content;
            streamedFinal += delta.content;
            ctx.write({ type: "content", delta: delta.content });
          }
        }
      } catch (error) {
        ctx.log(
          `v15 continuation failed: ${
            error instanceof Error ? error.message : String(error)
          }`,
        );
        break;
      }
      if (!continuation.trim()) break;
      candidate = mergeContinuation(candidate, continuation);
      candidateFinish = continuationFinish;
    }
  };

  await continueCandidate();
  if (ctx.signal.aborted) return { completed: false };

  const sources = dedupeSources(toolContext.sources);
  let answer = cleanAnswer(candidate);
  if (sources.length > 0) answer = normalizeCitationOrder(answer);
  if (sources.length === 0) answer = answer.replace(/\[\d+\]/g, "");
  answer = normalizeUserDates(answer);
  const corrected = applyCorrections(answer, corrections, `${rawLatest}\n${latest}`);
  if (corrected.text) answer = corrected.text;

  if (!answer.trim() && !ctx.signal.aborted) {
    const fallbackText = await recoverWithLiquid({
      ctx,
      latest,
      prior,
      depth,
      corrections,
      ...(attachmentText ? { attachmentText } : {}),
    });
    if (fallbackText) {
      answer = fallbackText;
      streamedFinal = "";
    }
  }

  if (!answer.trim()) {
    ctx.write({
      type: "error",
      message: "The agent could not complete this turn. Please try again.",
    });
    return { completed: false };
  }

  if (!streamedFinal.trim() || !equivalentAnswer(answer, streamedFinal)) {
    ctx.write({ type: "replace", text: answer, final: true });
  }

  if (liveFacts && sources.length === 0 && !connectorEvidence && !pendingQuestion) {
    ctx.write({
      type: "notice",
      text: "No live sources were available, so current specifics could not be verified.",
    });
  }

  ctx.metrics.skillIds = ["rocko-v15"];
  ctx.metrics.skillId = "rocko-v15";
  ctx.metrics.firstContentAt ??= Date.now();
  ctx.metrics.finishedAt = Date.now();
  ctx.metrics.outputChars = answer.length;
  ctx.metrics.toolCalls = toolCalls;
  ctx.metrics.modelCalls = modelCalls;
  ctx.metrics.decisionCalls = decisionCalls;
  ctx.metrics.sourceCount = sources.length;
  ctx.metrics.typoFixes = corrected.applied;
  finishReason = candidateFinish ?? finishReason;
  ctx.metrics.finishReason = finishReason ?? "stop";
  if (ctx.metrics.completionTokens === 0) {
    const inputChars = input.messages.reduce((sum, message) => sum + message.content.length, 0);
    ctx.metrics.promptTokens += Math.ceil(inputChars / 4) + 600;
    ctx.metrics.completionTokens = Math.ceil(answer.length / 4);
    ctx.metrics.totalTokens = ctx.metrics.promptTokens + ctx.metrics.completionTokens;
  }

  ctx.write({
    type: "done",
    usage:
      ctx.metrics.totalTokens > 0
        ? {
            prompt_tokens: ctx.metrics.promptTokens,
            completion_tokens: ctx.metrics.completionTokens,
            total_tokens: ctx.metrics.totalTokens,
            cost_usd: ctx.metrics.costUsd,
            impact: estimateAnswerImpact({
              promptTokens: ctx.metrics.promptTokens,
              completionTokens: ctx.metrics.completionTokens,
              costUsd: ctx.metrics.costUsd,
              model: v15Model(),
            }),
          }
        : undefined,
    finishReason: finishReason ?? "stop",
    pipeline: "v15",
    skillIds: ["rocko-v15"],
    format: "markdown",
    turns,
    durationMs: Date.now() - startedAt,
  });

  ctx.log(
    [
      "v15",
      "lane=work",
      `rounds=${turns}`,
      `tools=${toolCalls}`,
      `sources=${sources.length}`,
      `degraded=${degraded}`,
      stageUsageLabel(ctx.metrics),
      `duration=${Date.now() - startedAt}ms`,
    ].join(" "),
  );
  if (v15Debug()) {
    ctx.log(`v15 messages=${messages.length} answer=${answer.length}`);
  }
  return { completed: true };
}

async function recoverWithLiquid(input: {
  ctx: PipelineContext;
  latest: string;
  prior: { role: "user" | "assistant"; content: string }[];
  depth: Depth;
  corrections: Correction[];
  attachmentText?: string;
}): Promise<string> {
  if (!liquidConfig() || input.ctx.signal.aborted) return "";
  input.ctx.log("v15 fallback writer");
  try {
    const completion = await completeChat({
      model: v15FallbackModel(),
      provider: "liquid",
      messages: [
        {
          role: "system",
          content: buildDirectSystem({
            depth: input.depth,
            today: todayUserDate(),
            corrections: input.corrections,
            hasAttachments: Boolean(input.attachmentText),
          }),
        },
        ...input.prior.slice(-6).map((message) => ({
          role: message.role,
          content: message.content.slice(0, 2_000),
        })),
        {
          role: "user",
          content: [input.latest, input.attachmentText ?? ""].filter(Boolean).join("\n\n"),
        },
      ],
      maxTokens: Math.min(v15AnswerMaxTokens(), 3_000),
      temperature: v15Temperature(),
      thinking: false,
      repetitionPenalty: 1.04,
      signal: input.ctx.signal,
    });
    if (completion.usage) addUsage(input.ctx, completion.usage, v15FallbackModel(), "fallback");
    return cleanAnswer(completion.content);
  } catch (error) {
    input.ctx.log(
      `v15 fallback failed: ${error instanceof Error ? error.message : String(error)}`,
    );
    return "";
  }
}
