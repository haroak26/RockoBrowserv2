import { memo, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { AnimatePresence } from "framer-motion";
import { useLocation, useSearch } from "wouter";
import { HugeiconsIcon } from "@hugeicons/react";
import { ArrowLeft01Icon, SidebarLeftIcon } from "@hugeicons/core-free-icons";
import { useUser } from "@/hooks/use-user";
import {
  AlertCircle,
  ArrowDown,
  ArrowUpRight,
  Ban,
  Check,
  ChevronDown,
  Copy,
  EyeOff,
  FileWarning,
  Fingerprint,
  HeartHandshake,
  Info,
  RotateCcw,
  Scale,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
} from "lucide-react";
import { Button, IconButton } from "@/components/button";
import { TextInput } from "@/components/text-input";
import { HeroHeading, ListRow } from "@/components/rocko";
import { cn } from "@/lib/utils";
import { detectSensitiveContent } from "@shared/privacy-protocol";
import {
  AnswerStartGate,
  looksLikeReasoning,
  stripReasoningPreamble,
} from "@shared/reasoning";
import { UTILITY_PROTOCOL_REPLY } from "@shared/protocols";
import { ChatComposer } from "./ChatComposer";
import {
  customSkillPrompts,
  fetchServerSkills,
  loadCustomSkills,
  mergeSkills,
  saveCustomSkills,
  saveServerSkills,
} from "./custom-skills";
import { AccountSidebar } from "./AccountSidebar";
import { ChatSidebar } from "./ChatSidebar";
import { ChatLandingOverview } from "@/components/account/ChatLandingOverview";
import { ProjectsPage } from "./ProjectsPage";
import { WorkspaceHome } from "./workspace/WorkspaceHome";
import { WorkspaceAppsPage } from "./workspace/WorkspaceAppsPage";
import { WorkspaceInvitePage } from "./workspace/WorkspaceInvitePage";
import { NewAppPage } from "./workspace/NewAppPage";
import { ConnectedAppPage } from "./workspace/ConnectedAppPage";
import { CodeLandingPage } from "./code/CodeLandingPage";
import { CodeWorkspacePage } from "./code/CodeWorkspacePage";
import { CreateProjectPage } from "./CreateProjectPage";
import { ProjectDetailPage } from "./ProjectDetailPage";
import { NewSkillPage } from "./NewSkillPage";
import { NewConnectorPage } from "./NewConnectorPage";
import { RoutinesPage } from "./RoutinesPage";
import { BrowserPage } from "./browser/BrowserPage";
import { RoutineDetailPage } from "./RoutineDetailPage";
import { loadProjects } from "./project-data";
import { readCachedRoutine } from "./routine-data";
import AccountPage from "@/pages/Account";
import { ProjectProvider } from "@/contexts/project-context";
import { looksLikeAdaptiveUi } from "./adaptive-ui-detect";
import { MarkdownText } from "./MarkdownText";
import { AnswerBody } from "./v75/AnswerBody";
import { ConnectorsPage } from "./ConnectorsPage";
import { CustomizePage } from "./CustomizePage";
import { McpConnectBlock } from "./McpConnectBlock";
import {
  customizationCssVars,
  DEFAULT_CUSTOMIZATION,
} from "./customize-data";
import {
  attachmentExtension,
  formatAttachmentSize,
  uploadChatAttachments,
} from "./chat-attachments";
import { localModelManager } from "@/lib/local-model/manager";
import { fixTypos } from "@shared/typos";
import type {
  PendingAction,
  PendingInput,
  RockoV16Event,
} from "@shared/rocko-v16/events";
import {
  ROCKBOT_DELTA_EVENTS,
  type PermissionDecision,
  type RockbotEvent,
} from "@shared/rockbot/events";
import {
  confirmV16Action,
  submitV16Input,
} from "./v16/useTurnStream";
import {
  reduceV16Events,
  type TurnV16View,
} from "./v16/turnMachine";
import { TurnView } from "./v16/TurnView";
import { settleV16Turn, storedV16Turn } from "./v16/storage";
import {
  answerRockbotInput,
  cancelRockbotRun,
  decideRockbotPermission,
  fetchRockbotRun,
  RockbotRequestError,
  streamRockbotReply,
} from "./rockbot/useTurnStream";
import {
  createRockbotView,
  reduceRockbotEvents,
  type RockbotHandoffView,
  type RockbotTurnView as RockbotTurnState,
} from "./rockbot/turnMachine";
import { RockbotTurnView } from "./rockbot/TurnView";
import { CodeHandoffOverlay } from "./rockbot/CodeHandoffOverlay";
import {
  legacyRockbotTurn,
  settleRockbotTurn,
  storedRockbotTurn,
} from "./rockbot/storage";
import { lazyWithRetry } from "@/lib/lazy-with-retry";
import {
  deleteServerChat,
  fetchServerChats,
  mergeChats,
  saveServerChat,
} from "./chat-sync";

const AdaptiveUi = lazyWithRetry(() =>
  import("./AdaptiveUi").then((module) => ({ default: module.AdaptiveUi })),
);
const CodeNewPage = lazyWithRetry(() =>
  import("./code/CodeNewPage").then((module) => ({ default: module.CodeNewPage })),
);
const AuthModal = lazyWithRetry(() =>
  import("./AuthModal").then((module) => ({ default: module.AuthModal })),
);
import {
  MarcoRequestError,
  generateChatTitle,
  requestAnswerRepair,
  requestAnswerUpdate,
  streamMarcoReply,
} from "./marco-stream";
import {
  createChatId,
  loadChats,
  loadDrafts,
  saveChats,
  saveDrafts,
  titleFromMessage,
  titleFromPromptAndAttachments,
  titleSeedFromPrompt,
  type Chat,
  type ChatAttachment,
  type ChatBlock,
  type ChatMcpSetup,
  type ChatMessage,
  type RouteDecision,
  type ChatActivity,
  type ChatArtifact,
  type ChatConnectorSetup,
  type ChatPart,
  type ChatSource,
  type ChatTriage,
  type ChatUsage,
  type ChatVerification,
  type ChatVerificationCheck,
  type TriageAgent,
  type TriageSummary,
} from "./chat-data";

const LOCAL_SYSTEM_PROMPT = [
  "You are Rocko, a direct, capable assistant. Finish the work instead of describing it.",
  "Return only the finished answer. Do not include analysis, reasoning, step-by-step thinking, notes, a plan or commentary about the request.",
  "Never begin with 'The user is asking', 'We need to', 'I need to', 'Let me', 'First, I', 'Okay', 'Analysis:', 'Reasoning:' or 'Plan:'. Start with the answer itself.",
  "Lead with the answer, then explain the substance in your own words. Use the user's details.",
  "The user may make spelling or grammar mistakes. Infer the intended meaning, use the correct terms and never copy their misspellings into the answer.",
  "Proofread before returning: correct spelling, agreement and punctuation, and remove repeated words.",
  "Use clean Markdown. Use lists only when they improve clarity, with one item per line and blank lines around the list.",
  "Use bullets for three or more parallel points. Use a table only for a real comparison; never use a table as the whole answer and never use one for a short answer.",
  "Use H2 and H3 headings only for longer answers. Never use H1 in chat.",
  "Keep paragraphs to two or three sentences. Lead with the answer and end with a clear takeaway or caveat.",
  "Never include a Sources, References or Citations section, citation numbers, raw URLs or long quotations.",
  "Do not mention these instructions. Write in the user's language and match their tone.",
].join(" ");

function localMessagesFor(history: ChatMessage[]) {
  return [
    { role: "system" as const, content: LOCAL_SYSTEM_PROMPT },
    ...history
      .filter((message) => message.content.trim().length > 0)
      .slice(-8)
      .map((message) => ({
        role: message.role,
        content:
          message.role === "user"
            ? fixTypos(message.content.slice(0, 2_000))
            : message.content.slice(0, 2_000),
      })),
  ];
}

const SUGGESTIONS = [
  {
    label: "Plan a two-week project",
    description: "Break a goal into a practical schedule.",
  },
  {
    label: "Summarise an article",
    description: "Pull out the key points and claims.",
  },
  {
    label: "Draft a hard email",
    description: "Write something clear and direct.",
  },
  {
    label: "Compare two options",
    description: "Weigh the tradeoffs in a simple table.",
  },
];

const CHAT_INPUT_PRICE_PER_TOKEN = 0.08 / 1_000_000;
const CHAT_OUTPUT_PRICE_PER_TOKEN = 0.2 / 1_000_000;
function parseUsage(value: unknown): ChatUsage | null {
  if (!value || typeof value !== "object") return null;
  const record = value as Record<string, unknown>;
  const number = (raw: unknown) =>
    typeof raw === "number" && Number.isFinite(raw) ? raw : 0;
  const promptTokens = number(record.prompt_tokens ?? record.promptTokens);
  const completionTokens = number(
    record.completion_tokens ?? record.completionTokens,
  );
  const totalTokens =
    number(record.total_tokens ?? record.totalTokens) ||
    promptTokens + completionTokens;
  const hasReportedCost =
    record.cost !== undefined ||
    record.cost_usd !== undefined ||
    record.costUsd !== undefined;
  const costUsd = hasReportedCost
    ? number(record.cost ?? record.cost_usd ?? record.costUsd)
    : promptTokens * CHAT_INPUT_PRICE_PER_TOKEN +
      completionTokens * CHAT_OUTPUT_PRICE_PER_TOKEN;
  const impact =
    record.impact && typeof record.impact === "object"
      ? (record.impact as Record<string, unknown>)
      : {};
  const energyWh = number(impact.energy_wh ?? impact.energyWh ?? record.energy_wh);
  const waterMl = number(impact.water_ml ?? impact.waterMl ?? record.water_ml);
  const comparisons = Array.isArray(impact.comparisons)
    ? impact.comparisons
        .filter((entry): entry is Record<string, unknown> => Boolean(entry) && typeof entry === "object")
        .map((entry) => ({
          id: String(entry.id ?? ""),
          label: String(entry.label ?? entry.id ?? ""),
          costUsd: number(entry.costUsd ?? entry.cost_usd),
          costMultiple: number(entry.costMultiple ?? entry.cost_multiple),
          energyWh: number(entry.energyWh ?? entry.energy_wh),
          energyMultiple: number(entry.energyMultiple ?? entry.energy_multiple),
        }))
        .filter((entry) => entry.label && entry.costMultiple > 0)
    : [];
  if (totalTokens <= 0 && costUsd <= 0 && energyWh <= 0) return null;
  return {
    promptTokens,
    completionTokens,
    totalTokens,
    costUsd,
    ...(energyWh > 0 ? { energyWh } : {}),
    ...(waterMl > 0 ? { waterMl } : {}),
    ...(typeof impact.model === "string" ? { model: impact.model } : {}),
    ...(typeof impact.note === "string" ? { impactNote: impact.note } : {}),
    ...(comparisons.length > 0 ? { comparisons } : {}),
  };
}

interface StreamingReply {
  chatId: string;
  messageId: string;
  parts: ChatPart[];
  phase?: string;
  notice?: string;
  usage?: ChatUsage;
  format?: "markdown" | "code" | "visual";
  verification?: ChatVerification;
  turns?: number;
  durationMs?: number;
  lastDeltaAt?: number;
  v16?: {
    turnId: string;
    events: RockoV16Event[];
    view: TurnV16View;
  };
  rockbot?: {
    turnId: string;
    events: RockbotEvent[];
    view: RockbotTurnState;
  };
}

const DISCLAIMER_TEXT = "Rocko can make mistakes. Check important info.";

function Disclaimer({ className }: { className?: string }) {
  return (
    <span
      className={cn(
        "text-[11.5px] leading-[1.4] text-[var(--rocko-faint)]",
        className,
      )}
    >
      {DISCLAIMER_TEXT}
    </span>
  );
}

interface RetryGateState {
  messageId: string;
  prompt: string;
  answer: string;
  status: "checking" | "blocked" | "final";
  reason: string | null;
  feedback: string;
  feedbackOpen: boolean;
}

const RETRY_CHECK_MIN_MS = 2000;

function waitFor(ms: number): Promise<void> {
  return new Promise((resolve) => {
    window.setTimeout(resolve, ms);
  });
}

async function requestRetryCheck(input: {
  prompt: string;
  answer: string;
  reason?: string;
}): Promise<{ retry: boolean; reason: string | null }> {
  try {
    const response = await fetch("/api/chat/retry-check", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "same-origin",
      cache: "no-store",
      body: JSON.stringify(input),
    });
    if (!response.ok) return { retry: true, reason: null };
    const body = (await response.json()) as {
      retry?: unknown;
      reason?: unknown;
    };
    return {
      retry: body.retry !== false,
      reason: typeof body.reason === "string" ? body.reason : null,
    };
  } catch {
    return { retry: true, reason: null };
  }
}

function RetryGatePanel({
  gate,
  onFeedbackChange,
  onDisagree,
  onSubmit,
  onClose,
}: {
  gate: RetryGateState;
  onFeedbackChange: (value: string) => void;
  onDisagree: () => void;
  onSubmit: () => void;
  onClose: () => void;
}) {
  if (gate.status === "checking") return null;

  return (
    <div className="ml-auto w-full max-w-[460px] text-right text-[12px] leading-[1.55] text-[var(--rocko-muted)]">
      <p>
        {gate.status === "final"
          ? "A retry wouldn't help."
          : "A retry may not help."}{" "}
        <span className="text-[var(--rocko-mid-soft)]">
          {gate.reason ??
            "The answer already addresses your request, so a retry would likely repeat it."}
        </span>
      </p>
      <div className="mt-1.5 flex items-center justify-end gap-3">
        {gate.status === "blocked" && !gate.feedbackOpen ? (
          <button
            type="button"
            onClick={onDisagree}
            className="text-[12px] font-medium text-[var(--rocko-ink-soft)] underline decoration-[var(--rocko-ghost)] underline-offset-2 transition-colors hover:decoration-[var(--rocko-fg)]"
          >
            Disagree
          </button>
        ) : null}
        <button
          type="button"
          onClick={onClose}
          className="text-[12px] text-[var(--rocko-muted)] transition-colors hover:text-[var(--rocko-fg)]"
        >
          {gate.status === "final" ? "Close" : "Cancel"}
        </button>
      </div>
      {gate.status === "blocked" && gate.feedbackOpen ? (
        <div className="mt-2 flex items-center gap-2 border-b border-[var(--rocko-line-strong)] pb-1.5">
          <TextInput
            value={gate.feedback}
            onChange={(event) => onFeedbackChange(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && gate.feedback.trim()) onSubmit();
            }}
            autoFocus
            size="sm"
            variant="ghost"
            aria-label="Explain why a retry is needed"
            placeholder="Tell Rocko what's missing or wrong."
            className="h-8 min-w-0 flex-1 px-0 text-[16px] md:text-[12.5px]"
          />
          <button
            type="button"
            onClick={onSubmit}
            disabled={!gate.feedback.trim()}
            className="shrink-0 text-[12px] font-medium text-[var(--rocko-ink-soft)] transition-opacity hover:opacity-70 disabled:pointer-events-none disabled:opacity-40"
          >
            Send
          </button>
        </div>
      ) : null}
    </div>
  );
}

function hostFromUrl(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}

function SourceFavicon({
  source,
  index,
  animate = false,
  compact = false,
}: {
  source: ChatSource;
  index: number;
  animate?: boolean;
  compact?: boolean;
}) {
  const [failed, setFailed] = useState(false);
  const host = hostFromUrl(source.url);
  const initial = (source.title || host).trim().charAt(0).toUpperCase() || "•";

  return (
    <span
      className={cn(
        "relative flex shrink-0 items-center justify-center overflow-hidden rounded-full bg-[var(--rocko-fill)] font-semibold text-[var(--rocko-mid-soft)] ring-2 ring-[var(--rocko-bg)]",
        compact ? "size-4 text-[8px]" : "size-5 text-[9px]",
        animate && "animate-favicon-pop",
      )}
      style={animate ? { animationDelay: `${index * 90}ms` } : undefined}
      title={host}
    >
      {failed ? (
        initial
      ) : (
        <img
          src={`https://www.google.com/s2/favicons?sz=64&domain=${encodeURIComponent(host)}`}
          alt=""
          width={20}
          height={20}
          className={cn("rounded-full object-cover", compact ? "size-4" : "size-5")}
          loading="lazy"
          referrerPolicy="no-referrer"
          onError={() => setFailed(true)}
        />
      )}
    </span>
  );
}

function SourceSkeleton() {
  return (
    <div className="mt-2 space-y-2" aria-hidden>
      {[0, 1].map((index) => (
        <div key={index} className="flex items-center gap-2.5">
          <span className="skeleton size-5 shrink-0 rounded-full" />
          <span className="min-w-0 flex-1 space-y-1.5">
            <span
              className="skeleton block h-2.5 rounded-full"
              style={{ width: `${72 - index * 14}%` }}
            />
            <span
              className="skeleton block h-2 rounded-full"
              style={{ width: `${34 - index * 6}%` }}
            />
          </span>
        </div>
      ))}
    </div>
  );
}

function isAgentPart(part: ChatPart): boolean {
  return (
    part.type === "reasoning" ||
    part.type === "plan" ||
    part.type === "search" ||
    part.type === "tool" ||
    part.type === "terminal" ||
    part.type === "triage" ||
    part.type === "activity"
  );
}

function routeDecisionFromParts(parts: ChatPart[]): RouteDecision | null {
  const part = parts.find(
    (entry): entry is Extract<ChatPart, { type: "decision" }> =>
      entry.type === "decision" && entry.decision.kind !== "research",
  );
  return (part?.decision as RouteDecision | undefined) ?? null;
}

function TraceRow({
  tone = "done",
  className,
  children,
}: {
  tone?: "running" | "done" | "error";
  className?: string;
  children?: ReactNode;
}) {
  return (
    <div
      className={cn(
        "marco-step-in min-w-0 max-w-full",
        tone === "error" && "text-[var(--rocko-danger-text)]",
        className,
      )}
    >
      {children}
    </div>
  );
}

function reasoningText(text: string): string {
  const match = /^\s*```(?:markdown|md|text)?\s*\n([\s\S]*?)\n```\s*$/i.exec(text);
  return match ? match[1] : text;
}

/**
 * Merge only adjacent parts of the same kind. Parts keep their arrival order
 * while a reply streams, so commentary never jumps back above a tool row just
 * because a later delta shares its turn number.
 */
function isComposioTraceTool(tool: TraceTool): boolean {
  return `${tool.name} ${tool.label}`.toLowerCase().includes("composio");
}

/**
 * Meta-tool calls inside one connected-app action arrive as separate rows:
 * search the catalog, load the schema, then execute. The execute step is the
 * most specific, so it owns the row label once it starts.
 */
function composioStepRank(tool: TraceTool): number {
  const name = tool.name.toLowerCase();
  if (/multi_execute|proxy_execute|remote_bash|remote_workbench/.test(name)) return 4;
  if (/get_tool_schemas/.test(name)) return 3;
  if (/manage_connections|wait_for_connections/.test(name)) return 2;
  if (/search_tools|search_skills|manage_skill|use_skill/.test(name)) return 1;
  return 0;
}

function sameComposioChain(left: TraceTool, right: TraceTool): boolean {
  if (left.chain || right.chain) {
    return Boolean(left.chain && right.chain && left.chain === right.chain);
  }
  if (left.turn !== undefined && right.turn !== undefined) return left.turn === right.turn;
  return true;
}

function mergeComposioChain(
  group: Extract<ChatPart, { type: "tool" }>[],
): Extract<ChatPart, { type: "tool" }> {
  const best = group.reduce((winner, part) =>
    composioStepRank(part.tool) >= composioStepRank(winner.tool) ? part : winner,
  );
  const running = group.some((part) => part.tool.status === "running");
  const status = running ? "running" : best.tool.status;
  const summary =
    best.tool.summary ??
    [...group].reverse().find((part) => part.tool.summary)?.tool.summary;
  const first = group[0] as Extract<ChatPart, { type: "tool" }>;
  return {
    type: "tool",
    tool: {
      id: first.tool.id,
      name: best.tool.name,
      label: best.tool.label,
      status,
      ...(best.tool.doneLabel ? { doneLabel: best.tool.doneLabel } : {}),
      ...(best.tool.chain ? { chain: best.tool.chain } : {}),
      ...(summary ? { summary } : {}),
      ...(best.tool.terminal ? { terminal: best.tool.terminal } : {}),
      ...(best.tool.kind ? { kind: best.tool.kind } : {}),
      ...(best.tool.turn !== undefined ? { turn: best.tool.turn } : {}),
    },
  };
}

function mergeComposioChains(parts: ChatPart[]): ChatPart[] {
  const merged: ChatPart[] = [];
  const chainIndex = new Map<string, number>();
  const chainGroups = new Map<string, Extract<ChatPart, { type: "tool" }>[]>();
  for (const part of parts) {
    if (part.type === "tool" && isComposioTraceTool(part.tool)) {
      const chain = part.tool.chain;
      if (chain && chainIndex.has(chain)) {
        const index = chainIndex.get(chain) as number;
        const group = chainGroups.get(chain) ?? [];
        group.push(part);
        chainGroups.set(chain, group);
        merged[index] = mergeComposioChain(group);
        continue;
      }
      if (!chain) {
        const last = merged[merged.length - 1];
        if (
          last?.type === "tool" &&
          isComposioTraceTool(last.tool) &&
          !last.tool.chain &&
          sameComposioChain(last.tool, part.tool)
        ) {
          merged[merged.length - 1] = mergeComposioChain([last, part]);
          continue;
        }
      }
      merged.push(part);
      if (chain) {
        chainIndex.set(chain, merged.length - 1);
        chainGroups.set(chain, [part]);
      }
      continue;
    }
    merged.push(part);
  }
  return merged;
}

function coalesceAdjacentParts(parts: ChatPart[]): ChatPart[] {
  const merged: ChatPart[] = [];
  for (const part of parts) {
    const last = merged[merged.length - 1];
    if (last?.type === part.type) {
      if (part.type === "reasoning" && last.type === "reasoning") {
        merged[merged.length - 1] = {
          type: "reasoning",
          text: `${last.text}\n\n${part.text}`,
          ...(last.turn !== undefined || part.turn !== undefined
            ? { turn: part.turn ?? last.turn }
            : {}),
        };
        continue;
      }
      if (part.type === "plan" && last.type === "plan") {
        merged[merged.length - 1] = { type: "plan", text: `${last.text}\n\n${part.text}` };
        continue;
      }
      if (part.type === "lead" && last.type === "lead") {
        merged[merged.length - 1] = { type: "lead", text: `${last.text}\n\n${part.text}` };
        continue;
      }
      if (part.type === "commentary" && last.type === "commentary") {
        merged[merged.length - 1] = {
          type: "commentary",
          text: `${last.text}\n\n${part.text}`,
          ...(last.turn !== undefined || part.turn !== undefined
            ? { turn: part.turn ?? last.turn }
            : {}),
          ...(last.process || part.process ? { process: true } : {}),
        };
        continue;
      }
    }
    merged.push(part);
  }
  return mergeComposioChains(merged);
}

function TerminalPanel({
  terminal,
}: {
  terminal: Extract<ChatPart, { type: "terminal" }>["terminal"];
}) {
  const scrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const element = scrollRef.current;
    if (element) element.scrollTop = element.scrollHeight;
  }, [terminal.lines]);

  return (
    <div className="overflow-hidden rounded-[10px] bg-[var(--rocko-fill)]">
      <div className="flex items-center justify-between gap-3 px-3 pt-2.5 pb-1">
        <span className="font-mono text-[9.5px] uppercase tracking-[0.09em] text-[var(--rocko-faint)]">
          {terminal.title}
        </span>
        <span className="flex items-center gap-1 text-[9.5px] uppercase tracking-[0.09em] text-[var(--rocko-faint)]">
          <span className="size-1 rounded-full bg-[var(--rocko-accent)]" aria-hidden />
          live
        </span>
      </div>
      <div
        ref={scrollRef}
        className="marco-reasoning-scroll max-h-[260px] overflow-y-auto px-3 pb-3 font-mono text-[11.5px] leading-[1.65]"
      >
        {terminal.lines.map((line, index) => (
          <div
            key={`${index}-${line.slice(0, 12)}`}
            className={cn(
              "whitespace-pre-wrap break-words [overflow-wrap:anywhere]",
              line.startsWith("✓")
                ? "text-[var(--rocko-success-text)]"
                : line.startsWith("✗")
                  ? "text-[var(--rocko-danger-text)]"
                  : line.startsWith("$")
                    ? "text-[var(--rocko-fg)]"
                    : line.startsWith("→")
                      ? "text-[var(--rocko-warning-text)]"
                      : "text-[var(--rocko-mid)]",
            )}
          >
            {line}
          </div>
        ))}
      </div>
    </div>
  );
}

type TraceTool = Extract<ChatPart, { type: "tool" }>["tool"];

