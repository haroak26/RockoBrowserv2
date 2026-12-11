import type { SourceRef } from "../v11/engine/types";
import type { V12Plan, V12Task } from "./contracts";

export interface V12LedgerFact {
  text: string;
  stepId: string;
  turn: number;
}

export interface V12LedgerStep {
  taskId: string;
  turn: number;
  kind: V12Task["kind"];
  goal: string;
  summary: string;
  facts: string[];
  open: string[];
  onTask: boolean | null;
  sources: number;
  tools: number;
  complete: boolean;
}

export interface V12Ledger {
  objective: string;
  constraints: string[];
  steps: V12LedgerStep[];
  facts: V12LedgerFact[];
  entities: string[];
  open: string[];
  next: string | null;
  revision: number;
  budgetChars: number;
}

export interface V12ContextReview {
  summary: string;
  facts: string[];
  entities: string[];
  open: string[];
  onTask: boolean | null;
  next: string | null;
  commentary: string | null;
}

const STOP_WORDS = new Set([
  "about",
  "after",
  "again",
  "against",
  "also",
  "among",
  "and",
  "any",
  "are",
  "because",
  "been",
  "before",
  "being",
  "between",
  "both",
  "but",
  "can",
  "could",
  "did",
  "does",
  "each",
  "every",
  "for",
  "from",
  "had",
  "has",
  "have",
  "how",
  "into",
  "its",
  "may",
  "more",
  "most",
  "not",
  "now",
  "only",
  "other",
  "our",
  "out",
  "over",
  "own",
  "same",
  "should",
  "some",
  "such",
  "than",
  "that",
  "the",
  "their",
  "them",
  "then",
  "there",
  "these",
  "they",
  "this",
  "those",
  "through",
  "under",
  "use",
  "very",
  "was",
  "were",
  "what",
  "when",
  "where",
  "which",
  "while",
  "will",
  "with",
  "would",
  "you",
  "your",
]);

function wordsOf(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/\[[^\]]*\]/g, " ")
    .split(/[^\p{L}\p{N}]+/u)
    .filter((word) => word.length > 2 && !STOP_WORDS.has(word));
}

