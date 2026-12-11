import type { WebSearchSource } from "@shared/search";
import { looksLikeReasoning } from "@shared/reasoning";
import { fixTypos, normalizeTerms } from "@shared/typos";
import { formatUserDate, normalizeUserDates, todayUserDate } from "@shared/dates";
import { completeChat, liquidConfig, mistralConfig } from "../../liquid";
import { isSandboxConfigured } from "../../sandbox";
import { isWebSearchConfigured } from "../../web-search";
import { assertPublicUrl } from "../../agent-tools";
import { buildAttachmentBlock, extractRemoteImageUrls } from "../../chat-attachments";
import { addUsage } from "../v8_5/model";
import { isIntegrityAttack } from "../shared/guards";
import type {
  ChatAttachment,
  ChatTurnInput,
  PipelineContext,
  PipelineResult,
} from "../shared/types";
import { applyCorrections, cleanAnswer, mergeContinuation } from "../v11/engine/hygiene";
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
  TurnToolCall,
  ToolOutcome,
  ToolRunContext,
  ToolSpec,
  TurnPreflight,
} from "../v11/engine/types";
import { inlineCompressedImages } from "../v11/media";
import { applyImageNotes, readImageAttachments } from "../v8_5/vision";
import { assessUtilityLocally } from "../v8_5/gate";
import { wantsMcpTools } from "../v12/mcp-select";
import { detectRequiredComposioToolkits, mentionsComposioApp } from "../../composio";
import { HONESTY_ADDENDUM, repairInstruction } from "../v11/prompts";
import { estimateAnswerImpact } from "../v12/impact";
import { createTurnDecisionClient } from "../v11/engine/decisions";
import { runBrief, type V14Brief } from "./brief";
import {
  v14AnswerMaxTokens,
  v14BriefModel,
  v14BriefTimeoutMs,
  v14CriticEnabled,
  v14CriticTimeoutMs,
  v14DecisionTimeoutMs,
  v14Debug,
  v14DecisionsEnabled,
  v14DirectMaxTokens,
  v14FallbackModel,
  v14HistoryChars,
  v14MaxRounds,
  v14Model,
  v14PageBudget,
  v14PreflightTimeoutMs,
  v14PrefetchEnabled,
  v14PrefetchMax,
  v14ReasoningMode,
  v14SearchBudget,
  v14ShowReasoning,
  v14Temperature,
  v14ToolBudget,
  v14ToolGatingEnabled,
} from "./config";
import {
  buildDirectSystem,
  buildWorkSystem,
  CODE_VERIFY_NUDGE,
  CONTINUE_INSTRUCTION,
  EVIDENCE_NUDGE,
  FAILURE_NUDGE,
  FINAL_NUDGE,
  LOOP_NUDGE,
  PRE_FETCH_HEADER,
  PROMISE_NUDGE,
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

const PROMISE_OPENER =
  /^(?:i(?:['’]ll| will)|let me|now i(?:['’]ll| will)|next,? i(?:['’]ll| will)|i(?:['’]m| am) going to)\b/i;

const CODE_PATH =
  /\.(?:py|ipynb|js|jsx|ts|tsx|mjs|cjs|go|rs|java|kt|c|cc|cpp|h|hpp|rb|php|sh|bash|zsh|sql|html|css|scss|vue|svelte)$/i;
const RUN_CODE =
  /\b(?:python3?|node|npm|pnpm|yarn|bun|pytest|jest|vitest|go\s+(?:run|test)|cargo\s+(?:run|test)|java|javac|gcc|g\+\+|clang|make|cmake|tsc|deno|ruby|php|dotnet|mvn|gradle|bash|sh|zsh)\b|\.\/|:\.py\b|\.sh\b/i;

const TOOL_ALIASES: Record<string, string> = {
  search_web: "web_search",
  websearch: "web_search",
  google: "web_search",
  fetch_url: "read_page",
  read_url: "read_page",
  open_url: "read_page",
  run_command: "sandbox_exec",
  execute_command: "sandbox_exec",
  shell: "sandbox_exec",
  write_file: "sandbox_write_file",
  read_file: "sandbox_read_file",
  list_files: "sandbox_list_files",
  calculate: "calculator",
};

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
    const slice = clipHistoryMessage(content, Math.min(remaining, 2_400));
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

function evidenceBlock(sources: SourceRef[]): string {
  return sources
    .slice(0, 8)
    .map(
      (source, index) =>
        `[${index + 1}] ${source.title || source.url}\n${source.url}\n${(
          source.excerpt ?? ""
        ).slice(0, 500)}`,
    )
    .join("\n\n");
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
  store: Map<number, { id?: string; name?: string; arguments: string; order: number }>,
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
  const text = String(raw ?? "").trim();
  if (!text) return { args: {}, error: null };
  const candidates = [text];
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start >= 0 && end > start) candidates.push(text.slice(start, end + 1));
  candidates.push(text.replace(/,\s*([}\]])/g, "$1"));
  let lastError = "arguments must be a JSON object";
  for (const candidate of candidates) {
    try {
      const parsed: unknown = JSON.parse(candidate);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        return { args: parsed as Record<string, unknown>, error: null };
      }
    } catch (error) {
      lastError = error instanceof Error ? error.message : String(error);
    }
  }
  return { args: {}, error: lastError };
}

