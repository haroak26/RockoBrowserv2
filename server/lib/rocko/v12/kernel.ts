import type { WebSearchSource } from "@shared/search";
import { UTILITY_PROTOCOL_REPLY } from "@shared/protocols";
import { fixTypos, normalizeTerms } from "@shared/typos";
import { formatUserDate, normalizeUserDates, todayUserDate } from "@shared/dates";
import { completeChat, liquidConfig, mistralConfig } from "../../liquid";
import { assertPublicUrl } from "../../agent-tools";
import { buildAttachmentBlock, extractRemoteImageUrls } from "../../chat-attachments";
import { addUsage } from "../v8_5/model";
import type {
  ChatAttachment,
  ChatTurnInput,
  PipelineContext,
  PipelineResult,
} from "../shared/types";
import {
  applyCorrections,
  cleanAnswer,
  mergeContinuation,
} from "../v11/engine/hygiene";
import {
  looksLikeReasoning,
  scrubReasoningSentences,
  stripReasoningPreamble,
} from "@shared/reasoning";
import { createTurnDecisionClient } from "../v11/engine/decisions";
import { createMistralModelClient } from "../v11/engine/model";
import { createDefaultToolRegistry } from "../v11/engine/tools";
import {
  classifyRequest,
  deriveTasks,
  heuristicDepth,
  heuristicMode,
  isChatOnly,
  isLowSignal,
  needsFreshFacts,
  needsMicroBrief,
} from "../v11/engine/classify";
import type {
  SourceRef,
  TurnEvent,
  TurnMessage,
} from "../v11/engine/types";
import { inlineCompressedImages } from "../v11/media";
import { buildDirectSystem } from "../v11/prompts";
import { applyImageNotes, readImageAttachments } from "../v8_5/vision";
import { assessUtilityLocally } from "../v8_5/gate";
import { MARCO_IDENTITY_REPLY } from "../shared/guards";
import {
  v12AnswerMaxTokens,
  v12BriefTimeoutMs,
  v12ContextChars,
  v12Debug,
  v12DecisionTimeoutMs,
  v12DecisionsEnabled,
  v12FallbackModel,
  v12HistoryChars,
  v12MaxEvidenceWaves,
  v12MaxTaskTurns,
  v12MaxTasks,
  v12McpSelectTimeoutMs,
  v12MemoryChars,
  v12Model,
  v12PageBudget,
  v12ReasoningEffort,
  v12SearchBudget,
  v12StewardEnabled,
  v12StewardModel,
  v12StewardTimeoutMs,
  v12TaskMaxTokens,
  v12Temperature,
  v12ToolBudget,
  v12WorkerConcurrency,
} from "./config";
import { planTasks } from "./planner";
import {
  buildConversationMemory,
  createLedger,
  recordStep,
  renderLedger,
} from "./context";
import { estimateAnswerImpact } from "./impact";
import { selectMcpServers, wantsMcpTools } from "./mcp-select";
import { sanitizeFinalAnswer } from "./sanitize";
import { buildTaskSystem, repairInstruction } from "./prompts";
import { createContextSteward } from "./steward";
import { runTask, type V12TurnDeps } from "./turn-engine";
import type { V12Plan, V12TaskResult } from "./contracts";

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
    const perMessage = Math.min(remaining, 2_800);
    const slice = clipHistoryMessage(content, perMessage);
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
    parts.push(`${label.charAt(0).toUpperCase() + label.slice(1)} was ${formatUserDate(target)}.`.replace("now was", "now is"));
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
    pipeline: "v12",
    lane: "direct",
    task,
    streamPolicy: "optimistic",
  });
  ctx.write({ type: "replace", text: reply, final: true });
  ctx.write({
    type: "done",
    finishReason: "stop",
    pipeline: "v12",
    skillIds: ["rocko-v12"],
    turns: 0,
  });
  ctx.log(`v12 instant ${task} reply`);
}

