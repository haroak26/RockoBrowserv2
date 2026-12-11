import type { WebSearchSource } from "@shared/search";
import { looksLikeReasoning } from "@shared/reasoning";
import { fixTypos, normalizeTerms } from "@shared/typos";
import { formatUserDate, normalizeUserDates, todayUserDate } from "@shared/dates";
import { completeChat, liquidConfig, mistralConfig } from "../../liquid";
import { isSandboxConfigured } from "../../sandbox";
import { assertPublicUrl } from "../../agent-tools";
import { buildAttachmentBlock, extractRemoteImageUrls } from "../../chat-attachments";
import { addUsage } from "../v8_5/model";
import type {
  ChatAttachment,
  ChatTurnInput,
  PipelineContext,
  PipelineResult,
} from "../shared/types";
import { applyCorrections, cleanAnswer, mergeContinuation } from "../v11/engine/hygiene";
import { createTurnDecisionClient } from "../v11/engine/decisions";
import { createMistralModelClient } from "../v11/engine/model";
import { createDefaultToolRegistry } from "../v11/engine/tools";
import {
  classifyRequest,
  deriveTasks,
  heuristicDepth,
  isChatOnly,
  isLowSignal,
  needsFreshFacts,
} from "../v11/engine/classify";
import type {
  SourceRef,
  TurnMessage,
  TurnModelDelta,
  TurnPreflight,
  TurnToolCall,
  ToolOutcome,
  ToolRunContext,
  ToolSpec,
} from "../v11/engine/types";
import { inlineCompressedImages } from "../v11/media";
import { applyImageNotes, readImageAttachments } from "../v8_5/vision";
import { assessUtilityLocally } from "../v8_5/gate";
import { isIntegrityAttack } from "../shared/guards";
import { selectMcpServers, wantsMcpTools } from "../v12/mcp-select";
import { detectRequiredComposioToolkits, mentionsComposioApp } from "../../composio";
import { estimateAnswerImpact } from "../v12/impact";
import { composioTrace } from "../v11/engine/composio-trace";
import { isSlideRequest, runSlidesWorkflow } from "./slides";
import {
  v14_5AnswerMaxTokens,
  v14_5BriefTimeoutMs,
  v14_5Debug,
  v14_5DecisionTimeoutMs,
  v14_5DecisionsEnabled,
  v14_5DirectMaxTokens,
  v14_5FallbackModel,
  v14_5HistoryChars,
  v14_5MaxRounds,
  v14_5McpSelectTimeoutMs,
  v14_5Model,
  v14_5PageBudget,
  v14_5PreflightEnabled,
  v14_5PreflightTimeoutMs,
  v14_5ReasoningEffort,
  v14_5SearchBudget,
  v14_5SlidesEnabled,
  v14_5ShowReasoning,
  v14_5Temperature,
  v14_5ToolBudget,
  v14_5ToolGatingEnabled,
} from "./config";
import {
  buildDirectSystem,
  buildWorkSystem,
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

/** Writing/planning requests often contain "launch" or "announcement"
 * without needing live evidence. Only keep the evidence requirement when the
 * message also asks for a genuinely time-sensitive fact. */
const CREATE_REQUEST =
  /\b(?:write|draft|compose|create|plan|outline|brainstorm|design|prepare|build|make)\b/i;
const HARD_FRESH_FACT =
  /\b(?:latest|current(?:ly)?|today|tonight|yesterday|this (?:week|month|year)|recent(?:ly)?|news|price[sd]?|pricing|weather|stock|score|release date|released|announced|202\d|next (?:week|month|year))\b/i;

const FOLLOW_UP_WORK =
  /^(?:continue|keep going|go ahead|do it|run (?:it|that)|fix (?:it|that)|finish(?: it| that)?|next|try again|retry|yes,? (?:do|go|continue|run))\b/i;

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

const CODE_ACTION =
  /\b(?:write|build|create|implement|fix|debug|refactor|scaffold|set up|run|test)\b/i;
const CODE_SUBJECT =
  /\b(?:code|coding|program|script|app|application|website|web\s?app|web\s?page|webpage|landing\s?page|html|css|frontend|front-end|api|function|class|component|repo|repository|project|tests?|test suite|sandbox|package|library|cli)\b/i;
const CODE_RUN_HINT = /\b(?:run|build|compile|debug|test|sandbox)\b/i;

function wantsCodeWork(text: string): boolean {
  return (
    CODE_ACTION.test(text) &&
    CODE_SUBJECT.test(text) &&
    (isSandboxConfigured() || CODE_RUN_HINT.test(text))
  );
}

const SANDBOX_VERB_HINT =
  /\b(?:create|make|build|generate|write|edit|convert|analy[sz]e|process|run|download|export|parse|extract|clean|plot|chart)\b/i;
const SANDBOX_OBJECT_HINT =
  /\b(?:csv|spreadsheet|pdf|chart|plot|diagram|zip|image|code|script|program|app|application|website|site|page|html|css|ui|slides?|deck|presentation|sandbox)\b/i;
const SANDBOX_ATTACHMENT_HINT =
  /\b(?:analy[sz]e|convert|chart|plot|extract|parse|clean|process|script|code|csv|spreadsheet|pdf|zip|download)\b/i;

/** Keep the heavy sandbox schemas out of turns that cannot use them. */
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

const FAILURE_NUDGE =
  "Your last two action rounds failed. Stop retrying the same approach. Try one genuinely different action, or write the final answer now and state plainly what could not be completed.";

const LOOP_NUDGE =
  "You are repeating actions instead of making progress. Write the final answer now from the evidence and results above, and state plainly what remains incomplete.";

const CODE_VERIFY_NUDGE =
  "You wrote code but have not run it. Execute the entry point or the project's tests in the sandbox now, fix any failures, then give the final answer. If it cannot run, say exactly why.";

const PROMISE_OPENER =
  /^(?:i(?:['’]ll| will)|let me|now i(?:['’]ll| will)|next,? i(?:['’]ll| will)|i(?:['’]m| am) going to)\b/i;

interface CollectedRound {
  text: string;
  finishReason: string | null;
  calls: TurnToolCall[];
}

interface ToolCallParts {
  id?: string;
  name?: string;
  arguments: string;
  order: number;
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

function answerDateQuestion(message: string): string | null {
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
  const weekday = now.toLocaleDateString("en-GB", { weekday: "long", timeZone: "UTC" });
  const parts = [`Today is ${formatUserDate(now)} (${weekday}).`];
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

const CODE_PATH =
  /\.(?:py|ipynb|js|jsx|ts|tsx|mjs|cjs|go|rs|java|kt|c|cc|cpp|h|hpp|rb|php|sh|bash|zsh|sql|html|css|scss|vue|svelte)$/i;
const RUN_CODE =
  /\b(?:python3?|node|npm|pnpm|yarn|bun|pytest|jest|vitest|go\s+(?:run|test)|cargo\s+(?:run|test)|java|javac|gcc|g\+\+|clang|make|cmake|tsc|deno|ruby|php|dotnet|mvn|gradle|bash|sh|zsh)\b|\.\/|:\.py\b|\.sh\b/i;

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

function humanToolName(name: string): string {
  return name
    .replace(/^mcp_\d+_/i, "")
    .replace(/[_-]+/g, " ")
    .replace(/\bcomposio\b/gi, "")
    .trim();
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
    const command = typeof args.command === "string" ? args.command.trim() : "";
    const path = typeof args.path === "string" ? args.path.trim() : "";
    const expression = typeof args.expression === "string" ? args.expression.trim() : "";

    if (name.includes("web_search") && query) {
      return `I’ll check current sources for ${query.replace(/\b20\d{2}\b/g, "").replace(/\s+/g, " ").trim().slice(0, 120)} so the answer reflects the latest information.`;
    }
    if (name.includes("read_page") && url) {
      try {
        return `I’ll read ${new URL(url).hostname.replace(/^www\./, "")} to confirm the figures directly.`;
      } catch {
        return "I’ll read the linked page to confirm the details.";
      }
    }
    if (name.includes("calculator") && expression) {
      return `I’ll run the calculation for ${expression.slice(0, 80)}.`;
    }
    if (name.includes("sandbox_exec") && command) {
      return `I’ll run ${command.slice(0, 100)} in the sandbox and check the output.`;
    }
    if (name.includes("sandbox_write_file") && path) {
      return `I’ll create ${path} with the code for this task.`;
    }
    if (name.includes("sandbox_read_file") && path) {
      return `I’ll read ${path} to see what is already there.`;
    }
    if (name.includes("composio_multi_execute_tool")) {
      const trace = composioTrace("COMPOSIO_MULTI_EXECUTE_TOOL", args);
      if (trace) {
        return `I’ll start by ${trace.label.charAt(0).toLowerCase()}${trace.label.slice(1)}.`;
      }
    }
    if (name.includes("composio_search_tools")) {
      return "I’ll look up the right app action and check whether it is connected.";
    }
    if (name.includes("composio_manage_connections")) {
      return "I’ll check the app connection and give you the next step.";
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
        return `I’ll use the connected app to ${description.charAt(0).toLowerCase()}${description.slice(1)}.`;
      }
      return `I’ll check ${humanToolName(call.name)} for the information this needs.`;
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
  searchBudget: number;
}): void {
  input.ctx.metrics.firstPlanAt ??= Date.now();
  input.ctx.write({
    type: "plan",
    route: input.lane === "work" ? "web" : "direct",
    thinking: input.lane === "work",
    adaptiveUi: false,
    source: input.source,
    searchBudget: input.searchBudget,
    verifyPremise: false,
    latencyMs: input.latencyMs,
    deliverable: "answer",
    format: "markdown",
    pipeline: "v14.5",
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
    pipeline: "v14.5",
    lane: "direct",
    task,
    streamPolicy: "optimistic",
  });
  ctx.write({ type: "replace", text: reply, final: true });
  ctx.write({
    type: "done",
    finishReason: "stop",
    pipeline: "v14.5",
    skillIds: ["rocko-v14.5"],
    turns: 0,
  });
  ctx.log(`v14.5 instant ${task} reply`);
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

export async function runV14_5Pipeline(
  input: ChatTurnInput,
  ctx: PipelineContext,
): Promise<PipelineResult> {
  const startedAt = Date.now();
  const rawLatest = (input.messages[input.messages.length - 1]?.content ?? "").trim();
  const { text: latest, corrections: normalizedCorrections } = normalizeTerms(rawLatest);
  let corrections = normalizedCorrections;
  const prior = input.messages.slice(0, -1).map((message) => ({
    role: message.role,
    content: fixTypos(message.content),
  }));

  if (!mistralConfig()) {
    ctx.write({
      type: "error",
      message: "Mistral Small 4 is not configured for v14.5. Add MISTRAL_API_KEY.",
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

  const dateReply = input.attachments?.length ? null : answerDateQuestion(latest);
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

  const attachments = input.attachments ?? [];
  const fileAttachments = attachments.filter((attachment) => attachment.kind === "file");
  const attachedImages = attachments.filter((attachment) => attachment.kind === "image");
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
  let attachmentParts: unknown[] = [];
  let attachmentText = buildAttachmentBlock(fileAttachments);
  let skippedImages: string[] = [];
  if (imageAttachments.length > 0) {
    const visionPromise = liquidConfig()
      ? readImageAttachments({
          images: imageAttachments,
          question: latest,
          ctx,
        }).catch(() => null)
      : Promise.resolve(null);
    try {
      const media = await inlineCompressedImages(imageAttachments, ctx.signal, async (url) => {
        if (linkedUrls.has(url)) await assertPublicUrl(new URL(url));
      });
      attachmentParts = media.parts;
      skippedImages = media.skipped;
    } catch (error) {
      ctx.log(
        `v14.5 attachment images failed: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
    const notes = await visionPromise;
    if (notes) applyImageNotes(imageAttachments, notes);
    attachmentText = buildAttachmentBlock([...fileAttachments, ...imageAttachments]);
    if (!notes && skippedImages.length > 0) {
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
  const slideIntent = v14_5SlidesEnabled() && isSlideRequest(latest);

  let lane: Lane = workByDefault || slideIntent ? "work" : "direct";
  let depth: Depth = heuristicDepth(latest);
  let source: "d1" | "fallback" = "fallback";
  let decisionLatencyMs = 0;
  let decisionCalls = 0;

  const decisions = createTurnDecisionClient({
    routeTimeoutMs: v14_5DecisionTimeoutMs(),
    briefTimeoutMs: v14_5BriefTimeoutMs(),
    completenessTimeoutMs: v14_5DecisionTimeoutMs(),
    preflightTimeoutMs: v14_5PreflightTimeoutMs(),
    onUsage: (usage) => addUsage(ctx, usage, undefined, "decisions"),
  });

  // One batched decision covers routing, depth, tool needs and MCP selection.
  // It runs on ambiguous turns and whenever connected apps could change the
  // answer, then falls back to the heuristics if the service is unavailable.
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
  let preflight: TurnPreflight | null = null;
  const preflightEligible =
    v14_5PreflightEnabled() &&
    v14_5DecisionsEnabled() &&
    !slideIntent &&
    !isChatOnly(latest) &&
    !isLowSignal(latest) &&
    (ambiguous || (connectorMcpServers.length > 0 && words >= 3));
  if (preflightEligible) {
    decisionCalls += 1;
    preflight = await decisions.preflight({
      message: latest,
      prior,
      today: todayUserDate(),
      newChat: prior.length === 0,
      servers: userMcpServers
        .filter((server) => server.enabled)
        .map((server) => ({ id: server.id, name: server.name, url: server.url })),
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
      const appToolsAvailable =
        connectorMcpServers.length > 0 || userMcpServers.length > 0;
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
        `v14.5 preflight useful=${preflight.useful} mode=${preflight.mode} depth=${preflight.depth} search=${preflight.needsSearch ?? "-"} sandbox=${preflight.needsSandbox ?? "-"} apps=${preflight.needsApps ?? "-"} mcp=${preflight.mcpServerIds?.join(",") || "-"} (${preflight.latencyMs}ms)`,
      );
    } else {
      ctx.log("v14.5 preflight unavailable; using heuristics");
    }
  }
  if (!preflight && ambiguous && v14_5DecisionsEnabled()) {
    decisionCalls += 1;
    const route = await decisions.route({
      message: latest,
      prior,
      today: todayUserDate(),
      newChat: prior.length === 0,
      signal: ctx.signal,
    });
    if (ctx.signal.aborted) return { completed: false };
    if (route) {
      const lowValue =
        route.useful === false &&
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
      lane = route.mode === "agentic" ? "work" : "direct";
      depth = route.depth;
      source = "d1";
      decisionLatencyMs = route.latencyMs;
      ctx.log(
        `v14.5 route useful=${route.useful} mode=${route.mode} depth=${route.depth} (${route.latencyMs}ms)`,
      );
    } else if (
      classifyRequest(latest) === "agentic" ||
      continuationFollowUp
    ) {
      lane = "work";
    }
  }
  if (!preflight && connectorPrior && !workByDefault) {
    lane = "work";
  }
  if (continuationFollowUp || researchMode || slideIntent) {
    lane = "work";
  }

  const gateTools = v14_5ToolGatingEnabled();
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
    (!gateTools ||
      mcpIntent.wanted ||
      (preflight?.needsApps ?? connectorPrior));


  if (lane === "direct") {
    const system = buildDirectSystem({
      depth,
      today: todayUserDate(),
      corrections: corrections,
      hasAttachments: Boolean(attachmentText || attachmentParts.length),
      ...(input.connectors ? { connectors: input.connectors } : {}),
      ...(input.skills ? { skills: input.skills } : {}),
    });
    const messages: TurnMessage[] = [
      { role: "system", content: system },
      ...historyMessages(prior, v14_5HistoryChars()),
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
      searchBudget: 0,
    });

    const model = createMistralModelClient(v14_5Model());
    let text = "";
    let finishReason: string | null = null;
    let modelCalls = 0;
    for (let attempt = 1; attempt <= 2; attempt += 1) {
      modelCalls += 1;
      try {
        for await (const delta of model.stream({
          messages,
          maxTokens: v14_5DirectMaxTokens(),
          temperature: v14_5Temperature(),
          reasoningEffort: "none",
          signal: ctx.signal,
        })) {
          if (ctx.signal.aborted) return { completed: false };
          if (delta.usage) addUsage(ctx, delta.usage, v14_5Model(), "writer");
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
          ctx.log(`v14.5 direct stream interrupted after content: ${message}`);
          finishReason = "length";
          break;
        }
        if (attempt === 2) {
          ctx.log(`v14.5 direct writer failed: ${message}`);
          break;
        }
        ctx.log(`v14.5 direct round retry: ${message}`);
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
          maxTokens: v14_5DirectMaxTokens(),
          temperature: v14_5Temperature(),
          reasoningEffort: "none",
          signal: ctx.signal,
        })) {
          if (delta.usage) addUsage(ctx, delta.usage, v14_5Model(), "writer-continuation");
          if (delta.content) {
            text += delta.content;
            ctx.write({ type: "content", delta: delta.content });
          }
        }
      } catch (error) {
        ctx.log(
          `v14.5 direct continuation failed: ${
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
        rawLatest,
        prior,
        depth,
        corrections: corrections,
        attachmentText,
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

    ctx.metrics.skillIds = ["rocko-v14.5"];
    ctx.metrics.skillId = "rocko-v14.5";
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
                model: v14_5Model(),
              }),
            }
          : undefined,
      finishReason: finishReason ?? "stop",
      pipeline: "v14.5",
      skillIds: ["rocko-v14.5"],
      format: "markdown",
      turns: 0,
      durationMs: Date.now() - startedAt,
    });
    ctx.log(
      `v14.5 direct words=${words} ${stageUsageLabel(ctx.metrics)} duration=${Date.now() - startedAt}ms`,
    );
    return { completed: true };
  }

  let selectedMcp: typeof configuredMcp = [];
  if (needsConnectors) {
    selectedMcp.push(...connectorMcpServers);
  }
  if (preflight?.mcpServerIds) {
    const selectedIds = new Set(preflight.mcpServerIds);
    const seen = new Set(selectedMcp.map((server) => server.id));
    selectedMcp.push(
      ...userMcpServers.filter(
        (server) => selectedIds.has(server.id) && !seen.has(server.id),
      ),
    );
    ctx.log(
      `v14.5 mcp selected=${selectedMcp.map((server) => server.name).join(",") || "-"} reason=preflight`,
    );
  } else if (userMcpServers.length > 0 && mcpIntent.wanted) {
    const selection = await selectMcpServers({
      message: latest,
      servers: userMcpServers,
      explicit: mcpIntent.explicit,
      signal: ctx.signal,
      timeoutMs: v14_5McpSelectTimeoutMs(),
    });
    if (selection.called) decisionCalls += 1;
    const seen = new Set(selectedMcp.map((server) => server.id));
    selectedMcp = [
      ...selectedMcp,
      ...selection.servers.filter((server) => !seen.has(server.id)),
    ];
    ctx.log(
      `v14.5 mcp selected=${selectedMcp.map((server) => server.name).join(",") || "-"} reason=${selection.reason}`,
    );
  } else if (selectedMcp.length > 0) {
    ctx.log(
      `v14.5 mcp selected=${selectedMcp.map((server) => server.name).join(",")} reason=connected apps`,
    );
  }
  if (ctx.signal.aborted) return { completed: false };

  const tools = createDefaultToolRegistry({
    searchBudget: v14_5SearchBudget(),
    pageBudget: v14_5PageBudget(),
    toolBudget: v14_5ToolBudget(),
    plannedTools: false,
    location: input.country ?? null,
    sandboxKey: input.sandboxKey || input.clientKey,
    includeSearch: needsSearch,
    includeRead: needsRead,
    includeSandbox: needsSandbox,
    ...(selectedMcp.length > 0 ? { mcpServers: selectedMcp } : {}),
    attachmentTexts: fileAttachments
      .filter((attachment) => Boolean(attachment.text?.trim()))
      .map((attachment) => ({ name: attachment.name, text: attachment.text ?? "" })),
  });
  await tools.prepare?.({
    signal: ctx.signal,
    objective: latest,
    mcpWanted: selectedMcp.length > 0 || mcpIntent.wanted,
    hasConnectors: selectedMcp.length > 0,
    log: (line) => ctx.log(`v14_5 ${line}`),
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
    `v14.5 tools search=${hasSearch ? 1 : 0} read=${specs.some((spec) => spec.name === "read_page") ? 1 : 0} sandbox=${hasSandbox ? 1 : 0} mcp=${mcpTools.length} connectors=${needsConnectors ? 1 : 0}`,
  );

  finishPlan({
    ctx,
    lane: "work",
    depth,
    source,
    task: tasks.length > 1 ? `${tasks.length} steps` : latest.slice(0, 70),
    latencyMs: decisionLatencyMs,
    searchBudget: hasSearch ? v14_5SearchBudget() : 0,
  });

  const model = createMistralModelClient(v14_5Model());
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
    nextId: () => `v14_5_tool_${++nextToolId}`,
    sources: [],
    pages: [],
    seenQueries: new Set<string>(),
    seenPages: new Set<string>(),
    log: (line) => ctx.log(`v14_5 ${line}`),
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
        ctx.metrics.skillIds = ["rocko-v14.5"];
        ctx.metrics.skillId = "rocko-v14.5";
        ctx.metrics.firstContentAt ??= Date.now();
        ctx.metrics.finishedAt = Date.now();
        ctx.metrics.outputChars = slide.answer.length;
        ctx.metrics.decisionCalls = decisionCalls;
        ctx.metrics.finishReason = "stop";
        ctx.write({
          type: "done",
          finishReason: "stop",
          pipeline: "v14.5",
          skillIds: ["rocko-v14.5"],
          format: "markdown",
          turns: 0,
          durationMs: Date.now() - startedAt,
        });
        ctx.log(
          `v14.5 slides handled status=${slide.artifact?.status ?? "-"} duration=${
            Date.now() - startedAt
          }ms`,
        );
        return { completed: true };
      }
    } catch (error) {
      ctx.log(
        `v14.5 slides workflow failed: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }
  }

  const system = buildWorkSystem({
    today: todayUserDate(),
    tasks,
    corrections: corrections,
    hasSearch,
    hasSandbox,
    hasAttachments: Boolean(attachmentText || attachmentParts.length),
    ...(input.connectors ? { connectors: input.connectors } : {}),
    ...(input.skills ? { skills: input.skills } : {}),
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
    ...historyMessages(prior, v14_5HistoryChars()),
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
  let finishReason: string | null = null;
  let candidate = "";
  let candidateFinish: string | null = null;
  let candidateTurn: number | undefined;
  let finalMode: "commentary" | "content" | null = null;
  let streamedContent = "";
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
  const maxRounds = v14_5MaxRounds();

  const collectRound = async (options: {
    includeTools: boolean;
    mode: "commentary" | "content";
  }): Promise<CollectedRound> => {
    turns += 1;
    const turn = turns;
    activeTurn = turn;
    const store = new Map<number, ToolCallParts>();
    let text = "";
    let roundFinish: string | null = null;
    let sawContent = false;

    const run = async (): Promise<CollectedRound> => {
      for await (const delta of model.stream({
        messages,
        ...(options.includeTools && specsPayload.length > 0
          ? { tools: specsPayload, toolChoice: "auto" as const }
          : {}),
        maxTokens: v14_5AnswerMaxTokens(),
        temperature: v14_5Temperature(),
        reasoningEffort:
          options.mode === "content" ? "none" : v14_5ReasoningEffort(),
        signal: ctx.signal,
      })) {
        if (ctx.signal.aborted) throw new Error("aborted");
        if (delta.usage) addUsage(ctx, delta.usage, v14_5Model(), "executor");
        if (delta.finishReason) roundFinish = delta.finishReason;
        if (delta.reasoning && v14_5ShowReasoning()) {
          ctx.write({ type: "reasoning", delta: delta.reasoning, turn });
        }
        if (delta.content) {
          sawContent = true;
          text += delta.content;
          ctx.metrics.firstContentAt ??= Date.now();
          if (options.mode === "content") {
            streamedContent += delta.content;
            ctx.write({ type: "content", delta: delta.content });
          } else {
            ctx.write({ type: "commentary_delta", delta: delta.content, turn });
          }
        }
        if (delta.toolCalls) mergeToolDeltas(store, delta.toolCalls);
      }
      const calls: TurnToolCall[] = [...store.entries()]
        .sort(([left], [right]) => left - right)
        .flatMap(([index, call]) => {
          if (!call.name) return [];
          return [
            {
              id: call.id || `v14_5_${turn}_${index}_${Date.now()}`,
              name: call.name,
              arguments: call.arguments,
            },
          ];
        });
      return { text, finishReason: roundFinish, calls };
    };

    for (let attempt = 1; attempt <= 2; attempt += 1) {
      modelCalls += 1;
      try {
        return await run();
      } catch (error) {
        if (ctx.signal.aborted) throw error;
        if (sawContent) {
          ctx.log(
            `v14.5 round interrupted after content: ${
              error instanceof Error ? error.message : String(error)
            }`,
          );
          return { text, finishReason: "length", calls: [] };
        }
        if (attempt === 2) throw error;
        ctx.log(
          `v14.5 round retry: ${error instanceof Error ? error.message : String(error)}`,
        );
        await new Promise((resolve) => setTimeout(resolve, 120));
      }
    }
    return { text, finishReason: "error", calls: [] };
  };

  /**
   * Long tasks can produce many large tool results. Keep the recent few in
   * full and trim the older ones so the model stays inside its context window
   * without losing the current working state.
   */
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
  ): Promise<{ okCount: number; failureCount: number }> => {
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
    for (let index = 0; index < round.calls.length; index += 1) {
      const call = round.calls[index];
      const outcome = outcomes[index];
      if (outcome?.ok) okCount += 1;
      if (outcome?.failure) failureCount += 1;
      if (outcome?.ok && call?.name.startsWith("mcp_")) {
        connectorEvidence = true;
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
    }
    compactToolMessages();
    return { okCount, failureCount };
  };

  try {
    while (turns < maxRounds) {
      const round = await collectRound({ includeTools: true, mode: "commentary" });
      if (round.finishReason) finishReason = round.finishReason;
      round.calls = normalizedCalls(round.calls, latest);

      if (round.calls.length > 0) {
        if (!round.text.trim()) {
          ctx.write({
            type: "commentary",
            text: toolCommentary(round.calls, specs),
            turn: activeTurn,
          });
        }
        ctx.write({
          type: "commentary_meta",
          turn: activeTurn,
          hasTools: true,
        });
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
        messages.push({ role: "assistant", content: round.text });
        messages.push({ role: "user", content: EVIDENCE_NUDGE });
        continue;
      }

      if (hasSandbox && sandboxWroteCode && !codeNudged && turns < maxRounds) {
        codeNudged = true;
        messages.push({ role: "assistant", content: round.text });
        messages.push({ role: "user", content: CODE_VERIFY_NUDGE });
        continue;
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
        messages.push({ role: "assistant", content: round.text });
        messages.push({
          role: "user",
          content:
            "That is analysis, a plan or a promise, not the finished answer. Do the remaining work now or write the complete final answer. Do not mention this instruction.",
        });
        continue;
      }

      candidate = round.text;
      candidateTurn = turns;
      candidateFinish = round.finishReason;
      finalMode = "commentary";
      break;
    }
  } catch (error) {
    if (ctx.signal.aborted) return { completed: false };
    degraded = true;
    ctx.log(
      `v14.5 loop degraded: ${error instanceof Error ? error.message : String(error)}`,
    );
  }

  if (!candidate.trim()) {
    if (turns >= maxRounds || loopGuard) {
      messages.push({
        role: "user",
        content: loopGuard ? LOOP_NUDGE : FINAL_NUDGE,
      });
    }
    try {
      const finalRound = await collectRound({ includeTools: false, mode: "content" });
      finishReason = finalRound.finishReason ?? finishReason;
      if (finalRound.text.trim()) {
        candidate = finalRound.text;
        candidateTurn = turns;
        candidateFinish = finalRound.finishReason;
        finalMode = "content";
      }
    } catch (error) {
      if (ctx.signal.aborted) return { completed: false };
      degraded = true;
      ctx.log(
        `v14.5 final round failed: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  if (!candidate.trim()) {
    degraded = true;
    ctx.log("v14.5 fallback writer: no final answer");
  }
  compactToolMessages();

  // Finish any answer the provider cut off at the token limit. Long code
  // walkthroughs and multi-part plans routinely hit this boundary.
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
          maxTokens: v14_5AnswerMaxTokens(),
          temperature: v14_5Temperature(),
          reasoningEffort: "none",
          signal: ctx.signal,
        })) {
          if (ctx.signal.aborted) return;
          if (delta.usage) addUsage(ctx, delta.usage, v14_5Model(), "executor-continuation");
          if (delta.finishReason) continuationFinish = delta.finishReason;
          if (delta.content) {
            continuation += delta.content;
            if (finalMode === "content") {
              streamedContent += delta.content;
              ctx.write({ type: "content", delta: delta.content });
            } else {
              ctx.write({
                type: "commentary_delta",
                delta: delta.content,
                ...(candidateTurn !== undefined ? { turn: candidateTurn } : {}),
              });
            }
          }
        }
      } catch (error) {
        ctx.log(
          `v14.5 continuation failed: ${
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

  await continueCandidate();
  if (ctx.signal.aborted) return { completed: false };

  const sources = dedupeSources(toolContext.sources);
  let answer = cleanAnswer(candidate);
  if (sources.length > 0) answer = normalizeCitationOrder(answer);
  if (sources.length === 0) answer = answer.replace(/\[\d+\]/g, "");
  answer = normalizeUserDates(answer);
  const corrected = applyCorrections(
    answer,
    corrections,
    `${rawLatest}\n${latest}`,
  );
  if (corrected.text) answer = corrected.text;

  if (!answer.trim() && !ctx.signal.aborted) {
    const fallbackText = await recoverWithLiquid({
      ctx,
      latest,
      rawLatest,
      prior,
      depth,
      corrections: corrections,
      attachmentText,
    });
    if (fallbackText) {
      answer = fallbackText;
      finalMode = "content";
      streamedContent = "";
    }
  }

  if (!answer.trim()) {
    ctx.write({
      type: "error",
      message: "The agent could not complete this turn. Please try again.",
    });
    return { completed: false };
  }

  if (finalMode === "commentary" && candidateTurn !== undefined) {
    ctx.write({
      type: "promote_commentary",
      text: answer,
      turn: candidateTurn,
    });
  } else if (finalMode === "content") {
    if (answer !== streamedContent.trim()) {
      ctx.write({ type: "replace", text: answer, final: true });
    }
  } else {
    ctx.write({ type: "replace", text: answer, final: true });
  }

  if (liveFacts && sources.length === 0 && !connectorEvidence) {
    ctx.write({
      type: "notice",
      text: "No live sources were available, so current specifics could not be verified.",
    });
  }

  ctx.metrics.skillIds = ["rocko-v14.5"];
  ctx.metrics.skillId = "rocko-v14.5";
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
              model: v14_5Model(),
            }),
          }
        : undefined,
    finishReason: finishReason ?? "stop",
    pipeline: "v14.5",
    skillIds: ["rocko-v14.5"],
    format: "markdown",
    turns,
    durationMs: Date.now() - startedAt,
  });

  ctx.log(
    [
      "v14_5",
      `lane=work`,
      `rounds=${turns}`,
      `tools=${toolCalls}`,
      `sources=${sources.length}`,
      `degraded=${degraded}`,
      stageUsageLabel(ctx.metrics),
      `duration=${Date.now() - startedAt}ms`,
    ].join(" "),
  );
  if (v14_5Debug()) {
    ctx.log(
      `v14.5 messages=${messages.length} answer=${answer.length}`,
    );
  }
  return { completed: true };
}

async function recoverWithLiquid(input: {
  ctx: PipelineContext;
  latest: string;
  rawLatest: string;
  prior: { role: "user" | "assistant"; content: string }[];
  depth: Depth;
  corrections: { from: string; to: string }[];
  attachmentText?: string;
}): Promise<string> {
  if (!liquidConfig() || input.ctx.signal.aborted) return "";
  input.ctx.log("v14.5 fallback writer");
  try {
    const completion = await completeChat({
      model: v14_5FallbackModel(),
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
      maxTokens: Math.min(v14_5AnswerMaxTokens(), 3_000),
      temperature: v14_5Temperature(),
      thinking: false,
      repetitionPenalty: 1.04,
      signal: input.ctx.signal,
    });
    if (completion.usage) addUsage(input.ctx, completion.usage, v14_5FallbackModel(), "fallback");
    return cleanAnswer(completion.content);
  } catch (error) {
    input.ctx.log(
      `v14.5 fallback failed: ${error instanceof Error ? error.message : String(error)}`,
    );
    return "";
  }
}