function canonicalToolName(name: string, specs: ToolSpec[]): string {
  const trimmed = name.trim();
  const exact = specs.find((spec) => spec.name === trimmed);
  if (exact) return exact.name;
  const lowered = trimmed.toLowerCase();
  const lower = specs.find((spec) => spec.name.toLowerCase() === lowered);
  if (lower) return lower.name;
  const alias = TOOL_ALIASES[lowered];
  if (alias && specs.some((spec) => spec.name === alias)) return alias;
  return trimmed;
}

function mergeCorrections(
  base: { from: string; to: string }[],
  extra: { from: string; to: string }[],
): { from: string; to: string }[] {
  const merged = [...base];
  const seen = new Set(base.map((entry) => entry.from.toLowerCase()));
  for (const correction of extra) {
    const key = correction.from.toLowerCase();
    if (!correction.from || !correction.to || seen.has(key)) continue;
    seen.add(key);
    merged.push(correction);
  }
  return merged;
}

function mergeTasks(primary: string[], extra: string[]): string[] {
  const merged: string[] = [];
  const seen = new Set<string>();
  for (const task of [...primary, ...extra]) {
    const clean = task.replace(/\s+/g, " ").trim();
    const key = clean.toLowerCase();
    if (clean.length < 3 || seen.has(key)) continue;
    seen.add(key);
    merged.push(clean);
    if (merged.length >= 8) break;
  }
  return merged;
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
    pipeline: "v14",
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
    pipeline: "v14",
    lane: "direct",
    task,
    streamPolicy: "optimistic",
  });
  ctx.write({ type: "replace", text: reply, final: true });
  ctx.write({
    type: "done",
    finishReason: "stop",
    pipeline: "v14",
    skillIds: ["rocko-v14"],
    turns: 0,
  });
  ctx.log(`v14 instant ${task} reply`);
}

function toolOpeningNote(calls: TurnToolCall[]): string {
  const names = calls.map((call) => call.name);
  if (names.some((name) => name === "calculator")) return "Let me work that out.";
  if (names.some((name) => name === "web_search")) return "I’ll check the latest sources.";
  if (names.some((name) => name === "read_page")) return "I’ll read the source.";
  if (names.some((name) => name.startsWith("sandbox_"))) {
    return "I’ll run that in the sandbox.";
  }
  if (names.some((name) => name.startsWith("mcp_"))) {
    return "I’ll check your connected app.";
  }
  return "I’ll take the next step.";
}

function providerFor(model: string): "liquid" | "mistral" {
  return model.startsWith("liquid/") ? "liquid" : "mistral";
}