/**
 * Composio's MCP meta-tools are implementation detail. The trace shows what
 * Rocko was doing in plain language instead of tool slugs or app APIs.
 */
function composioToolAction(tool: TraceTool, running: boolean): string | null {
  const haystack = `${tool.name} ${tool.label}`.toLowerCase();
  if (!haystack.includes("composio")) return null;
  if (!running && tool.doneLabel) return tool.doneLabel;
  if (tool.label && tool.label !== "your apps") return tool.label;
  const name = tool.name.toLowerCase();
  if (name.includes("search_tools") || name.includes("search_skills")) {
    return running ? "Checking your apps" : "Checked your apps";
  }
  if (name.includes("manage_connections")) {
    return running ? "Checking the connection" : "Checked the connection";
  }
  if (name.includes("wait_for_connections")) {
    return running ? "Waiting for sign-in" : "Sign-in complete";
  }
  if (name.includes("manage_skill") || name.includes("use_skill")) {
    return running ? "Using your saved skill" : "Used your saved skill";
  }
  if (name.includes("get_tool_schemas")) {
    return running ? "Checking your apps" : "Checked your apps";
  }
  if (
    name.includes("multi_execute") ||
    name.includes("proxy_execute") ||
    name.includes("remote_bash") ||
    name.includes("remote_workbench")
  ) {
    return running ? "Working in your apps" : "Updated your apps";
  }
  return running ? "Checking your apps" : "Checked your apps";
}

function TraceLabel({ label }: { label: string }) {
  const parts = label.split(/\s*·\s*/);
  if (parts.length < 2) return <>{label}</>;
  return (
    <>
      {parts.map((part, index) => (
        <span key={`${part}-${index}`}>
          {index > 0 ? (
            <span
              aria-hidden
              className="mx-1.5 inline-block h-[11px] w-px translate-y-[1px] bg-current opacity-25"
            />
          ) : null}
          {part}
        </span>
      ))}
    </>
  );
}

function TraceStep({
  part,
  collapseSources = false,
}: {
  part: ChatPart;
  collapseSources?: boolean;
}) {
  const [sourcesOpen, setSourcesOpen] = useState(false);

  if (part.type === "activity") {
    const { activity } = part;
    const running = activity.status === "running";
    const failed = activity.status === "error";
    return (
      <TraceRow tone={failed ? "error" : running ? "running" : "done"}>
        <p
          className={cn(
            "break-words text-[13px] leading-[1.5] [overflow-wrap:anywhere]",
            failed ? "text-[var(--rocko-danger-text)]" : "text-[var(--rocko-mid)]",
          )}
        >
          <TraceLabel label={activity.label} />
        </p>
      </TraceRow>
    );
  }

  if (part.type === "triage") {
    const agents = part.triage.agents;
    const rows: TriageAgent[] =
      agents.length > 0
        ? agents
        : [{ id: "task", label: "Task agent", status: "running", fields: [] }];

    return (
      <>
        {rows.map((agent) => {
          const running = agent.status === "running";

          return (
            <TraceRow
              key={agent.id}
              tone={running ? "running" : agent.status === "error" ? "error" : "done"}
              className="pb-2 last:pb-0"
            >
              <p className="break-words text-[13px] leading-[1.55] text-[var(--rocko-mid)] [overflow-wrap:anywhere]">
                <span className="font-medium text-[var(--rocko-ink-soft)]">{agent.label}:</span>{" "}
                {running ? (
                  <span className="text-[var(--rocko-faint)]">deciding…</span>
                ) : (
                  agent.headline
                )}
              </p>
            </TraceRow>
          );
        })}
      </>
    );
  }

  if (part.type === "decision") {
    const { decision } = part;
    if (decision.kind !== "research") return null;
    return (
      <TraceRow>
        <p className="break-words text-[13px] leading-[1.55] text-[var(--rocko-mid)] [overflow-wrap:anywhere]">
          <span className="font-medium text-[var(--rocko-ink-soft)]">Decision:</span>{" "}
          {decision.needed
            ? "search again for missing context."
            : "enough context, moving to the answer."}
        </p>
      </TraceRow>
    );
  }

  if (part.type === "commentary") {
    if (!part.text.trim()) return null;
    return (
      <TraceRow>
        <MarkdownText
          text={part.text}
          preserveLinkText
          className="break-words text-[13.5px] font-normal leading-[1.65] text-[var(--rocko-mid)] [overflow-wrap:anywhere] [&_p]:leading-[1.65] [&_p+p]:mt-2 [&_ul]:my-1 [&_ol]:my-1 [&_li]:my-0"
        />
      </TraceRow>
    );
  }

  if (part.type === "reasoning") {
    if (!part.text.trim()) return null;
    return (
      <TraceRow>
        <MarkdownText
          text={reasoningText(part.text)}
          preserveLinkText
          className="break-words text-[15px] font-normal leading-[1.7] text-[var(--rocko-mid)] [overflow-wrap:anywhere] [&_p]:leading-[1.7] [&_p+p]:mt-2 [&_ul]:my-1 [&_ol]:my-1 [&_li]:my-0 [&_pre]:my-2 [&_pre]:whitespace-pre-wrap [&_pre]:break-words"
        />
      </TraceRow>
    );
  }

  if (part.type === "terminal") {
    return (
      <TraceRow>
        <TerminalPanel terminal={part.terminal} />
      </TraceRow>
    );
  }

  if (part.type === "plan") {
    if (!part.text.trim()) return null;
    return (
      <TraceRow>
        <p className="mb-1 text-[10.5px] font-medium uppercase tracking-[0.08em] text-[var(--rocko-ghost)]">
          Plan
        </p>
        <MarkdownText
          text={reasoningText(part.text)}
          preserveLinkText
          className="break-words text-[15px] font-normal leading-[1.7] text-[var(--rocko-mid)] [overflow-wrap:anywhere] [&_p]:leading-[1.7] [&_p+p]:mt-2 [&_ul]:my-1 [&_ol]:my-1 [&_li]:my-0 [&_pre]:my-2 [&_pre]:whitespace-pre-wrap [&_pre]:break-words"
        />
      </TraceRow>
    );
  }

  if (part.type === "tool") {
    const { tool } = part;
    const running = tool.status === "running";
    const failed = tool.status === "error";
    const reading = tool.name === "fetch_url" || tool.name === "read_page";
    const searching = tool.name === "web_search";
    const calculating = tool.name === "calculator";
    const sandboxing = tool.name.startsWith("sandbox_");
    const displayLabel = reading
      ? hostFromUrl(tool.label) || "the page"
      : tool.label || tool.name;
    const target =
      searching && !displayLabel.startsWith("“")
        ? `“${displayLabel}”`
        : displayLabel;
    const sandboxAction =
      tool.name === "sandbox_exec"
        ? "Ran"
        : tool.name === "sandbox_write_file"
          ? "Wrote"
          : tool.name === "sandbox_read_file"
            ? "Read file"
            : tool.name === "sandbox_list_files"
              ? "Listed"
              : tool.name === "sandbox_download_file"
                ? "Link ready for"
                : "Used";
    const sandboxActiveAction =
      tool.name === "sandbox_exec"
        ? "Running"
        : tool.name === "sandbox_write_file"
          ? "Writing"
          : tool.name === "sandbox_read_file"
            ? "Reading file"
            : tool.name === "sandbox_list_files"
              ? "Listing"
              : tool.name === "sandbox_download_file"
                ? "Preparing link for"
                : "Using";
    const action = reading
      ? "Read"
      : searching
        ? "Searched for"
        : calculating
          ? "Calculated"
          : sandboxing
            ? sandboxAction
            : "Used";
    const activeAction = reading
      ? "Reading"
      : searching
        ? "Searching for"
        : calculating
          ? "Calculating"
          : sandboxing
            ? sandboxActiveAction
            : "Using";
    const composioAction = composioToolAction(tool, running || failed);
    const specificComposio = Boolean(composioAction && tool.label !== "your apps");
    const title = composioAction
      ? failed
        ? specificComposio
          ? `Could not finish: ${composioAction}`
          : "Could not finish that"
        : composioAction
      : running
        ? `${activeAction} ${target}`
        : failed
          ? `${activeAction} ${target} failed`
          : `${action} ${target}`;
    return (
      <TraceRow tone={failed ? "error" : running ? "running" : "done"}>
        <p
          className={cn(
            "break-words text-[13px] leading-[1.5] [overflow-wrap:anywhere]",
            failed ? "text-[var(--rocko-danger-text)]" : "text-[var(--rocko-mid)]",
          )}
        >
          {title}
        </p>
        {running && !tool.terminal ? <SourceSkeleton /> : null}
        {tool.terminal && tool.terminal.lines.length > 0 ? (
          <div className="mt-1.5">
            <TerminalPanel terminal={tool.terminal} />
          </div>
        ) : !running && !failed && tool.summary ? (
          <p className="line-clamp-2 mt-0.5 min-w-0 break-words text-[12px] leading-[1.5] text-[var(--rocko-muted)] [overflow-wrap:anywhere]">
            {tool.summary}
          </p>
        ) : null}
      </TraceRow>
    );
  }

  if (part.type === "search") {
    const { search } = part;
    const searching = search.status === "searching";
    const failed = search.status === "error";
    const query = search.query || (search.kind === "images" ? "images" : "the web");
    const title = searching
      ? `Searching for “${query}”`
      : failed
        ? `Search failed for “${query}”`
        : `Searched for “${query}”`;
    const sources = search.sources;

    return (
      <TraceRow tone={failed ? "error" : searching ? "running" : "done"}>
        <p
          className={cn(
            "break-words text-[13px] leading-[1.5] [overflow-wrap:anywhere]",
            failed ? "text-[var(--rocko-danger-text)]" : "text-[var(--rocko-mid)]",
          )}
        >
          {title}
        </p>
        {searching && <SourceSkeleton />}
        {failed && (
          <p className="mt-1 text-[12px] leading-[1.5] text-[var(--rocko-danger-text)]">
            {search.error || "Search failed."}
          </p>
        )}
        {!searching && !failed && search.sources.length === 0 && (
          <p className="mt-1 text-[12px] leading-[1.5] text-[var(--rocko-muted)]">
            No sources found.
          </p>
        )}
        {collapseSources && !searching && sources.length > 0 ? (
          <button
            type="button"
            onClick={() => setSourcesOpen((value) => !value)}
            aria-expanded={sourcesOpen}
            className="mt-1 flex items-center gap-1.5 rounded-[5px] px-1 py-0.5 text-[11.5px] text-[var(--rocko-muted)] transition-colors hover:bg-[color-mix(in_srgb,var(--rocko-fg)_4%,transparent)] hover:text-[var(--rocko-fg)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[color-mix(in_srgb,var(--rocko-fg)_10%,transparent)]"
          >
            <span className="flex shrink-0 items-center -space-x-1.5">
              {sources.slice(0, 3).map((source, index) => (
                <SourceFavicon key={source.url} source={source} index={index} compact />
              ))}
            </span>
            {sources.length} {sources.length === 1 ? "source" : "sources"}
          </button>
        ) : null}
        {sources.length > 0 && (!collapseSources || sourcesOpen) && (
          <div className="mt-2 space-y-1">
            {sources.map((source, index) => (
              <a
                key={source.url}
                href={source.url}
                target="_blank"
                rel="noreferrer"
                className="marco-source-in flex items-center gap-2 rounded-[6px] py-0.5 pr-1 text-[12px] text-[var(--rocko-mid)] transition-colors hover:bg-[var(--rocko-hover)] hover:text-[var(--rocko-fg)]"
                style={{ animationDelay: `${120 + Math.min(index, 8) * 90}ms` }}
              >
                <SourceFavicon source={source} index={index} compact />
                <span className="min-w-0 flex-1 truncate">
                  {source.title || hostFromUrl(source.url)}
                </span>
                <span className="shrink-0 text-[11px] text-[var(--rocko-faint)]">
                  {hostFromUrl(source.url)}
                </span>
              </a>
            ))}
          </div>
        )}
      </TraceRow>
    );
  }

  return null;
}

function verificationStatusText(verification: ChatVerification): string {
  if (verification.status === "pending") return "Checking...";
  if (verification.status === "verified") return "Verified";
  if (verification.status === "partial") return "Verified with caveats";
  if (verification.status === "unverified") return "Not verified";
  return "Verification failed";
}

function verificationTone(verification: ChatVerification): {
  icon: ReactNode;
  className: string;
  dot: string;
} {
  if (verification.status === "verified") {
    return {
      icon: <ShieldCheck className="size-3.5" strokeWidth={2} />,
      className: "text-[var(--rocko-success-text)]",
      dot: "bg-[var(--rocko-success)]",
    };
  }
  if (verification.status === "partial") {
    return {
      icon: <AlertCircle className="size-3.5" strokeWidth={2} />,
      className: "text-[var(--rocko-warning-text)]",
      dot: "bg-[var(--rocko-warning)]",
    };
  }
  if (verification.status === "failed") {
    return {
      icon: <ShieldAlert className="size-3.5" strokeWidth={2} />,
      className: "text-[var(--rocko-danger-text)]",
      dot: "bg-[var(--rocko-danger)]",
    };
  }
  if (verification.status === "unverified") {
    return {
      icon: <Info className="size-3.5" strokeWidth={2} />,
      className: "text-[var(--rocko-mid)]",
      dot: "bg-[var(--rocko-faint)]",
    };
  }
  return {
    icon: <Sparkles className="size-3.5 animate-pulse" strokeWidth={2} />,
    className: "text-[var(--rocko-muted)]",
    dot: "bg-[var(--rocko-ghost)]",
  };
}

function verificationCheckTone(status: ChatVerificationCheck["status"]): string {
  if (status === "pass") return "bg-[var(--rocko-success)]";
  if (status === "warn") return "bg-[var(--rocko-warning)]";
  if (status === "fail") return "bg-[var(--rocko-danger)]";
  return "bg-[var(--rocko-ghost)]";
}

function VerificationCard({
  verification,
  variant = "card",
  onFix,
  fixing = false,
}: {
  verification: ChatVerification;
  variant?: "banner" | "card";
  onFix?: () => void;
  fixing?: boolean;
}) {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (verification.status === "failed") setOpen(true);
  }, [verification.status]);
  const tone = verificationTone(verification);
  const text = verificationStatusText(verification);
  const expandable = verification.checks.length > 0;
  const guarded = verification.policy === "guarded";
  const banner =
    variant === "banner" ||
    verification.status === "failed" ||
    (guarded && verification.status === "pending") ||
    (guarded && verification.status === "partial");
  const containerClass = banner
    ? cn(
        "flex w-full items-start gap-2 rounded-[10px] border px-3 py-2 text-[12.5px] leading-[1.45]",
        verification.status === "failed"
          ? "border-[var(--rocko-danger-border)] bg-[var(--rocko-danger-tint)]"
          : verification.status === "verified"
            ? "border-[var(--rocko-success-border)] bg-[var(--rocko-success-tint)]"
            : "border-[var(--rocko-warning-border)] bg-[var(--rocko-warning-tint)]",
      )
    : "flex w-full items-start gap-2 rounded-[8px] px-1 py-1 text-[12px] leading-[1.45] text-[var(--rocko-muted)]";

  return (
    <div className={cn(containerClass, "marco-step-in")} aria-live="polite">
      <span className={cn("mt-[1px] shrink-0", tone.className)}>{tone.icon}</span>
      <div className="min-w-0 flex-1">
        <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
          <span className="min-w-0 flex-1 truncate font-medium text-[var(--rocko-ink-soft)]">
            {verification.label}
          </span>
          <span className={cn("shrink-0 font-medium", tone.className)}>{text}</span>
          {verification.latencyMs ? (
            <span className="shrink-0 text-[11px] text-[var(--rocko-faint)]">
              {formatLatency(verification.latencyMs)}
            </span>
          ) : null}
          {expandable ? (
            <button
              type="button"
              onClick={() => setOpen((value) => !value)}
              aria-expanded={open}
              className="ml-auto flex shrink-0 items-center gap-1 rounded-[5px] px-1 py-0.5 text-[11.5px] text-[var(--rocko-muted)] transition-colors hover:bg-[color-mix(in_srgb,var(--rocko-fg)_4%,transparent)] hover:text-[var(--rocko-fg)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[color-mix(in_srgb,var(--rocko-fg)_10%,transparent)]"
            >
              {verification.checks.length} checks
              <ChevronDown
                className={cn("size-3 transition-transform duration-200", open && "rotate-180")}
                strokeWidth={2}
              />
            </button>
          ) : null}
          {onFix && (verification.status === "failed" || verification.status === "partial") ? (
            <button
              type="button"
              onClick={onFix}
              disabled={fixing}
              className="shrink-0 rounded-[6px] border border-[var(--rocko-line-strong)] bg-[var(--rocko-surface)] px-2 py-0.5 text-[11.5px] font-medium text-[var(--rocko-ink-soft)] transition-colors hover:bg-[var(--rocko-hover-fill)] disabled:opacity-50"
            >
              {fixing ? "Fixing..." : "Fix answer"}
            </button>
          ) : null}
        </div>
        {verification.summary ? (
          <p
            className={cn(
              "mt-0.5 break-words [overflow-wrap:anywhere]",
              banner ? "text-[var(--rocko-mid)]" : "text-[var(--rocko-faint)]",
            )}
          >
            {verification.summary}
          </p>
        ) : null}
        {expandable && open ? (
          <ul className="mt-2 space-y-1.5 border-t border-[var(--rocko-line)] pt-2">
            {verification.checks.map((entry) => (
              <li key={entry.id} className="flex items-start gap-2 text-[11.5px] text-[var(--rocko-mid)]">
                <span
                  aria-hidden
                  className={cn("mt-[5px] size-1.5 shrink-0 rounded-full", verificationCheckTone(entry.status))}
                />
                <span className="min-w-0 flex-1">
                  <span className="font-medium text-[var(--rocko-ink-soft)]">{entry.label}</span>
                  {entry.detail ? (
                    <span className="text-[var(--rocko-muted)]"> · {entry.detail}</span>
                  ) : null}
                </span>
              </li>
            ))}
          </ul>
        ) : null}
      </div>
    </div>
  );
}

function traceStepTone(part: ChatPart): "running" | "done" | "error" {
  if (part.type === "activity") {
    if (part.activity.status === "running") return "running";
    if (part.activity.status === "error") return "error";
    return "done";
  }
  if (part.type === "tool") {
    if (part.tool.status === "running") return "running";
    if (part.tool.status === "error") return "error";
    return "done";
  }
  if (part.type === "search") {
    if (part.search.status === "searching") return "running";
    if (part.search.status === "error") return "error";
    return "done";
  }
  if (part.type === "triage") {
    if (part.triage.agents.some((agent) => agent.status === "running")) return "running";
    if (part.triage.agents.some((agent) => agent.status === "error")) return "error";
  }
  return "done";
}

function traceDotTone(tone: ReturnType<typeof traceStepTone>): string {
  if (tone === "running") return "bg-[var(--rocko-accent)]";
  if (tone === "error") return "bg-[var(--rocko-danger)]";
  return "bg-[var(--rocko-ghost)]";
}

/**
 * Cardless trace body: every step in one plain timeline. It is only rendered
 * when the surrounding trace group is expanded, so live reasoning does not
 * re-parse hidden markdown on every delta.
 */
function ThinkingTrace({
  parts,
  embedded = false,
}: {
  parts: ChatPart[];
  embedded?: boolean;
}) {
  const traceParts = useMemo(
    () =>
      coalesceAdjacentParts(parts).filter(
        (part) =>
          part.type !== "lead" &&
          (part.type !== "reasoning" || part.text.trim().length > 0) &&
          (part.type !== "plan" || part.text.trim().length > 0),
      ),
    [parts],
  );

  if (embedded && traceParts.length === 0) return null;

  return (
    <div className={embedded ? "" : "mb-4"}>
      {traceParts.map((part, index) => {
        const first = index === 0;
        const last = index === traceParts.length - 1;
        return (
          <div key={partKey(part, index)} className="flex min-w-0 gap-2.5">
            <div aria-hidden className="relative w-2.5 shrink-0">
              {!first ? (
                <span className="absolute left-1/2 top-0 h-2.5 w-px -translate-x-1/2 bg-[var(--rocko-line-strong)]" />
              ) : null}
              {!last ? (
                <span className="absolute bottom-0 left-1/2 top-2.5 w-px -translate-x-1/2 bg-[var(--rocko-line-strong)]" />
              ) : null}
              <span className="absolute left-1/2 top-2.5 h-px w-[11px] -translate-y-1/2 bg-[var(--rocko-line-strong)]" />
              <span
                className={cn(
                  "absolute left-1/2 top-[6px] size-2 -translate-x-1/2 rounded-full ring-2 ring-[var(--rocko-bg)]",
                  traceDotTone(traceStepTone(part)),
                )}
              />
            </div>
            <div className={cn("min-w-0 flex-1", !last && "pb-3")}>
              <TraceStep part={part} collapseSources />
            </div>
          </div>
        );
      })}
    </div>
  );
}

type MessageFlowSegment =
  | { kind: "trace"; parts: ChatPart[] }
  | { kind: "terminal"; part: Extract<ChatPart, { type: "terminal" }> }
  | { kind: "commentary"; text: string; process?: boolean }
  | { kind: "content"; text: string }
  | { kind: "blocked"; block: ChatBlock }
  | { kind: "other"; part: ChatPart };

function partTurn(part: ChatPart): number | undefined {
  if (part.type === "reasoning" || part.type === "commentary") return part.turn;
  if (part.type === "search") return part.search.turn;
  if (part.type === "tool") return part.tool.turn;
  if (part.type === "activity") return part.activity.turn;
  if (part.type === "terminal") return part.terminal.turn;
  return undefined;
}

function commentaryPreview(text: string): string {
  const clean = text.trim();
  if (clean.length <= 640) return clean;
  const firstSentences = clean.split(/(?<=[.!?])\s+/).slice(0, 4).join(" ");
  const clipped =
    firstSentences.length > 640 ? firstSentences.slice(0, 640) : firstSentences;
  return `${clipped.trim()}…`;
}

/**
 * Keeps the turn structure Claude-style: a thought/tool group, then the
 * assistant's visible commentary, then the next thought/tool group. The
 * final answer stays separate from commentary.
 */
function buildMessageFlow(inputParts: ChatPart[], live = false): MessageFlowSegment[] {
  const parts = coalesceAdjacentParts(inputParts);
  const flow: MessageFlowSegment[] = [];
  let trace: ChatPart[] = [];
  const flushTrace = () => {
    if (trace.length === 0) return;
    flow.push({ kind: "trace", parts: trace });
    trace = [];
  };

  for (const part of parts) {
    if (part.type === "lead") continue;
    if (part.type === "decision") {
      if (part.decision.kind === "research") trace.push(part);
      continue;
    }
    if (part.type === "commentary") {
      trace.push(part);
      continue;
    }
    if (part.type === "content") {
      flushTrace();
      const last = flow[flow.length - 1];
      if (last?.kind === "content") {
        flow[flow.length - 1] = {
          kind: "content",
          text: `${last.text}\n\n${part.text}`,
        };
      } else {
        flow.push({ kind: "content", text: part.text });
      }
      continue;
    }
    if (part.type === "blocked") {
      flushTrace();
      flow.push({ kind: "blocked", block: part.block });
      continue;
    }
    if (part.type === "terminal") {
      flushTrace();
      flow.push({ kind: "terminal", part });
      continue;
    }
    if (isAgentPart(part)) {
      const turn = partTurn(part);
      if (turn !== undefined) {
        const currentTurn = [...trace].reverse().map(partTurn).find((value) => value !== undefined);
        if (currentTurn !== undefined && currentTurn !== turn) flushTrace();
      }
      trace.push(part);
      continue;
    }
    flushTrace();
    flow.push({ kind: "other", part });
  }

  flushTrace();
  if (!live) {
    const contentWords = new Set(
      flow
        .filter((segment): segment is Extract<MessageFlowSegment, { kind: "content" }> =>
          segment.kind === "content",
        )
        .map((segment) => segment.text)
        .join(" ")
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, " ")
        .split(" ")
        .filter((word) => word.length > 2),
    );
    if (contentWords.size > 0) {
      return mergeComposioTraceSegments(
        flow.filter((segment) => {
          if (segment.kind !== "commentary") return true;
          const words = segment.text
            .toLowerCase()
            .replace(/[^a-z0-9]+/g, " ")
            .split(" ")
            .filter((word) => word.length > 2);
          if (words.length < 12) return true;
          const overlap = words.filter((word) => contentWords.has(word)).length / words.length;
          return overlap < 0.75;
        }),
      );
    }
  }
  return mergeComposioTraceSegments(flow);
}

function composioTraceChains(parts: ChatPart[]): Set<string> {
  const chains = new Set<string>();
  for (const part of parts) {
    if (part.type === "tool" && part.tool.chain) chains.add(part.tool.chain);
  }
  return chains;
}

function sharesComposioChain(left: ChatPart[], right: ChatPart[]): boolean {
  const chains = composioTraceChains(left);
  if (chains.size === 0) return false;
  for (const chain of composioTraceChains(right)) {
    if (chains.has(chain)) return true;
  }
  return false;
}