function compact(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

function sentenceList(text: string): string[] {
  return text
    .split(/(?<=[.!?])\s+/)
    .map((sentence) => compact(sentence))
    .filter(Boolean);
}

function stripMarkup(text: string, keepCitations = false): string {
  const withoutCitations = keepCitations
    ? text
    : text.replace(/\[(\d+(?:\s*,\s*\d+)*)\]/g, "");
  return compact(
    withoutCitations
      .replace(/```[\s\S]*?```/g, " ")
      .replace(/^#{1,6}\s+/gm, "")
      .replace(/^\s*(?:[-*•]|\d+[.)])\s+/gm, "")
      .replace(/\*\*|__|`/g, "")
      .replace(/\[[^\]]*\]\([^)]*\)/g, ""),
  );
}

const MEMORY_RECENT_WINDOW = 8;

function clipLine(text: string, maxChars: number): string {
  const cleaned = compact(stripMarkup(text));
  if (!cleaned) return "";
  if (cleaned.length <= maxChars) return cleaned;
  const cut = cleaned.slice(0, maxChars);
  const lastSpace = cut.lastIndexOf(" ");
  return `${(lastSpace > maxChars * 0.6 ? cut.slice(0, lastSpace) : cut).trim()}…`;
}

/**
 * Deterministic rolling memory for long chats. Older turns are compressed into
 * a few hundred tokens instead of being replayed verbatim, so the model keeps
 * the thread without paying for the whole conversation on every stage.
 * Recent turns stay verbatim in the request; this block only covers what fell
 * out of that window.
 */
export function buildConversationMemory(
  prior: { role: "user" | "assistant"; content: string }[],
  maxChars = 1_600,
): string {
  if (prior.length <= MEMORY_RECENT_WINDOW) return "";
  const older = prior.slice(0, -MEMORY_RECENT_WINDOW);
  const totalChars = older.reduce((sum, message) => sum + message.content.length, 0);
  if (totalChars < 240) return "";

  const asks = older
    .filter((message) => message.role === "user")
    .slice(-6)
    .map((message) => clipLine(message.content, 220))
    .filter(Boolean);
  const established = older
    .filter((message) => message.role === "assistant")
    .slice(-4)
    .map((message) => {
      const sentences = sentenceList(stripMarkup(message.content)).slice(0, 2).join(" ");
      return clipLine(sentences || message.content, 260);
    })
    .filter(Boolean);

  const lines = [
    "CONVERSATION MEMORY (older turns, compressed; recent turns below are verbatim):",
    ...(asks.length > 0 ? ["Earlier asks:", ...asks.map((ask) => `- ${ask}`)] : []),
    ...(established.length > 0
      ? ["Established in the conversation:", ...established.map((item) => `- ${item}`)]
      : []),
  ];
  if (lines.length <= 1) return "";
  return lines.join("\n").slice(0, Math.max(400, maxChars));
}

export function cleanFact(text: string): string | null {
  const cleaned = stripMarkup(text, true)
    .replace(/^(?:fact|finding|summary|evidence|note)\s*:\s*/i, "")
    .trim();
  if (cleaned.length < 8) return null;
  if (
    /\b(?:the user (?:wants|asks|is asking)|we (?:need|should|must|will|have) to|current task|this task|next task|dependency findings|search results|tool output|my plan|the plan)\b/i.test(
      cleaned,
    )
  ) {
    return null;
  }
  return cleaned.slice(0, 280);
}

export function cleanSummary(text: string, maxChars = 320): string {
  const raw = stripMarkup(text);
  if (!raw) return "";
  const selected = sentenceList(raw).slice(0, 2).join(" ");
  return (selected || raw).slice(0, maxChars).trim();
}

export function fallbackSummary(text: string, maxChars = 320): string {
  const raw = stripMarkup(text);
  if (!raw) return "";
  const sentences = sentenceList(raw).filter(
    (sentence) =>
      !/^(?:okay|ok|so|now|first|next|then|finally)[, ]/i.test(sentence) &&
      !/^(?:i|we)\s+(?:need|should|must|will|have|am|are)\b/i.test(sentence) &&
      !/^\w+\s+(?:done|error|failed)\b/i.test(sentence) &&
      !/\b(?:web_search|read_page|fetch_url|calculator)\b/i.test(sentence),
  );
  const concrete = sentences.filter(
    (sentence) => /\d/.test(sentence) || /\b[A-Z][a-z0-9]{2,}\b/.test(sentence) || /\b[A-Z]{2,}\b/.test(sentence),
  );
  const selected = (concrete.length > 0 ? concrete : sentences).slice(0, 2).join(" ");
  return (selected || sentences[0] || raw).slice(0, maxChars).trim();
}

export function cleanCommentary(text: string): string | null {
  const cleaned = stripMarkup(text)
    .replace(/^\s*(?:commentary|update|note)\s*:\s*/i, "")
    .replace(/https?:\/\/\S+/g, "")
    .replace(/\s+/g, " ")
    .trim();
  if (cleaned.length < 40) return null;
  if (
    /\b(?:the user (?:wants|asks|is asking)|we (?:need|should|must|will|have) to|i (?:need|should|must|have) to|let me|current task|this task|next task|search results|tool output|dependency findings|step \d+|my plan|the plan)\b/i.test(
      cleaned,
    )
  ) {
    return null;
  }
  if (
    /\b(?:found|gathered|pulled|collected|got)\s+\d+\s+(?:sources?|results?)\b/i.test(
      cleaned,
    )
  ) {
    return null;
  }
  const sentences = sentenceList(cleaned).slice(0, 3);
  let output = sentences.join(" ");
  const words = output.split(/\s+/).filter(Boolean);
  if (words.length > 85) {
    output = words.slice(0, 85).join(" ");
    if (!/[.!?]$/.test(output)) output = `${output}.`;
  }
  output = output.slice(0, 420).trim();
  const finalWords = output.split(/\s+/).filter(Boolean);
  if (finalWords.length < 12) return null;
  return output;
}

function actionFromGoal(goal: string): string {
  const cleaned = compact(
    goal
      .replace(/\bt\d+\b/gi, "the earlier findings")
      .replace(/\b(?:STEP|TASK)\s*\d*\s*[:.-]?\s*/gi, "")
      .replace(/\b(?:compare|analys[ez]e) the findings from (?:t\d+|the earlier findings) for:\s*/i, "")
      .replace(/\bwrite the complete final answer for:\s*/i, "write the complete final answer for ")
      .replace(/^\s*(?:what|which|who|when|where|why|how)\b/i, "work out $&")
      .replace(/\s*[.]+$/, ""),
  );
  const lower = cleaned.charAt(0).toLowerCase() + cleaned.slice(1);
  return lower.slice(0, 180);
}

export function fallbackCommentary(input: {
  summary: string;
  facts: string[];
  nextGoal?: string | null;
}): string | null {
  const summary = cleanSummary(
    input.summary || input.facts.slice(0, 2).join(" "),
    300,
  );
  if (!summary) return null;
  const next = input.nextGoal ? actionFromGoal(input.nextGoal) : "";
  const text = next ? `${summary} Next, I'll ${next}.` : summary;
  return cleanCommentary(text);
}

function extractJson(text: string): Record<string, unknown> | null {
  const cleaned = text.replace(/```(?:json)?/gi, "");
  const start = cleaned.indexOf("{");
  const end = cleaned.lastIndexOf("}");
  if (start === -1 || end <= start) return null;
  try {
    const parsed: unknown = JSON.parse(cleaned.slice(start, end + 1));
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

function stringValue(value: unknown): string {
  return typeof value === "string" ? compact(value) : "";
}

function stringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const result: string[] = [];
  const seen = new Set<string>();
  for (const entry of value) {
    if (typeof entry !== "string") continue;
    const cleaned = compact(entry);
    if (!cleaned) continue;
    const key = cleaned.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(cleaned);
  }
  return result;
}

function booleanValue(value: unknown): boolean | null {
  if (typeof value === "boolean") return value;
  if (typeof value === "number" && Number.isFinite(value)) return value >= 0.5;
  if (typeof value === "string") {
    const lowered = value.trim().toLowerCase();
    if (["true", "yes", "on_task", "on task", "1"].includes(lowered)) return true;
    if (["false", "no", "off_task", "off task", "0"].includes(lowered)) return false;
  }
  return null;
}

export function parseContextReview(raw: string): V12ContextReview | null {
  const parsed = extractJson(raw);
  if (!parsed) return null;
  const summary = cleanSummary(stringValue(parsed.summary ?? parsed.step_summary), 320);
  const facts = stringArray(parsed.facts)
    .map((fact) => cleanFact(fact))
    .filter((fact): fact is string => Boolean(fact))
    .slice(0, 14);
  const entities = stringArray(parsed.entities)
    .map((entity) => entity.slice(0, 60))
    .slice(0, 20);
  const open = stringArray(parsed.open ?? parsed.open_questions)
    .map((item) => cleanFact(item) ?? compact(item).slice(0, 220))
    .slice(0, 8);
  const next = stringValue(parsed.next ?? parsed.next_step).slice(0, 220) || null;
  const commentary = cleanCommentary(stringValue(parsed.commentary));
  const onTask = booleanValue(parsed.on_task ?? parsed.onTask);
  if (!summary && facts.length === 0 && !commentary && onTask === null) return null;
  return { summary, facts, entities, open, onTask, next, commentary };
}

export function extractConstraints(objective: string, today: string): string[] {
  const constraints: string[] = [];
  const words = /\b(\d{3,5})\s*words?\b/i.exec(objective);
  if (words?.[1]) constraints.push(`Length: about ${words[1]} words`);
  const count =
    /\b(?:top|first|best)\s+(\d{1,2})\b/i.exec(objective) ??
    /\b(\d{1,2})\s+(?:options?|tools?|items?|countries|models?|platforms?|steps?)\b/i.exec(
      objective,
    );
  if (count?.[1]) constraints.push(`Include exactly ${count[1]} requested items`);
  const formats: string[] = [];
  if (/\btable\b/i.test(objective)) formats.push("table");
  if (/\bbullets?\b/i.test(objective)) formats.push("bullet list");
  if (/\bemail\b/i.test(objective)) formats.push("email");
  if (/\bcode\b|```/i.test(objective)) formats.push("code");
  if (formats.length > 0) constraints.push(`Format: ${formats.join(", ")}`);
  if (/\b(?:compare|comparison|versus|\bvs\.?\b|trade-?offs?)\b/i.test(objective)) {
    constraints.push("Comparison required: cover every side and the key differences");
  }
  if (/\b(?:latest|current|today|recent|newest|this (?:week|month|year))\b/i.test(objective)) {
    constraints.push(`Use current information as of ${today}`);
  }
  if (/\b(?:cite|sources?|references?|with links?)\b/i.test(objective)) {
    constraints.push("Cite externally verifiable claims inline");
  }
  if (/£|\b(?:gbp|pounds?|british pounds?)\b/i.test(objective)) {
    constraints.push("Currency: GBP (£); convert source prices and state the conversion");
  } else if (/€|\b(?:eur|euros?)\b/i.test(objective)) {
    constraints.push("Currency: EUR (€); convert source prices and state the conversion");
  } else if (/\$|\b(?:usd|dollars?)\b/i.test(objective)) {
    constraints.push("Currency: USD ($); convert source prices and state the conversion");
  }
  if (/\b(?:uk|united kingdom|britain|british)\b/i.test(objective)) {
    constraints.push("Region: UK — use UK products, availability and pricing");
  } else if (/\b(?:eu|european union|europe)\b/i.test(objective)) {
    constraints.push("Region: EU — use EU availability and pricing");
  } else if (/\b(?:us|usa|united states|american)\b/i.test(objective)) {
    constraints.push("Region: US — use US availability and pricing");
  }
  return constraints.slice(0, 8);
}

export function createLedger(input: {
  objective: string;
  plan: V12Plan;
  today: string;
  budgetChars: number;
}): V12Ledger {
  const first = input.plan.tasks.find((task) => !task.final) ?? input.plan.tasks[0];
  return {
    objective: compact(input.objective),
    constraints: extractConstraints(input.objective, input.today),
    steps: [],
    facts: [],
    entities: [],
    open: [],
    next: first?.goal ?? null,
    revision: 0,
    budgetChars: input.budgetChars,
  };
}

function factKey(text: string): string {
  return text
    .toLowerCase()
    .replace(/\[\d+(?:\s*,\s*\d+)*\]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function addFacts(
  ledger: V12Ledger,
  facts: string[],
  stepId: string,
  turn: number,
): void {
  for (const raw of facts) {
    const text = cleanFact(raw);
    if (!text) continue;
    const key = factKey(text);
    if (!key) continue;
    const existingIndex = ledger.facts.findIndex((fact) => {
      const existingKey = factKey(fact.text);
      return (
        existingKey === key ||
        (existingKey.length > 24 &&
          (existingKey.includes(key) || key.includes(existingKey)))
      );
    });
    if (existingIndex >= 0) {
      const existing = ledger.facts[existingIndex];
      if (existing && text.length > existing.text.length + 12) {
        ledger.facts[existingIndex] = { text, stepId, turn };
      }
      continue;
    }
    ledger.facts.push({ text, stepId, turn });
  }
  if (ledger.facts.length > 36) {
    const objectiveTokens = new Set(wordsOf(ledger.objective));
    const scored = ledger.facts
      .map((fact, index) => {
        const factTokens = wordsOf(fact.text);
        const overlap = factTokens.filter((token) => objectiveTokens.has(token)).length;
        const score =
          overlap +
          (/\d/.test(fact.text) ? 2 : 0) +
          (/\[\d+\]/.test(fact.text) ? 1 : 0) +
          (/\b[A-Z][a-z0-9]{2,}\b/.test(fact.text) ? 1 : 0);
        return { fact, index, score };
      })
      .sort((left, right) => right.score - left.score || left.index - right.index)
      .slice(0, 36)
      .sort((left, right) => left.index - right.index)
      .map((entry) => entry.fact);
    ledger.facts = scored;
  }
}

function mergeEntities(ledger: V12Ledger, entities: string[]): void {
  const seen = new Set(ledger.entities.map((entity) => entity.toLowerCase()));
  for (const raw of entities) {
    const entity = compact(raw).slice(0, 60);
    if (entity.length < 2) continue;
    const key = entity.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    ledger.entities.push(entity);
  }
  if (ledger.entities.length > 24) ledger.entities = ledger.entities.slice(-24);
}

function pruneResolvedOpen(ledger: V12Ledger): void {
  ledger.open = ledger.open.filter((item) => {
    const tokens = wordsOf(item);
    if (tokens.length === 0) return true;
    return !ledger.facts.some((fact) => {
      const factTokens = new Set(wordsOf(fact.text));
      const overlap = tokens.filter((token) => factTokens.has(token)).length;
      return overlap / tokens.length >= 0.6;
    });
  });
}

function mergeOpen(ledger: V12Ledger, open: string[]): void {
  const seen = new Set(ledger.open.map((item) => item.toLowerCase()));
  for (const raw of open) {
    const item = compact(raw).slice(0, 220);
    if (item.length < 4) continue;
    const key = item.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    ledger.open.push(item);
  }
  if (ledger.open.length > 10) ledger.open = ledger.open.slice(-10);
}

export function recordStep(
  ledger: V12Ledger,
  input: {
    task: V12Task;
    turn: number;
    review: V12ContextReview | null;
    findings: string;
    nextGoal: string | null;
    sources: number;
    tools: number;
    complete: boolean;
    decisionOnTask?: boolean | null;
  },
): { step: V12LedgerStep; commentary: string | null } {
  const review = input.review;
  const summary = review?.summary || fallbackSummary(input.findings);
  const facts = review?.facts ?? [];
  const next = input.nextGoal ?? review?.next ?? ledger.next;
  const step: V12LedgerStep = {
    taskId: input.task.id,
    turn: input.turn,
    kind: input.task.kind,
    goal: input.task.goal,
    summary,
    facts: facts.slice(0, 12),
    open: (review?.open ?? []).slice(0, 8),
    onTask: input.decisionOnTask ?? review?.onTask ?? null,
    sources: input.sources,
    tools: input.tools,
    complete: input.complete,
  };
  const existing = ledger.steps.findIndex((entry) => entry.taskId === input.task.id);
  if (existing >= 0) ledger.steps[existing] = step;
  else ledger.steps.push(step);
  addFacts(ledger, facts, input.task.id, input.turn);
  pruneResolvedOpen(ledger);
  mergeEntities(ledger, review?.entities ?? []);
  mergeOpen(ledger, review?.open ?? []);
  ledger.next = next;
  ledger.revision += 1;
  const commentary =
    review?.commentary ??
    fallbackCommentary({ summary, facts, nextGoal: review?.next ?? input.nextGoal ?? next });
  return { step, commentary };
}

function relevance(text: string, query: string): number {
  const queryTokens = new Set(wordsOf(query));
  if (queryTokens.size === 0) return 0;
  const tokens = wordsOf(text);
  let overlap = 0;
  for (const token of tokens) if (queryTokens.has(token)) overlap += 1;
  return overlap / Math.sqrt(queryTokens.size);
}

function section(title: string, lines: string[], budget: number): string {
  if (lines.length === 0 || budget <= 0) return "";
  const out: string[] = [];
  let used = title.length + 1;
  for (const line of lines) {
    if (used + line.length + 1 > budget) break;
    out.push(line);
    used += line.length + 1;
  }
  if (out.length === 0) return "";
  return [title, ...out].join("\n");
}

export function renderLedger(
  ledger: V12Ledger,
  input?: {
    currentTask?: V12Task;
    nextTask?: V12Task;
    budgetChars?: number;
    includeAllFacts?: boolean;
    sources?: SourceRef[];
  },
): string {
  const budget = Math.max(600, input?.budgetChars ?? ledger.budgetChars);
  const currentGoal = input?.currentTask?.goal ?? "";
  const nextGoal = input?.currentTask?.final
    ? ""
    : input?.nextTask?.goal ?? ledger.next ?? "";
  const query = `${currentGoal} ${nextGoal} ${ledger.objective}`;
  const headerLines = [
    `Objective: ${ledger.objective.slice(0, 700)}`,
    ...ledger.constraints.map((constraint) => `Constraint: ${constraint}`),
    ...(nextGoal ? [`Next: ${nextGoal.slice(0, 220)}`] : []),
  ];
  const header = headerLines.join("\n");
  let used = header.length + 1;

  const sourceBlock =
    input?.sources && input.sources.length > 0
      ? renderSourceDigest(input.sources, Math.min(1800, Math.max(500, budget * 0.3)))
      : "";
  if (sourceBlock) used += sourceBlock.length + 2;

  const stepLines = ledger.steps.map((step) => {
    return `- Step ${step.turn} (${step.kind}): ${step.goal.slice(0, 140)} → ${
      step.summary || "(no summary)"
    }`.slice(0, 420);
  });
  const stepBudget = Math.min(
    Math.max(300, budget * 0.32),
    Math.max(0, budget - used - 300),
  );
  const steps = section("COMPLETED STEPS:", stepLines, stepBudget);
  used += steps.length + 2;

  const sortedFacts = ledger.facts
    .map((fact, index) => ({
      fact,
      index,
      score: relevance(fact.text, query) + (/\d/.test(fact.text) ? 0.4 : 0),
    }))
    .sort(
      (left, right) =>
        (input?.includeAllFacts ? left.index - right.index : right.score - left.score) ||
        left.index - right.index,
    )
    .map((entry) => entry.fact);
  const factBudget = Math.max(200, budget - used);
  const factLines = sortedFacts.map((fact) => `- ${fact.text}`.slice(0, 280));
  const facts = section("KNOWN FACTS (grounded):", factLines, factBudget);
  used += facts.length + 2;

  const open = section(
    "STILL OPEN:",
    ledger.open.map((item) => `- ${item}`.slice(0, 220)),
    Math.max(0, budget - used),
  );
  used += open.length + 2;

  const entities = section(
    "ENTITIES TO KEEP CONSISTENT:",
    [ledger.entities.slice(0, 20).join(", ")].filter(Boolean),
    Math.max(0, budget - used),
  );

  const blocks = [
    header,
    sourceBlock,
    steps,
    facts,
    open,
    entities,
  ].filter(Boolean);
  return blocks.join("\n\n").slice(0, budget + 400);
}

export function renderSourceDigest(sources: SourceRef[], maxChars = 1800): string {
  const lines: string[] = [];
  let used = 0;
  const seen = new Set<string>();
  sources.forEach((source, index) => {
    if (!source.url || seen.has(source.url)) return;
    seen.add(source.url);
    const line = `[${index + 1}] ${(source.title || source.url).slice(0, 140)} — ${source.url}`;
    if (used + line.length + 1 > maxChars) return;
    lines.push(line);
    used += line.length + 1;
  });
  if (lines.length === 0) return "";
  return ["NUMBERED SOURCES (cite as [n]):", ...lines].join("\n");
}