function cleanModel(model: string): string {
  return model.replace(/^(?:mistral|liquid)\//, "").trim();
}

function roundReasoningEffort(
  mode: "auto" | "none" | "high",
  turn: number,
  complex: boolean,
): "none" | "high" {
  if (mode === "none") return "none";
  if (mode === "high") return "high";
  return turn === 1 && complex ? "high" : "none";
}

export async function runV14Pipeline(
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
      message: "Mistral Small 4 is not configured for v14. Add MISTRAL_API_KEY.",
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
  if (imageAttachments.length > 0) {
    ctx.write({ type: "phase", phase: "working", label: "Reading attachments" });
    const visionPromise = liquidConfig()
      ? readImageAttachments({ images: imageAttachments, question: latest, ctx }).catch(
          () => null,
        )
      : Promise.resolve(null);
    let skipped: string[] = [];
    try {
      const media = await inlineCompressedImages(imageAttachments, ctx.signal, async (url) => {
        if (linkedUrls.has(url)) await assertPublicUrl(new URL(url));
      });
      attachmentParts = media.parts;
      skipped = media.skipped;
    } catch (error) {
      ctx.log(
        `v14 attachment images failed: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
    const notes = await visionPromise;
    if (notes) applyImageNotes(imageAttachments, notes);
    attachmentText = buildAttachmentBlock([...fileAttachments, ...imageAttachments]);
    if (!notes && skipped.length > 0) {
      attachmentText = [
        attachmentText,
        `These images could not be read automatically: ${skipped.join(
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

  const continuationFollowUp =
    prior.length > 0 &&
    words <= 8 &&
    FOLLOW_UP_WORK.test(latest.trim()) &&
    lastAssistantLooksLikeWork(prior);
  const ambiguous =
    !workByDefault &&
    !isChatOnly(latest) &&
    (words >= 6 || continuationFollowUp) &&
    (heuristicDepth(latest) === "thorough" ||
      (latest.match(/\?/g)?.length ?? 0) >= 2 ||
      (explicitTasks.length === 0 && words >= 12) ||
      continuationFollowUp);

  const simpleMathWork =
    workByDefault &&
    MATH_HINT.test(latest) &&
    !requiresLiveFacts(latest) &&
    !RESEARCH_HINT.test(latest) &&
    !wantsCodeWork(latest) &&
    !mcpPrior &&
    fileAttachments.length === 0 &&
    explicitTasks.length < 2;
  let decisionCalls = 0;
  let preflight: TurnPreflight | null = null;
  let brief: V14Brief | null = null;
  const decisions = createTurnDecisionClient({
    routeTimeoutMs: v14DecisionTimeoutMs(),
    briefTimeoutMs: v14BriefTimeoutMs(),
    completenessTimeoutMs: v14CriticTimeoutMs(),
    preflightTimeoutMs: v14PreflightTimeoutMs(),
    onUsage: (usage) => addUsage(ctx, usage, undefined, "decisions"),
  });
  const decisionEligible =
    v14DecisionsEnabled() &&
    !simpleMathWork &&
    !isChatOnly(latest) &&
    !isLowSignal(latest) &&
    (workByDefault || ambiguous || configuredMcp.length > 0);
  if (decisionEligible) {
    ctx.write({ type: "phase", phase: "planning", label: "Planning the turn" });
    const startBrief = () =>
      runBrief({
        message: latest,
        today: todayUserDate(),
        model: v14BriefModel(),
        timeoutMs: v14BriefTimeoutMs(),
        signal: ctx.signal,
        onUsage: (usage) =>
          addUsage(ctx, usage, cleanModel(v14BriefModel()), "brief"),
      });
    const briefEligible =
      workByDefault ||
      continuationFollowUp ||
      researchMode ||
      mcpPrior;
    const briefPromise = briefEligible ? startBrief() : null;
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
      decisionCalls += 1;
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
      ctx.log(
        `v14 preflight lane=${preflight.mode} depth=${preflight.depth} search=${preflight.needsSearch} sandbox=${preflight.needsSandbox} apps=${preflight.needsApps} (${preflight.latencyMs}ms)`,
      );
    } else {
      ctx.log("v14 preflight unavailable; using heuristics");
    }
    const preflightNeedsWork =
      preflight !== null &&
      (preflight.mode === "agentic" ||
        preflight.needsSearch === true ||
        preflight.needsSandbox === true ||
        preflight.needsApps === true ||
        (preflight.mcpServerIds?.length ?? 0) > 0);
    brief = briefPromise
      ? await briefPromise
      : preflightNeedsWork
        ? await startBrief()
        : null;
    if (ctx.signal.aborted) return { completed: false };
    if (brief) {
      corrections = mergeCorrections(corrections, brief.corrections);
      ctx.log(
        `v14 brief tasks=${brief.tasks.length} queries=${brief.queries.length} note=${brief.planNote ? 1 : 0} (${brief.latencyMs}ms)`,
      );
    }
  }

  let lane: Lane = preflight
    ? preflight.mode === "agentic"
      ? "work"
      : "direct"
    : workByDefault
      ? "work"
      : "direct";
  let depth: Depth = preflight?.depth ?? heuristicDepth(latest);
  const source: "d1" | "fallback" = preflight ? "d1" : "fallback";
  const decisionLatencyMs = Math.max(
    preflight?.latencyMs ?? 0,
    brief?.latencyMs ?? 0,
  );
  if (
    preflight &&
    (preflight.needsSearch === true ||
      preflight.needsSandbox === true ||
      preflight.needsApps === true ||
      (preflight.mcpServerIds?.length ?? 0) > 0)
  ) {
    lane = "work";
  }
  const forcedWork =
    researchMode ||
    requiresLiveFacts(latest) ||
    wantsCodeWork(latest) ||
    URL_HINT.test(latest) ||
    ACTION_HINT.test(latest) ||
    mcpIntent.wanted;
  if (forcedWork || continuationFollowUp || researchMode) lane = "work";
  if (
    !preflight &&
    ambiguous &&
    (classifyRequest(latest) === "agentic" || continuationFollowUp)
  ) {
    lane = "work";
  }
  if (!preflight && connectorPrior && !workByDefault) lane = "work";

  const tasks = mergeTasks(brief?.tasks ?? [], explicitTasks);
  const gated = v14ToolGatingEnabled();
  const forcedSearch =
    researchMode ||
    requiresLiveFacts(latest) ||
    RESEARCH_HINT.test(latest) ||
    URL_HINT.test(latest);
  const needsSearch =
    !gated ||
    forcedSearch ||
    (preflight
      ? preflight.needsSearch === true
      : lane === "work" && !simpleMathWork);
  const needsRead = !gated || needsSearch || URL_HINT.test(latest);
  const needsSandbox =
    !gated ||
    preflight?.needsSandbox === true ||
    wantsSandboxWork(latest, fileAttachments.length);
  const needsConnectors =
    connectorMcpServers.length > 0 &&
    (!gated || mcpIntent.wanted || connectorPrior || preflight?.needsApps === true);
  const liveFacts = requiresLiveFacts(latest) || researchMode;
  const sandboxAvailable = isSandboxConfigured();
  const searchConfigured = isWebSearchConfigured();
  const plannedQueries = needsSearch ? (brief?.queries ?? []).slice(0, 3) : [];
  const planNote = brief?.planNote ?? "";

  if (lane === "direct") {
    const system = buildDirectSystem({
      depth,
      today: todayUserDate(),
      corrections,
      hasAttachments: Boolean(attachmentText || attachmentParts.length),
      ...(input.connectors ? { connectors: input.connectors } : {}),
      ...(input.skills ? { skills: input.skills } : {}),
    });
    const messages: TurnMessage[] = [
      { role: "system", content: system },
      ...historyMessages(prior, v14HistoryChars()),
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
    ctx.write({ type: "phase", phase: "working", label: "Writing the answer" });

    const model = createMistralModelClient(v14Model());
    let text = "";
    let finishReason: string | null = null;
    let modelCalls = 0;
    for (let attempt = 1; attempt <= 2; attempt += 1) {
      modelCalls += 1;
      try {
        for await (const delta of model.stream({
          messages,
          maxTokens: v14DirectMaxTokens(),
          temperature: v14Temperature(),
          reasoningEffort: "none",
          signal: ctx.signal,
        })) {
          if (ctx.signal.aborted) return { completed: false };
          if (delta.usage) addUsage(ctx, delta.usage, v14Model(), "writer");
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
          ctx.log(`v14 direct stream interrupted after content: ${message}`);
          finishReason = "length";
          break;
        }
        if (attempt === 2) {
          ctx.log(`v14 direct writer failed: ${message}`);
          break;
        }
        ctx.log(`v14 direct round retry: ${message}`);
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
          maxTokens: v14DirectMaxTokens(),
          temperature: v14Temperature(),
          reasoningEffort: "none",
          signal: ctx.signal,
        })) {
          if (delta.usage) addUsage(ctx, delta.usage, v14Model(), "writer-continuation");
          if (delta.content) {
            text += delta.content;
            ctx.write({ type: "content", delta: delta.content });
          }
        }
      } catch (error) {
        ctx.log(
          `v14 direct continuation failed: ${
            error instanceof Error ? error.message : String(error)
          }`,
        );
      }
    }

    let answer = normalizeUserDates(cleanAnswer(text)).replace(/\[\d+\]/g, "");
    if (!answer.trim()) {
      const fallbackText = await recoverWithFallback({
        ctx,
        latest,
        prior,
        depth,
        corrections,
        ...(attachmentText ? { attachmentText } : {}),
        ...(tasks.length > 0 ? { tasks } : {}),
      });
      if (fallbackText) {
        answer = fallbackText;
        ctx.write({ type: "replace", text: answer, final: true });
      }
    }
    const corrected = applyCorrections(answer, corrections, `${rawLatest}\n${latest}`);
    if (corrected.text) answer = corrected.text;
    answer = answer.replace(/\[\d+\]/g, "");
    if (!answer.trim()) {
      ctx.write({ type: "error", message: "Rocko couldn't reply right now. Please try again." });
      return { completed: false };
    }
    if (answer !== text.trim()) {
      ctx.write({ type: "replace", text: answer, final: true });
    }

    ctx.metrics.skillIds = ["rocko-v14"];
    ctx.metrics.skillId = "rocko-v14";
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
                model: v14Model(),
              }),
            }
          : undefined,
      finishReason: finishReason ?? "stop",
      pipeline: "v14",
      skillIds: ["rocko-v14"],
      format: "markdown",
      turns: 0,
      durationMs: Date.now() - startedAt,
    });
    ctx.log(
      `v14 direct words=${words} preflight=${preflight ? "on" : "off"} ${stageUsageLabel(
        ctx.metrics,
      )} duration=${Date.now() - startedAt}ms`,
    );
    return { completed: true };
  }

  finishPlan({
    ctx,
    lane: "work",
    depth,
    source,
    task: tasks.length > 1 ? `${tasks.length} steps` : latest.slice(0, 70),
    latencyMs: decisionLatencyMs,
    searchBudget: needsSearch && searchConfigured ? v14SearchBudget() : 0,
  });
  if (planNote) {
    ctx.write({ type: "commentary", text: planNote });
  }

  let selectedMcp: typeof configuredMcp = [];
  if (needsConnectors) {
    selectedMcp.push(...connectorMcpServers);
  }
  const preflightMcpIds = new Set(preflight?.mcpServerIds ?? []);
  if (preflightMcpIds.size > 0) {
    const seen = new Set(selectedMcp.map((server) => server.id));
    selectedMcp.push(
      ...userMcpServers.filter(
        (server) => preflightMcpIds.has(server.id) && !seen.has(server.id),
      ),
    );
  } else if (
    userMcpServers.length > 0 &&
    (mcpIntent.wanted || preflight?.needsApps === true)
  ) {
    const lowered = latest.toLowerCase();
    const named = userMcpServers.filter(
      (server) =>
        server.enabled &&
        (mcpIntent.explicit || lowered.includes(server.name.trim().toLowerCase())),
    );
    const seen = new Set(selectedMcp.map((server) => server.id));
    selectedMcp.push(
      ...(named.length > 0 ? named : userMcpServers.filter((server) => server.enabled)).filter(
        (server) => !seen.has(server.id),
      ),
    );
  }
  if (ctx.signal.aborted) return { completed: false };
  ctx.log(
    `v14 mcp selected=${selectedMcp.map((server) => server.name).join(",") || "-"}`,
  );

  const tools = createDefaultToolRegistry({
    searchBudget: v14SearchBudget(),
    pageBudget: v14PageBudget(),
    toolBudget: v14ToolBudget(),
    plannedTools: false,
    location: input.country ?? null,
    sandboxKey: input.sandboxKey || input.clientKey,
    includeSearch: needsSearch && searchConfigured,
    includeRead: needsRead,
    includeSandbox: needsSandbox && sandboxAvailable,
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
    log: (line) => ctx.log(`v14 ${line}`),
  });
  if (ctx.signal.aborted) return { completed: false };

  const specs = tools.specs();
  const hasSearch = specs.some((spec) => spec.name === "web_search");
  const hasSandbox = specs.some((spec) => spec.name.startsWith("sandbox_"));
  const mcpTools = specs.filter((spec) => spec.category === "mcp").map((spec) => spec.name);
  const knownToolNames = new Set(specs.map((spec) => spec.name));
  const mcpToolNames = new Set(mcpTools);
  ctx.log(
    `v14 tools search=${hasSearch ? 1 : 0} read=${
      specs.some((spec) => spec.name === "read_page") ? 1 : 0
    } sandbox=${hasSandbox ? 1 : 0} mcp=${mcpTools.length} connectors=${
      needsConnectors ? 1 : 0
    }`,
  );

  let nextToolId = 0;
  let activeTurn = 1;
  let toolCalls = 0;
  let searchCount = 0;
  let connectorEvidence = false;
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
    nextId: () => `v14_tool_${++nextToolId}`,
    sources: [],
    pages: [],
    seenQueries: new Set<string>(),
    seenPages: new Set<string>(),
    log: (line) => ctx.log(`v14 ${line}`),
  };

  let prefetched = "";
  if (
    v14PrefetchEnabled() &&
    hasSearch &&
    needsSearch &&
    plannedQueries.length > 0
  ) {
    ctx.write({ type: "phase", phase: "working", label: "Gathering evidence" });
    const queries = plannedQueries.slice(0, v14PrefetchMax());
    const outcomes = await Promise.all(
      queries.map(async (query) => {
        toolCalls += 1;
        return tools.execute("web_search", { query }, toolContext);
      }),
    );
    const successful = outcomes.filter((outcome) => outcome.ok);
    searchCount += successful.length;
    if (successful.length > 0) {
      prefetched = successful.map((outcome) => outcome.content).join("\n\n");
    }
    ctx.log(
      `v14 prefetch queries=${queries.length} sources=${toolContext.sources.length}`,
    );
  }
  if (ctx.signal.aborted) return { completed: false };
  ctx.write({
    type: "phase",
    phase: "working",
    label: tasks.length >= 2 || researchMode ? "Working through the steps" : "Working through it",
  });

  const slideIntent =
    /\b(?:google\s*slides?|slides?|presentations?|decks?|pptx|powerpoint)\b/i.test(latest);
  const slidePlaybook =
    slideIntent && (needsConnectors || mcpTools.some((name) => /magicslides|slides/i.test(name)));
  const composioRouter = mcpTools.some((name) =>
    /composio_(?:search_tools|multi_execute_tool|manage_connections)/i.test(name),
  );
  const system = buildWorkSystem({
    today: todayUserDate(),
    tasks,
    queries: prefetched ? [] : plannedQueries,
    corrections,
    hasSearch,
    hasSandbox,
    planned: Boolean(preflight || brief),
    openingNoteShown: Boolean(planNote),
    slidePlaybook,
    slidesUnavailable: slideIntent && !slidePlaybook,
    composioRouter,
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
    ...(prefetched ? { prefetched: true } : {}),
    ...(needsSandbox && !sandboxAvailable ? { sandboxUnavailable: true } : {}),
  });
  const messages: TurnMessage[] = [
    { role: "system", content: system },
    ...historyMessages(prior, v14HistoryChars()),
    {
      role: "user",
      content: userTurnContent({
        latest: prefetched ? `${latest}\n\n${PRE_FETCH_HEADER}\n\n${prefetched}` : latest,
        ...(attachmentText ? { attachmentText } : {}),
        ...(attachmentParts.length > 0 ? { attachmentParts } : {}),
      }),
    },
  ];

  const model = createMistralModelClient(v14Model());
  const specsPayload = toolPayload(specs);
  const maxRounds = v14MaxRounds();
  const complex = tasks.length >= 2 || researchMode || depth === "thorough";
  let turns = 0;
  let modelCalls = 0;
  let finishReason: string | null = null;
  let candidate = "";
  let candidateFinish: string | null = null;
  let candidateTurn: number | undefined;
  let finalMode: "commentary" | "content" | null = null;
  let streamedContent = "";
  let evidenceNudged = false;
  let emptyNudged = false;
  let failureNudged = false;
  let loopGuard = false;
  let codeNudged = false;
  let promiseNudged = false;
  let sandboxWroteCode = false;
  let previousRoundSignature = "";
  let repeatedRounds = 0;
  let failedRounds = 0;
  let degraded = false;
  let repaired = false;

  const collectRound = async (options: {
    includeTools: boolean;
    mode: "commentary" | "content";
  }): Promise<{ text: string; finishReason: string | null; calls: TurnToolCall[] }> => {
    turns += 1;
    const turn = turns;
    activeTurn = turn;
    const store = new Map<
      number,
      { id?: string; name?: string; arguments: string; order: number }
    >();
    let text = "";
    let roundFinish: string | null = null;
    let sawContent = false;

    const run = async () => {
      for await (const delta of model.stream({
        messages,
        ...(options.includeTools && specsPayload.length > 0
          ? { tools: specsPayload, toolChoice: "auto" as const }
          : {}),
        maxTokens: v14AnswerMaxTokens(),
        temperature: v14Temperature(),
        reasoningEffort: roundReasoningEffort(
          v14ReasoningMode(),
          turn,
          options.mode === "commentary" && complex,
        ),
        signal: ctx.signal,
      })) {
        if (ctx.signal.aborted) throw new Error("aborted");
        if (delta.usage) addUsage(ctx, delta.usage, v14Model(), "executor");
        if (delta.finishReason) roundFinish = delta.finishReason;
        if (delta.reasoning && v14ShowReasoning()) {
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
              id: call.id || `v14_${turn}_${index}_${Date.now()}`,
              name: canonicalToolName(call.name, specs),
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
            `v14 round interrupted after content: ${
              error instanceof Error ? error.message : String(error)
            }`,
          );
          return { text, finishReason: "length", calls: [] };
        }
        if (attempt === 2) throw error;
        ctx.log(
          `v14 round retry: ${error instanceof Error ? error.message : String(error)}`,
        );
        await new Promise((resolve) => setTimeout(resolve, 120));
      }
    }
    return { text, finishReason: "error", calls: [] };
  };

  const compactToolMessages = (): void => {
    const toolIndexes: number[] = [];
    messages.forEach((message, index) => {
      if (message.role === "tool" && typeof message.content === "string") {
        toolIndexes.push(index);
      }
    });
    if (toolIndexes.length === 0) return;
    const recent = new Set(toolIndexes.slice(-6));
    for (const index of toolIndexes) {
      const message = messages[index];
      if (typeof message.content !== "string") continue;
      const limit = recent.has(index) ? 5_000 : 1_200;
      if (message.content.length <= limit) continue;
      const head = Math.floor(limit * 0.72);
      const tail = Math.max(0, limit - head - 60);
      const tailText = tail > 0 ? `\n${message.content.slice(-tail)}` : "";
      messages[index] = {
        ...message,
        content: `${message.content.slice(0, head)}\n… [earlier step output trimmed; re-read the file if you need the full text]${tailText}`,
      };
    }
  };

  const executeToolCalls = async (round: {
    text: string;
    calls: TurnToolCall[];
  }): Promise<{ okCount: number; failureCount: number }> => {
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
        if (!knownToolNames.has(call.name)) {
          return {
            ok: false,
            failure: true,
            content: `Tool "${call.name}" is not available. Call one of: ${[...knownToolNames].join(
              ", ",
            )}.`,
            summary: "Unknown tool",
          };
        }
        const parsed = parseArguments(call.arguments);
        if (parsed.error !== null) {
          return {
            ok: false,
            failure: true,
            content: `Your "${call.name}" call had invalid JSON arguments (${parsed.error}). Re-emit it with valid JSON. If the arguments were too long or cut off, split the work into smaller calls.`,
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
      if (outcome?.ok && call && mcpToolNames.has(call.name)) connectorEvidence = true;
      if (call?.name === "sandbox_exec") {
        const command = parseArguments(call.arguments).args.command;
        if (typeof command === "string" && RUN_CODE.test(command)) sandboxWroteCode = false;
      }
      if (call?.name === "sandbox_write_file" && outcome?.ok) {
        const path = parseArguments(call.arguments).args.path;
        if (typeof path === "string" && CODE_PATH.test(path)) sandboxWroteCode = true;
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

      if (round.calls.length > 0) {
        if (!round.text.trim()) {
          ctx.write({
            type: "commentary",
            text: toolOpeningNote(round.calls),
            turn: activeTurn,
          });
        }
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
        ctx.write({
          type: "commentary_meta",
          turn: activeTurn,
          hasTools: true,
        });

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

      ctx.write({
        type: "commentary_meta",
        turn: activeTurn,
        hasTools: false,
      });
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
        messages.push({ role: "user", content: PROMISE_NUDGE });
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
      `v14 loop degraded: ${error instanceof Error ? error.message : String(error)}`,
    );
  }

  if (!candidate.trim()) {
    if (turns >= maxRounds || loopGuard) {
      messages.push({ role: "user", content: loopGuard ? LOOP_NUDGE : FINAL_NUDGE });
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
        `v14 final round failed: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  if (!candidate.trim()) {
    degraded = true;
    ctx.log("v14 fallback writer: no final answer");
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
          maxTokens: v14AnswerMaxTokens(),
          temperature: v14Temperature(),
          reasoningEffort: "none",
          signal: ctx.signal,
        })) {
          if (ctx.signal.aborted) return;
          if (delta.usage) addUsage(ctx, delta.usage, v14Model(), "executor-continuation");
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
          `v14 continuation failed: ${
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

  if (
    v14CriticEnabled() &&
    candidate.trim() &&
    !ctx.signal.aborted &&
    (tasks.length >= 2 || depth === "thorough")
  ) {
    decisionCalls += 1;
    ctx.write({ type: "phase", phase: "working", label: "Checking every part" });
    const criticTasks = tasks.length > 0 ? tasks : [latest.slice(0, 200)];
    const verdict = await decisions.completeness({
      message: latest,
      tasks: criticTasks,
      answer: cleanAnswer(candidate),
      signal: ctx.signal,
    });
    if (ctx.signal.aborted) return { completed: false };
    ctx.log(
      `v14 critic complete=${verdict ? verdict.complete : "unknown"} probability=${
        verdict?.probability ?? "-"
      }`,
    );
    if (verdict && !verdict.complete) {
      modelCalls += 1;
      try {
        const repairTasks = criticTasks;
        const completion = await model.complete({
          messages: [
            ...messages,
            { role: "assistant", content: candidate },
            {
              role: "user",
              content: repairInstruction(
                repairTasks.length > 0 ? repairTasks : criticTasks,
              ),
            },
          ],
          maxTokens: v14AnswerMaxTokens(),
          temperature: v14Temperature(),
          reasoningEffort: "none",
          signal: ctx.signal,
        });
        if (completion.usage) addUsage(ctx, completion.usage, v14Model(), "repair");
        const repairedText = cleanAnswer(completion.content);
        if (repairedText.trim() && repairedText.trim() !== candidate.trim()) {
          candidate = repairedText;
          candidateFinish = completion.finishReason;
          repaired = true;
        }
      } catch (error) {
        ctx.log(
          `v14 repair failed: ${
            error instanceof Error ? error.message : String(error)
          }`,
        );
      }
    }
  }

  if (
    liveFacts &&
    toolContext.sources.length === 0 &&
    !connectorEvidence &&
    candidate.trim() &&
    !ctx.signal.aborted
  ) {
    ctx.write({ type: "phase", phase: "working", label: "Checking sources" });
    modelCalls += 1;
    try {
      const completion = await model.complete({
        messages: [
          ...messages,
          { role: "assistant", content: candidate },
          {
            role: "user",
            content: `${HONESTY_ADDENDUM}

Rewrite the complete answer now. Keep stable background knowledge, remove any unverified current specifics, and state plainly which parts could not be verified. Return only the answer.`,
          },
        ],
        maxTokens: v14AnswerMaxTokens(),
        temperature: v14Temperature(),
        reasoningEffort: "none",
        signal: ctx.signal,
      });
      if (completion.usage) addUsage(ctx, completion.usage, v14Model(), "honesty");
      const honestText = cleanAnswer(completion.content);
      if (honestText.trim()) {
        candidate = honestText;
        candidateFinish = completion.finishReason;
        repaired = true;
      }
    } catch (error) {
      ctx.log(
        `v14 honesty rewrite failed: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }
  }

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
    const fallbackText = await recoverWithFallback({
      ctx,
      latest,
      prior,
      depth,
      corrections,
      ...(attachmentText ? { attachmentText } : {}),
      ...(tasks.length > 0 ? { tasks } : {}),
      ...(toolContext.sources.length > 0
        ? { evidence: evidenceBlock(toolContext.sources) }
        : {}),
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
    ctx.write({ type: "promote_commentary", text: answer, turn: candidateTurn });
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

  ctx.metrics.skillIds = ["rocko-v14"];
  ctx.metrics.skillId = "rocko-v14";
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
              model: v14Model(),
            }),
          }
        : undefined,
    finishReason: finishReason ?? "stop",
    pipeline: "v14",
    skillIds: ["rocko-v14"],
    format: "markdown",
    turns,
    durationMs: Date.now() - startedAt,
  });

  ctx.log(
    [
      "v14",
      "lane=work",
      `rounds=${turns}`,
      `tools=${toolCalls}`,
      `sources=${sources.length}`,
      `repaired=${repaired}`,
      `degraded=${degraded}`,
      stageUsageLabel(ctx.metrics),
      `duration=${Date.now() - startedAt}ms`,
    ].join(" "),
  );
  if (v14Debug()) {
    ctx.log(`v14 messages=${messages.length} answer=${answer.length} executor=${v14Model()}`);
  }
  return { completed: true };
}

async function recoverWithFallback(input: {
  ctx: PipelineContext;
  latest: string;
  prior: { role: "user" | "assistant"; content: string }[];
  depth: Depth;
  corrections: { from: string; to: string }[];
  attachmentText?: string;
  tasks?: string[];
  evidence?: string;
}): Promise<string> {
  const model = v14FallbackModel();
  if (model === v14Model() || input.ctx.signal.aborted) return "";
  if (providerFor(model) === "liquid" && !liquidConfig()) return "";
  input.ctx.log("v14 fallback writer");
  try {
    input.ctx.write({ type: "phase", phase: "working", label: "Finishing the answer" });
    const completion = await completeChat({
      model: cleanModel(model),
      provider: providerFor(model),
      messages: [
        {
          role: "system",
          content: [
            buildDirectSystem({
              depth: input.depth,
              today: todayUserDate(),
              corrections: input.corrections,
              hasAttachments: Boolean(input.attachmentText),
            }),
            input.tasks && input.tasks.length > 1
              ? `Cover every part:\n${input.tasks
                  .map((task, index) => `${index + 1}. ${task}`)
                  .join("\n")}`
              : "",
          ]
            .filter(Boolean)
            .join("\n\n"),
        },
        ...input.prior.slice(-6).map((message) => ({
          role: message.role,
          content: message.content.slice(0, 2_000),
        })),
        {
          role: "user",
          content: [
            input.latest,
            input.attachmentText ?? "",
            input.evidence ? `VERIFIED EVIDENCE (cite as [n]):\n\n${input.evidence}` : "",
          ]
            .filter(Boolean)
            .join("\n\n"),
        },
      ],
      maxTokens: Math.min(v14AnswerMaxTokens(), 3_000),
      temperature: v14Temperature(),
      thinking: false,
      repetitionPenalty: 1.04,
      signal: input.ctx.signal,
    });
    if (completion.usage) {
      addUsage(input.ctx, completion.usage, cleanModel(model), "fallback");
    }
    return cleanAnswer(completion.content);
  } catch (error) {
    input.ctx.log(
      `v14 fallback failed: ${error instanceof Error ? error.message : String(error)}`,
    );
    return "";
  }
}