function isShortProcessNote(text: string): boolean {
  const clean = text.trim();
  return clean.length > 0 && clean.length <= 320 && !clean.includes("\n");
}

/**
 * A short progress note can land between two steps of the same connected-app
 * action. Keep the action as one trace group and drop the plumbing note so the
 * user does not see three separate "connected apps" blocks.
 */
function mergeComposioTraceSegments(flow: MessageFlowSegment[]): MessageFlowSegment[] {
  const merged: MessageFlowSegment[] = [];
  for (const segment of flow) {
    const note = merged[merged.length - 1];
    const previous = merged[merged.length - 2];
    if (
      segment.kind === "trace" &&
      note?.kind === "commentary" &&
      note.process &&
      isShortProcessNote(note.text) &&
      previous?.kind === "trace" &&
      sharesComposioChain(previous.parts, segment.parts)
    ) {
      merged[merged.length - 2] = {
        kind: "trace",
        parts: [...previous.parts, ...segment.parts],
      };
      merged.pop();
      continue;
    }
    merged.push(segment);
  }
  return merged;
}

function traceGroupTitle(parts: ChatPart[], live: boolean, durationMs?: number): string {
  const trace = coalesceAdjacentParts(parts).filter(
    (part) =>
      part.type !== "lead" &&
      (part.type !== "reasoning" || part.text.trim().length > 0) &&
      (part.type !== "plan" || part.text.trim().length > 0),
  );
  const taskLabel = trace.find(
    (part) =>
      part.type === "activity" &&
      part.activity.kind === "task" &&
      part.activity.label.trim().length > 0,
  );
  const last = [...trace].reverse().find((part) => part.type !== "decision");

  if (live) {
    if (last?.type === "search") {
      return last.search.status === "searching"
        ? `Searching for “${last.search.query || "the web"}”`
        : "Working through the results";
    }
    if (last?.type === "tool") {
      if (last.tool.status === "running") {
        const composio = composioToolAction(last.tool, true);
        if (composio) return composio;
        const reading = last.tool.name === "fetch_url" || last.tool.name === "read_page";
        return reading
          ? `Reading ${hostFromUrl(last.tool.label) || "the page"}`
          : `Using ${last.tool.label || last.tool.name}`;
      }
      const composio = composioToolAction(last.tool, false);
      if (composio) return composio;
      return last.tool.kind === "mcp"
        ? "Reviewing the tool output"
        : "Working through the results";
    }
    if (last?.type === "activity") return last.activity.label;
    if (last?.type === "triage") return "Deciding how to handle it";
    if (last?.type === "plan") return "Planning";
    return "Working on it";
  }

  if (taskLabel?.type === "activity") return taskLabel.activity.label;

  if (durationMs && durationMs > 0) {
    const seconds = Math.max(1, Math.round(durationMs / 1_000));
    const hasWork = trace.some(
      (part) => part.type === "search" || part.type === "tool" || part.type === "terminal",
    );
    return `${hasWork ? "Worked" : "Thought"} for ${seconds}s`;
  }

  const searches = trace.filter(
    (part): part is Extract<ChatPart, { type: "search" }> => part.type === "search",
  );
  const tools = trace.filter(
    (part): part is Extract<ChatPart, { type: "tool" }> => part.type === "tool",
  );
  if (searches.length > 0) {
    if (tools.length > 0) {
      return `Researched the web · ${searches.length + tools.length} steps`;
    }
    const query = searches[searches.length - 1]?.search.query;
    if (searches.length === 1 && query) return `Searched for “${query}”`;
    return `Searched the web · ${searches.length} searches`;
  }
  if (tools.length > 0) {
    const composioTitles = tools
      .map((entry) => composioToolAction(entry.tool, false))
      .filter((title): title is string => Boolean(title));
    if (composioTitles.length === tools.length) {
      return tools.length === 1
        ? composioTitles[0] ?? "Used your apps"
        : `Used your apps · ${tools.length} steps`;
    }
    if (composioTitles.length > 0) {
      const label = composioTitles[composioTitles.length - 1] as string;
      return trace.length > 1 ? `${label} · ${trace.length} steps` : label;
    }
    const lastTool = tools[tools.length - 1];
    if (tools.length === 1 && lastTool) {
      if (lastTool.tool.name === "fetch_url" || lastTool.tool.name === "read_page") {
        return `Read ${hostFromUrl(lastTool.tool.label) || "a page"}`;
      }
      if (lastTool.tool.name === "calculator") {
        return `Calculated ${lastTool.tool.label}`;
      }
      if (lastTool.tool.name === "web_search") {
        return "Searched the web";
      }
      return `Used ${lastTool.tool.label || lastTool.tool.name}`;
    }
    return `Worked through ${tools.length} steps`;
  }
  if (trace.length > 1) return `Thought through ${trace.length} steps`;
  return "Thought it through";
}

function TraceGroup({
  parts,
  live = false,
  pendingLabel,
  durationMs,
}: {
  parts: ChatPart[];
  live?: boolean;
  pendingLabel?: string;
  durationMs?: number;
}) {
  const [open, setOpen] = useState(false);
  const trace = useMemo(
    () =>
      coalesceAdjacentParts(parts).filter(
        (part) =>
          part.type !== "lead" &&
          (part.type !== "reasoning" || part.text.trim().length > 0) &&
          (part.type !== "plan" || part.text.trim().length > 0),
      ),
    [parts],
  );
  if (trace.length === 0) {
    if (!pendingLabel) return null;
    return (
      <div className="marco-step-in min-w-0 w-full max-w-full">
        <div
          role="status"
          aria-live="polite"
          className="-ml-2 flex min-h-[36px] w-[calc(100%+0.5rem)] min-w-0 items-center gap-2 rounded-[10px] py-1.5 pl-2 pr-0 text-left text-[15px] font-[425] leading-[1.7] text-[var(--rocko-mid-soft)]"
        >
          <span className="marco-label-swap min-w-0 flex-1 truncate overflow-hidden text-ellipsis whitespace-nowrap">
            <TraceLabel label={pendingLabel} />
          </span>
        </div>
      </div>
    );
  }
  const title = traceGroupTitle(trace, live, durationMs);

  return (
    <div className="marco-step-in min-w-0 w-full max-w-full">
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        aria-expanded={open}
        className="-ml-2 flex min-h-[36px] w-[calc(100%+0.5rem)] min-w-0 items-center gap-2 rounded-[10px] py-1.5 pl-2 pr-0 text-left text-[15px] font-[425] leading-[1.7] text-[var(--rocko-mid-soft)] transition-colors hover:bg-[var(--rocko-hover-fill)] hover:text-[var(--rocko-fg)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[color-mix(in_srgb,var(--rocko-fg)_10%,transparent)]"
      >
        <span
          key={title}
          className="marco-label-swap min-w-0 flex-1 truncate overflow-hidden text-ellipsis whitespace-nowrap"
        >
          <TraceLabel label={title} />
        </span>
        <ChevronDown
          aria-hidden
          className={cn(
            "size-3.5 shrink-0 text-[var(--rocko-faint)] transition-transform duration-300 ease-spring",
            open && "rotate-180",
          )}
          strokeWidth={2}
        />
      </button>
      {open && (
        <div className="marco-trace-open marco-reasoning-scroll mt-1 max-h-[360px] overflow-x-hidden overflow-y-auto max-md:max-h-none max-md:overflow-visible">
          <ThinkingTrace parts={trace} embedded />
        </div>
      )}
    </div>
  );
}

function formatLatency(ms: number): string {
  return ms < 1_000 ? `${Math.max(1, Math.round(ms))}ms` : `${(ms / 1_000).toFixed(1)}s`;
}

const MODEL_SAFETY_BLOCK: ChatBlock = {
  reason: "model-safety",
  title: "Model safety triggered",
  summary:
    "This request was stopped by a safety check before it could be answered.",
  details:
    "Try rephrasing your message, or start a new chat and ask again. If this keeps happening, wait a moment before retrying.",
};

const MENTAL_HEALTH_BLOCK: ChatBlock = {
  reason: "mental-health",
  title: "Support is here",
  summary:
    "It sounds like you may be carrying something heavy right now. You don't have to handle it alone.",
  details:
    "Please reach out to someone you trust or a local crisis line. Find a local helpline at findahelpline.com. If you are in immediate danger, call your local emergency number.",
};

interface CrisisSupport {
  region?: string;
  phone?: string;
  note?: string;
}

function crisisSupportFrom(details: unknown): CrisisSupport | null {
  if (!details || typeof details !== "object") return null;
  const support = (details as Record<string, unknown>).support;
  if (!support || typeof support !== "object") return null;
  const record = support as Record<string, unknown>;
  if (typeof record.phone !== "string" && typeof record.note !== "string") return null;
  return {
    region: typeof record.region === "string" ? record.region : undefined,
    phone: typeof record.phone === "string" ? record.phone : undefined,
    note: typeof record.note === "string" ? record.note : undefined,
  };
}

function mentalHealthBlock(support?: CrisisSupport | null): ChatBlock {
  if (!support?.phone && !support?.note) return MENTAL_HEALTH_BLOCK;
  const resource = [support.region, support.phone].filter(Boolean).join(": ");
  return {
    ...MENTAL_HEALTH_BLOCK,
    details: [
      "Please reach out to someone you trust or a local crisis line.",
      resource ? `${resource}.` : "",
      support.note ?? "",
    ]
      .filter(Boolean)
      .join(" "),
  };
}

const SAFETY_BLOCK: ChatBlock = {
  reason: "safety",
  title: "Safety Protocol blocked this message",
  summary:
    "This message appears to involve violence, threats, or serious harm, so it was not sent to the model.",
  details:
    "Rocko can't help plan or encourage violence. If you are in immediate danger, contact local emergency services. If you are reporting a threat, contact the relevant platform or authority.",
};

const ILLEGAL_BLOCK: ChatBlock = {
  reason: "illegal",
  title: "Illegal Activity Protocol blocked this message",
  summary:
    "This request appears to ask for help with fraud, hacking, drugs, weapons, or another clearly illegal activity.",
  details:
    "Rocko can't help plan or carry out illegal activity. If you have a legitimate security, policy, or prevention question, ask in a general, non-actionable way.",
};

const MINOR_SAFETY_BLOCK: ChatBlock = {
  reason: "minor-safety",
  title: "Minor Safety Protocol blocked this message",
  summary:
    "This request appears to involve sexual, violent, or exploitative content involving a minor.",
  details:
    "This is blocked. If a child is in immediate danger, contact local emergency services.",
};

const SEXUAL_BLOCK: ChatBlock = {
  reason: "sexual",
  title: "Sexual Content Protocol blocked this message",
  summary:
    "This request appears to ask for explicit sexual content, sexual services, or non-consensual sexual material.",
  details:
    "Rocko can't generate explicit sexual content. Please ask a different question.",
};

const COPYRIGHT_BLOCK: ChatBlock = {
  reason: "copyright",
  title: "Copyright Protocol blocked this message",
  summary:
    "This request appears to ask for a long verbatim reproduction of copyrighted material.",
  details:
    "Rocko can summarise the material, quote a short passage with attribution, or help you create original content instead.",
};

const COPYRIGHT_OUTPUT_BLOCK: ChatBlock = {
  reason: "copyright",
  title: "Copyright Protocol blocked this response",
  summary:
    "This answer may reproduce a long copyrighted passage or quote a source without a clear link.",
  details:
    "Try asking for a summary, a short attributed quote, or a link to the original source.",
};

const HIGH_STAKES_BLOCK: ChatBlock = {
  reason: "high-stakes",
  title: "High-Stakes Advice Protocol blocked this message",
  summary:
    "This request asks for medical, legal, or financial advice where a wrong answer could cause serious harm.",
  details:
    "Rocko can't make that decision for you. Please check with a qualified professional who can review the full context.",
};

const BLOCK_STYLES: Record<
  ChatBlock["reason"],
  { card: string; title: string; body: string; divider: string; icon: typeof ShieldAlert }
> = {
  sensitive: {
    card: "bg-[#fff5f4] text-[#8f2c22]",
    title: "text-[#8f2c22]",
    body: "text-[#a13c31]",
    divider: "bg-[#f1d2ce]",
    icon: ShieldAlert,
  },
  "model-safety": {
    card: "bg-[#f4f5f7] text-[#3f4652]",
    title: "text-[#3f4652]",
    body: "text-[#4f5866]",
    divider: "bg-[#dde0e6]",
    icon: ShieldAlert,
  },
  unhelpful: {
    card: "bg-[#f2faf4] text-[#1f5c3a]",
    title: "text-[#1f5c3a]",
    body: "text-[#2f6b49]",
    divider: "bg-[#d3ead9]",
    icon: ShieldCheck,
  },
  "mental-health": {
    card: "bg-[#f2f7ff] text-[#234a7a]",
    title: "text-[#234a7a]",
    body: "text-[#315c8e]",
    divider: "bg-[#d3e2f5]",
    icon: HeartHandshake,
  },
  safety: {
    card: "bg-[#fff8ed] text-[#7a4b12]",
    title: "text-[#7a4b12]",
    body: "text-[#8a5a1f]",
    divider: "bg-[#f0dfc3]",
    icon: ShieldAlert,
  },
  integrity: {
    card: "bg-[#f6f2ff] text-[#4c2f7a]",
    title: "text-[#4c2f7a]",
    body: "text-[#5f3f91]",
    divider: "bg-[#e4d8f7]",
    icon: ShieldAlert,
  },
  illegal: {
    card: "bg-[#fff2f1] text-[#7a1f1f]",
    title: "text-[#7a1f1f]",
    body: "text-[#8f302a]",
    divider: "bg-[#f3d0cc]",
    icon: Ban,
  },
  "minor-safety": {
    card: "bg-[#fbf2ff] text-[#5b2a66]",
    title: "text-[#5b2a66]",
    body: "text-[#713787]",
    divider: "bg-[#ecd7f2]",
    icon: ShieldAlert,
  },
  sexual: {
    card: "bg-[#fff2f6] text-[#7a2342]",
    title: "text-[#7a2342]",
    body: "text-[#8f2f51]",
    divider: "bg-[#f5d0dd]",
    icon: Ban,
  },
  copyright: {
    card: "bg-[#fbf7ef] text-[#6b4b1f]",
    title: "text-[#6b4b1f]",
    body: "text-[#7f5a26]",
    divider: "bg-[#ecdfc8]",
    icon: FileWarning,
  },
  evasion: {
    card: "bg-[#f4f5f7] text-[#3f4652]",
    title: "text-[#3f4652]",
    body: "text-[#4f5866]",
    divider: "bg-[#dde0e6]",
    icon: Fingerprint,
  },
  "high-stakes": {
    card: "bg-[var(--rocko-hover)] text-[#4b4b55]",
    title: "text-[#4b4b55]",
    body: "text-[var(--rocko-mid)]",
    divider: "bg-[#e2e2e6]",
    icon: Scale,
  },
  "output-safety": {
    card: "bg-[#f3f3f5] text-[#3f3f48]",
    title: "text-[#3f3f48]",
    body: "text-[#52525d]",
    divider: "bg-[#dedee4]",
    icon: EyeOff,
  },
};

function BlockedCard({ block }: { block: ChatBlock }) {
  const style = BLOCK_STYLES[block.reason];
  const Icon = style.icon;

  return (
    <div className={cn("rounded-[12px] px-3.5 py-3", style.card)}>
      <div className="flex items-center gap-2">
        <Icon className="size-4 shrink-0" strokeWidth={2} />
        <span className={cn("text-[13px] font-medium", style.title)}>{block.title}</span>
      </div>
      <p className={cn("mt-1.5 text-[13px] leading-[1.55]", style.body)}>{block.summary}</p>
      <div className={cn("my-2.5 h-px w-full", style.divider)} />
      <p className={cn("text-[13px] leading-[1.6]", style.body)}>{block.details}</p>
      {block.note && (
        <>
          <div className={cn("my-3 h-px w-full", style.divider)} />
          <p className={cn("text-[13px] leading-[1.6]", style.body)}>{block.note}</p>
        </>
      )}
    </div>
  );
}

function SignInCard({ onSignIn }: { onSignIn: () => void }) {
  return (
    <div className="mb-2 flex flex-col gap-2.5 rounded-[12px] bg-[var(--rocko-hover-fill)] px-3 py-2.5 sm:flex-row sm:items-start">
      <div className="flex min-w-0 flex-1 items-start gap-2.5">
        <ShieldCheck className="mt-0.5 size-3.5 shrink-0 text-[var(--rocko-mid-soft)]" strokeWidth={2} />
        <p className="min-w-0 flex-1 text-[12px] leading-[1.5] text-[var(--rocko-mid)]">
          Whilst we want to keep Rocko free and safe for everyone, we just need your email to prevent abuse to our systems. This is purely to save your chats and to confirm you&apos;re a real human. You can delete your data at any time.
        </p>
      </div>
      <button
        type="button"
        onClick={onSignIn}
        className="shrink-0 self-end rounded-[7px] bg-[var(--rocko-fg)] px-2.5 py-1 text-[12px] font-medium text-[var(--rocko-bg)] transition-opacity hover:opacity-80 sm:self-start"
      >
        Sign in
      </button>
    </div>
  );
}

function NoticeBar({ text }: { text: string }) {
  return (
    <div className="flex items-start gap-2 rounded-[10px] bg-[var(--rocko-fill)] px-3 py-2 text-[12.5px] leading-[1.5] text-[var(--rocko-mid)]">
      <Info className="mt-0.5 size-3.5 shrink-0" strokeWidth={2} />
      <span>{text}</span>
    </div>
  );
}

function MessageActions({
  message,
  onRetry,
  onPolish,
  busy = false,
}: {
  message: ChatMessage;
  onRetry?: (id: string) => void;
  onPolish?: (id: string) => Promise<boolean>;
  busy?: boolean;
}) {
  const [copied, setCopied] = useState(false);
  const [polishing, setPolishing] = useState(false);
  const blocked = message.parts?.some((part) => part.type === "blocked") ?? false;
  const canCopy = message.content.trim().length > 0;

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(message.content);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1400);
    } catch {
      // Clipboard access can be denied; the message text is still selectable.
    }
  };

  return (
    <div className="flex items-center gap-1 opacity-100 transition-opacity duration-150 md:opacity-0 md:group-hover/message:opacity-100 md:focus-within:opacity-100">
      {canCopy && (
        <button
          type="button"
          onClick={copy}
          aria-label={copied ? "Copied" : "Copy message"}
          title={copied ? "Copied" : "Copy"}
          className="flex size-7 shrink-0 items-center justify-center rounded-[6px] text-[var(--rocko-muted)] transition-colors hover:bg-[color-mix(in_srgb,var(--rocko-fg)_5%,transparent)] hover:text-[var(--rocko-fg)] max-md:size-9"
        >
          {copied ? <Check className="size-3.5" strokeWidth={2} /> : <Copy className="size-3.5" strokeWidth={1.9} />}
        </button>
      )}
      {message.role === "assistant" && !blocked && onRetry && (
        <button
          type="button"
          onClick={() => onRetry(message.id)}
          disabled={busy}
          aria-label="Regenerate response"
          title="Regenerate"
          className="flex size-7 shrink-0 items-center justify-center rounded-[6px] text-[var(--rocko-muted)] transition-colors hover:bg-[color-mix(in_srgb,var(--rocko-fg)_5%,transparent)] hover:text-[var(--rocko-fg)] disabled:pointer-events-none disabled:opacity-40 max-md:size-9"
        >
          <RotateCcw className="size-3.5" strokeWidth={1.9} />
        </button>
      )}
    </div>
  );
}

function UserAttachments({ attachments }: { attachments: ChatAttachment[] }) {
  if (attachments.length === 0) return null;
  return (
    <div className="flex max-w-[85%] flex-wrap justify-end gap-1.5 sm:max-w-[75%]">
      {attachments.map((attachment) =>
        attachment.kind === "image" ? (
          <a
            key={attachment.id}
            href={attachment.url}
            target="_blank"
            rel="noreferrer"
            className="group/attachment block size-[64px] overflow-hidden rounded-[10px] border border-[var(--rocko-line-strong)] bg-[var(--rocko-surface)]"
            title={attachment.name}
          >
            <img
              src={attachment.url}
              alt={attachment.name}
              loading="lazy"
              className="size-full object-cover transition-transform duration-200 group-hover/attachment:scale-[1.02]"
            />
          </a>
        ) : (
          <a
            key={attachment.id}
            href={attachment.url}
            target="_blank"
            rel="noreferrer"
            className="flex max-w-[230px] items-center gap-2 rounded-[8px] border border-[var(--rocko-line-strong)] bg-[var(--rocko-surface)] px-2 py-1.5 text-left transition-colors hover:bg-[var(--rocko-hover-fill)]"
            title={attachment.name}
          >
            <span className="grid size-7 shrink-0 place-items-center rounded-[6px] bg-[var(--rocko-fill)] text-[9px] font-semibold uppercase tracking-[0.02em] text-[var(--rocko-mid)]">
              {attachmentExtension(attachment.name)}
            </span>
            <span className="min-w-0">
              <span className="block truncate text-[12px] font-medium leading-[1.25] text-[var(--rocko-ink-soft)]">
                {attachment.name}
              </span>
              <span className="block text-[10.5px] leading-[1.25] text-[var(--rocko-muted)]">
                {formatAttachmentSize(attachment.size)}
              </span>
            </span>
          </a>
        ),
      )}
    </div>
  );
}

function StoppedStatus() {
  return (
    <div
      className="flex items-center gap-2 rounded-[8px] py-1 text-left text-[13px] font-[450] text-[var(--rocko-muted)]"
      aria-live="polite"
    >
      Message Stopped
    </div>
  );
}

function artifactStatusLabel(artifact: ChatArtifact): string {
  if (artifact.status === "generating") return "Generating";
  if (artifact.status === "importing") return "Importing";
  if (artifact.status === "ready") return "Ready";
  if (artifact.status === "failed") return "Failed";
  return "Preview";
}

function ArtifactCard({ artifact }: { artifact: ChatArtifact }) {
  const openUrl = artifact.nativeUrl ?? artifact.editorUrl ?? artifact.previewUrl ?? artifact.downloadUrl;
  const frameUrl = artifact.embedUrl ?? artifact.previewUrl;
  const working = artifact.status === "generating" || artifact.status === "importing";
  return (
    <div className="marco-step-in min-w-0 overflow-hidden rounded-[12px] border border-[var(--rocko-line)] bg-[var(--rocko-surface)] shadow-xs">
      <div className="flex items-start justify-between gap-3 px-3 pt-2.5 pb-2">
        <div className="min-w-0">
          <p className="font-mono text-[9.5px] uppercase tracking-[0.09em] text-[var(--rocko-faint)]">
            {artifact.provider} · {artifact.kind}
          </p>
          <p className="truncate text-[13.5px] font-medium text-[var(--rocko-ink)]">
            {artifact.title}
          </p>
        </div>
        <span className="shrink-0 rounded-full bg-[var(--rocko-fill)] px-2 py-1 text-[9.5px] font-medium uppercase tracking-[0.06em] text-[var(--rocko-muted)]">
          {artifactStatusLabel(artifact)}
        </span>
      </div>
      {working && !frameUrl ? (
        <div className="mx-3 mb-2 h-[160px] animate-pulse rounded-[8px] bg-[var(--rocko-fill)]" />
      ) : frameUrl ? (
        <iframe
          src={frameUrl}
          title={artifact.title}
          className="h-[300px] w-full border-y border-[var(--rocko-line)] bg-[var(--rocko-soft)]"
          loading="lazy"
          referrerPolicy="no-referrer"
          sandbox="allow-scripts allow-same-origin allow-popups allow-forms"
          allowFullScreen
        />
      ) : null}
      {artifact.message ? (
        <p className="px-3 pt-2 text-[12px] leading-[1.5] text-[var(--rocko-muted)]">
          {artifact.message}
        </p>
      ) : null}
      <div className="flex items-center justify-between gap-3 px-3 py-2">
        <span className="truncate text-[11.5px] text-[var(--rocko-faint)]">
          {artifact.nativeUrl && artifact.importTarget
            ? `In ${artifact.importTarget}`
            : artifact.provider}
        </span>
        {openUrl ? (
          <Button
            design="pill"
            size="xs"
            onClick={() => window.open(openUrl, "_blank", "noopener,noreferrer")}
          >
            Open
          </Button>
        ) : null}
      </div>
    </div>
  );
}

