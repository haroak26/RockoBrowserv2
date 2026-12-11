import type { WebSearchSource } from "@shared/search";
import { fallbackTitleFromPrompt } from "@shared/title";
import { fixTypos } from "@shared/typos";
import { sanitizeChatTitle } from "@shared/title";
import type { AgentDeliverable } from "@shared/rocko";
import type { StoredV16Turn } from "@shared/rocko-v16/events";
import type { StoredRockbotTurn } from "@shared/rockbot/events";

export type ChatRole = "user" | "assistant";

export type ChatSource = WebSearchSource;

export interface ChatAttachment {
  id: string;
  name: string;
  type: string;
  size: number;
  kind: "image" | "file";
  url: string;
  text?: string;
}

export interface ChatSearch {
  id: string;
  query: string;
  kind: "web" | "images";
  status: "searching" | "done" | "error";
  sources: ChatSource[];
  error?: string;
  turn?: number;
}

export interface ChatTool {
  id: string;
  name: string;
  label: string;
  /** Past-tense label shown once the tool finishes. */
  doneLabel?: string;
  /** Groups related meta-tool calls into one trace row. */
  chain?: string;
  status: "running" | "done" | "error";
  summary?: string;
  terminal?: ChatTerminal;
  kind?: "mcp";
  server?: string;
  turn?: number;
}

export interface ChatTerminal {
  id: string;
  title: string;
  lines: string[];
  turn?: number;
}

export interface ChatBlock {
  reason:
    | "sensitive"
    | "model-safety"
    | "unhelpful"
    | "mental-health"
    | "safety"
    | "integrity"
    | "illegal"
    | "minor-safety"
    | "sexual"
    | "copyright"
    | "evasion"
    | "high-stakes"
    | "output-safety";
  title: string;
  summary: string;
  details: string;
  note?: string;
}

export interface RouteDecision {
  kind?: "route";
  route: "direct" | "web" | "images";
  thinking: boolean;
  adaptiveUi: boolean;
  source: "d1" | "fallback";
  deliverable?: AgentDeliverable;
  searchBudget?: number;
  latencyMs?: number;
  format?: "markdown" | "code" | "visual";
  pipeline?: string;
  lane?: string;
  task?: string;
  layout?: string;
  skillId?: string;
  shapeId?: string;
  renderer?: string;
  sourceCount?: number;
  streamPolicy?: "optimistic" | "guarded";
  verificationLabel?: string;
  confidence?: number;
  attachmentUrls?: string[];
}

export interface ResearchDecision {
  kind: "research";
  needed: boolean;
  latencyMs?: number;
}

export type ChatDecision = RouteDecision | ResearchDecision;

export interface TriageAgentField {
  label: string;
  value: string;
}

export interface TriageAgent {
  id: string;
  label: string;
  status: "running" | "done" | "error";
  source?: "d1" | "heuristic" | "model";
  latencyMs?: number;
  headline?: string;
  detail?: string;
  confidence?: number;
  fields?: TriageAgentField[];
}

export interface TriageSummary {
  skillId: string;
  skillLabel: string;
  skillCategory?: string;
  skillCount?: number;
  taskHeadline: string;
  delivery: string;
  needsResearch: boolean;
  needsClarification: boolean;
}

export interface ChatTriage {
  agents: TriageAgent[];
  summary?: TriageSummary;
  latencyMs?: number;
}

export type ChatActivityKind =
  | "task"
  | "skill"
  | "research"
  | "draft"
  | "review"
  | "present"
  | "verify";

export interface ChatActivity {
  id: string;
  kind: ChatActivityKind;
  label: string;
  status: "running" | "done" | "error";
  detail?: string;
  turn?: number;
  latencyMs?: number;
}

export type ChatVerificationStatus =
  | "pending"
  | "verified"
  | "partial"
  | "unverified"
  | "failed";

export type ChatVerificationCheckStatus = "pass" | "warn" | "fail" | "skip";

export interface ChatVerificationCheck {
  id: string;
  label: string;
  status: ChatVerificationCheckStatus;
  detail?: string;
  confidence?: number;
}

export interface ChatVerification {
  id: string;
  status: ChatVerificationStatus;
  label: string;
  summary?: string;
  checks: ChatVerificationCheck[];
  latencyMs?: number;
  policy?: "optimistic" | "guarded";
  source?: "deterministic" | "d1" | "mixed";
}

export interface ChatArtifactSetup {
  toolkit: string;
  name: string;
  reason: string;
  url?: string;
}