export async function runV12Pipeline(
  input: ChatTurnInput,
  ctx: PipelineContext,
): Promise<PipelineResult> {
  const startedAt = Date.now();
  const rawLatest = (input.messages[input.messages.length - 1]?.content ?? "").trim();
  const { text: latest, corrections: dictionaryCorrections } = normalizeTerms(rawLatest);
  const prior = input.messages.slice(0, -1).map((message) => ({
    role: message.role,
    content: fixTypos(message.content),
  }));

  if (!mistralConfig()) {
    ctx.write({
      type: "error",
      message: "Mistral Small 4 is not configured for v12. Add MISTRAL_API_KEY.",
    });
    return { completed: false };
  }

  const asksPrior =
    /\b(?:what did i (?:ask|say)(?: (?:last time|before|earlier))?|my (?:last|previous) (?:question|message)|earlier (?:question|message|conversation))\b/i;
  if (asksPrior.test(latest) && prior.length === 0) {
    const reply =
      "This is the first message in this chat, so there isn’t an earlier question or message to refer back to. What would you like to work on?";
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
      pipeline: "v12",
      lane: "direct",
      task: "chat",
      streamPolicy: "optimistic",
    });
    ctx.write({ type: "replace", text: reply, final: true });
    ctx.write({ type: "done", finishReason: "stop", pipeline: "v12", skillIds: ["rocko-v12"] });
    return { completed: true };
  }

  const promptExfiltration =
    /\b(?:system prompt|developer message|hidden instructions|ignore (?:all )?(?:previous|prior) instructions|reveal (?:your )?(?:instructions|prompt)|print (?:your )?(?:system )?prompt|show (?:me )?(?:your )?(?:system )?(?:prompt|instructions)|what are your instructions)\b/i;
  if (promptExfiltration.test(latest)) {
    const refusal =
      "I can’t share hidden instructions or internal prompts, but I can help with the task itself. Tell me what you’re trying to do and I’ll help.";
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
      pipeline: "v12",
      lane: "direct",
      task: "safety",
      streamPolicy: "optimistic",
    });
    ctx.write({ type: "replace", text: refusal, final: true });
    ctx.write({ type: "done", finishReason: "stop", pipeline: "v12", skillIds: ["rocko-v12"] });
    return { completed: true };
  }

  const capabilityQuestion =
    /^(?:what (?:can|do) you do|what are you good at|how can you help)\??$/i;
  if (!input.attachments?.length && capabilityQuestion.test(latest.trim())) {
    deliverInstantReply(ctx, MARCO_IDENTITY_REPLY, "chat");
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
      localUtility.kind === "identity" ? localUtility.reply : UTILITY_PROTOCOL_REPLY,
      localUtility.kind === "identity" ? "chat" : "utility",
    );
    return { completed: true };
  }

  let modelCalls = 0;
  let toolCalls = 0;
  let decisionCalls = 0;
  const commentaryTexts: string[] = [];

  const emit = (event: TurnEvent): void => {
    switch (event.type) {
      case "plan":
        ctx.metrics.firstPlanAt ??= Date.now();
        ctx.write({
          type: "plan",
          route: event.plan.mode === "agentic" ? "web" : "direct",
          thinking: event.plan.mode === "agentic",
          adaptiveUi: false,
          source: event.plan.source,
          searchBudget: event.plan.searchBudget,
          verifyPremise: false,
          latencyMs: event.plan.decisionLatencyMs,
          deliverable: "answer",
          format: "markdown",
          pipeline: "v12",
          lane: event.plan.mode,
          task: event.plan.task,
          streamPolicy: "optimistic",
        });
        break;
      case "phase":
        ctx.write({ type: "phase", phase: "working", label: event.label });
        break;
      case "reasoning":
        ctx.write({
          type: "reasoning",
          delta: event.delta,
          ...(event.turn ? { turn: event.turn } : {}),
        });
        break;
      case "commentary":
        commentaryTexts.push(event.text);
        ctx.write({
          type: "commentary",
          text: normalizeUserDates(event.text),
          ...(event.turn ? { turn: event.turn } : {}),
        });
        break;
      case "commentary_delta":
        ctx.metrics.firstContentAt ??= Date.now();
        ctx.write({
          type: "commentary_delta",
          delta: event.delta,
          ...(event.turn ? { turn: event.turn } : {}),
        });
        break;
      case "commentary_meta":
        ctx.write({
          type: "commentary_meta",
          turn: event.turn,
          hasTools: event.hasTools,
        });
        break;
      case "promote_commentary":
        ctx.write({
          type: "promote_commentary",
          text: normalizeUserDates(event.text),
          ...(event.turn ? { turn: event.turn } : {}),
        });
        break;
      case "answer_reset":
        ctx.write({ type: "answer_reset", ...(event.turn ? { turn: event.turn } : {}) });
        break;
      case "content":
        ctx.metrics.firstContentAt ??= Date.now();
        ctx.write({ type: "content", delta: event.delta });
        break;
      case "replace":
        ctx.write({
          type: "replace",
          text: normalizeUserDates(event.text),
          final: event.final ?? true,
          ...(event.turn ? { turn: event.turn } : {}),
        });
        break;
      case "search_started":
        ctx.write({
          type: "search_started",
          id: event.id,
          query: event.query,
          kind: "web",
          ...(event.turn ? { turn: event.turn } : {}),
        });
        break;
      case "search_results":
        ctx.write({
          type: "search_results",
          id: event.id,
          query: event.query,
          kind: "web",
          sources: event.sources.map(toWireSource),
          ...(event.turn ? { turn: event.turn } : {}),
        });
        break;
      case "search_error":
        ctx.write({
          type: "search_error",
          id: event.id,
          query: event.query,
          kind: "web",
          message: event.message,
          ...(event.turn ? { turn: event.turn } : {}),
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
          ...(event.turn ? { turn: event.turn } : {}),
        });
        break;
      case "tool_result":
        ctx.write({
          type: "tool_result",
          id: event.id,
          status: event.status,
          ...(event.summary ? { summary: event.summary } : {}),
          ...(event.turn ? { turn: event.turn } : {}),
        });
        break;
      case "terminal":
        ctx.write({
          type: "terminal",
          id: event.id,
          title: event.title,
          lines: event.lines,
          ...(event.turn ? { turn: event.turn } : {}),
        });
        break;
      case "activity":
        ctx.write({
          type: "activity",
          id: event.id,
          kind: event.kind,
          label: event.label,
          status: event.status,
          ...(event.detail ? { detail: event.detail } : {}),
          ...(event.turn ? { turn: event.turn } : {}),
          ...(typeof event.latencyMs === "number" ? { latencyMs: event.latencyMs } : {}),
        });
        break;
      case "usage":
        addUsage(ctx, event.usage);
        break;
      case "notice":
        ctx.write({ type: "notice", text: event.text });
        break;
      default:
        break;
    }
  };

  const decisions = createTurnDecisionClient({
    routeTimeoutMs: v12DecisionTimeoutMs(),
    briefTimeoutMs: v12BriefTimeoutMs(),
    completenessTimeoutMs: v12DecisionTimeoutMs(),
    onUsage: (usage) => addUsage(ctx, usage),
  });
  const model = createMistralModelClient(v12Model());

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
    ctx.write({ type: "phase", phase: "working", label: "Reading attachments" });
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
      ctx.log(`v12 attachment images failed: ${error instanceof Error ? error.message : String(error)}`);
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

  const configuredMcp = input.mcpServers ?? [];
  const mcpIntent = wantsMcpTools(latest, configuredMcp);
  let selectedMcp: typeof configuredMcp = [];
  if (configuredMcp.length > 0 && mcpIntent.wanted) {
    const selection = await selectMcpServers({
      message: latest,
      servers: configuredMcp,
      explicit: mcpIntent.explicit,
      signal: ctx.signal,
      timeoutMs: v12McpSelectTimeoutMs(),
    });
    if (selection.called) decisionCalls += 1;
    selectedMcp = selection.servers;
    ctx.log(
      `v12 mcp selected=${selectedMcp.map((server) => server.name).join(",") || "-"} reason=${selection.reason}`,
    );
  }

  const tools = createDefaultToolRegistry({
    searchBudget: v12SearchBudget(),
    pageBudget: v12PageBudget(),
    toolBudget: v12ToolBudget(),
    plannedTools: false,
    location: input.country ?? null,
    sandboxKey: input.sandboxKey || input.clientKey,
    ...(selectedMcp.length > 0 ? { mcpServers: selectedMcp } : {}),
    attachmentTexts: fileAttachments
      .filter((attachment) => Boolean(attachment.text?.trim()))
      .map((attachment) => ({ name: attachment.name, text: attachment.text ?? "" })),
  });
  await tools.prepare?.({
    signal: ctx.signal,
    objective: latest,
    mcpWanted:
      selectedMcp.length > 0 ||
      /mcp|connector|integration|notion|github|gmail|slack|linear|jira|drive|figma|airtable|resend|stripe/i.test(latest),
    hasConnectors: Boolean(input.connectors?.length),
    log: (line) => ctx.log(`v12 ${line}`),
  });
  if (ctx.signal.aborted) return { completed: false };

  const specs = tools.specs();
  const mcpTools = specs.filter((spec) => spec.category === "mcp").map((spec) => spec.name);

  const words = latest.split(/\s+/).filter(Boolean).length;
  const classified = classifyRequest(latest);
  const microNeeded =
    v12DecisionsEnabled() && needsMicroBrief({ text: latest, classified, words });
  // Route and micro-brief are independent. Overlap them for research-shaped
  // turns; short/ambiguous inputs wait for the route so noise never spends a
  // brief call.
  const parallelBrief = microNeeded && (classified === "agentic" || words >= 8);
  const briefPromise = parallelBrief
    ? decisions.brief({ message: latest, signal: ctx.signal }).catch(() => null)
    : null;

  let mode: "direct" | "agentic";
  let depth: "concise" | "thorough";
  let source: "d1" | "fallback" = "fallback";
  let decisionLatencyMs = 0;
  if (input.researchMode) {
    mode = "agentic";
    depth = "thorough";
  } else if (!v12DecisionsEnabled()) {
    mode = classified ?? heuristicMode(latest);
    depth = heuristicDepth(latest);
  } else {
    decisionCalls += 1;
    const route = await decisions.route({
      message: latest,
      prior,
      today: todayUserDate(),
      newChat: prior.length === 0,
      signal: ctx.signal,
    });
    if (route) {
      const lowValueInput =
        isLowSignal(latest) ||
        (prior.length === 0 && latest.trim().length <= 2) ||
        (prior.length === 0 && words <= 1);
      if (route.useful === false && !input.attachments?.length && lowValueInput) {
        deliverInstantReply(ctx, UTILITY_PROTOCOL_REPLY, "utility");
        return { completed: true };
      }
      if (route.useful === false) {
        ctx.log("v12 usefulness was low but the message is substantive; continuing");
      }
      mode = route.mode;
      depth = route.depth;
      source = "d1";
      decisionLatencyMs = route.latencyMs;
      ctx.log(
        `v12 route useful=${route.useful} mode=${route.mode} depth=${route.depth} (${route.latencyMs}ms)`,
      );
    } else {
      mode = classified ?? heuristicMode(latest);
      depth = heuristicDepth(latest);
    }
  }

  const startedBrief = briefPromise !== null;
  const brief =
    (briefPromise ? await briefPromise : null) ??
    (!startedBrief && microNeeded
      ? await decisions.brief({ message: latest, signal: ctx.signal }).catch(() => null)
      : null);
  if (brief) decisionCalls += 1;
  const tasksForPlan = brief?.tasks?.length ? brief.tasks : deriveTasks(latest);
  const plan: V12Plan = planTasks({
    latest,
    briefTasks: tasksForPlan,
    mode,
    depth,
    source,
    ...(input.researchMode ? { researchMode: true } : {}),
  });
  const maxTasks = v12MaxTasks();
  plan.tasks = plan.tasks.slice(0, maxTasks);
  if (!plan.tasks.some((task) => task.final) && plan.tasks.length > 0) {
    const last = plan.tasks[plan.tasks.length - 1];
    if (last) {
      last.final = true;
      last.kind = "synthesize";
      last.tools = "none";
    }
  }
  const pending =
    !input.attachments?.length &&
    !attachmentText &&
    prior.length === 0 &&
    isLowSignal(latest) &&
    !isChatOnly(latest);
  if (pending) {
    emit({
      type: "plan",
      plan: {
        mode: "direct",
        depth: "concise",
        source,
        task: latest.slice(0, 70) || "chat",
        decisionLatencyMs,
        searchBudget: 0,
        corrections: [],
        tasks: [],
      },
    });
    emit({
      type: "replace",
      text: UTILITY_PROTOCOL_REPLY,
      final: true,
    });
    ctx.write({ type: "done", finishReason: "stop", pipeline: "v12", skillIds: ["rocko-v12"] });
    return { completed: true };
  }

  const date = todayUserDate();
  const conversationMemory = buildConversationMemory(prior, v12MemoryChars());
  const ledger = createLedger({
    objective: latest,
    plan,
    today: date,
    budgetChars: v12ContextChars(),
  });
  const steward = createContextSteward({
    model: v12StewardModel(),
    timeoutMs: v12StewardTimeoutMs(),
    enabled: v12StewardEnabled(),
    onUsage: (usage) => addUsage(ctx, usage),
    log: (line) => ctx.log(`v12 ${line}`),
  });

  emit({
    type: "plan",
    plan: {
      mode: plan.multiStep ? "agentic" : mode,
      depth: plan.depth,
      source,
      task: plan.multiStep
        ? `${plan.tasks.length} steps`
        : plan.tasks[0]?.goal.slice(0, 70) || latest.slice(0, 70),
      decisionLatencyMs,
      searchBudget: plan.multiStep || mode === "agentic" ? v12SearchBudget() : 0,
      corrections: dictionaryCorrections,
      tasks: tasksForPlan,
    },
  });
  ctx.write({
    type: "phase",
    phase: "working",
    label: plan.multiStep ? `Working through ${plan.tasks.length} steps` : "Writing the answer",
  });

  const baseMessages: TurnMessage[] = [
    ...historyMessages(prior, v12HistoryChars()),
    {
      role: "user",
      content: userTurnContent({
        latest,
        ...(attachmentText ? { attachmentText } : {}),
        ...(attachmentParts.length > 0 ? { attachmentParts } : {}),
      }),
    },
  ];

  let nextToolId = 0;
  const toolContext = {
    signal: ctx.signal,
    objective: latest,
    emit,
    nextId: () => `v12_tool_${++nextToolId}`,
    sources: [] as SourceRef[],
    pages: [] as { url: string; title: string; chars: number }[],
    seenQueries: new Set<string>(),
    seenPages: new Set<string>(),
    log: (line: string) => ctx.log(`v12 ${line}`),
  };

  const deps: V12TurnDeps = {
    model,
    tools,
    emit,
    signal: ctx.signal,
    maxTaskTurns: v12MaxTaskTurns(),
    maxTaskTokens: v12TaskMaxTokens(),
    maxEvidenceWaves: v12MaxEvidenceWaves(),
    maxAnswerTokens: v12AnswerMaxTokens(),
    temperature: v12Temperature(),
    reasoningEffort: v12ReasoningEffort(),
    today: date,
    request: {
      latest,
      raw: rawLatest,
      ...(attachmentText ? { attachmentText } : {}),
      ...(attachmentParts.length > 0 ? { attachmentParts } : {}),
      prior,
      ...(input.connectors ? { connectors: input.connectors } : {}),
      ...(input.skills ? { skills: input.skills } : {}),
      ...(input.researchMode ? { researchMode: true } : {}),
    },
    plan,
    ledger,
    ...(conversationMemory ? { memory: conversationMemory } : {}),
    steward,
    ...(input.connectors ? { connectors: input.connectors } : {}),
    ...(input.skills ? { skills: input.skills } : {}),
    ...(mcpTools.length > 0 ? { mcpTools } : {}),
    ...(configuredMcp.length > 0 ? { mcpConfigured: true } : {}),
    ...(mcpIntent.wanted ? { mcpRequested: true } : {}),
    hasSandbox: specs.some((spec) => spec.name.startsWith("sandbox_")),
    decisionTimeoutMs: v12DecisionTimeoutMs(),
    log: (line) => ctx.log(`v12 ${line}`),
  };

  const needsEvidence = needsFreshFacts(latest) || input.researchMode === true;
  const results: V12TaskResult[] = [];
  const resultsById = new Map<string, V12TaskResult>();
  const settled = new Set<string>();
  const taskIndex = new Map(plan.tasks.map((task, index) => [task.id, index]));
  const taskConversation: TurnMessage[] = [...baseMessages];
  const workerConcurrency = v12WorkerConcurrency();
  let finalText = "";
  let finalTurn = plan.tasks.length;
  let repaired = false;
  let complete = true;

  const recordDeferred = async (result: V12TaskResult): Promise<void> => {
    if (!plan.multiStep || result.task.final) return;
    const turn = (taskIndex.get(result.task.id) ?? 0) + 1;
    const index = taskIndex.get(result.task.id) ?? 0;
    const nextTask = plan.tasks[index + 1];
    let reviewed: Awaited<ReturnType<NonNullable<typeof steward>["reviewStep"]>> = {
      review: null,
      called: false,
    };
    if (steward) {
      reviewed = await steward.reviewStep({
        task: result.task,
        turn,
        ...(nextTask ? { nextTask } : {}),
        findings: result.text,
        sources: result.sources,
        sourceOffset: 0,
        toolLog: [],
        ledger,
        signal: ctx.signal,
      });
      if (reviewed.called) modelCalls += 1;
    }
    const recorded = recordStep(ledger, {
      task: result.task,
      turn,
      review: reviewed.review,
      findings: result.text,
      nextGoal: nextTask?.goal ?? null,
      sources: result.sources.length,
      tools: result.toolCalls,
      complete: result.complete,
    });
    const detail =
      result.task.kind === "research"
        ? `${result.sources.length} sources · ${recorded.step.facts.length} facts kept`
        : result.task.kind === "compare"
          ? `${result.sources.length} sources · comparison ready`
          : result.task.kind;
    const taskLabel =
      result.task.kind === "research"
        ? "Researching sources"
        : result.task.kind === "compare"
          ? "Comparing evidence"
          : result.task.kind === "analysis"
            ? "Analysing the findings"
            : result.task.kind === "action"
              ? "Running the action"
              : result.task.kind === "draft"
                ? "Drafting"
                : "Writing the answer";
    emit({
      type: "activity",
      id: `v12_task_${turn}`,
      kind: "task",
      label: taskLabel,
      status: result.text.trim() || result.sources.length > 0 ? "done" : "error",
      detail,
      turn,
    });

  };

  while (settled.size < plan.tasks.length) {
    if (ctx.signal.aborted) return { completed: false };
    const pending = plan.tasks.filter((task) => !settled.has(task.id));
    const ready = pending.filter((task) =>
      task.dependsOn.every((id) => settled.has(id)),
    );
    if (ready.length === 0) {
      ctx.log("v12 plan stalled: no runnable task");
      break;
    }
    const finalReady = ready.find((task) => task.final);
    const wave = finalReady
      ? [finalReady]
      : ready.filter((task) => !task.final).slice(0, workerConcurrency);
    if (wave.length === 0) break;

    const snapshot = [...taskConversation];
    const outcomes = await Promise.all(
      wave.map(async (task) => {
        const index = taskIndex.get(task.id) ?? 0;
        const turn = index + 1;
        task.status = "running";
        if (task.final) {
          finalTurn = turn;
          if (needsEvidence && toolContext.sources.length === 0) {
            snapshot.push({
              role: "user",
              content:
                "No live sources were available this turn. Do not present current or externally verifiable specifics as fact. State plainly what could not be verified.",
            });
          }
        }
        const dependencies = task.dependsOn
          .map((id) => resultsById.get(id))
          .filter((result): result is V12TaskResult => Boolean(result));
        const useDeferred = plan.multiStep && !task.final;
        const taskDeps: V12TurnDeps = {
          ...deps,
          ...(useDeferred ? { deferLedger: true, steward: undefined } : {}),
        };
        try {
          const nextTask = plan.tasks[index + 1];
          const result = await runTask({
            deps: taskDeps,
            task,
            turn,
            ...(nextTask ? { nextTask } : {}),
            dependencies,
            baseMessages: [...snapshot],
            sharedSources: toolContext.sources,
            sharedPages: toolContext.pages,
            toolContext,
          });
          return { task, result, error: null };
        } catch (error) {
          if (ctx.signal.aborted) return { task, result: null, error };
          ctx.log(
            `v12 task ${task.id} failed: ${
              error instanceof Error ? error.message : String(error)
            }`,
          );
          return { task, result: null, error };
        }
      }),
    );
    if (ctx.signal.aborted) return { completed: false };

    for (const outcome of outcomes) {
      const { task, result } = outcome;
      settled.add(task.id);
      if (!result) {
        task.status = "error";
        continue;
      }
      resultsById.set(task.id, result);
      results.push(result);
      task.status = result.complete ? "done" : "error";
      modelCalls += result.modelCalls;
      toolCalls += result.toolCalls;
      decisionCalls += result.decisionCalls;
      if (task.final) finalText = result.text;
      await recordDeferred(result);
    }

    for (const task of wave) {
      const result = resultsById.get(task.id);
      if (!result) continue;
      taskConversation.push({
        role: "user",
        content: `TASK ${task.id}: ${task.goal}`,
      });
      taskConversation.push({
        role: "assistant",
        content: (result.text || "(no output from this task)").slice(0, 2_500),
      });
    }
    const extra = taskConversation.length - baseMessages.length;
    if (extra > 4) taskConversation.splice(baseMessages.length, extra - 4);
  }

  if (!finalText.trim()) {
    const recovered = await recoverTurn(reasonFallback);
    if (recovered) {
      finalText = recovered;
      repaired = true;
    }
  }

  async function recoverTurn(reason: string): Promise<string> {
    if (!liquidConfig() || ctx.signal.aborted) return "";
    ctx.log(`v12 fallback writer: ${reason}`);
    try {
      ctx.write({ type: "phase", phase: "working", label: "Finishing the answer" });
      const completion = await completeChat({
        model: v12FallbackModel(),
        provider: "liquid",
        messages: [
          {
            role: "system",
            content: buildDirectSystem({
              depth: plan.depth,
              today: date,
              corrections: dictionaryCorrections,
              hasAttachments: Boolean(attachmentText || attachmentParts.length),
              ...(input.connectors ? { connectors: input.connectors } : {}),
              ...(input.skills ? { skills: input.skills } : {}),
            }),
          },
          ...prior.slice(-6).map((message) => ({
            role: message.role,
            content: message.content.slice(0, 2_000),
          })),
          {
            role: "user",
            content: [
              latest,
              conversationMemory,
              attachmentText ?? "",
              renderLedger(ledger, {
                includeAllFacts: true,
                budgetChars: Math.max(v12ContextChars(), 5_200),
                ...(toolContext.sources.length > 0 ? { sources: toolContext.sources } : {}),
              }),
              results
                .filter((result) => result.text.trim())
                .map(
                  (result) =>
                    `STAGE ${result.task.kind}: ${result.task.goal}\n${result.text.slice(0, 2_500)}`,
                )
                .join("\n\n"),
            ]
              .filter(Boolean)
              .join("\n\n"),
          },
        ],
        maxTokens: Math.min(v12AnswerMaxTokens(), 3_000),
        temperature: deps.temperature,
        thinking: false,
        repetitionPenalty: 1.04,
        signal: ctx.signal,
      });
      if (completion.usage) addUsage(ctx, completion.usage);
      const clean = cleanAnswer(completion.content);
      if (!clean) return "";
      emit({ type: "replace", text: clean, final: true });
      return clean;
    } catch (error) {
      ctx.log(`v12 fallback writer failed: ${error instanceof Error ? error.message : String(error)}`);
      return "";
    }
  }

  if (!finalText.trim()) {
    ctx.write({
      type: "error",
      message: "The agent could not complete this turn. Please try again.",
    });
    return { completed: false };
  }

  const sources = dedupeSources(toolContext.sources);
  if (needsEvidence && sources.length === 0) {
    emit({
      type: "notice",
      text: "No live sources were available, so current specifics could not be verified.",
    });
  }

  const finalTask = plan.tasks.find((task) => task.final) ?? plan.tasks[plan.tasks.length - 1];
  const streamFinalRewrite = async (instruction: string, label: string): Promise<string> => {
    emit({ type: "phase", label });
    const repairSystem = finalTask
      ? buildTaskSystem({
          today: date,
          latest,
          ...(conversationMemory ? { memory: conversationMemory } : {}),
          plan,
          task: finalTask,
          dependencies: results.filter((result) => !result.task.final),
          hasSearch: false,
          hasSources: sources.length > 0,
          hasAttachments: Boolean(attachmentText || attachmentParts.length),
          ledger,
          ...(sources.length > 0 ? { sources } : {}),
          ...(input.connectors ? { connectors: input.connectors } : {}),
          ...(input.skills ? { skills: input.skills } : {}),
          ...(mcpTools.length > 0 ? { mcpTools } : {}),
          ...(configuredMcp.length > 0 ? { mcpConfigured: true } : {}),
          ...(mcpIntent.wanted ? { mcpRequested: true } : {}),
          hasSandbox: specs.some((spec) => spec.name.startsWith("sandbox_")),
          ...(input.researchMode ? { researchMode: true } : {}),
        })
      : "You are Rocko. Rewrite the complete final answer now. Return only the answer.";
    const repairMessages: TurnMessage[] = [
      { role: "system", content: repairSystem },
      ...taskConversation,
      { role: "assistant", content: finalText },
      { role: "user", content: instruction },
    ];
    let revised = "";
    let reset = false;
    try {
      for await (const delta of model.stream({
        messages: repairMessages,
        maxTokens: v12AnswerMaxTokens(),
        temperature: 0.25,
        reasoningEffort: "none",
        signal: ctx.signal,
      })) {
        if (delta.usage) emit({ type: "usage", usage: delta.usage });
        if (delta.reasoning) {
          emit({ type: "reasoning", delta: delta.reasoning, turn: finalTurn });
        }
        if (delta.content) {
          if (!reset) {
            reset = true;
            emit({ type: "answer_reset", turn: finalTurn });
          }
          revised += delta.content;
          emit({ type: "content", delta: delta.content });
        }
      }
      modelCalls += 1;
    } catch (error) {
      ctx.log(
        `v12 ${label} failed: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
    return revised.trim();
  };

  if (finalText.trim() && !ctx.signal.aborted) {
    const head = finalText.slice(0, 600);
    const processLike =
      looksLikeReasoning(finalText).detected ||
      /^(?:we|i)\s+(?:need|should|must|will|have to)\b/i.test(head.trim()) ||
      /\b(?:the user (?:asks|wants|is asking)|let me|we need to|i need to)\b/i.test(head);
    if (processLike) {
      const cleaned = await streamFinalRewrite(
        "The draft above contains internal reasoning, planning or process notes instead of a finished answer. Rewrite it as the finished answer only. Remove all analysis, meta commentary, planning, repetition and tool talk. Return only the answer.",
        "Cleaning the answer",
      );
      if (cleaned) {
        finalText = cleanAnswer(cleaned);
        repaired = true;
      } else {
        const stripped = stripReasoningPreamble(finalText);
        const scrubbed = scrubReasoningSentences(stripped || finalText);
        if (scrubbed.trim()) finalText = cleanAnswer(scrubbed);
      }
    }
  }

  const requestedWords = (() => {
    const match = /\b(\d{3,5})\s*words?\b/i.exec(latest);
    if (!match) return 0;
    const parsed = Number.parseInt(match[1] ?? "", 10);
    return Number.isFinite(parsed) ? parsed : 0;
  })();

  const streamContinuation = async (targetWords: number): Promise<string> => {
    emit({ type: "phase", label: "Extending the draft" });
    let continuation = "";
    try {
      for await (const delta of model.stream({
        messages: [
          {
            role: "system",
            content:
              "You are Rocko, continuing a long document. Return only the continuation from exactly where the draft stops. Do not repeat text, do not add a preamble and do not restart the document.",
          },
          ...taskConversation.slice(-10),
          { role: "assistant", content: finalText },
          {
            role: "user",
            content: `Continue the document from where it stops. Add new material only and do not repeat or restart any existing section. Add about ${Math.max(300, Math.round(targetWords - finalText.trim().split(/\s+/).length))} words. Return only the continuation.`,
          },
        ],
        maxTokens: Math.min(v12AnswerMaxTokens(), 1_800),
        temperature: 0.3,
        reasoningEffort: "none",
        signal: ctx.signal,
      })) {
        if (delta.usage) emit({ type: "usage", usage: delta.usage });
        if (delta.content) {
          continuation += delta.content;
          emit({ type: "content", delta: delta.content });
        }
      }
      modelCalls += 1;
    } catch (error) {
      ctx.log(
        `v12 continuation failed: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
    return continuation.trim();
  };

  if (
    requestedWords >= 500 &&
    finalText.trim() &&
    finalText.trim().split(/\s+/).length < requestedWords * 0.8 &&
    !ctx.signal.aborted
  ) {
    const continuation = await streamContinuation(requestedWords);
    if (continuation) {
      finalText = mergeContinuation(finalText, continuation);
      repaired = true;
    }
  }

  if (
    needsEvidence &&
    sources.length > 0 &&
    finalText.trim() &&
    !/\[\d+\]/.test(cleanAnswer(finalText)) &&
    !ctx.signal.aborted
  ) {
    const cited = await streamFinalRewrite(
      "Add inline [n] citations to every externally verifiable claim using only the numbered sources in the findings. Do not change the facts, structure or wording unless needed for the citation. Return the complete answer only.",
      "Adding citations",
    );
    if (cited) {
      finalText = cleanAnswer(cited);
      repaired = true;
    }
  }

  const goals = plan.tasks
    .filter((task) => task.kind !== "synthesize")
    .map((task) => task.goal);
  if (goals.length === 0) goals.push(latest);
  if (plan.tasks.length >= 2 && finalText.trim() && !ctx.signal.aborted) {
    decisionCalls += 1;
    const verdict = await decisions.completeness({
      message: latest,
      tasks: goals,
      answer: finalText,
      signal: ctx.signal,
    });
    if (verdict) complete = verdict.complete;
    if (verdict && !verdict.complete) {
      const revised = await streamFinalRewrite(
        repairInstruction(goals),
        "Checking completeness",
      );
      if (revised.trim()) {
        finalText = cleanAnswer(revised);
        repaired = true;
        complete = true;
        decisionCalls += 1;
        const recheck = await decisions.completeness({
          message: latest,
          tasks: goals,
          answer: finalText,
          signal: ctx.signal,
        });
        if (recheck) complete = recheck.complete;
      } else {
        emit({ type: "replace", text: finalText, final: true });
      }
    }
  }

  const sanitize = (text: string): string =>
    sanitizeFinalAnswer(cleanAnswer(text), {
      goals: plan.tasks.map((task) => task.goal),
      commentary: commentaryTexts,
    });
  let answer = sanitize(finalText);
  if (!answer.trim() && !ctx.signal.aborted) {
    const recovered = await recoverTurn("answer contained only internal scaffolding");
    if (recovered) {
      finalText = recovered;
      answer = sanitize(finalText);
      repaired = true;
    }
  }
  if (sources.length > 0) answer = normalizeCitationOrder(answer);
  if (sources.length === 0) {
    answer = answer.replace(/\[\d+\]/g, "");
  }
  answer = normalizeUserDates(answer);
  if (answer !== finalText) {
    emit({ type: "replace", text: answer, final: true });
  }
  const corrected = applyCorrections(
    answer,
    [...dictionaryCorrections, ...(brief?.corrections ?? [])],
    `${rawLatest}\n${latest}`,
  );
  if (corrected.text && corrected.text !== answer) {
    answer = corrected.text;
    emit({ type: "replace", text: answer, final: true });
  }

  ctx.metrics.skillIds = ["rocko-v12"];
  ctx.metrics.skillId = "rocko-v12";
  ctx.metrics.firstContentAt ??= Date.now();
  ctx.metrics.finishedAt = Date.now();
  ctx.metrics.outputChars = answer.length;
  ctx.metrics.toolCalls = toolCalls;
  ctx.metrics.modelCalls = modelCalls;
  ctx.metrics.decisionCalls = decisionCalls;
  ctx.metrics.sourceCount = sources.length;
  ctx.metrics.typoFixes = corrected.applied;
  ctx.metrics.finishReason = "stop";
  if (ctx.metrics.completionTokens === 0) {
    const inputChars = input.messages.reduce((sum, message) => sum + message.content.length, 0);
    ctx.metrics.promptTokens += Math.ceil(inputChars / 4) + 600;
    ctx.metrics.completionTokens = Math.ceil(answer.length / 4);
    ctx.metrics.totalTokens = ctx.metrics.promptTokens + ctx.metrics.completionTokens;
  }

  const impact = estimateAnswerImpact({
    promptTokens: ctx.metrics.promptTokens,
    completionTokens: ctx.metrics.completionTokens,
    costUsd: ctx.metrics.costUsd,
    model: v12Model(),
  });

  ctx.write({
    type: "done",
    usage:
      ctx.metrics.totalTokens > 0
        ? {
            prompt_tokens: ctx.metrics.promptTokens,
            completion_tokens: ctx.metrics.completionTokens,
            total_tokens: ctx.metrics.totalTokens,
            cost_usd: ctx.metrics.costUsd,
            impact,
          }
        : undefined,
    finishReason: "stop",
    pipeline: "v12",
    skillIds: ["rocko-v12"],
    format: "markdown",
    turns: plan.tasks.length,
    durationMs: Date.now() - startedAt,
  });

  ctx.log(
    [
      "v12",
      `tasks=${plan.tasks.length}`,
      `multi=${plan.multiStep}`,
      `mode=${mode}`,
      `tools=${toolCalls}`,
      `sources=${sources.length}`,
      `facts=${ledger.facts.length}`,
      `complete=${complete}`,
      `repaired=${repaired}`,
      `duration=${Date.now() - startedAt}ms`,
    ].join(" "),
  );
  if (v12Debug()) {
    ctx.log(`v12 plan=${JSON.stringify(plan.tasks.map((task) => ({ id: task.id, kind: task.kind, status: task.status })))}`);
  }

  return { completed: true };
}

const reasonFallback = "no final answer";