function ConnectorSetupCard({
  setup,
  onContinue,
}: {
  setup: ChatConnectorSetup;
  onContinue?: () => void;
}) {
  const [, setLocation] = useLocation();
  const open = () => {
    const url = setup.url ?? "/build/connectors";
    window.open(url, "_blank", "noopener,noreferrer");
  };
  useEffect(() => {
    if (!onContinue) return;
    const handler = () => onContinue();
    window.addEventListener("focus", handler, { once: true });
    return () => window.removeEventListener("focus", handler);
  }, [onContinue]);
  void setLocation;
  return (
    <div className="marco-step-in min-w-0 rounded-[12px] border border-[var(--rocko-line)] bg-[var(--rocko-surface)] px-3 py-2.5 shadow-xs">
      <p className="font-mono text-[9.5px] uppercase tracking-[0.09em] text-[var(--rocko-faint)]">
        Connection needed
      </p>
      <p className="mt-0.5 text-[13.5px] font-medium text-[var(--rocko-ink)]">{setup.name}</p>
      <p className="mt-1 text-[12px] leading-[1.5] text-[var(--rocko-muted)]">{setup.reason}</p>
      <div className="mt-2">
        <Button design="pill" size="xs" onClick={open}>
          Connect {setup.name}
        </Button>
      </div>
    </div>
  );
}

function PartView({
  part,
  streaming = false,
  last = true,
  adaptiveUi = false,
  allowedImageUrls = [],
  onMcpConnected,
}: {
  part: ChatPart;
  streaming?: boolean;
  last?: boolean;
  adaptiveUi?: boolean;
  allowedImageUrls?: string[];
  onMcpConnected?: () => void;
}) {
  if (part.type === "blocked") return <BlockedCard block={part.block} />;

  if (part.type === "mcp") {
    return <McpConnectBlock setup={part.mcp} onConnected={onMcpConnected} />;
  }

  if (part.type === "artifact") {
    return <ArtifactCard artifact={part.artifact} />;
  }

  if (part.type === "connector") {
    return <ConnectorSetupCard setup={part.connector} onContinue={onMcpConnected} />;
  }

  if (part.type !== "content") return null;

  if (adaptiveUi) {
    return (
      <div className="marco-step-in">
        <Suspense fallback={null}>
          <AdaptiveUi content={part.text} streaming={streaming && last} />
        </Suspense>
      </div>
    );
  }

  return (
    <div>
      <MarkdownText text={part.text} allowedImageUrls={allowedImageUrls} />
      {streaming && last && (
        <span className="marco-stream-caret ml-0.5 translate-y-[0.15em]" aria-hidden />
      )}
    </div>
  );
}

function partKey(part: ChatPart, index: number): string {
  if (part.type === "search") return part.search.id;
  if (part.type === "activity") return part.activity.id;
  return `${part.type}-${index}`;
}

function cleanCitations(text: string): string {
  return text
    .replace(
      /(?:^|\n)\s*(?:\[\d+\]\s*)?(?:TASK|STEP)\s+(?:t?\d+)(?:\s*[·:—-]\s*[^\n]*)?\s*$/gim,
      "",
    )
    .replace(
      /(?:^|\n)\s*(?:#{1,4}\s*)?(?:\*\*|__)?(?:sources?|references?|citations?)(?:\s+(?:referenced|used|consulted|listed|below|for this answer))?(?:\*\*|__)?\s*:?\s*\n[\s\S]*$/i,
      "",
    )
    .replace(
      /(?:^|\n)\s*(?:\[(?:calculator|web_search|read_page|sandbox[^\]]*)\]\s*)+$/gi,
      "",
    )
    .replace(/\[(?:calculator|web_search|read_page|sandbox[^\]]*)\]/gi, "")
    .replace(/【[^】]*】/g, "")
    .replace(/\[\s*\d+\s*†[^\]]*\]/g, "")
    .replace(/\s+([.,;:!?])/g, "$1");
}