export interface ChatArtifact {
  id: string;
  kind: "slides" | "document" | "sheet" | "image" | "pdf" | "other";
  title: string;
  provider: string;
  status: "generating" | "importing" | "preview" | "ready" | "failed";
  previewUrl?: string;
  editorUrl?: string;
  nativeUrl?: string;
  embedUrl?: string;
  downloadUrl?: string;
  importTarget?: string | null;
  message?: string;
  setup?: ChatArtifactSetup;
}

export interface ChatConnectorSetup {
  toolkit: string;
  name: string;
  reason: string;
  url?: string;
}

export interface ChatMcpSetup {
  id: string;
  name: string;
  reason: string;
  serverId?: string;
}

export type ChatPart =
  | { type: "reasoning"; text: string; turn?: number }
  | { type: "lead"; text: string }
  | { type: "plan"; text: string }
  | { type: "commentary"; text: string; turn?: number; process?: boolean }
  | { type: "content"; text: string }
  | { type: "decision"; decision: ChatDecision }
  | { type: "triage"; triage: ChatTriage }
  | { type: "activity"; activity: ChatActivity }
  | { type: "search"; search: ChatSearch }
  | { type: "tool"; tool: ChatTool }
  | { type: "terminal"; terminal: ChatTerminal }
  | { type: "mcp"; mcp: ChatMcpSetup }
  | { type: "artifact"; artifact: ChatArtifact }
  | { type: "connector"; connector: ChatConnectorSetup }
  | { type: "verification"; verification: ChatVerification }
  | { type: "blocked"; block: ChatBlock };

export interface ChatImpactComparison {
  id: string;
  label: string;
  costUsd: number;
  costMultiple: number;
  energyWh: number;
  energyMultiple: number;
}

export interface ChatUsage {
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  costUsd: number;
  energyWh?: number;
  waterMl?: number;
  model?: string;
  impactNote?: string;
  comparisons?: ChatImpactComparison[];
}

export interface ChatMessage {
  id: string;
  role: ChatRole;
  content: string;
  reasoning?: string;
  parts?: ChatPart[];
  notice?: string;
  error?: boolean;
  stopped?: boolean;
  ui?: boolean;
  revised?: boolean;
  usage?: ChatUsage;
  verification?: ChatVerification;
  turns?: number;
  durationMs?: number;
  attachments?: ChatAttachment[];
  deepResearch?: boolean;
  /** Server event log for a v16 turn. Replayed by the v16 reducer. */
  v16?: StoredV16Turn;
  /** Server event log for a RockBot turn. Replayed by the RockBot reducer. */
  rockbot?: StoredRockbotTurn;
}

export interface Chat {
  id: string;
  title: string;
  updatedAt: number;
  messages: ChatMessage[];
  pinned?: boolean;
  projectId?: string;
}

const DAY = 86_400_000;
const CHAT_ID_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";

/** Chat ids look like CH-7K2M-9Q4X so they are easy to read and share. */
export function createChatId(): string {
  const bytes = new Uint8Array(8);
  if (typeof crypto !== "undefined" && typeof crypto.getRandomValues === "function") {
    crypto.getRandomValues(bytes);
  } else {
    for (let index = 0; index < bytes.length; index += 1) {
      bytes[index] = Math.floor(Math.random() * 256);
    }
  }
  const chars = Array.from(
    bytes,
    (byte) => CHAT_ID_ALPHABET[byte % CHAT_ID_ALPHABET.length],
  );
  return `CH-${chars.slice(0, 4).join("")}-${chars.slice(4).join("")}`;
}

/**
 * Chats live in localStorage for now. Nothing is sent to the API except the
 * message history needed to generate a reply, so there is no account or
 * database dependency yet.
 */
const STORAGE_KEY = "marco.chats.v1";
const DRAFTS_KEY = "marco.drafts.v1";

function isChat(value: unknown): value is Chat {
  if (!value || typeof value !== "object") return false;
  const record = value as Record<string, unknown>;
  return (
    typeof record.id === "string" &&
    typeof record.title === "string" &&
    typeof record.updatedAt === "number" &&
    Array.isArray(record.messages)
  );
}

export function loadChats(): Chat[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(isChat).map((chat) => {
      const title = sanitizeChatTitle(chat.title);
      return title && title !== chat.title ? { ...chat, title } : chat;
    });
  } catch {
    return [];
  }
}

export function saveChats(chats: Chat[]): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(chats));
  } catch {
    // Storage can be unavailable (private mode) or full. The session still
    // works in memory; persistence simply resumes if space frees up.
  }
}