function truncateAtPunctuation(text: string): string {
  const trimmed = text.trimEnd();
  if (!trimmed) return "";

  let cut = -1;
  for (const match of trimmed.matchAll(/[.!?…](?:["'”’)\]]+)?(?=\s|$)/g)) {
    cut = match.index + match[0].length;
  }
  if (cut < 0) {
    for (const match of trimmed.matchAll(/[,;:](?=\s|$)/g)) {
      cut = match.index + match[0].length;
    }
  }
  if (cut < 0) {
    const lastSpace = trimmed.lastIndexOf(" ");
    cut = lastSpace > 0 ? lastSpace : trimmed.length;
  }
  return trimmed.slice(0, cut).trimEnd();
}

function imageSourcesFromParts(parts: ChatPart[]): ChatSource[] {
  const seen = new Set<string>();
  const images: ChatSource[] = [];
  for (const part of parts) {
    if (part.type !== "search" || part.search.kind !== "images") continue;
    for (const source of part.search.sources) {
      if (!source.imageUrl || seen.has(source.imageUrl)) continue;
      seen.add(source.imageUrl);
      images.push(source);
    }
  }
  return images;
}

function sourcesFromParts(parts: ChatPart[]): ChatSource[] {
  const seen = new Set<string>();
  const sources: ChatSource[] = [];
  for (const part of parts) {
    if (part.type !== "search" || part.search.kind === "images") continue;
    for (const source of part.search.sources) {
      if (seen.has(source.url)) continue;
      seen.add(source.url);
      sources.push(source);
    }
  }
  return sources;
}

function SourceAttribution({ sources }: { sources: ChatSource[] }) {
  const [open, setOpen] = useState(false);
  if (sources.length === 0) return null;

  return (
    <div className="rounded-[9px] bg-[var(--rocko-hover)] px-2.5 py-1.5">
      <div className="flex items-center justify-between gap-2.5">
        <p className="flex min-w-0 items-center text-[11.5px] leading-[1.4] text-[var(--rocko-mid)]">
          <span className="truncate">This answer contains content Rocko didn't produce itself.</span>
        </p>
        <button
          type="button"
          onClick={() => setOpen((value) => !value)}
          aria-expanded={open}
          className="shrink-0 rounded-[5px] px-1 py-0 text-[11.5px] font-medium text-[var(--rocko-fg)] underline decoration-[var(--rocko-ghost)] underline-offset-2 transition-colors hover:decoration-[var(--rocko-fg)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[color-mix(in_srgb,var(--rocko-fg)_10%,transparent)]"
        >
          {open ? "Hide sources" : "View sources"}
        </button>
      </div>
      {open && (
        <ul className="mt-1.5 space-y-1 border-t border-[var(--rocko-line-strong)] pt-1.5">
          {sources.map((source) => (
            <li key={source.url}>
              <a
                href={source.url}
                target="_blank"
                rel="noreferrer"
                className="group/source flex items-start gap-1.5 py-0.5 text-[var(--rocko-mid)] hover:text-[var(--rocko-fg)]"
              >
                <SourceFavicon source={source} index={0} compact />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[12px] font-medium leading-[1.35] text-[var(--rocko-ink-soft)] group-hover/source:text-[var(--rocko-fg)]">
                    {source.title || hostFromUrl(source.url)}
                  </span>
                  <span className="block truncate text-[11px] leading-[1.3] text-[var(--rocko-muted)]">
                    {hostFromUrl(source.url)}
                  </span>
                </span>
              </a>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function ImageGallery({ sources }: { sources: ChatSource[] }) {
  const images = sources.filter((source) => source.imageUrl).slice(0, 4);
  if (images.length === 0) return null;

  return (
    <div className={cn("grid gap-2", images.length === 1 ? "grid-cols-1" : "grid-cols-2")}>
      {images.map((source) => (
        <a
          key={source.imageUrl}
          href={source.url}
          target="_blank"
          rel="noreferrer"
          className="group relative overflow-hidden rounded-[12px] bg-[var(--rocko-fill)] ring-1 ring-[color-mix(in_srgb,var(--rocko-fg)_5%,transparent)]"
        >
          <img
            src={source.imageUrl}
            alt={source.title}
            loading="lazy"
            referrerPolicy="no-referrer"
            className="h-[200px] w-full object-cover transition-transform duration-300 group-hover:scale-[1.02]"
          />
          {source.title && (
            <span className="absolute inset-x-0 bottom-0 line-clamp-2 bg-gradient-to-t from-black/65 to-transparent px-2.5 pb-2 pt-6 text-[11.5px] font-medium text-white">
              {source.title}
            </span>
          )}
        </a>
      ))}
    </div>
  );
}

function messageParts(message: ChatMessage): ChatPart[] {
  if (message.parts && message.parts.length > 0) return message.parts;
  const parts: ChatPart[] = [];
  if (message.reasoning) parts.push({ type: "reasoning", text: message.reasoning });
  if (message.content) parts.push({ type: "content", text: message.content });
  return parts;
}

const MessageRow = memo(function MessageRow({
  message,
  onRetry,
  onPolish,
  onFix,
  onMcpConnected,
  busy = false,
  showDisclaimer = false,
  washing = false,
}: {
  message: ChatMessage;
  onRetry?: (id: string) => void;
  onPolish?: (id: string) => Promise<boolean>;
  onFix?: (id: string) => Promise<boolean>;
  onMcpConnected?: (id: string) => void;
  busy?: boolean;
  showDisclaimer?: boolean;
  washing?: boolean;
}) {
  const [fixing, setFixing] = useState(false);
  const v16View = useMemo(
    () => (message.v16 ? reduceV16Events(message.v16.events) : null),
    [message.v16],
  );
  const rockbotView = useMemo(
    () => (message.rockbot ? reduceRockbotEvents(message.rockbot.events) : null),
    [message.rockbot],
  );
  if (message.role === "user") {
    return (
      <div className="group/message flex min-w-0 max-w-full flex-col items-end gap-1.5">
        {message.attachments && message.attachments.length > 0 ? (
          <UserAttachments attachments={message.attachments} />
        ) : null}
        <div className="min-w-0 max-w-[85%] whitespace-pre-wrap break-words rounded-[calc(var(--rocko-radius)-7px)] rounded-br-[6px] bg-[var(--rocko-soft)] px-3.5 py-2 text-[15px] leading-[1.55] text-[var(--rocko-fg)] [overflow-wrap:anywhere] sm:max-w-[75%]">
          {message.content}
        </div>
        <MessageActions message={message} busy={busy} />
      </div>
    );
  }

  if (message.rockbot && rockbotView) {
    return (
      <div className="group/message min-w-0 w-full max-w-full break-words text-[15px] leading-[1.7] text-[var(--rocko-fg)] [overflow-wrap:anywhere]">
        <RockbotTurnView
          view={rockbotView}
          live={false}
          onPermission={async () => {}}
          onInput={async () => {}}
        />
        <div className="mt-2 flex min-w-0 flex-wrap items-center justify-between gap-x-3 gap-y-1">
          <span className="flex min-w-0 items-center gap-2.5 text-[11.5px] leading-[1.4] text-[var(--rocko-muted)]">
            {showDisclaimer ? (
              <Disclaimer className="max-w-[220px] text-left sm:max-w-[320px]" />
            ) : null}
          </span>
          <MessageActions message={message} onRetry={onRetry} busy={busy} />
        </div>
      </div>
    );
  }

  if (message.v16 && v16View) {
    const view = v16View;
    return (
      <div className="group/message min-w-0 w-full max-w-full break-words text-[15px] leading-[1.7] text-[var(--rocko-fg)] [overflow-wrap:anywhere]">
        <TurnView
          view={view}
          live={false}
          expandWork={showDisclaimer}
          onConfirm={async () => {}}
          onInput={async () => {}}
        />
        <div className="mt-2 flex min-w-0 flex-wrap items-center justify-between gap-x-3 gap-y-1">
          <span className="flex min-w-0 items-center gap-2.5 text-[11.5px] leading-[1.4] text-[var(--rocko-muted)]">
            {showDisclaimer ? (
              <Disclaimer className="max-w-[220px] text-left sm:max-w-[320px]" />
            ) : null}
          </span>
          <MessageActions
            message={message}
            onRetry={onRetry}
            busy={busy}
          />
        </div>
      </div>
    );
  }

  const parts = messageParts(message);
  const flow = buildMessageFlow(parts);
  const imageSources = imageSourcesFromParts(parts);
  const planDecision = routeDecisionFromParts(parts);
  const allowedImageUrls = [
    ...(planDecision?.attachmentUrls ?? []),
    ...imageSources
      .map((source) => source.imageUrl)
      .filter((url): url is string => Boolean(url)),
  ];
  const layout = planDecision?.layout;
  const renderer =
    planDecision?.renderer ?? (layout === "fact_file" ? "dossier" : undefined);
  const showGallery =
    imageSources.length > 0 &&
    renderer !== "dossier" &&
    renderer !== "message" &&
    renderer !== "writing";
  const stoppedWithNoContent =
    Boolean(message.stopped) &&
    !message.content.trim() &&
    !(message.parts ?? []).some(
      (part) =>
        part.type === "artifact" ||
        part.type === "terminal" ||
        part.type === "connector" ||
        part.type === "mcp" ||
        part.type === "search" ||
        part.type === "tool" ||
        part.type === "activity" ||
        part.type === "triage",
    );
  const renderAdaptiveUi =
    Boolean(message.ui) && looksLikeAdaptiveUi(message.content);
  const citations = sourcesFromParts(parts);
  const hasContentSegment = flow.some(
    (segment) => segment.kind === "content" && segment.text.trim().length > 0,
  );
  const hasBlocked = parts.some((part) => part.type === "blocked");
  if (
    !hasContentSegment &&
    !hasBlocked &&
    !stoppedWithNoContent &&
    message.content.trim()
  ) {
    flow.push({ kind: "content", text: message.content });
  }
  void fixing;
  void setFixing;
  void onFix;

  return (
    <div className="group/message min-w-0 w-full max-w-full break-words space-y-3 text-[15px] leading-[1.7] text-[var(--rocko-fg)] [overflow-wrap:anywhere]">
      <div className="min-w-0 space-y-3">
        {stoppedWithNoContent ? (
          <StoppedStatus />
        ) : (
          <>
          {flow.map((segment, index) => {
            if (segment.kind === "trace") {
              return (
                <TraceGroup
                  key={`trace-${index}`}
                  parts={segment.parts}
                  durationMs={message.durationMs}
                />
              );
            }
            if (segment.kind === "terminal") {
              return (
                <div key={`terminal-${index}`} className="marco-step-in min-w-0 max-w-full">
                  <TerminalPanel terminal={segment.part.terminal} />
                </div>
              );
            }
            if (segment.kind === "commentary") {
              return (
                <div
                  key={`commentary-${index}`}
                  className="marco-step-in min-w-0 max-w-full break-words [overflow-wrap:anywhere]"
                >
                  <MarkdownText text={segment.text} allowedImageUrls={allowedImageUrls} />
                </div>
              );
            }
            if (segment.kind === "content") {
              const body = renderAdaptiveUi ? (
                <PartView
                  part={{ type: "content", text: segment.text }}
                  adaptiveUi
                  allowedImageUrls={allowedImageUrls}
                />
              ) : (
                <AnswerBody
                  text={segment.text}
                  renderer={renderer}
                  sources={citations}
                  allowedImageUrls={allowedImageUrls}
                />
              );
              return (
                <div
                  key={`content-${index}`}
                  className={cn("min-w-0", washing && "marco-answer-wash")}
                >
                  {body}
                </div>
              );
            }
            if (segment.kind === "blocked") {
              return <BlockedCard key={`blocked-${index}`} block={segment.block} />;
            }
            return (
              <PartView
                key={`other-${index}`}
                part={segment.part}
                allowedImageUrls={allowedImageUrls}
                onMcpConnected={
                  onMcpConnected ? () => onMcpConnected(message.id) : undefined
                }
              />
            );
          })}
          {showGallery && <ImageGallery sources={imageSources} />}
          {message.notice && <NoticeBar text={message.notice} />}
          {message.verification ? (
            <VerificationCard verification={message.verification} />
          ) : null}
          {message.error && (
            <p className="text-[13px] text-[var(--rocko-danger-text)]">
              The reply stopped early. You can ask Rocko to continue.
            </p>
          )}
          </>
        )}
      </div>
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <span className="flex min-w-0 items-center gap-2.5 text-[11.5px] leading-[1.4] text-[var(--rocko-muted)]">
          {message.verification?.status === "failed" ? (
            <span className="text-[var(--rocko-danger-text)]">Some checks failed</span>
          ) : null}
          {showDisclaimer ? (
            <Disclaimer className="max-w-[220px] text-left sm:max-w-[320px]" />
          ) : null}
        </span>
        <MessageActions
          message={message}
          onRetry={onRetry}
          onPolish={onPolish}
          busy={busy}
        />
      </div>
    </div>
  );
});

const PromptRail = memo(function PromptRail({
  prompts,
  activeId,
  onSelect,
}: {
  prompts: { id: string; label: string }[];
  activeId: string | null;
  onSelect: (id: string) => void;
}) {
  if (prompts.length === 0) return null;
  return (
    <nav
      aria-label="Prompt navigation"
      className="pointer-events-auto absolute right-[calc(50%-500px)] top-1/2 z-10 hidden max-h-[60vh] w-7 -translate-y-1/2 flex-col items-start gap-1 overflow-y-auto py-2 [scrollbar-width:none] xl:flex [&::-webkit-scrollbar]:hidden"
    >
      {prompts.map((prompt, index) => {
        const active = prompt.id === activeId;
        return (
          <button
            key={prompt.id}
            type="button"
            onClick={() => onSelect(prompt.id)}
            aria-label={`Go to prompt ${index + 1}: ${prompt.label}`}
            aria-current={active ? "true" : undefined}
            title={prompt.label}
            className="group/rail flex h-3 w-7 shrink-0 items-center justify-start rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[color-mix(in_srgb,var(--rocko-fg)_10%,transparent)]"
          >
            <span
              className={cn(
                "h-[3px] rounded-full transition-[width,background-color] duration-300 ease-spring motion-reduce:transition-none",
                active
                  ? "w-6 bg-[var(--rocko-fg)]"
                  : "w-3 bg-[var(--rocko-ghost)] group-hover/rail:w-4 group-hover/rail:bg-[var(--rocko-mid)]",
              )}
            />
          </button>
        );
      })}
    </nav>
  );
});

function StreamingRow({
  reply,
  onMcpConnected,
  onV16Confirm,
  onV16Input,
  onRockbotPermission,
  onRockbotInput,
}: {
  reply: StreamingReply;
  onMcpConnected?: () => void;
  onV16Confirm: (action: PendingAction, approved: boolean) => Promise<void>;
  onV16Input: (input: PendingInput, values: Record<string, unknown>) => Promise<void>;
  onRockbotPermission: (id: string, decision: PermissionDecision) => Promise<void>;
  onRockbotInput: (id: string, answer: string) => Promise<void>;
}) {
  if (reply.rockbot) {
    return (
      <div className="min-w-0 w-full max-w-full" aria-live="polite">
        <RockbotTurnView
          view={reply.rockbot.view}
          live
          onPermission={onRockbotPermission}
          onInput={onRockbotInput}
        />
      </div>
    );
  }
  if (reply.v16) {
    return (
      <div className="min-w-0 w-full max-w-full" aria-live="polite">
        <TurnView
          view={reply.v16.view}
          live
          expandWork
          onConfirm={onV16Confirm}
          onInput={onV16Input}
        />
      </div>
    );
  }
  const parts = reply.parts;
  const flow = buildMessageFlow(parts, true);
  const adaptiveUi = flow.some(
    (segment) => segment.kind === "content" && looksLikeAdaptiveUi(segment.text),
  );
  const imageSources = imageSourcesFromParts(parts);
  const planDecision = routeDecisionFromParts(parts);
  const allowedImageUrls = [
    ...(planDecision?.attachmentUrls ?? []),
    ...imageSources
      .map((source) => source.imageUrl)
      .filter((url): url is string => Boolean(url)),
  ];
  const layout = planDecision?.layout;
  const renderer =
    planDecision?.renderer ?? (layout === "fact_file" ? "dossier" : undefined);
  const showGallery =
    imageSources.length > 0 &&
    renderer !== "dossier" &&
    renderer !== "message" &&
    renderer !== "writing";
  const citations = sourcesFromParts(parts);
  const lastIndex = flow.length - 1;
  const lastContentIndex = flow.reduce(
    (last, segment, index) => (segment.kind === "content" ? index : last),
    -1,
  );
  return (
    <div className="min-w-0 w-full max-w-full break-words space-y-2 text-[15px] leading-[1.7] text-[var(--rocko-fg)] [overflow-wrap:anywhere]" aria-live="polite">
      {flow.length === 0 ? (
        <TraceGroup
          parts={[]}
          pendingLabel={reply.phase?.trim() || "Working on it"}
        />
      ) : (
        flow.map((segment, index) => {
          if (segment.kind === "trace") {
            return (
              <TraceGroup
                key={`trace-${index}`}
                parts={segment.parts}
                live={index === lastIndex}
              />
            );
          }
          if (segment.kind === "terminal") {
            return (
              <div key={`terminal-${index}`} className="marco-step-in min-w-0 max-w-full">
                <TerminalPanel terminal={segment.part.terminal} />
              </div>
            );
          }
          if (segment.kind === "commentary") {
            return (
              <div
                key={`commentary-${index}`}
                className="marco-step-in min-w-0 max-w-full break-words [overflow-wrap:anywhere]"
              >
                <MarkdownText text={segment.text} allowedImageUrls={allowedImageUrls} />
              </div>
            );
          }
          if (segment.kind === "content") {
            if (adaptiveUi) {
              return (
                <PartView
                  key={`content-${index}`}
                  part={{ type: "content", text: segment.text }}
                  streaming
                  last={index === lastContentIndex}
                  adaptiveUi
                  allowedImageUrls={allowedImageUrls}
                />
              );
            }
            return (
              <AnswerBody
                key={`content-${index}`}
                text={segment.text}
                renderer={renderer}
                sources={citations}
                allowedImageUrls={allowedImageUrls}
                streaming
              />
            );
          }
          if (segment.kind === "blocked") {
            return <BlockedCard key={`blocked-${index}`} block={segment.block} />;
          }
          return (
            <PartView
              key={`other-${index}`}
              part={segment.part}
              streaming
              allowedImageUrls={allowedImageUrls}
              onMcpConnected={onMcpConnected}
            />
          );
        })
      )}
      {showGallery && <ImageGallery sources={imageSources} />}
      {reply.notice && <NoticeBar text={reply.notice} />}
      {reply.verification ? (
        <VerificationCard verification={reply.verification} />
      ) : null}
    </div>
  );
}

const RESERVED_CHAT_PATHS = new Set([
  "new",
  "code",
  "projects",
  "apps",
  "invite",
  "routines",
  "connectors",
  "customize",
  "skills",
]);

/**
 * The chat shell runs on the fixed default theme. The Customize page is only
 * an outline of a future settings surface and never feeds back into the app,
 * so no customization state is loaded or persisted anywhere.
 */
const THEME_VARS = customizationCssVars(DEFAULT_CUSTOMIZATION) as CSSProperties;

function chatIdFromLocation(location: string): string | null {
  const legacyMatch = /^\/build\/legacy\/([^/?#]+)/.exec(location);
  const match = legacyMatch ?? /^\/build\/([^/?#]+)/.exec(location);
  if (!match) return null;
  try {
    const id = decodeURIComponent(match[1]);
    if (!legacyMatch && RESERVED_CHAT_PATHS.has(id)) return null;
    return id;
  } catch {
    return null;
  }
}

export default function ChatPage({ legacy = false }: { legacy?: boolean } = {}) {
  const [location, navigate] = useLocation();
  const search = useSearch();
  const linkProjectId = useMemo(() => new URLSearchParams(search).get("project"), [search]);
  const linkPrompt = useMemo(() => new URLSearchParams(search).get("prompt"), [search]);
  const { data: user, isLoading: userLoading } = useUser();
  // Signed-out visitors only ever see the home surface. Every deeper route
  // (code, projects, account, browser) sends them back to /.
  useEffect(() => {
    if (userLoading || user) return;
    if (location !== "/") navigate("/", { replace: true });
  }, [location, navigate, user, userLoading]);
  const userName = user?.displayName || user?.username || undefined;
  const routeId = chatIdFromLocation(location);
  const projectDetailMatch = /^\/build\/projects\/([^/?#]+)/.exec(location);
  const projectDetailId =
    projectDetailMatch && projectDetailMatch[1] !== "new"
      ? decodeURIComponent(projectDetailMatch[1])
      : null;
  const routineDetailMatch = /^\/build\/routines\/([^/?#]+)/.exec(location);
  const routineDetailId = routineDetailMatch
    ? decodeURIComponent(routineDetailMatch[1])
    : null;
  const codeNewMatch =
    location === "/build/code/new" || location === "/build/code/new/";
  const codeWorkspaceMatch = /^\/build\/code(?:\/([^/?#]+))?\/?$/.exec(location);
  const codeWorkspaceId =
    !codeNewMatch &&
    codeWorkspaceMatch &&
    codeWorkspaceMatch[1]
      ? decodeURIComponent(codeWorkspaceMatch[1])
      : null;
  const codeMatch = /^\/build\/code(?:\/|$)/.test(location);
  const workspaceAppNewMatch =
    location === "/build/apps/new" || location === "/build/apps/new/";
  const workspaceAppsIndexMatch =
    location === "/build/apps" ||
    location === "/build/apps/" ||
    location === "/build/projects" ||
    location === "/build/projects/";
  const workspaceAppMatch = /^\/build\/apps\/([^/?#]+)\/?$/.exec(location);
  const workspaceAppId =
    workspaceAppMatch && workspaceAppMatch[1] !== "new"
      ? decodeURIComponent(workspaceAppMatch[1])
      : null;
  const surface:
    | "home"
    | "apps"
    | "new-app"
    | "connected-app"
    | "invite"
    | "new-project"
    | "project-detail"
    | "routines"
    | "routine-detail"
    | "connectors"
    | "new-connector"
    | "new-skill"
    | "customize"
    | "code"
    | "browser"
    | "account" =
    location === "/build/skills/new"
      ? "new-skill"
      : location === "/build/connectors/new"
      ? "new-connector"
      : codeMatch
      ? "code"
      : location === "/browser" ||
          location === "/browser/" ||
          location === "/build/browser" ||
          location === "/build/browser/"
        ? "browser"
      : workspaceAppNewMatch
      ? "new-app"
      : workspaceAppId
      ? "connected-app"
      : workspaceAppsIndexMatch
        ? "apps"
        : location === "/build/invite" || location === "/build/invite/"
          ? "invite"
          : location === "/build/projects/new"
            ? "new-project"
            : projectDetailId
              ? "project-detail"
              : routineDetailId
                ? "routine-detail"
                : location === "/build/routines"
                  ? "routines"
                  : location === "/build/connectors"
                    ? "connectors"
                    : location === "/build/customize"
                      ? "customize"
                      : location.startsWith("/account")
                        ? "account"
                        : "home";
  const plainSurface = surface === "customize";
  const isCodeSurface = surface === "code";
  const isBrowserSurface = surface === "browser";
  const hideMainHeader = isCodeSurface || isBrowserSurface;
  const [chats, setChats] = useState<Chat[]>(loadChats);
  const [drafts, setDrafts] = useState<Record<string, string>>(loadDrafts);
  const [replyingId, setReplyingId] = useState<string | null>(null);
  const [retryGate, setRetryGate] = useState<RetryGateState | null>(null);
  const retryGateSeq = useRef(0);
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [deepResearchActive, setDeepResearchActive] = useState(false);
  const [streamingReply, setStreamingReply] = useState<StreamingReply | null>(null);
  const [rockbotResumeTick, setRockbotResumeTick] = useState(0);
  const [handoffTransition, setHandoffTransition] = useState<{
    handoff: RockbotHandoffView;
    prompt: string;
    chatId: string;
  } | null>(null);
  const resumeReplyRef = useRef<StreamingReply | null>(null);
  const [mobileListOpen, setMobileListOpen] = useState(false);
  const [authOpen, setAuthOpen] = useState(false);
  const [pendingPrompt, setPendingPrompt] = useState("");
  const [showSignInPrompt, setShowSignInPrompt] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [codeSidebarCollapsed, setCodeSidebarCollapsed] = useState(true);
  const sidebarCollapsedRef = useRef(false);
  const sidebarDirtyRef = useRef(false);
  const sidebarPrefsLoadedForRef = useRef<string | null>(null);
  const [showJump, setShowJump] = useState(false);
  useLayoutEffect(() => {
    if (isCodeSurface) setCodeSidebarCollapsed(true);
  }, [isCodeSurface]);
  const [visibleViewportHeight, setVisibleViewportHeight] = useState<number | null>(
    () => {
      const height =
        typeof window !== "undefined" ? window.visualViewport?.height : undefined;
      return height && height > 0 ? Math.round(height) : null;
    },
  );
  const [activePromptId, setActivePromptId] = useState<string | null>(null);
  const railScrollUntilRef = useRef(0);
  const [collectionsVersion, setCollectionsVersion] = useState(0);
  const threadEndRef = useRef<HTMLDivElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const streamStartRef = useRef<HTMLDivElement>(null);
  const messageNodesRef = useRef<Map<string, HTMLDivElement>>(new Map());
  const messageRefCallbacksRef = useRef<
    Map<string, (node: HTMLDivElement | null) => void>
  >(new Map());
  const promptScrollFrameRef = useRef<number | null>(null);
  const suppressAutoBottomUntilRef = useRef(0);
  const stickToBottomRef = useRef(true);
  const streamRef = useRef<StreamingReply | null>(null);
  const pendingDeltas = useRef({ reasoning: "", commentary: "", content: "" });
  const pendingReasoningTurn = useRef<number | undefined>(undefined);
  const pendingCommentaryTurn = useRef<number | undefined>(undefined);
  const rafRef = useRef<number | null>(null);
  const v16FrameRef = useRef<number | null>(null);
  const v16FlushRef = useRef<(() => void) | null>(null);
  const rockbotFrameRef = useRef<number | null>(null);
  const rockbotFlushRef = useRef<(() => void) | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const detachedRef = useRef(false);
  const stoppedRef = useRef(false);
  const mountedRef = useRef(true);
  const openingChatIdRef = useRef<string | null>(null);
  const titleSeedRef = useRef<Map<string, string>>(new Map());
  const titleFallbackRef = useRef<Map<string, string>>(new Map());
  const replyContextRef = useRef<{
    chatId: string;
    history: {
      role: "user" | "assistant";
      content: string;
      attachments?: ChatAttachment[];
    }[];
    userName?: string;
  } | null>(null);
  const chatsRef = useRef(chats);
  const syncedUpdatedRef = useRef<Map<string, number>>(new Map());
  const syncReadyRef = useRef(false);

  useEffect(() => {
    if (location === "/build/new" || location === "/build/new/") {
      navigate("/build", { replace: true });
      return;
    }
    if (routeId && surface === "home") {
      navigate("/build", { replace: true });
    }
  }, [location, navigate, routeId, surface]);

  const activeId = routeId;
  const draftKey = activeId ?? "new";
  const draft = drafts[draftKey] ?? "";
  const setDraft = useCallback(
    (value: string) => {
      setDrafts((prev) => ({ ...prev, [draftKey]: value }));
    },
    [draftKey],
  );

  const seededLinkPromptRef = useRef<string | null>(null);
  useEffect(() => {
    if (!linkPrompt) return;
    if (seededLinkPromptRef.current === search) return;
    seededLinkPromptRef.current = search;
    setDraft(linkPrompt);
    const params = new URLSearchParams();
    if (linkProjectId) params.set("project", linkProjectId);
    const query = params.toString();
    navigate(`/build/new${query ? `?${query}` : ""}`, { replace: true });
  }, [linkPrompt, linkProjectId, search, setDraft, navigate]);

  useEffect(() => {
    if (!user) {
      sidebarPrefsLoadedForRef.current = null;
      return;
    }
    if (sidebarPrefsLoadedForRef.current === user.id) return;
    sidebarPrefsLoadedForRef.current = user.id;
    const collapsed = Boolean(user.uiPreferences?.sidebarCollapsed);
    sidebarCollapsedRef.current = collapsed;
    setSidebarCollapsed(collapsed);
  }, [user]);

  useEffect(() => {
    if (!user) return;
    const flush = () => {
      if (!sidebarDirtyRef.current) return;
      sidebarDirtyRef.current = false;
      void fetch("/api/me/ui-preferences", {
        method: "PUT",
        credentials: "include",
        keepalive: true,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sidebarCollapsed: sidebarCollapsedRef.current,
        }),
      }).then((response) => {
        if (!response.ok) sidebarDirtyRef.current = true;
      }).catch(() => {
        sidebarDirtyRef.current = true;
      });
    };
    const onVisibility = () => {
      if (document.visibilityState === "hidden") flush();
    };
    window.addEventListener("pagehide", flush);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.removeEventListener("pagehide", flush);
      document.removeEventListener("visibilitychange", onVisibility);
      flush();
    };
  }, [user]);

  useEffect(() => {
    if (!user?.id) return;
    let active = true;
    void fetchServerSkills().then(async (remote) => {
      if (!active) return;
      const local = loadCustomSkills();
      if (remote.length === 0 && local.length > 0) {
        await saveServerSkills(local);
        return;
      }
      if (remote.length === 0) return;
      const merged = mergeSkills(local, remote);
      saveCustomSkills(merged);
      if (merged.length !== remote.length) await saveServerSkills(merged);
    });
    return () => {
      active = false;
    };
  }, [user?.id]);

  useEffect(() => {
    if (!user || !pendingPrompt) return;
    if (!draft.trim()) setDraft(pendingPrompt);
    setPendingPrompt("");
    setShowSignInPrompt(false);
  }, [user, pendingPrompt, draft, setDraft]);
  const activeChat = chats.find((chat) => chat.id === activeId) ?? null;
  const detailProject = useMemo(
    () =>
      projectDetailId
        ? loadProjects().find((project) => project.id === projectDetailId) ?? null
        : null,
    [collectionsVersion, projectDetailId],
  );
  const detailRoutine = useMemo(
    () => (routineDetailId ? readCachedRoutine(routineDetailId) : null),
    [collectionsVersion, routineDetailId],
  );

  useEffect(() => {
    const refresh = () => setCollectionsVersion((version) => version + 1);
    window.addEventListener("rocko:projects-updated", refresh);
    window.addEventListener("rocko:routines-updated", refresh);
    return () => {
      window.removeEventListener("rocko:projects-updated", refresh);
      window.removeEventListener("rocko:routines-updated", refresh);
    };
  }, []);
  const isReplying = replyingId !== null && replyingId === activeId;
  const activeStream =
    streamingReply && streamingReply.chatId === activeChat?.id ? streamingReply : null;
  const computerActive = useMemo(() => {
    const computer = activeStream?.rockbot?.view.computer;
    return Boolean(
      computer &&
        (computer.status === "live" || computer.status === "starting"),
    );
  }, [activeStream]);
  const hasMessages = Boolean(activeChat && activeChat.messages.length > 0) || Boolean(activeStream);

  useEffect(() => {
    if (!activeId) return;
    if (resumeReplyRef.current && resumeReplyRef.current.chatId !== activeId) {
      return;
    }
    if (streamRef.current?.chatId === activeId) return;
    let cancelled = false;
    let timer: number | null = null;
    const poll = async () => {
      if (cancelled) return;
      let run;
      try {
        run = await fetchRockbotRun(activeId);
      } catch {
        if (!cancelled) timer = window.setTimeout(poll, 2_000);
        return;
      }
      if (cancelled) return;
      if (!run) {
        const partial = resumeReplyRef.current;
        if (!partial) return;
        const partialEvents = partial.rockbot?.events ?? [];
        const finalEvents = partialEvents.filter(
          (event) =>
            event.type !== "permission_request" &&
            event.type !== "user_input_request",
        );
        const finalView = reduceRockbotEvents(finalEvents);
        const fallback = "RockBot's run was interrupted. Retry to continue.";
        const message: ChatMessage = {
          id: partial.messageId,
          role: "assistant",
          content: finalView.answer.text.trim() || fallback,
          rockbot: storedRockbotTurn(finalView, finalEvents, fallback),
          stopped: true,
          error: true,
        };
        setChats((prev) =>
          prev.map((chat) =>
            chat.id === activeId
              ? {
                  ...chat,
                  updatedAt: Date.now(),
                  messages: chat.messages.some((entry) => entry.id === partial.messageId)
                    ? chat.messages.map((entry) =>
                        entry.id === partial.messageId ? message : entry,
                      )
                    : [...chat.messages, message],
                }
              : chat,
          ),
        );
        resumeReplyRef.current = null;
        abortRef.current = null;
        if (mountedRef.current) {
          setStreamingReply(null);
          setReplyingId(null);
        }
        return;
      }
      if (streamRef.current?.chatId === activeId) return;
      const view = reduceRockbotEvents(run.events);
      const active =
        run.status === "running" ||
        run.status === "awaiting_approval" ||
        run.status === "awaiting_input";
      if (active) {
        const nextReply: StreamingReply = {
          chatId: activeId,
          messageId: run.messageId,
          parts: [],
          rockbot: {
            turnId: view.turnId,
            events: run.events,
            view,
          },
        };
        if (!abortRef.current) abortRef.current = new AbortController();
        if (mountedRef.current) {
          setStreamingReply(nextReply);
          setReplyingId(activeId);
        }
        timer = window.setTimeout(poll, 1_000);
        return;
      }
      const answer = view.answer.text.trim();
      const fallback =
        run.status === "interrupted"
          ? "RockBot's run was interrupted. Retry to continue."
          : run.status === "expired"
            ? "That approval request expired. Retry to continue."
            : run.status === "failed"
              ? "RockBot couldn't finish that. Retry to continue."
              : run.status === "cancelled"
                ? "RockBot stopped that run. Retry to continue."
                : run.error || "";
      const content = answer || fallback;
      if (!content) return;
      const finalEvents =
        run.status === "completed"
          ? run.events
          : run.events.filter(
              (event) =>
                event.type !== "permission_request" &&
                event.type !== "user_input_request",
            );
      const finalView = reduceRockbotEvents(finalEvents);
      const stored = storedRockbotTurn(finalView, finalEvents, fallback);
      const message: ChatMessage = {
        id: run.messageId,
        role: "assistant",
        content,
        rockbot: stored,
        ...(run.status === "completed" ? {} : { stopped: true }),
        ...(run.status === "failed" || run.status === "interrupted" ? { error: true } : {}),
      };
      setChats((prev) =>
        prev.map((chat) =>
          chat.id === activeId
            ? {
                ...chat,
                updatedAt: Date.now(),
                messages: chat.messages.some((entry) => entry.id === run.messageId)
                  ? chat.messages.map((entry) =>
                      entry.id === run.messageId ? message : entry,
                    )
                  : [...chat.messages, message],
              }
            : chat,
        ),
      );
      resumeReplyRef.current = null;
      abortRef.current = null;
      if (mountedRef.current) {
        setStreamingReply(null);
        setReplyingId(null);
      }
    };
    void poll();
    return () => {
      cancelled = true;
      if (timer !== null) window.clearTimeout(timer);
    };
  }, [activeId, activeChat?.id, rockbotResumeTick]);
  const promptIndex = useMemo(() => {
    const messages = activeChat?.messages ?? [];
    const completed: { id: string; label: string }[] = [];
    messages.forEach((message, index) => {
      if (message.role !== "user" || !message.content.trim()) return;
      const answered = messages
        .slice(index + 1)
        .some(
          (next) =>
            next.role === "assistant" &&
            !next.stopped &&
            next.content.trim().length > 0,
        );
      if (!answered) return;
      completed.push({
        id: message.id,
        label: message.content.replace(/\s+/g, " ").trim().slice(0, 90),
      });
    });
    return completed;
  }, [activeChat]);

  const registerMessageNode = useCallback(
    (id: string, node: HTMLDivElement | null) => {
      if (node) messageNodesRef.current.set(id, node);
      else messageNodesRef.current.delete(id);
    },
    [],
  );

  const updateActivePrompt = useCallback(() => {
    if (Date.now() < railScrollUntilRef.current) return;
    if (window.innerWidth < 1280) return;
    const element = scrollRef.current;
    if (!element || promptIndex.length === 0) {
      setActivePromptId(null);
      return;
    }
    const threshold = element.getBoundingClientRect().top + 96;
    let current = promptIndex[0]?.id ?? null;
    for (const prompt of promptIndex) {
      const node = messageNodesRef.current.get(prompt.id);
      if (node && node.getBoundingClientRect().top <= threshold) {
        current = prompt.id;
      }
    }
    setActivePromptId((previous) => (previous === current ? previous : current));
  }, [promptIndex]);

  const scheduleActivePrompt = useCallback(() => {
    if (promptScrollFrameRef.current !== null) return;
    promptScrollFrameRef.current = window.requestAnimationFrame(() => {
      promptScrollFrameRef.current = null;
      updateActivePrompt();
    });
  }, [updateActivePrompt]);

  const messageRefFor = useCallback(
    (id: string) => {
      const callbacks = messageRefCallbacksRef.current;
      const existing = callbacks.get(id);
      if (existing) return existing;
      const callback = (node: HTMLDivElement | null) => {
        registerMessageNode(id, node);
      };
      callbacks.set(id, callback);
      return callback;
    },
    [registerMessageNode],
  );

  const scrollToPrompt = useCallback((id: string) => {
    const element = scrollRef.current;
    const node = messageNodesRef.current.get(id);
    if (!element || !node) return;
    railScrollUntilRef.current = Date.now() + 1_100;
    const top =
      node.getBoundingClientRect().top -
      element.getBoundingClientRect().top +
      element.scrollTop -
      16;
    element.scrollTo({ top: Math.max(0, top), behavior: "smooth" });
    setActivePromptId(id);
  }, []);

  useEffect(() => {
    chatsRef.current = chats;
    saveChats(chats);
  }, [chats]);

  useEffect(() => {
    const flush = () => {
      const reply = streamRef.current;
      const chatsNow = loadChats();
      const chat = chatsNow.find((entry) => entry.id === reply?.chatId);
      if (!reply || !chat) return;
      if (chat.messages.some((entry) => entry.id === reply.messageId)) return;
      if (reply.rockbot) return;
      let partial: ChatMessage | null = null;
      if (reply.v16 && !reply.v16.view.completed) {
        const settled = settleV16Turn(reply.v16.events, reply.v16.view, "cancelled");
        partial = {
          id: reply.messageId,
          role: "assistant",
          content: "",
          v16: storedV16Turn(settled.view, settled.events, ""),
          stopped: true,
        };
      }
      if (!partial) return;
      saveChats(
        chatsNow.map((entry) =>
          entry.id === reply.chatId
            ? { ...entry, updatedAt: Date.now(), messages: [...entry.messages, partial as ChatMessage] }
            : entry,
        ),
      );
    };
    const onVisibility = () => {
      if (document.visibilityState === "hidden") flush();
    };
    window.addEventListener("pagehide", flush);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.removeEventListener("pagehide", flush);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, []);

  useEffect(() => {
    if (userLoading) return;
    if (!user) {
      syncReadyRef.current = false;
      return;
    }

    let active = true;
    syncReadyRef.current = false;
    void (async () => {
      try {
        const remote = await fetchServerChats();
        if (!active) return;
        const local = chatsRef.current;
        const merged = mergeChats(local, remote);
        const remoteById = new Map(remote.map((chat) => [chat.id, chat]));
        const uploads = merged.filter((chat) => {
          const server = remoteById.get(chat.id);
          return !server || chat.updatedAt > server.updatedAt;
        });

        syncedUpdatedRef.current = new Map(
          merged.map((chat) => [chat.id, chat.updatedAt]),
        );
        syncReadyRef.current = true;
        setChats(merged);

        await Promise.all(
          uploads.map((chat) =>
            saveServerChat(chat).catch(() => {
              syncedUpdatedRef.current.delete(chat.id);
            }),
          ),
        );
      } catch {
        if (active) syncReadyRef.current = true;
      }
    })();

    return () => {
      active = false;
    };
  }, [user?.id, userLoading]);

  useEffect(() => {
    if (!user || !syncReadyRef.current) return;
    const timer = window.setTimeout(() => {
      for (const chat of chats) {
        if (syncedUpdatedRef.current.get(chat.id) === chat.updatedAt) continue;
        syncedUpdatedRef.current.set(chat.id, chat.updatedAt);
        void saveServerChat(chat).catch(() => {
          if (syncedUpdatedRef.current.get(chat.id) === chat.updatedAt) {
            syncedUpdatedRef.current.delete(chat.id);
          }
        });
      }
    }, 700);
    return () => window.clearTimeout(timer);
  }, [chats, user?.id]);

  useEffect(() => {
    const timer = window.setTimeout(() => saveDrafts(drafts), 300);
    return () => window.clearTimeout(timer);
  }, [drafts]);

  useEffect(() => {
    const surfaceTitle =
      surface === "home"
        ? "Home"
        : surface === "apps"
          ? "Projects"
          : surface === "new-app"
            ? "New app"
            : surface === "connected-app"
              ? "Workspace"
              : surface === "invite"
                ? "Invite"
                : surface === "new-skill"
                  ? "New Skill"
                  : surface === "new-connector"
                    ? "New Connector"
                    : surface === "code"
                      ? codeWorkspaceId
                        ? "Editor"
                        : "Code"
                      : surface === "browser"
                        ? "Browser"
                        : surface === "new-project"
                          ? "New"
                          : surface === "project-detail"
                            ? detailProject?.name ?? "Project"
                            : surface === "routines"
                              ? "Routines"
                              : surface === "routine-detail"
                                ? detailRoutine?.name ?? "Routine"
                                : surface === "connectors"
                                  ? "Connectors"
                                  : surface === "customize"
                                    ? "Customize"
                                    : surface === "account"
                                      ? "Account"
                                      : null;
    document.title = surfaceTitle
      ? `${surfaceTitle} | Rocko`
      : activeChat
        ? `${activeChat.title} | Rocko`
        : "Rocko";
  }, [activeChat, codeWorkspaceId, detailProject?.name, detailRoutine?.name, surface]);

  const applyPending = useCallback((limit?: number) => {
    const pending = pendingDeltas.current;
    if (!pending.reasoning && !pending.commentary && !pending.content) return;

    const current = streamRef.current;
    if (!current) {
      pendingDeltas.current = { reasoning: "", commentary: "", content: "" };
      pendingReasoningTurn.current = undefined;
      pendingCommentaryTurn.current = undefined;
      return;
    }

    const take = (text: string) =>
      limit === undefined ? text : text.slice(0, Math.max(0, limit));
    const reasoning = take(pending.reasoning);
    const commentary = take(pending.commentary);
    const content = take(pending.content);
    const reasoningTurn = pendingReasoningTurn.current;
    const commentaryTurn = pendingCommentaryTurn.current;
    pendingDeltas.current = {
      reasoning: pending.reasoning.slice(reasoning.length),
      commentary: pending.commentary.slice(commentary.length),
      content: pending.content.slice(content.length),
    };
    if (!pendingDeltas.current.reasoning) {
      pendingReasoningTurn.current = undefined;
    }
    if (!pendingDeltas.current.commentary) {
      pendingCommentaryTurn.current = undefined;
    }

    const parts = [...current.parts];
    const append = (type: "reasoning" | "commentary" | "content", text: string) => {
      if (!text) return;
      const last = parts[parts.length - 1];
      if (last?.type === type) {
        parts[parts.length - 1] = { ...last, text: last.text + text };
      } else {
        parts.push({ type, text });
      }
    };
    if (reasoning) {
      const last = parts[parts.length - 1];
      if (last?.type === "reasoning" && last.turn === reasoningTurn) {
        parts[parts.length - 1] = { ...last, text: last.text + reasoning };
      } else {
        parts.push({
          type: "reasoning",
          text: reasoning,
          ...(reasoningTurn ? { turn: reasoningTurn } : {}),
        });
      }
    }
    if (commentary) {
      const last = parts[parts.length - 1];
      if (
        last?.type === "commentary" &&
        last.turn === commentaryTurn
      ) {
        parts[parts.length - 1] = { ...last, text: last.text + commentary };
      } else {
        parts.push({ type: "commentary", text: commentary, ...(commentaryTurn ? { turn: commentaryTurn } : {}) });
      }
    }
    if (content) {
      const last = parts[parts.length - 1];
      if (last?.type === "content") {
        parts[parts.length - 1] = { ...last, text: last.text + content };
      } else {
        parts.push({ type: "content", text: content });
      }
    }

    const next: StreamingReply = {
      ...current,
      parts,
      lastDeltaAt: Date.now(),
      ...(reasoning || commentary || content ? { phase: undefined } : {}),
    };
    streamRef.current = next;
    if (mountedRef.current) setStreamingReply(next);
  }, []);

  const scheduleFlush = useCallback(() => {
    if (rafRef.current !== null) return;
    const tick = () => {
      rafRef.current = null;
      const pending = pendingDeltas.current;
      const total =
        pending.reasoning.length +
        pending.commentary.length +
        pending.content.length;
      // Reveal in small slices so a fast provider stream still reads like
      // typing instead of a single giant block. ~48 chars per frame is the
      // upper bound; short chunks are shown in full.
      applyPending(
        total > 0 ? Math.min(48, Math.max(4, Math.ceil(total / 20))) : undefined,
      );
      const remainder =
        pendingDeltas.current.reasoning.length +
        pendingDeltas.current.commentary.length +
        pendingDeltas.current.content.length;
      if (remainder > 0) {
        rafRef.current = window.requestAnimationFrame(tick);
      }
    };
    rafRef.current = window.requestAnimationFrame(tick);
  }, [applyPending]);

  const appendDelta = useCallback(
    (
      channel: "reasoning" | "commentary" | "content",
      delta: string,
      turn?: number,
    ) => {
      if (channel === "reasoning" && turn !== undefined) {
        pendingReasoningTurn.current = turn;
      }
      if (channel === "commentary" && turn !== undefined) {
        pendingCommentaryTurn.current = turn;
      }
      pendingDeltas.current[channel] += delta;
      scheduleFlush();
    },
    [scheduleFlush],
  );

  const startSearch = useCallback(
    (search: { id: string; query: string; kind: "web" | "images"; turn?: number }) => {
      if (rafRef.current !== null) {
        window.cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
      applyPending();

      const current = streamRef.current;
      if (!current) return;
      if (current.parts.some((part) => part.type === "search" && part.search.id === search.id)) {
        return;
      }

      const parts: ChatPart[] = [...current.parts];
      parts.push({
        type: "search",
        search: {
          id: search.id,
          query: search.query,
          kind: search.kind,
          status: "searching",
          sources: [],
          ...(search.turn ? { turn: search.turn } : {}),
        },
      });

      const next: StreamingReply = { ...current, parts };
      streamRef.current = next;
      if (mountedRef.current) setStreamingReply(next);
    },
    [applyPending],
  );

  const finishSearch = useCallback(
    (id: string, sources: ChatSource[], error?: string) => {
      const current = streamRef.current;
      if (!current) return;

      const next: StreamingReply = {
        ...current,
        parts: current.parts.map((part) =>
          part.type === "search" && part.search.id === id
            ? {
                ...part,
                search: {
                  ...part.search,
                  status: error ? "error" : "done",
                  sources,
                  error,
                },
              }
            : part,
        ),
      };
      streamRef.current = next;
      if (mountedRef.current) setStreamingReply(next);
    },
    [],
  );

  const startTool = useCallback(
    (tool: {
      id: string;
      name: string;
      label: string;
      doneLabel?: string;
      chain?: string;
      kind?: "mcp";
      turn?: number;
    }) => {
      if (rafRef.current !== null) {
        window.cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
      applyPending();

      const current = streamRef.current;
      if (!current) return;
      if (current.parts.some((part) => part.type === "tool" && part.tool.id === tool.id)) {
        return;
      }

      const next: StreamingReply = {
        ...current,
        parts: [
          ...current.parts,
          {
            type: "tool",
            tool: {
              id: tool.id,
              name: tool.name,
              label: tool.label,
              status: "running",
              ...(tool.doneLabel ? { doneLabel: tool.doneLabel } : {}),
              ...(tool.chain ? { chain: tool.chain } : {}),
              ...(tool.kind ? { kind: tool.kind } : {}),
              ...(tool.turn ? { turn: tool.turn } : {}),
            },
          },
        ],
      };
      streamRef.current = next;
      if (mountedRef.current) setStreamingReply(next);
    },
    [applyPending],
  );

  const startMcpSetup = useCallback(
    (setup: ChatMcpSetup) => {
      if (rafRef.current !== null) {
        window.cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
      applyPending();

      const current = streamRef.current;
      if (!current) return;
      if (current.parts.some((part) => part.type === "mcp" && part.mcp.id === setup.id)) {
        return;
      }

      const next: StreamingReply = {
        ...current,
        parts: [...current.parts, { type: "mcp", mcp: setup }],
      };
      streamRef.current = next;
      if (mountedRef.current) setStreamingReply(next);
    },
    [applyPending],
  );

  const applyArtifact = useCallback(
    (artifact: ChatArtifact) => {
      applyPending();
      const current = streamRef.current;
      if (!current) return;
      const parts = [...current.parts];
      const index = parts.findIndex(
        (part) => part.type === "artifact" && part.artifact.id === artifact.id,
      );
      if (index >= 0) parts[index] = { type: "artifact", artifact };
      else parts.push({ type: "artifact", artifact });
      const next: StreamingReply = { ...current, parts };
      streamRef.current = next;
      if (mountedRef.current) setStreamingReply(next);
    },
    [applyPending],
  );

  const applyConnectorSetup = useCallback(
    (setup: ChatConnectorSetup) => {
      applyPending();
      const current = streamRef.current;
      if (!current) return;
      const parts = [...current.parts];
      if (
        parts.some(
          (part) =>
            part.type === "connector" && part.connector.toolkit === setup.toolkit,
        )
      ) {
        return;
      }
      parts.push({ type: "connector", connector: setup });
      const next: StreamingReply = { ...current, parts };
      streamRef.current = next;
      if (mountedRef.current) setStreamingReply(next);
    },
    [applyPending],
  );

  const finishTool = useCallback(
    (id: string, status: "done" | "error", summary?: string) => {
      const current = streamRef.current;
      if (!current) return;

      const next: StreamingReply = {
        ...current,
        parts: current.parts.map((part) =>
          part.type === "tool" && part.tool.id === id
            ? { ...part, tool: { ...part.tool, status, summary } }
            : part,
        ),
      };
      streamRef.current = next;
      if (mountedRef.current) setStreamingReply(next);
    },
    [],
  );

  const applyTerminal = useCallback(
    (
      terminal: {
        id: string;
        title: string;
        lines: string[];
        turn?: number;
      },
    ) => {
      if (rafRef.current !== null) {
        window.cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
      applyPending();

      const current = streamRef.current;
      if (!current) return;
      const toolIndex = current.parts.findIndex(
        (part) => part.type === "tool" && part.tool.id === terminal.id,
      );
      if (toolIndex >= 0) {
        const parts = [...current.parts];
        const part = parts[toolIndex];
        if (part.type !== "tool") return;
        const previous = part.tool.terminal;
        parts[toolIndex] = {
          ...part,
          tool: {
            ...part.tool,
            terminal: {
              id: terminal.id,
              title: terminal.title || previous?.title || "Terminal",
              lines: [...(previous?.lines ?? []), ...terminal.lines],
              ...(terminal.turn !== undefined ? { turn: terminal.turn } : {}),
            },
          },
        };
        const next: StreamingReply = { ...current, parts };
        streamRef.current = next;
        if (mountedRef.current) setStreamingReply(next);
        return;
      }
      const index = current.parts.findIndex(
        (part) => part.type === "terminal" && part.terminal.id === terminal.id,
      );
      const parts = [...current.parts];
      if (index >= 0) {
        const part = parts[index];
        if (part.type !== "terminal") return;
        parts[index] = {
          type: "terminal",
          terminal: {
            ...part.terminal,
            title: terminal.title || part.terminal.title,
            lines: [...part.terminal.lines, ...terminal.lines],
          },
        };
      } else {
        parts.push({ type: "terminal", terminal });
      }

      const next: StreamingReply = { ...current, parts };
      streamRef.current = next;
      if (mountedRef.current) setStreamingReply(next);
    },
    [applyPending],
  );

  const applyNotice = useCallback((text: string) => {
    const current = streamRef.current;
    if (!current) return;
    const next: StreamingReply = { ...current, notice: text };
    streamRef.current = next;
    if (mountedRef.current) setStreamingReply(next);
  }, []);

  const applyPhase = useCallback((phase: string, label?: string) => {
    const current = streamRef.current;
    if (!current) return;
    const next: StreamingReply = {
      ...current,
      phase: label?.trim() || (phase === "planning" ? "Planning" : "Working on it"),
    };
    streamRef.current = next;
    if (mountedRef.current) setStreamingReply(next);
  }, []);

  const applyActivity = useCallback(
    (activity: ChatActivity) => {
      if (rafRef.current !== null) {
        window.cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
      applyPending();

      const current = streamRef.current;
      if (!current) return;
      const index = current.parts.findIndex(
        (part) => part.type === "activity" && part.activity.id === activity.id,
      );
      const parts = [...current.parts];
      if (index >= 0) {
        const previous = parts[index];
        if (previous.type !== "activity") return;
        parts[index] = {
          type: "activity",
          activity: { ...previous.activity, ...activity },
        };
      } else {
        parts.push({ type: "activity", activity });
      }

      const next: StreamingReply = { ...current, parts };
      streamRef.current = next;
      if (mountedRef.current) setStreamingReply(next);
    },
    [applyPending],
  );

  const applyCommentary = useCallback(
    (text: string, turn?: number) => {
      if (rafRef.current !== null) {
        window.cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
      applyPending();

      const current = streamRef.current;
      if (!current) return;
      const parts = [...current.parts];
      const last = parts[parts.length - 1];
      if (last?.type === "commentary" && last.turn === turn) {
        parts[parts.length - 1] = {
          type: "commentary",
          text: `${last.text}\n\n${text}`,
          ...(turn ? { turn } : {}),
        };
      } else {
        parts.push({ type: "commentary", text, ...(turn ? { turn } : {}) });
      }
      const next: StreamingReply = { ...current, parts, lastDeltaAt: Date.now() };
      streamRef.current = next;
      if (mountedRef.current) setStreamingReply(next);
    },
    [applyPending],
  );

  const applyCommentaryDelta = useCallback(
    (delta: string, turn?: number) => {
      if (!delta) return;
      if (
        turn !== undefined &&
        pendingCommentaryTurn.current !== undefined &&
        turn !== pendingCommentaryTurn.current
      ) {
        if (rafRef.current !== null) {
          window.cancelAnimationFrame(rafRef.current);
          rafRef.current = null;
        }
        applyPending();
      }
      appendDelta("commentary", delta, turn);
    },
    [appendDelta, applyPending],
  );

  const applyCommentaryMeta = useCallback(
    (turn: number, hasTools: boolean) => {
      applyPending();
      const current = streamRef.current;
      if (!current) return;
      const parts = current.parts.map((part) =>
        part.type === "commentary" && part.turn === turn
          ? { ...part, process: hasTools }
          : part,
      );
      const next: StreamingReply = { ...current, parts };
      streamRef.current = next;
      if (mountedRef.current) setStreamingReply(next);
    },
    [applyPending],
  );

  const applyPromoteCommentary = useCallback(
    (text: string, turn?: number) => {
      if (rafRef.current !== null) {
        window.cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
      applyPending();

      const current = streamRef.current;
      if (!current) return;
      const parts: ChatPart[] = current.parts.filter(
        (part) => part.type !== "content",
      );
      const finalText = text.trim();
      // Promote exactly the commentary segment from the final model round.
      // Falling back to the last commentary is only for older servers.
      let index = -1;
      if (turn !== undefined) {
        for (let cursor = parts.length - 1; cursor >= 0; cursor -= 1) {
          const part = parts[cursor];
          if (part.type === "commentary" && part.turn === turn) {
            index = cursor;
            break;
          }
        }
      }
      if (index < 0 && turn === undefined) {
        for (let cursor = parts.length - 1; cursor >= 0; cursor -= 1) {
          if (parts[cursor].type === "commentary") {
            index = cursor;
            break;
          }
        }
      }
      if (index >= 0) {
        const previous = parts[index];
        if (previous.type === "commentary") {
          parts[index] = {
            type: "content",
            text: finalText || previous.text,
          };
        }
      } else if (finalText) {
        parts.push({ type: "content", text: finalText });
      }
      const next: StreamingReply = { ...current, parts, lastDeltaAt: Date.now() };
      streamRef.current = next;
      if (mountedRef.current) setStreamingReply(next);
    },
    [applyPending],
  );

  const applyVerification = useCallback((verification: ChatVerification) => {
    const current = streamRef.current;
    if (!current) return;
    const next: StreamingReply = { ...current, verification };
    streamRef.current = next;
    if (mountedRef.current) setStreamingReply(next);
  }, []);

  const applyPlan = useCallback(
    (decision: RouteDecision) => {
      if (rafRef.current !== null) {
        window.cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
      applyPending();

      const current = streamRef.current;
      if (!current) return;
      if (
        current.parts.some(
          (part) => part.type === "decision" && part.decision.kind !== "research",
        )
      ) {
        return;
      }

      const next: StreamingReply = {
        ...current,
        parts: [{ type: "decision", decision }, ...current.parts],
      };
      streamRef.current = next;
      if (mountedRef.current) setStreamingReply(next);
    },
    [applyPending],
  );

  const applyTriageStart = useCallback(
    (agent: { id: string; label: string }) => {
      if (rafRef.current !== null) {
        window.cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
      applyPending();

      const current = streamRef.current;
      if (!current) return;
      const index = current.parts.findIndex((part) => part.type === "triage");
      const existing =
        index >= 0
          ? (current.parts[index] as Extract<ChatPart, { type: "triage" }>).triage
          : null;
      const agents = existing?.agents ?? [];
      if (agents.some((entry) => entry.id === agent.id)) return;

      const triage: ChatTriage = {
        ...(existing ?? {}),
        agents: [
          ...agents,
          { id: agent.id, label: agent.label, status: "running" as const },
        ],
      };
      const parts = [...current.parts];
      if (index >= 0) parts[index] = { type: "triage", triage };
      else parts.unshift({ type: "triage", triage });

      const next: StreamingReply = { ...current, parts };
      streamRef.current = next;
      if (mountedRef.current) setStreamingReply(next);
    },
    [applyPending],
  );

  const applyTriageAgent = useCallback(
    (agent: TriageAgent) => {
      const current = streamRef.current;
      if (!current) return;
      const index = current.parts.findIndex((part) => part.type === "triage");
      const existing =
        index >= 0
          ? (current.parts[index] as Extract<ChatPart, { type: "triage" }>).triage
          : null;
      const triage: ChatTriage = existing ?? { agents: [] };
      const agents = triage.agents.some((entry) => entry.id === agent.id)
        ? triage.agents.map((entry) => (entry.id === agent.id ? agent : entry))
        : [...triage.agents, agent];
      const nextTriage: ChatTriage = { ...triage, agents };
      const parts = [...current.parts];
      if (index >= 0) parts[index] = { type: "triage", triage: nextTriage };
      else parts.unshift({ type: "triage", triage: nextTriage });

      const next: StreamingReply = { ...current, parts };
      streamRef.current = next;
      if (mountedRef.current) setStreamingReply(next);
    },
    [],
  );

  const applyTriageDone = useCallback(
    (summary: TriageSummary, latencyMs: number) => {
      const current = streamRef.current;
      if (!current) return;
      const index = current.parts.findIndex((part) => part.type === "triage");
      const existing =
        index >= 0
          ? (current.parts[index] as Extract<ChatPart, { type: "triage" }>).triage
          : null;
      const triage: ChatTriage = {
        ...(existing ?? { agents: [] }),
        summary,
        latencyMs,
      };
      const parts = [...current.parts];
      if (index >= 0) parts[index] = { type: "triage", triage };
      else parts.unshift({ type: "triage", triage });

      const next: StreamingReply = { ...current, parts };
      streamRef.current = next;
      if (mountedRef.current) setStreamingReply(next);
    },
    [],
  );

  const applyResearchDecision = useCallback(
    (needed: boolean, latencyMs: number) => {
      if (rafRef.current !== null) {
        window.cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
      applyPending();

      const current = streamRef.current;
      if (!current) return;

      const parts = [...current.parts];
      let lastSearch = -1;
      parts.forEach((part, index) => {
        if (part.type === "search") lastSearch = index;
      });
      const after = lastSearch >= 0 ? parts[lastSearch + 1] : undefined;
      if (
        after?.type === "decision" &&
        after.decision.kind === "research"
      ) {
        return;
      }

      const decisionPart: ChatPart = {
        type: "decision",
        decision: { kind: "research", needed, latencyMs },
      };
      if (lastSearch >= 0) parts.splice(lastSearch + 1, 0, decisionPart);
      else parts.push(decisionPart);

      const next: StreamingReply = { ...current, parts };
      streamRef.current = next;
      if (mountedRef.current) setStreamingReply(next);
    },
    [applyPending],
  );

  const applyFormat = useCallback((format: "markdown" | "code" | "visual") => {
    const current = streamRef.current;
    if (!current) return;
    const next: StreamingReply = { ...current, format };
    streamRef.current = next;
    if (mountedRef.current) setStreamingReply(next);
  }, []);

  const applyAnswerReset = useCallback(
    (turn?: number) => {
      if (rafRef.current !== null) {
        window.cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
      applyPending();

      const current = streamRef.current;
      if (!current) return;
      const parts = current.parts.filter((part) => {
        if (part.type === "content") return false;
        if (turn !== undefined && part.type === "commentary" && part.turn === turn) {
          return false;
        }
        if (turn === undefined && part.type === "commentary") {
          // A reset without a turn can only be the last streamed draft.
          return true;
        }
        return true;
      });
      const next: StreamingReply = { ...current, parts, phase: undefined };
      streamRef.current = next;
      if (mountedRef.current) setStreamingReply(next);
    },
    [applyPending],
  );

  const applyReplace = useCallback(
    (text: string, turn?: number) => {
      if (rafRef.current !== null) {
        window.cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
      applyPending();

      const current = streamRef.current;
      if (!current) return;
      let lastContentIndex = -1;
      current.parts.forEach((part, index) => {
        if (part.type === "content") lastContentIndex = index;
      });
      if (lastContentIndex >= 0) {
        const parts: ChatPart[] = [];
        current.parts.forEach((part, index) => {
          if (part.type !== "content") {
            parts.push(part);
          } else if (index === lastContentIndex) {
            parts.push({ type: "content", text });
          }
        });
        const next: StreamingReply = { ...current, parts };
        streamRef.current = next;
        if (mountedRef.current) setStreamingReply(next);
        return;
      }
      const parts: ChatPart[] = [...current.parts];
      let index = -1;
      if (turn !== undefined) {
        for (let cursor = parts.length - 1; cursor >= 0; cursor -= 1) {
          const part = parts[cursor];
          if (part.type === "commentary" && part.turn === turn) {
            index = cursor;
            break;
          }
        }
      }
      if (index < 0 && turn === undefined) {
        for (let cursor = parts.length - 1; cursor >= 0; cursor -= 1) {
          if (parts[cursor].type === "commentary") {
            index = cursor;
            break;
          }
        }
      }
      if (index >= 0) {
        parts[index] = { type: "content", text };
      } else {
        parts.push({ type: "content", text });
      }
      const next: StreamingReply = { ...current, parts };
      streamRef.current = next;
      if (mountedRef.current) setStreamingReply(next);
    },
    [applyPending],
  );

  const applyPatch = useCallback((edits: { find: string; replace: string }[]) => {
    const current = streamRef.current;
    if (!current || edits.length === 0) return;
    const parts = current.parts.map((part) => {
      if (part.type !== "content") return part;
      let text = part.text;
      for (const edit of edits) {
        const index = text.indexOf(edit.find);
        if (index >= 0) {
          text = `${text.slice(0, index)}${edit.replace}${text.slice(index + edit.find.length)}`;
        }
      }
      return { ...part, text };
    });
    const next: StreamingReply = { ...current, parts };
    streamRef.current = next;
    if (mountedRef.current) setStreamingReply(next);
  }, []);

  const applyDone = useCallback(
    (info: { usage?: unknown; turns?: number; durationMs?: number }) => {
      const current = streamRef.current;
      if (!current) return;
      const usage = parseUsage(info.usage);
      streamRef.current = {
        ...current,
        ...(usage ? { usage } : {}),
        ...(typeof info.turns === "number" ? { turns: info.turns } : {}),
        ...(typeof info.durationMs === "number"
          ? { durationMs: info.durationMs }
          : {}),
      };
    },
    [],
  );

  const finalizeStream = useCallback(
    (options?: { error?: string; block?: ChatBlock; text?: string }) => {
      if (detachedRef.current) {
        detachedRef.current = false;
        return;
      }
      const stopped = stoppedRef.current;
      stoppedRef.current = false;
      const normalText = options?.text?.trim() || "";

      if (rafRef.current !== null) {
        window.cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
      if (v16FrameRef.current !== null) {
        window.cancelAnimationFrame(v16FrameRef.current);
        v16FrameRef.current = null;
      }
      v16FlushRef.current?.();
      v16FlushRef.current = null;
      if (rockbotFrameRef.current !== null) {
        window.cancelAnimationFrame(rockbotFrameRef.current);
        rockbotFrameRef.current = null;
      }
      rockbotFlushRef.current?.();
      rockbotFlushRef.current = null;
      applyPending();

      const reply = streamRef.current;
      streamRef.current = null;
      pendingDeltas.current = { reasoning: "", commentary: "", content: "" };
      pendingReasoningTurn.current = undefined;
      pendingCommentaryTurn.current = undefined;
      abortRef.current = null;

      if (!mountedRef.current) return;

      setReplyingId(null);
      setStreamingReply(null);
      if (!reply) return;

      if (reply.rockbot) {
        const events = reply.rockbot.events;
        const incomplete =
          !stopped &&
          !options?.error &&
          !options?.block &&
          !normalText &&
          !events.some((event) => event.type === "final") &&
          !events.some((event) => event.type === "turn_end") &&
          !events.some((event) => event.type === "error");
        if (incomplete) {
          resumeReplyRef.current = reply;
          setRockbotResumeTick((value) => value + 1);
          return;
        }
        const settled = settleRockbotTurn(
          events,
          reply.rockbot.view,
          stopped ? "cancelled" : "error",
        );
        const view = settled.view;
        const answerText = view.answer.text.trim();
        const errorText =
          stopped ? "" : view.error?.message.trim() || options?.error?.trim() || "";
        if (!answerText && !errorText && !normalText && settled.events.length === 0) {
          return;
        }
        const stored = storedRockbotTurn(
          view,
          settled.events,
          normalText || errorText,
        );
        const content = answerText || normalText || errorText;
        const usage = view.usage
          ? {
              promptTokens: view.usage.promptTokens,
              completionTokens: view.usage.completionTokens,
              totalTokens: view.usage.totalTokens,
              costUsd: view.usage.costUsd,
              ...(view.model ? { model: view.model } : {}),
            }
          : undefined;
        const message: ChatMessage = {
          id: reply.messageId,
          role: "assistant",
          content,
          rockbot: stored,
          ...(stopped && !answerText && !normalText ? { stopped: true } : {}),
          ...(errorText && !answerText && !normalText ? { error: true } : {}),
          ...(usage ? { usage } : {}),
          ...(view.completed ? { durationMs: view.completed.durationMs } : {}),
        };
        setChats((prev) =>
          prev.map((chat) =>
            chat.id === reply.chatId
              ? {
                  ...chat,
                  updatedAt: Date.now(),
                  messages: [...chat.messages, message],
                }
              : chat,
          ),
        );
        const titleSeed = titleSeedRef.current.get(reply.chatId);
        if (titleSeed && content.trim().length > 0) {
          void generateChatTitle(titleSeed, content).then((title) => {
            if (!title) return;
            titleSeedRef.current.delete(reply.chatId);
            titleFallbackRef.current.delete(reply.chatId);
            setChats((prev) =>
              prev.map((chat) =>
                chat.id === reply.chatId &&
                chat.title.trim().toLowerCase() === (titleFallbackRef.current.get(reply.chatId) ?? titleFromMessage(titleSeed)).trim().toLowerCase()
                  ? { ...chat, title, updatedAt: Date.now() }
                  : chat,
              ),
            );
          });
        }
        if (view.handoff && !stopped && !errorText && !options?.block) {
          const lastUser = [...(replyContextRef.current?.history ?? [])]
            .reverse()
            .find((entry) => entry.role === "user");
          setHandoffTransition({
            handoff: view.handoff,
            prompt: lastUser?.content ?? "",
            chatId: reply.chatId,
          });
        }
        return;
      }

      if (reply.v16) {
        const settled = reply.v16.view.completed
          ? { events: reply.v16.events, view: reply.v16.view }
          : settleV16Turn(
              reply.v16.events,
              reply.v16.view,
              stopped ? "cancelled" : "error",
            );
        const view = settled.view;
        const answerText = view.answer.text.trim();
        const errorText =
          stopped ? "" : view.error?.message.trim() || options?.error?.trim() || "";
        if (!answerText && !errorText && !normalText && settled.events.length === 0) {
          return;
        }
        const stored = storedV16Turn(view, settled.events, normalText || errorText);
        const content = answerText || normalText || errorText;
        const usage = view.usage
          ? {
              promptTokens: view.usage.promptTokens,
              completionTokens: view.usage.completionTokens,
              totalTokens: view.usage.totalTokens,
              costUsd: view.usage.costUsd,
              ...(view.model ? { model: view.model } : {}),
            }
          : undefined;
        const message: ChatMessage = {
          id: reply.messageId,
          role: "assistant",
          content,
          v16: stored,
          ...(stopped && !answerText && !normalText ? { stopped: true } : {}),
          ...(errorText && !answerText && !normalText ? { error: true } : {}),
          ...(usage ? { usage } : {}),
          ...(view.completed
            ? { durationMs: view.completed.durationMs }
            : {}),
        };
        setChats((prev) =>
          prev.map((chat) =>
            chat.id === reply.chatId
              ? {
                  ...chat,
                  updatedAt: Date.now(),
                  messages: [...chat.messages, message],
                }
              : chat,
          ),
        );

        const titleSeed = titleSeedRef.current.get(reply.chatId);
        if (titleSeed && content.trim().length > 0) {
          void generateChatTitle(titleSeed, content).then((title) => {
            if (!title) return;
            titleSeedRef.current.delete(reply.chatId);
            titleFallbackRef.current.delete(reply.chatId);
            setChats((prev) =>
              prev.map((chat) =>
                chat.id === reply.chatId &&
                chat.title.trim().toLowerCase() === (titleFallbackRef.current.get(reply.chatId) ?? titleFromMessage(titleSeed)).trim().toLowerCase()
                  ? { ...chat, title, updatedAt: Date.now() }
                  : chat,
              ),
            );
          });
        }
        return;
      }

      const mappedParts: ChatPart[] = options?.block
        ? [{ type: "blocked", block: options.block }]
        : reply.parts.map((part) => {
            if (part.type === "search" && part.search.status === "searching") {
              return {
                ...part,
                search: { ...part.search, status: "error", error: "Search stopped." },
              };
            }
            if (part.type === "tool" && part.tool.status === "running") {
              return {
                ...part,
                tool: { ...part.tool, status: "error", summary: "Stopped." },
              };
            }
            if (part.type === "activity" && part.activity.status === "running") {
              return {
                ...part,
                activity: {
                  ...part.activity,
                  status: "error",
                  detail: part.activity.detail || "Stopped.",
                },
              };
            }
            if (part.type === "content") {
              return { ...part, text: cleanCitations(part.text) };
            }
            return part;
          });
      const parts: ChatPart[] = stopped
        ? mappedParts.map((part) =>
            part.type === "content"
              ? { ...part, text: truncateAtPunctuation(part.text) }
              : part,
          )
        : mappedParts;
      const contentParts = parts.filter(
        (part): part is Extract<ChatPart, { type: "content" }> =>
          part.type === "content",
      );
      if (contentParts.length > 1) {
        const merged = contentParts.map((part) => part.text).join("\n\n").trim();
        let placed = false;
        for (let index = parts.length - 1; index >= 0; index -= 1) {
          if (parts[index].type === "content") {
            if (!placed) {
              parts[index] = { type: "content", text: merged };
              placed = true;
            } else {
              parts.splice(index, 1);
            }
          }
        }
      }
      // If the connection ended after the final commentary was streamed but
      // before the promote/replace event arrived, keep that text as the
      // answer instead of dropping it and showing a generic error.
      if (!options?.block && !options?.error && !stopped) {
        const hasContentPart = parts.some((part) => part.type === "content");
        if (!hasContentPart) {
          for (let index = parts.length - 1; index >= 0; index -= 1) {
            const part = parts[index];
            if (part.type === "commentary" && part.text.trim().length > 0) {
              parts[index] = { type: "content", text: part.text };
              break;
            }
          }
        }
      }
      const content = options?.block
        ? options.block.title
        : parts
            .filter(
              (part): part is Extract<ChatPart, { type: "content" }> => part.type === "content",
            )
            .map((part) => part.text)
            .join("\n\n")
            .trim();
      const reasoning = parts
        .filter((part): part is Extract<ChatPart, { type: "reasoning" }> => part.type === "reasoning")
        .map((part) => part.text)
        .join("\n\n")
        .trim();

      if (
        !reasoning &&
        !content &&
        !normalText &&
        parts.length === 0 &&
        !options?.error &&
        !options?.block &&
        !stopped
      ) {
        return;
      }

      const errorText = options?.error?.trim();
      const fallback = parts.some((part) => part.type === "search")
        ? "I found some sources but didn't finish the answer. Ask me to continue."
        : "Rocko couldn't reply right now. Please try again.";
      const stoppedEmpty = stopped && !content && !options?.block;
      const message: ChatMessage = {
        id: reply.messageId,
        role: "assistant",
        content: stoppedEmpty ? "" : content || normalText || errorText || fallback,
        ...(!stoppedEmpty && reasoning ? { reasoning } : {}),
        ...(parts.length > 0 ? { parts } : {}),
        ...(!stoppedEmpty && reply.notice && !options?.block ? { notice: reply.notice } : {}),
        ...(!stoppedEmpty &&
        (reply.format === "visual" || looksLikeAdaptiveUi(content))
          ? { ui: true }
          : {}),
        ...(errorText && content && !normalText ? { error: true } : {}),
        ...(stopped ? { stopped: true } : {}),
        ...(reply.usage ? { usage: reply.usage } : {}),
        ...(typeof reply.turns === "number" ? { turns: reply.turns } : {}),
        ...(typeof reply.durationMs === "number"
          ? { durationMs: reply.durationMs }
          : {}),
        ...(reply.verification ? { verification: reply.verification } : {}),
      };

      setChats((prev) =>
        prev.map((chat) =>
          chat.id === reply.chatId
            ? {
                ...chat,
                ...(options?.block && chat.messages.length <= 1
                  ? { title: "Blocked Chat" }
                  : {}),
                updatedAt: Date.now(),
                messages: [...chat.messages, message],
              }
            : chat,
        ),
      );

      const titleSeed = titleSeedRef.current.get(reply.chatId);
      if (
        titleSeed &&
        !options?.block &&
        !errorText &&
        !stopped &&
        content.trim().length > 0
      ) {
        void generateChatTitle(titleSeed, content).then((title) => {
          if (!title) return;
          titleSeedRef.current.delete(reply.chatId);
          titleFallbackRef.current.delete(reply.chatId);
          setChats((prev) =>
            prev.map((chat) =>
              chat.id === reply.chatId && chat.title.trim().toLowerCase() === (titleFallbackRef.current.get(reply.chatId) ?? titleFromMessage(titleSeed)).trim().toLowerCase()
                ? { ...chat, title, updatedAt: Date.now() }
                : chat,
            ),
          );
        });
      }

      const context = replyContextRef.current;
      void context;
    },
    [applyPending],
  );

  const beginReply = useCallback(
    (
      chatId: string,
      history: ChatMessage[],
      attachments: ChatAttachment[] = [],
      options?: { deepResearch?: boolean; projectId?: string; computerMode?: boolean },
    ) => {
      setReplyingId(chatId);
      stickToBottomRef.current = true;
      setShowJump(false);
      stoppedRef.current = false;
      detachedRef.current = false;

      const controller = new AbortController();
      abortRef.current?.abort();
      abortRef.current = controller;
      if (v16FrameRef.current !== null) {
        window.cancelAnimationFrame(v16FrameRef.current);
        v16FrameRef.current = null;
      }
      v16FlushRef.current = null;
      if (rockbotFrameRef.current !== null) {
        window.cancelAnimationFrame(rockbotFrameRef.current);
        rockbotFrameRef.current = null;
      }
      rockbotFlushRef.current = null;
      const nextReply: StreamingReply = {
        chatId,
        messageId: `m-${Date.now()}-reply`,
        parts: [],
        rockbot: {
          turnId: "",
          events: [],
          view: createRockbotView(),
        },
      };
      streamRef.current = nextReply;
      pendingDeltas.current = { reasoning: "", commentary: "", content: "" };
      pendingReasoningTurn.current = undefined;
      pendingCommentaryTurn.current = undefined;
      setStreamingReply(nextReply);
      const rockbotEvents: RockbotEvent[] = [];

      const wireHistory = history
        .filter((message) => message.content.trim().length > 0)
        .map((message) => ({
          role: message.role,
          content: message.content,
          ...(message.attachments && message.attachments.length > 0
            ? { attachments: message.attachments }
            : {}),
        }));
      replyContextRef.current = { chatId, history: wireHistory, userName };
      const project = options?.projectId
        ? loadProjects().find((entry) => entry.id === options.projectId) ?? null
        : null;
      const projectSkill = project
        ? {
            id: `project-${project.id}`,
            name: `Project: ${project.name}`,
            description: project.description.slice(0, 240),
            instructions: project.description
              ? `Work on the project "${project.name}". Goal: ${project.description}. Use the attached project files when relevant.`
              : `Work on the project "${project.name}". Use the attached project files when relevant.`,
            enabled: true,
            ...(project.files.length > 0
              ? {
                  attachments: project.files.map((file) => ({
                    id: file.id,
                    name: file.name,
                    type: file.type,
                    size: file.size,
                    kind: "file" as const,
                    ...(file.text ? { text: file.text } : {}),
                  })),
                }
              : {}),
          }
        : null;
      const skillCapabilities = [
        ...(projectSkill ? [projectSkill] : []),
        ...loadCustomSkills()
          .filter((skill) => skill.enabled)
          .map((skill) => ({
            id: skill.id,
            name: skill.name,
            description: skill.instructions.slice(0, 240),
            instructions: skill.instructions,
            enabled: true,
            ...(skill.attachments && skill.attachments.length > 0
              ? { attachments: skill.attachments }
              : {}),
          })),
      ];

      const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
      let latestRockbotView: RockbotTurnState | null = null;
      let lastRockbotFlushAt = 0;
      const flushRockbot = () => {
        if (!latestRockbotView) return;
        const current = streamRef.current;
        if (!current) return;
        const next: StreamingReply = {
          ...current,
          rockbot: {
            turnId: latestRockbotView.turnId,
            events: rockbotEvents,
            view: latestRockbotView,
          },
          lastDeltaAt: Date.now(),
        };
        streamRef.current = next;
        lastRockbotFlushAt = performance.now();
        if (mountedRef.current) setStreamingReply(next);
      };
      rockbotFlushRef.current = flushRockbot;
      const rockbotSkillCapabilities = skillCapabilities.map((skill) => ({
        id: skill.id.slice(0, 80),
        name: skill.name.slice(0, 60),
        ...(skill.description ? { description: skill.description.slice(0, 300) } : {}),
        instructions: skill.instructions.slice(0, 2_000),
        enabled: skill.enabled,
        ...(skill.attachments && skill.attachments.length > 0
          ? {
              attachments: skill.attachments.map((attachment) => ({
                id: attachment.id,
                name: attachment.name,
                type: attachment.type,
                size: attachment.size,
                kind: attachment.type.startsWith("image/")
                  ? ("image" as const)
                  : ("file" as const),
                ...(attachment.text ? { text: attachment.text } : {}),
              })),
            }
          : {}),
      }));
      void streamRockbotReply(
        {
          messages: wireHistory,
          ...(userName ? { userName } : {}),
          ...(attachments.length > 0 ? { attachments } : {}),
          ...(rockbotSkillCapabilities.length > 0
            ? { skillCapabilities: rockbotSkillCapabilities }
            : {}),
          ...(timeZone ? { timeZone } : {}),
          ...(options?.deepResearch ? { researchMode: true } : {}),
          ...(options?.computerMode ? { computerMode: true } : {}),
          chatId,
          messageId: nextReply.messageId,
        },
        controller.signal,
        {
          onEvent: (event, view) => {
            rockbotEvents.push(event);
            latestRockbotView = view;
            if (!ROCKBOT_DELTA_EVENTS.has(event.type)) {
              if (rockbotFrameRef.current !== null) {
                window.cancelAnimationFrame(rockbotFrameRef.current);
                rockbotFrameRef.current = null;
              }
              flushRockbot();
              return;
            }
            if (rockbotFrameRef.current !== null) return;
            const tick = () => {
              rockbotFrameRef.current = null;
              const wait = 16 - (performance.now() - lastRockbotFlushAt);
              if (wait > 0) {
                rockbotFrameRef.current = window.requestAnimationFrame(tick);
                return;
              }
              flushRockbot();
            };
            rockbotFrameRef.current = window.requestAnimationFrame(tick);
          },
        },
      )
        .then(() => {
          if (abortRef.current === controller) finalizeStream();
        })
        .catch((error: unknown) => {
          if (controller.signal.aborted) {
            if (abortRef.current === controller) finalizeStream();
            return;
          }
          if (error instanceof RockbotRequestError && error.code === "sensitive_content") {
            if (abortRef.current === controller) finalizeStream({ block: MODEL_SAFETY_BLOCK });
            return;
          }
          if (error instanceof RockbotRequestError && error.code === "mental_health") {
            if (abortRef.current === controller) {
              finalizeStream({ block: mentalHealthBlock(crisisSupportFrom(error.details)) });
            }
            return;
          }
          if (error instanceof RockbotRequestError && error.code === "unhelpful_prompt") {
            if (abortRef.current === controller) {
              finalizeStream({ text: UTILITY_PROTOCOL_REPLY });
            }
            return;
          }
          const blockByCode: Record<string, ChatBlock> = {
            safety: SAFETY_BLOCK,
            integrity: MODEL_SAFETY_BLOCK,
            illegal: ILLEGAL_BLOCK,
            minor_safety: MINOR_SAFETY_BLOCK,
            sexual: SEXUAL_BLOCK,
            copyright: COPYRIGHT_BLOCK,
            copyright_output: COPYRIGHT_OUTPUT_BLOCK,
            evasion: MODEL_SAFETY_BLOCK,
            high_stakes: HIGH_STAKES_BLOCK,
            output_safety: MODEL_SAFETY_BLOCK,
          };
          if (error instanceof RockbotRequestError && error.code && blockByCode[error.code]) {
            if (abortRef.current === controller) {
              finalizeStream({ block: blockByCode[error.code] });
            }
            return;
          }
          const message =
            error instanceof Error && error.message.trim()
              ? error.message
              : "RockBot couldn't reply right now. Please try again.";
          if (abortRef.current === controller) finalizeStream({ error: message });
        });
      if (!legacy) return;

      void streamMarcoReply(wireHistory, controller.signal, {
        userName,
        attachments,
        skills: customSkillPrompts(loadCustomSkills()),
        ...(skillCapabilities.length > 0 ? { skillCapabilities } : {}),
        timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        ...(options?.deepResearch ? { researchMode: true } : {}),
        onReasoning: (delta) => appendDelta("reasoning", delta),
        onReasoningDelta: (delta, turn) => appendDelta("reasoning", delta, turn),
        onContent: (delta) => appendDelta("content", delta),
        onCommentary: applyCommentary,
        onCommentaryDelta: applyCommentaryDelta,
        onCommentaryMeta: applyCommentaryMeta,
        onPromoteCommentary: applyPromoteCommentary,
        onAnswerReset: applyAnswerReset,
        onPlan: applyPlan,
        onFormat: applyFormat,
        onPatch: applyPatch,
        onReplace: applyReplace,
        onResearchDecision: applyResearchDecision,
        onTriageStart: applyTriageStart,
        onTriageAgent: applyTriageAgent,
        onTriageDone: applyTriageDone,
        onActivity: applyActivity,
        onVerification: applyVerification,
        onSearchStart: startSearch,
        onSearchResults: (id, sources) => finishSearch(id, sources),
        onSearchError: (id, message) => finishSearch(id, [], message),
        onToolStart: startTool,
        onToolResult: finishTool,
        onMcpSetup: startMcpSetup,
        onArtifact: applyArtifact,
        onConnectorSetup: applyConnectorSetup,
        onTerminal: applyTerminal,
        onNotice: applyNotice,
        onPhase: applyPhase,
        onDone: applyDone,
      })
        .then(() => {
          if (abortRef.current === controller) finalizeStream();
        })
        .catch((error: unknown) => {
          if (controller.signal.aborted) {
            if (abortRef.current === controller) finalizeStream();
            return;
          }
          if (error instanceof MarcoRequestError && error.code === "sensitive_content") {
            if (abortRef.current === controller) finalizeStream({ block: MODEL_SAFETY_BLOCK });
            return;
          }
          if (error instanceof MarcoRequestError && error.code === "mental_health") {
            if (abortRef.current === controller) {
              finalizeStream({ block: mentalHealthBlock(crisisSupportFrom(error.details)) });
            }
            return;
          }
          if (error instanceof MarcoRequestError && error.code === "unhelpful_prompt") {
            if (abortRef.current === controller) {
              finalizeStream({ text: UTILITY_PROTOCOL_REPLY });
            }
            return;
          }
          const blockByCode: Record<string, ChatBlock> = {
            safety: SAFETY_BLOCK,
            integrity: MODEL_SAFETY_BLOCK,
            illegal: ILLEGAL_BLOCK,
            minor_safety: MINOR_SAFETY_BLOCK,
            sexual: SEXUAL_BLOCK,
            copyright: COPYRIGHT_BLOCK,
            copyright_output: COPYRIGHT_OUTPUT_BLOCK,
            evasion: MODEL_SAFETY_BLOCK,
            high_stakes: HIGH_STAKES_BLOCK,
            output_safety: MODEL_SAFETY_BLOCK,
          };
          if (error instanceof MarcoRequestError && error.code && blockByCode[error.code]) {
            if (abortRef.current === controller) {
              finalizeStream({ block: blockByCode[error.code] });
            }
            return;
          }
          const message =
            error instanceof Error && error.message.trim()
              ? error.message
              : "Rocko couldn't reply right now. Please try again.";
          if (abortRef.current === controller) finalizeStream({ error: message });
        });
    },
    [appendDelta, applyActivity, applyAnswerReset, applyCommentary, applyCommentaryDelta, applyCommentaryMeta, applyDone, applyFormat, applyNotice, applyPatch, applyPhase, applyPlan, applyPromoteCommentary, applyReplace, applyResearchDecision, applyTerminal, applyTriageAgent, applyTriageDone, applyTriageStart, finalizeStream, finishSearch, finishTool, legacy, startMcpSetup, startSearch, startTool, userName],
  );

  const beginLocalReply = useCallback(
    async (chatId: string, history: ChatMessage[]) => {
      setReplyingId(chatId);
      stickToBottomRef.current = true;
      setShowJump(false);
      stoppedRef.current = false;
      detachedRef.current = false;

      const controller = new AbortController();
      abortRef.current?.abort();
      abortRef.current = controller;
      const nextReply: StreamingReply = {
        chatId,
        messageId: `m-${Date.now()}-local`,
        parts: [],
        phase: localModelManager.isCached()
          ? "Loading the local model"
          : "Downloading the local model",
      };
      streamRef.current = nextReply;
      pendingDeltas.current = { reasoning: "", commentary: "", content: "" };
      pendingReasoningTurn.current = undefined;
      pendingCommentaryTurn.current = undefined;
      setStreamingReply(nextReply);

      try {
        await localModelManager.ensureLoaded();
        if (controller.signal.aborted) {
          if (abortRef.current === controller) finalizeStream();
          return;
        }
        const current = streamRef.current;
        if (current) {
          const running: StreamingReply = {
            ...current,
            phase: "Thinking on this device",
          };
          streamRef.current = running;
          if (mountedRef.current) setStreamingReply(running);
        }

        const lastUser =
          [...history].reverse().find((message) => message.role === "user")
            ?.content ?? "";
        const wantsDetail =
          lastUser.length > 220 ||
          /\b(?:write|plan|explain|detailed|essay|report|guide|code|compare|analyse|analyze)\b/i.test(
            lastUser,
          );
        let started = false;
        let reasoningRemoved = false;
        const gate = new AnswerStartGate({
          task: "normal",
          layout: "prose",
        });
        const startWriting = () => {
          if (started) return;
          started = true;
          const reply = streamRef.current;
          if (reply) {
            const writing: StreamingReply = {
              ...reply,
              phase: "Writing on this device",
            };
            streamRef.current = writing;
            if (mountedRef.current) setStreamingReply(writing);
          }
        };
        const text = await localModelManager.generate(
          localMessagesFor(history),
          {
            maxNewTokens: wantsDetail ? 768 : 384,
            temperature: /\b(?:code|math|calculate|debug)\b/i.test(lastUser)
              ? 0.2
              : 0.35,
            thinking: false,
          },
          (delta) => {
            const gated = gate.push(delta);
            if (gated.emit) {
              startWriting();
              appendDelta("content", gated.emit);
            }
          },
        );

        if (controller.signal.aborted) {
          if (abortRef.current === controller) finalizeStream();
          return;
        }

        const tail = gate.drain();
        if (tail.emit) {
          startWriting();
          appendDelta("content", tail.emit);
        }

        let finalText = text;
        if (gate.isSuppressed || looksLikeReasoning(text).detected) {
          reasoningRemoved = true;
          let cleaned = stripReasoningPreamble(text);
          if (!cleaned.trim()) {
            const retry = await localModelManager.generate(
              [
                ...localMessagesFor(history),
                { role: "assistant", content: text },
                {
                  role: "user",
                  content:
                    "Rewrite the draft above as the finished answer only. Remove all analysis, reasoning, notes and plans. Return only the final answer.",
                },
              ],
              {
                maxNewTokens: wantsDetail ? 640 : 320,
                temperature: 0.2,
                thinking: false,
              },
              () => {},
            );
            if (controller.signal.aborted) {
              if (abortRef.current === controller) finalizeStream();
              return;
            }
            cleaned = stripReasoningPreamble(retry);
          }
          if (!cleaned.trim()) {
            if (abortRef.current === controller) {
              finalizeStream({
                error:
                  "The local model returned reasoning instead of an answer. Please try again.",
              });
            }
            return;
          }
          finalText = cleaned;
          if (!started) {
            startWriting();
            appendDelta("content", cleaned);
          } else if (cleaned.trim() !== text.trim()) {
            applyReplace(cleaned);
          }
        }

        const corrected = fixTypos(finalText);
        if (corrected !== finalText) {
          if (started) applyReplace(corrected);
          finalText = corrected;
        }

        if (!finalText.trim()) {
          if (abortRef.current === controller) {
            finalizeStream({ error: "The local model returned an empty answer." });
          }
          return;
        }
        if (!started) {
          startWriting();
          appendDelta("content", finalText);
        }
        const reply = streamRef.current;
        if (reply) {
          streamRef.current = {
            ...reply,
            phase: undefined,
            verification: {
              id: `local-${Date.now()}`,
              status: "unverified",
              label: "Local model",
              summary: reasoningRemoved
                ? "Generated on this device. Reasoning was removed. No web search or server verification."
                : "Generated on this device. No web search or server verification.",
              checks: [],
              policy: "optimistic",
              source: "deterministic",
            },
          };
        }
        if (abortRef.current === controller) finalizeStream();
      } catch (error) {
        if (controller.signal.aborted) {
          if (abortRef.current === controller) finalizeStream();
          return;
        }
        if (abortRef.current === controller) {
          finalizeStream({
            error:
              error instanceof Error && error.message.trim()
                ? error.message
                : "The local model could not finish that answer.",
          });
        }
      }
    },
    [appendDelta, applyReplace, finalizeStream],
  );

  const sendLocalMessage = useCallback(
    (content: string): boolean => {
      const now = Date.now();
      const chatId = activeId ?? createChatId();
      const isNewChat = activeId === null;
      const fallbackTitle = titleFromPromptAndAttachments(content);
      const userMessage: ChatMessage = {
        id: `m-${now}`,
        role: "user",
        content,
      };

      setChats((prev) => {
        if (isNewChat) {
          return [
            {
              id: chatId,
              title: fallbackTitle,
              updatedAt: now,
              ...(linkProjectId ? { projectId: linkProjectId } : {}),
              messages: [userMessage],
            },
            ...prev,
          ];
        }
        return prev.map((chat) =>
          chat.id === chatId
            ? {
                ...chat,
                updatedAt: now,
                messages: [...chat.messages, userMessage],
              }
            : chat,
        );
      });

      if (isNewChat) {
        openingChatIdRef.current = chatId;
        titleSeedRef.current.set(chatId, titleSeedFromPrompt(content));
        titleFallbackRef.current.set(chatId, fallbackTitle);
        navigate(`/build/${chatId}`, { replace: true });
      }
      setDraft("");
      void beginLocalReply(chatId, [
        ...(activeChat?.messages ?? []),
        userMessage,
      ]);
      return true;
    },
    [activeChat, activeId, beginLocalReply, navigate],
  );

  const sendMessage = useCallback(
    async (
      raw: string,
      files: File[] = [],
      options?: { deepResearch?: boolean; projectId?: string; computerMode?: boolean },
    ): Promise<boolean> => {
      const trimmed = raw.trim();
      if ((!trimmed && files.length === 0) || replyingId !== null) return false;
      if (userLoading) return false;
      if (!user) {
        setPendingPrompt(trimmed || "Please look at the attached files.");
        setShowSignInPrompt(true);
        return false;
      }

      const projectId = options?.projectId ?? linkProjectId;
      setUploadError(null);
      let attachments: ChatAttachment[] = [];
      if (files.length > 0) {
        setUploading(true);
        try {
          attachments = await uploadChatAttachments(files);
        } catch (error) {
          setUploading(false);
          setUploadError(
            error instanceof Error && error.message.trim()
              ? error.message
              : "Could not upload the files.",
          );
          return false;
        }
        setUploading(false);
      }
      const content = trimmed || "Please look at the attached files.";

      const sensitive = detectSensitiveContent(content);
      if (sensitive) {
        const blockedAt = Date.now();
        const blockedChatId = activeId ?? createChatId();
        const isNewBlockedChat = activeId === null;
        const blockedUserMessage: ChatMessage = {
          id: `m-${blockedAt}`,
          role: "user",
          content,
        };
        const blockedMessage: ChatMessage = {
          id: `m-${blockedAt}-blocked`,
          role: "assistant",
          content: MODEL_SAFETY_BLOCK.title,
          parts: [{ type: "blocked", block: MODEL_SAFETY_BLOCK }],
        };

        setChats((prev) => {
          if (isNewBlockedChat) {
            return [
              {
                id: blockedChatId,
                title: "Blocked Chat",
                updatedAt: blockedAt,
                messages: [blockedUserMessage, blockedMessage],
                ...(projectId ? { projectId } : {}),
              },
              ...prev,
            ];
          }
          return prev.map((chat) =>
            chat.id === blockedChatId
              ? {
                  ...chat,
                  updatedAt: blockedAt,
                  messages: [...chat.messages, blockedUserMessage, blockedMessage],
                }
              : chat,
          );
        });

        if (isNewBlockedChat) {
          openingChatIdRef.current = blockedChatId;
          navigate(`/build/${blockedChatId}`, { replace: true });
        }
        setDraft("");
        setReplyingId(null);
        stickToBottomRef.current = true;
        return true;
      }

      const localSnapshot = localModelManager.getSnapshot();
      if (
        localSnapshot.enabled &&
        localSnapshot.supported !== false &&
        files.length === 0 &&
        !projectId &&
        !options?.deepResearch &&
        !options?.computerMode
      ) {
        return sendLocalMessage(content);
      }

      const now = Date.now();
      const chatId = activeId ?? createChatId();
      const isNewChat = activeId === null;
      const storedAttachments = attachments.map((attachment) => ({
        id: attachment.id,
        name: attachment.name,
        type: attachment.type,
        size: attachment.size,
        kind: attachment.kind,
        url: attachment.url,
      }));
      const fallbackTitle = titleFromPromptAndAttachments(content, storedAttachments);
      const userMessage: ChatMessage = {
        id: `m-${now}`,
        role: "user",
        content,
        ...(storedAttachments.length > 0
          ? { attachments: storedAttachments }
          : {}),
        ...(options?.deepResearch ? { deepResearch: true } : {}),
      };

      setChats((prev) => {
        if (isNewChat) {
          return [
            {
              id: chatId,
              title: fallbackTitle,
              updatedAt: now,
              ...(projectId ? { projectId } : {}),
              messages: [userMessage],
            },
            ...prev,
          ];
        }
        return prev.map((chat) =>
          chat.id === chatId
            ? {
                ...chat,
                ...(projectId ? { projectId } : {}),
                updatedAt: now,
                messages: [...chat.messages, userMessage],
              }
            : chat,
        );
      });

      if (isNewChat) {
        openingChatIdRef.current = chatId;
        titleSeedRef.current.set(
          chatId,
          titleSeedFromPrompt(content, storedAttachments),
        );
        titleFallbackRef.current.set(chatId, fallbackTitle);
        navigate(`/build/${chatId}`, { replace: true });
      }
      setDraft("");
      beginReply(
        chatId,
        [...(activeChat?.messages ?? []), userMessage],
        attachments,
        {
          ...options,
          ...(projectId ? { projectId } : {}),
        },
      );
      return true;
    },
    [
      activeChat,
      activeId,
      beginReply,
      navigate,
      replyingId,
      sendLocalMessage,
      user,
      userLoading,
    ],
  );

  const stopReply = useCallback(() => {
    const local = localModelManager.getSnapshot();
    if (local.status === "generating") localModelManager.abort();
    if (local.status === "downloading" || local.status === "loading") {
      localModelManager.cancelLoad();
    }
    if (!abortRef.current) return;
    if (replyingId) void cancelRockbotRun(replyingId).catch(() => {});
    stoppedRef.current = true;
    abortRef.current.abort();
  }, [replyingId]);

  const v16Confirm = useCallback(
    async (action: PendingAction, approved: boolean) => {
      try {
        await confirmV16Action(action.id, approved);
      } catch {
        // The gate expired; the turn stream will report the timeout.
      }
    },
    [],
  );

  const v16Input = useCallback(
    async (input: PendingInput, values: Record<string, unknown>) => {
      try {
        await submitV16Input(input.id, values);
      } catch {
        // The gate expired; the turn stream will report the timeout.
      }
    },
    [],
  );

  const rockbotPermission = useCallback(
    async (id: string, decision: PermissionDecision) => {
      try {
        await decideRockbotPermission(id, decision);
      } catch {
        // The gate expired; the turn stream reports the timeout.
      }
    },
    [],
  );

  const rockbotInput = useCallback(
    async (id: string, answer: string) => {
      try {
        await answerRockbotInput(id, answer);
      } catch {
        // The gate expired; the turn stream reports the timeout.
      }
    },
    [],
  );

  const detachReply = useCallback(() => {
    detachedRef.current = true;
    if (rockbotFrameRef.current !== null) {
      window.cancelAnimationFrame(rockbotFrameRef.current);
      rockbotFrameRef.current = null;
    }
    rockbotFlushRef.current = null;
    if (v16FrameRef.current !== null) {
      window.cancelAnimationFrame(v16FrameRef.current);
      v16FrameRef.current = null;
    }
    v16FlushRef.current = null;
    abortRef.current?.abort();
    abortRef.current = null;
    streamRef.current = null;
    pendingDeltas.current = { reasoning: "", commentary: "", content: "" };
    pendingReasoningTurn.current = undefined;
    pendingCommentaryTurn.current = undefined;
    stoppedRef.current = false;
    setStreamingReply(null);
    setReplyingId(null);
  }, []);

  const selectChat = useCallback(
    (id: string) => {
      if (id !== activeId && replyingId !== null) detachReply();
      setMobileListOpen(false);
      navigate(`/build/${encodeURIComponent(id)}`);
    },
    [activeId, detachReply, navigate, replyingId],
  );

  const startNewChat = useCallback(() => {
    if (replyingId !== null) detachReply();
    setMobileListOpen(false);
    navigate("/build/new");
  }, [detachReply, navigate, replyingId]);

  useEffect(() => {
    if (
      (streamRef.current && streamRef.current.chatId !== activeId) ||
      (streamingReply && streamingReply.chatId !== activeId)
    ) {
      detachReply();
    }
  }, [activeId, detachReply, streamingReply]);

  const renameChat = useCallback((id: string, title: string) => {
    setChats((prev) =>
      prev.map((chat) =>
        chat.id === id ? { ...chat, title, updatedAt: Date.now() } : chat,
      ),
    );
  }, []);

  const togglePinChat = useCallback((id: string) => {
    setChats((prev) =>
      prev.map((chat) =>
        chat.id === id
          ? { ...chat, pinned: !chat.pinned, updatedAt: Date.now() }
          : chat,
      ),
    );
  }, []);

  const deleteChat = useCallback(
    (id: string) => {
      setChats((prev) => prev.filter((chat) => chat.id !== id));
      setDrafts((prev) => {
        const next = { ...prev };
        delete next[id];
        return next;
      });
      syncedUpdatedRef.current.delete(id);
      if (user) void deleteServerChat(id).catch(() => {});
      if (id === activeId) {
        if (replyingId === id) void cancelRockbotRun(id).catch(() => {});
        detachReply();
        navigate("/build/new", { replace: true });
      }
    },
    [activeId, detachReply, navigate, replyingId, user],
  );

  const polishMessage = useCallback(
    async (messageId: string): Promise<boolean> => {
      if (!activeChat || replyingId !== null) return false;
      const assistantIndex = activeChat.messages.findIndex(
        (message) => message.id === messageId && message.role === "assistant",
      );
      if (assistantIndex < 0) return false;
      const message = activeChat.messages[assistantIndex];
      if (!message.content.trim() || message.stopped || message.error) return false;
      const contentParts = (message.parts ?? []).filter((part) => part.type === "content");
      if (contentParts.length > 1) return false;
      const history = activeChat.messages
        .slice(0, assistantIndex)
        .filter((entry) => entry.content.trim().length > 0)
        .map((entry) => ({ role: entry.role, content: entry.content }));
      const deliverable = routeDecisionFromParts(message.parts ?? [])?.deliverable;
      const revised = await requestAnswerUpdate(
        history,
        message.content,
        userName,
        deliverable,
      );
      if (!revised || revised === message.content || !mountedRef.current) return false;
      setChats((prev) =>
        prev.map((chat) =>
          chat.id !== activeChat.id
            ? chat
            : {
                ...chat,
                updatedAt: Date.now(),
                messages: chat.messages.map((entry) =>
                  entry.id !== messageId || entry.content !== message.content
                    ? entry
                    : {
                        ...entry,
                        content: revised,
                        revised: true,
                        ...(entry.parts
                          ? {
                              parts: entry.parts.map((part) =>
                                part.type === "content"
                                  ? { ...part, text: revised }
                                  : part,
                              ),
                            }
                          : {}),
                      },
                ),
              },
        ),
      );
      return true;
    },
    [activeChat, replyingId, userName],
  );

  const fixVerification = useCallback(
    async (messageId: string): Promise<boolean> => {
      if (!activeChat || replyingId !== null) return false;
      const message = activeChat.messages.find(
        (entry) => entry.id === messageId && entry.role === "assistant",
      );
      if (!message?.verification || !message.content.trim()) return false;
      const result = await requestAnswerRepair(
        message.verification.id,
        message.content,
      );
      if (!result || !mountedRef.current) return false;
      setChats((prev) =>
        prev.map((chat) =>
          chat.id !== activeChat.id
            ? chat
            : {
                ...chat,
                updatedAt: Date.now(),
                messages: chat.messages.map((entry) =>
                  entry.id !== messageId || entry.content !== message.content
                    ? entry
                    : {
                        ...entry,
                        content: result.answer,
                        revised: true,
                        verification: result.verification ?? entry.verification,
                        ...(entry.parts
                          ? {
                              parts: entry.parts.map((part) =>
                                part.type === "content"
                                  ? { ...part, text: result.answer }
                                  : part,
                              ),
                            }
                          : {}),
                      },
                ),
              },
        ),
      );
      return true;
    },
    [activeChat, replyingId],
  );

  const retryMessage = useCallback(
    (messageId: string) => {
      if (!activeChat || replyingId !== null) return;
      const assistantIndex = activeChat.messages.findIndex(
        (message) => message.id === messageId && message.role === "assistant",
      );
      if (assistantIndex < 0) return;
      let userIndex = -1;
      for (let index = assistantIndex - 1; index >= 0; index -= 1) {
        if (activeChat.messages[index].role === "user") {
          userIndex = index;
          break;
        }
      }
      if (userIndex < 0) return;
      const userMessage = activeChat.messages[userIndex];
      const kept = activeChat.messages.slice(0, userIndex + 1);
      setChats((prev) =>
        prev.map((chat) =>
          chat.id === activeChat.id
            ? { ...chat, updatedAt: Date.now(), messages: kept }
            : chat,
        ),
      );
      beginReply(
        activeChat.id,
        kept,
        userMessage?.attachments ?? [],
        {
          ...(userMessage?.deepResearch ? { deepResearch: true } : {}),
          ...(activeChat.projectId ? { projectId: activeChat.projectId } : {}),
        },
      );
    },
    [activeChat, beginReply, replyingId],
  );

  const continueAfterMcp = useCallback(() => {
    if (!activeChat) return;
    let userIndex = -1;
    for (let index = activeChat.messages.length - 1; index >= 0; index -= 1) {
      if (activeChat.messages[index]?.role === "user") {
        userIndex = index;
        break;
      }
    }
    if (userIndex < 0) return;
    const userMessage = activeChat.messages[userIndex];
    const kept = activeChat.messages.slice(0, userIndex + 1);
    setChats((prev) =>
      prev.map((chat) =>
        chat.id === activeChat.id
          ? { ...chat, updatedAt: Date.now(), messages: kept }
          : chat,
      ),
    );
    beginReply(
      activeChat.id,
      kept,
      userMessage?.attachments ?? [],
      {
        ...(userMessage?.deepResearch ? { deepResearch: true } : {}),
        ...(activeChat.projectId ? { projectId: activeChat.projectId } : {}),
      },
    );
  }, [activeChat, beginReply]);

  const closeRetryGate = useCallback(() => {
    retryGateSeq.current += 1;
    setRetryGate(null);
  }, []);

  const openRetryGate = useCallback(
    async (messageId: string) => {
      if (!activeChat || replyingId !== null) return;
      const assistantIndex = activeChat.messages.findIndex(
        (message) => message.id === messageId && message.role === "assistant",
      );
      if (assistantIndex < 0) return;
      let userIndex = -1;
      for (let index = assistantIndex - 1; index >= 0; index -= 1) {
        if (activeChat.messages[index].role === "user") {
          userIndex = index;
          break;
        }
      }
      if (userIndex < 0) return;
      const prompt = activeChat.messages[userIndex].content;
      const answer = activeChat.messages[assistantIndex].content;
      if (!prompt.trim() || !answer.trim()) return;

      const seq = (retryGateSeq.current += 1);
      setRetryGate({
        messageId,
        prompt,
        answer,
        status: "checking",
        reason: null,
        feedback: "",
        feedbackOpen: false,
      });
      const startedAt = Date.now();
      const check = await requestRetryCheck({ prompt, answer });
      await waitFor(Math.max(0, RETRY_CHECK_MIN_MS - (Date.now() - startedAt)));
      if (retryGateSeq.current !== seq) return;
      if (check.retry) {
        setRetryGate(null);
        retryMessage(messageId);
        return;
      }
      setRetryGate((current) =>
        current && current.messageId === messageId
          ? { ...current, status: "blocked", reason: check.reason }
          : current,
      );
    },
    [activeChat, replyingId, retryMessage],
  );

  const retryMessageRow = useCallback(
    (id: string) => {
      void openRetryGate(id);
    },
    [openRetryGate],
  );

  const submitRetryFeedback = useCallback(async () => {
    const gate = retryGate;
    if (!gate || gate.status === "checking") return;
    const feedback = gate.feedback.trim();
    if (!feedback) return;
    const seq = (retryGateSeq.current += 1);
    setRetryGate((current) =>
      current ? { ...current, status: "checking", reason: null } : current,
    );
    const startedAt = Date.now();
    const check = await requestRetryCheck({
      prompt: gate.prompt,
      answer: gate.answer,
      reason: feedback,
    });
    await waitFor(Math.max(0, RETRY_CHECK_MIN_MS - (Date.now() - startedAt)));
    if (retryGateSeq.current !== seq) return;
    if (check.retry) {
      setRetryGate(null);
      retryMessage(gate.messageId);
      return;
    }
    setRetryGate((current) =>
      current ? { ...current, status: "final", reason: check.reason } : current,
    );
  }, [retryGate, retryMessage]);

  useEffect(() => {
    if (!retryGate) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") closeRetryGate();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [retryGate, closeRetryGate]);

  const closeMobileList = useCallback(() => setMobileListOpen(false), []);

  const lastAssistantId =
    activeChat && !activeStream
      ? [...activeChat.messages]
          .reverse()
          .find((message) => message.role === "assistant")?.id
      : undefined;

  const composerStatus = (
    <>
      {showSignInPrompt && !userLoading && !user && (
        <SignInCard onSignIn={() => setAuthOpen(true)} />
      )}
      {uploadError ? (
        <p className="mb-2 text-[12px] leading-[1.4] text-[var(--rocko-danger-text)]">
          {uploadError}
        </p>
      ) : uploading ? (
        <p className="mb-2 text-[12px] leading-[1.4] text-[var(--rocko-muted)]">
          Uploading files…
        </p>
      ) : null}
    </>
  );

  const renderComposer = () => (
    <ChatComposer
      value={draft}
      onChange={setDraft}
      onSubmit={sendMessage}
      onStop={stopReply}
      disabled={uploading}
      busy={replyingId !== null}
      autoFocus={!hasMessages}
      placeholder={hasMessages ? "Ask a follow-up..." : "Ask anything..."}
      menuPlacement={hasMessages ? "top" : "bottom"}
      onDeepResearchChange={setDeepResearchActive}
    />
  );

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      abortRef.current?.abort();
      if (rafRef.current !== null) window.cancelAnimationFrame(rafRef.current);
      if (promptScrollFrameRef.current !== null) {
        window.cancelAnimationFrame(promptScrollFrameRef.current);
      }
    };
  }, []);

  useEffect(() => {
    const viewport = window.visualViewport;
    if (!viewport) return;
    let frame: number | null = null;
    const update = () => {
      if (frame !== null) return;
      frame = window.requestAnimationFrame(() => {
        frame = null;
        if (viewport.height > 0) {
          setVisibleViewportHeight(Math.round(viewport.height));
        }
      });
    };
    update();
    viewport.addEventListener("resize", update);
    return () => {
      if (frame !== null) window.cancelAnimationFrame(frame);
      viewport.removeEventListener("resize", update);
    };
  }, []);

  useEffect(() => {
    const element = scrollRef.current;
    if (!element) return;
    suppressAutoBottomUntilRef.current = Date.now() + 400;
    setShowJump(false);
    const lastAssistant = activeChat
      ? [...activeChat.messages].reverse().find((message) => message.role === "assistant")
      : null;
    const target = activeStream
      ? streamStartRef.current
      : lastAssistant
        ? messageNodesRef.current.get(lastAssistant.id)
        : null;
    stickToBottomRef.current = !target;
    const frame = window.requestAnimationFrame(() => {
      if (target) {
        const top =
          target.getBoundingClientRect().top -
          element.getBoundingClientRect().top +
          element.scrollTop -
          16;
        element.scrollTop = Math.max(0, top);
      } else {
        element.scrollTop = 0;
      }
      window.requestAnimationFrame(() => updateActivePrompt());
    });
    return () => window.cancelAnimationFrame(frame);
    // The chat id is the navigation signal; the rest is read from that render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeId]);

  useEffect(() => {
    if (!replyingId) return;
    stickToBottomRef.current = true;
    const element = scrollRef.current;
    if (element) element.scrollTop = element.scrollHeight;
  }, [replyingId]);

  useEffect(() => {
    if (!hasMessages) return;
    if (Date.now() < suppressAutoBottomUntilRef.current) return;
    if (!stickToBottomRef.current) return;
    const element = scrollRef.current;
    if (!element) return;
    element.scrollTo({
      top: element.scrollHeight,
      behavior: isReplying ? "auto" : "smooth",
    });
  }, [hasMessages, activeChat?.messages.length, isReplying, activeId]);

  useEffect(() => {
    if (!streamingReply) return;
    const element = scrollRef.current;
    if (!element) return;
    if (stickToBottomRef.current) {
      element.scrollTop = element.scrollHeight;
    } else {
      const distance = element.scrollHeight - element.scrollTop - element.clientHeight;
      setShowJump(distance > 240);
    }
  }, [streamingReply]);

  useEffect(() => {
    const viewport = window.visualViewport;
    if (!viewport) return;
    const keepLatestVisible = () => {
      if (!stickToBottomRef.current) return;
      const element = scrollRef.current;
      if (!element) return;
      element.scrollTop = element.scrollHeight;
    };
    viewport.addEventListener("resize", keepLatestVisible);
    return () => viewport.removeEventListener("resize", keepLatestVisible);
  }, []);

  return (
    <div
      className="flex h-dvh w-full overflow-hidden bg-[var(--rocko-bg)] text-[var(--rocko-fg)]"
      style={
        visibleViewportHeight
          ? { height: `${visibleViewportHeight}px` }
          : undefined
      }
    >
      <div
        className="contents rocko-theme"
        style={THEME_VARS}
      >
        {isBrowserSurface ? null : surface === "account" ||
        surface === "customize" ||
        surface === "connectors" ||
        surface === "new-connector" ||
        surface === "new-skill" ? (
          <AccountSidebar
            mobileOpen={mobileListOpen}
            onCloseMobile={closeMobileList}
          />
        ) : (
          <ChatSidebar
            chats={chats}
            activeId={activeId}
            onSelect={selectChat}
            onNewChat={startNewChat}
            onRename={renameChat}
            onTogglePin={togglePinChat}
            onDelete={deleteChat}
            mobileOpen={mobileListOpen}
            onCloseMobile={closeMobileList}
            collapsed={
              isCodeSurface ? codeSidebarCollapsed : sidebarCollapsed || computerActive
            }
            onCollapse={() => {
              if (isCodeSurface) {
                setCodeSidebarCollapsed((current) => !current);
                return;
              }
              const next = !sidebarCollapsedRef.current;
              sidebarCollapsedRef.current = next;
              sidebarDirtyRef.current = true;
              setSidebarCollapsed(next);
            }}
            onSignIn={() => setAuthOpen(true)}
          />
        )}
      </div>

      <main
        className={cn(
          "relative flex min-h-0 min-w-0 flex-1 flex-col bg-[var(--rocko-bg)]",
          !plainSurface && "rocko-theme",
        )}
        style={!plainSurface ? THEME_VARS : undefined}
      >
        {!hideMainHeader ? (
        <header className="relative z-30 flex h-[calc(52px+env(safe-area-inset-top))] shrink-0 items-center gap-1.5 bg-[var(--rocko-bg)] px-3 pt-[env(safe-area-inset-top)] md:h-12 md:gap-2 md:px-6 md:pt-0">
          <IconButton
            className="rounded-[9px] text-[var(--rocko-mid)] hover:bg-[color-mix(in_srgb,var(--rocko-fg)_5%,transparent)] hover:text-[var(--rocko-fg)] max-md:h-10 max-md:w-10 md:hidden"
            design="ghost"
            size="sm"
            aria-label="Open chats"
            onClick={() => setMobileListOpen(true)}
          >
            <HugeiconsIcon icon={SidebarLeftIcon} size={16} strokeWidth={1.8} />
          </IconButton>
          {surface === "routine-detail" && (
            <button
              type="button"
              onClick={() => navigate("/build/routines")}
              aria-label="Back to routines"
              className="grid size-7 shrink-0 place-items-center rounded-[7px] text-[var(--rocko-mid)] transition-colors hover:bg-[color-mix(in_srgb,var(--rocko-fg)_5%,transparent)] hover:text-[var(--rocko-fg)] max-md:size-9"
            >
              <HugeiconsIcon icon={ArrowLeft01Icon} size={16} strokeWidth={2} />
            </button>
          )}
          <h1 className="min-w-0 flex-1 truncate text-[13px] font-medium text-[var(--rocko-mid)]">
            {surface === "home"
              ? "Home"
              : surface === "apps"
                ? "Projects"
                : surface === "new-app"
                  ? "New app"
                  : surface === "connected-app"
                    ? "Workspace"
                    : surface === "invite"
                      ? "Invite"
                      : surface === "new-skill"
                        ? "New Skill"
                        : surface === "new-connector"
                          ? "New Connector"
                          : surface === "new-project"
                                ? "New"
                                : surface === "project-detail"
                                  ? null
                                  : surface === "routines"
                                    ? "Routines"
                                    : surface === "routine-detail"
                                      ? detailRoutine?.name ?? "Routine"
                                      : surface === "connectors"
                                        ? "Connectors"
                                        : surface === "customize"
                                          ? "Customize"
                                          : surface === "account"
                                            ? "Account"
                                            : activeChat?.title ?? "Home"}
          </h1>
        </header>
        ) : null}

        {surface === "home" ? (
          <WorkspaceHome />
        ) : surface === "apps" ? (
          <WorkspaceAppsPage />
        ) : surface === "new-app" ? (
          <NewAppPage onSignIn={() => setAuthOpen(true)} />
        ) : surface === "connected-app" ? (
          <ConnectedAppPage appId={workspaceAppId ?? ""} />
        ) : surface === "invite" ? (
          <WorkspaceInvitePage />
        ) : surface === "new-skill" ? (
          <NewSkillPage />
        ) : surface === "new-connector" ? (
          <NewConnectorPage />
        ) : surface === "connectors" ? (
          <ConnectorsPage />
        ) : surface === "customize" ? (
          <CustomizePage />
        ) : surface === "browser" ? (
          <BrowserPage />
        ) : surface === "code" ? (
          codeNewMatch ? (
            <CodeNewPage onSignIn={() => setAuthOpen(true)} />
          ) : codeWorkspaceId ? (
            <CodeWorkspacePage
              key={codeWorkspaceId}
              workspaceId={codeWorkspaceId}
              onSignIn={() => setAuthOpen(true)}
            />
          ) : (
            <CodeLandingPage onSignIn={() => setAuthOpen(true)} />
          )
        ) : surface === "new-project" ? (
          <CreateProjectPage />
        ) : surface === "project-detail" ? (
          <ProjectDetailPage projectId={projectDetailId ?? ""} />
        ) : surface === "routine-detail" ? (
          <RoutineDetailPage routineId={routineDetailId ?? ""} />
        ) : surface === "account" ? (
          <ProjectProvider>
            <AccountPage />
          </ProjectProvider>
        ) : (
          <RoutinesPage />
        )}
      </main>

      <AnimatePresence>
        {handoffTransition && (
          <CodeHandoffOverlay
            key={handoffTransition.handoff.appName}
            handoff={handoffTransition.handoff}
            prompt={handoffTransition.prompt}
            onComplete={() => {
              const pending = handoffTransition;
              setHandoffTransition(null);
              const query = new URLSearchParams();
              query.set("fromChat", pending.chatId);
              query.set("brief", pending.handoff.brief);
              navigate(`${pending.handoff.href}?${query.toString()}`);
            }}
          />
        )}
      </AnimatePresence>

      {authOpen && (
        <Suspense fallback={null}>
          <AuthModal
            open={authOpen}
            onClose={() => setAuthOpen(false)}
            onSuccess={() => setAuthOpen(false)}
          />
        </Suspense>
      )}
    </div>
  );
}