export function loadDrafts(): Record<string, string> {
  if (typeof window === "undefined") return {};
  try {
    const raw = window.localStorage.getItem(DRAFTS_KEY);
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    const drafts: Record<string, string> = {};
    for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof value === "string" && value.trim()) drafts[key] = value;
    }
    return drafts;
  } catch {
    return {};
  }
}

export function saveDrafts(drafts: Record<string, string>): void {
  if (typeof window === "undefined") return;
  try {
    const trimmed = Object.fromEntries(
      Object.entries(drafts).filter(([, value]) => value.trim().length > 0),
    );
    window.localStorage.setItem(DRAFTS_KEY, JSON.stringify(trimmed));
  } catch {
    // Storage can be unavailable or full; drafts still work in memory.
  }
}

export function titleFromMessage(text: string): string {
  const clean = fixTypos(text).replace(/\s+/g, " ").trim();
  const title = fallbackTitleFromPrompt(clean);
  return title.length > 44 ? `${title.slice(0, 44).trimEnd()}…` : title;
}

const GENERIC_TITLE_WORD = new Set([
  "image",
  "images",
  "img",
  "photo",
  "photograph",
  "picture",
  "screenshot",
  "screen",
  "shot",
  "logo",
  "icon",
  "graphic",
  "asset",
  "file",
  "document",
  "doc",
  "attachment",
  "upload",
  "new",
  "final",
  "copy",
  "export",
  "untitled",
]);

function capWord(value: string): string {
  return value.charAt(0).toUpperCase() + value.slice(1);
}

function attachmentTitleWords(name: string | undefined): string[] {
  if (!name?.trim()) return [];
  return name
    .replace(/\.[a-z0-9]{1,8}$/i, "")
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .replace(/[_+.]+/g, " ")
    .replace(/-+/g, " ")
    .split(/\s+/)
    .map((word) => word.replace(/[^a-zA-Z0-9]/g, ""))
    .filter(
      (word) =>
        word.length > 1 &&
        !/^\d+$/.test(word) &&
        !/^[a-f0-9]{8,}$/i.test(word) &&
        !GENERIC_TITLE_WORD.has(word.toLowerCase()),
    )
    .slice(0, 3)
    .map(capWord);
}

export function titleFromPromptAndAttachments(
  text: string,
  attachments: { name: string; kind?: string }[] = [],
): string {
  const base = titleFromMessage(text);
  if (base && base !== "New chat" && !GENERIC_TITLE_WORD.has(base.toLowerCase())) {
    return base;
  }
  const image = attachments.find((attachment) => attachment.kind === "image");
  const words = attachmentTitleWords(image?.name);
  if (words.length === 0) {
    return GENERIC_TITLE_WORD.has(base.toLowerCase()) ? "Image review" : base;
  }
  const title = fallbackTitleFromPrompt(`${words.join(" ")} image`);
  return title.length > 44 ? `${title.slice(0, 44).trimEnd()}…` : title;
}

export function titleSeedFromPrompt(
  text: string,
  attachments: { name: string }[] = [],
): string {
  const names = attachments
    .map((attachment) => attachment.name.trim())
    .filter(Boolean)
    .slice(0, 4);
  return names.length > 0 ? `${text}\nAttached files: ${names.join(", ")}` : text;
}

export function chatPreview(chat: Chat): string {
  const last = chat.messages[chat.messages.length - 1];
  if (!last) return "No messages yet";
  if (last.stopped && !last.content.trim()) return "Message Stopped";
  return last.content.replace(/\s+/g, " ").trim();
}

export interface ChatGroup {
  label: string;
  chats: Chat[];
}

export function groupChats(chats: Chat[]): ChatGroup[] {
  const startOfToday = new Date();
  startOfToday.setHours(0, 0, 0, 0);
  const today = startOfToday.getTime();

  const groups: ChatGroup[] = [
    { label: "Today", chats: [] },
    { label: "Yesterday", chats: [] },
    { label: "This Week", chats: [] },
    { label: "This Month", chats: [] },
    { label: "Earlier", chats: [] },
  ];

  const sorted = [...chats].sort((a, b) => b.updatedAt - a.updatedAt);
  for (const chat of sorted) {
    if (chat.updatedAt >= today) groups[0].chats.push(chat);
    else if (chat.updatedAt >= today - DAY) groups[1].chats.push(chat);
    else if (chat.updatedAt >= today - 7 * DAY) groups[2].chats.push(chat);
    else if (chat.updatedAt >= today - 30 * DAY) groups[3].chats.push(chat);
    else groups[4].chats.push(chat);
  }

  return groups.filter((group) => group.chats.length > 0);
}
