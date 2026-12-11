import type { SourceRef } from "../v11/engine/types";

export interface EvidenceSnapshot {
  prompt: string;
  goals?: string[];
  queries: string[];
  sources: SourceRef[];
  findings?: string;
  stage: "research" | "analysis" | "compare" | "synthesize" | "draft" | "action";
  today: Date;
  maxQueries?: number;
  /** A comparison stage must issue at least one explicitly comparative query. */
  requireComparisonQuery?: boolean;
}

export interface EvidenceWave {
  queries: string[];
  reasons: string[];
}

const COMPARISON_PROMPT =
  /\b(?:compare|comparison|versus|vs\.?|differ(?:ence|ent)?|contrast|pros and cons|trade-?offs?|better|worse|rank(?:ing)?)\b/i;
const FRESH_PROMPT =
  /\b(?:latest|newest|current(?:ly)?|recent(?:ly)?|new|today|this (?:week|month|year)|20\d\d|release[sd]?|launch(?:ed|ing)?|announc(?:ed|ement)?)\b/i;
const BASELINE_PROMPT =
  /\b(?:older|previous|prior|last generation|legacy|earlier generation|before|generation)\b/i;
const COMPARISON_EVIDENCE =
  /\b(?:vs|versus|compare|comparison|comparing|difference|differences|benchmark|benchmarks|review|reviews|tested|testing|pros|cons|trade-?offs?|faster|slower|better|worse|outperform|prices?|priced|pricing|cost|specs?|specifications?|performance)\b/i;

const REQUEST_PREFIX =
  /^(?:(?:please|kindly)\s+)?(?:(?:can|could|would|will)\s+you\s+(?:please\s+)?)?(?:help\s+me\s+)?(?:what|which|who|when|where|why|how)\s+(?:are|is|was|were|do|does|did|can|could|should|would|has|have|had)?\s*/i;

const ACTION_PREFIX =
  /^(?:(?:please|kindly)\s+)?(?:find|search|look up|research|investigate|evaluate|review|gather|get|collect|tell me|give me|show me|list|explain|summari[sz]e|draft|write|create|build|make|plan|suggest|recommend)\s+(?:me\s+)?(?:a|an|the|some)?\s*/i;

const ENTITY_STOP = new Set([
  "a",
  "about",
  "after",
  "all",
  "also",
  "an",
  "and",
  "any",
  "are",
  "as",
  "at",
  "be",
  "best",
  "between",
  "both",
  "but",
  "by",
  "can",
  "compare",
  "comparison",
  "could",
  "current",
  "currently",
  "did",
  "difference",
  "do",
  "does",
  "each",
  "earlier",
  "explain",
  "find",
  "first",
  "for",
  "from",
  "generation",
  "get",
  "give",
  "has",
  "have",
  "help",
  "how",
  "i",
  "in",
  "into",
  "is",
  "it",
  "its",
  "last",
  "latest",
  "list",
  "look",
  "make",
  "many",
  "more",
  "most",
  "my",
  "need",
  "new",
  "newest",
  "not",
  "of",
  "on",
  "older",
  "one",
  "options",
  "or",
  "our",
  "over",
  "please",
  "previous",
  "prior",
  "provide",
  "recent",
  "recommend",
  "research",
  "review",
  "search",
  "should",
  "show",
  "some",
  "summary",
  "tell",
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
  "to",
  "top",
  "us",
  "use",
  "versus",
  "vs",
  "was",
  "we",
  "were",
  "what",
  "when",
  "where",
  "which",
  "who",
  "why",
  "with",
  "would",
  "write",
  "you",
  "your",
]);

function compact(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

function queryKey(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function normalizeSearchQuery(text: string): string {
  return compact(
    text
      .replace(/^[\s"'`]+|[\s"'`?.!,;:]+$/g, "")
      .replace(/\s+([?.!,;:])/g, "$1"),
  ).slice(0, 140);
}

function subjectFromPrompt(prompt: string): string {
  let text = compact(prompt);
  text = text.replace(REQUEST_PREFIX, "");
  text = text.replace(ACTION_PREFIX, "");
  text = text.split(/\b(?:and|then)\s+(?:how|what|why|when|where|which|who|compare|also)\b/i)[0] ?? text;
  text = text.split(/\b(?:compared? to|compared? with|vs\.?|versus)\b/i)[0] ?? text;
  text = text.replace(/^(?:the|a|an)\s+/i, "");
  text = text.replace(/\b(?:latest|newest|current|recent|new)\b/gi, " ");
  text = text.replace(/\b(?:for me|please|today)\b/gi, " ");
  return compact(text).replace(/[?.!]+$/, "").slice(0, 120);
}

interface CompareSides {
  left: string;
  right: string;
}

function compareSides(prompt: string): CompareSides | null {
  const explicit = /\b(?:compare|contrast)\s+(?:the\s+)?(.+?)\s+(?:with|and|to|vs\.?|versus)\s+(?:the\s+)?(.+?)(?:[?.!]|$)/i.exec(
    prompt,
  );
  if (explicit?.[1] && explicit[2]) {
    const left = compact(explicit[1]).replace(/^(?:the|a|an)\s+/i, "");
    const right = compact(explicit[2]).replace(/^(?:the|a|an)\s+/i, "");
    if (left.length > 1 && right.length > 1) return { left, right };
  }
  const versus = /\b([^,.?!]+?)\s+(?:vs\.?|versus)\s+([^,.?!]+)/i.exec(prompt);
  if (versus?.[1] && versus[2]) {
    const left = compact(versus[1]).replace(/^(?:the|a|an)\s+/i, "");
    const right = compact(versus[2]).replace(/^(?:the|a|an)\s+/i, "");
    if (left.length > 1 && right.length > 1) return { left, right };
  }
  return null;
}

function entitiesFrom(text: string): string[] {
  const found: string[] = [];
  const seen = new Set<string>();
  const push = (value: string) => {
    const entity = compact(value)
      .replace(/^[\s"'`(]+|[\s"'`),.;:!?]+$/g, "")
      .replace(/['’]s$/, "");
    if (entity.length < 2 || entity.length > 60) return;
    const first = entity.split(/\s+/)[0] ?? "";
    if (!first || ENTITY_STOP.has(first.toLowerCase())) return;
    const key = entity.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    found.push(entity);
  };

  for (const match of text.matchAll(
    /\b([A-Z][A-Za-z0-9.+-]*(?:\s+[A-Z][A-Za-z0-9.+-]*){0,3})\b/g,
  )) {
    if (match[1]) push(match[1]);
  }
  for (const match of text.matchAll(
    /\b([A-Za-z][A-Za-z0-9.+-]*\s+\d+(?:\.\d+)*)\b/g,
  )) {
    if (match[1]) push(match[1]);
  }
  for (const match of text.matchAll(/\b(GPT|Gemini|Claude|Llama|Qwen|Mistral)[-\s]?(\d+(?:\.\d+)*)\b/g)) {
    if (match[0]) push(match[0]);
  }
  return found.slice(0, 8);
}

function coverageText(snapshot: EvidenceSnapshot): string {
  return [
    ...snapshot.queries,
    ...snapshot.sources.map((source) => `${source.title} ${source.excerpt ?? ""}`),
    snapshot.findings ?? "",
  ]
    .join("\n")
    .toLowerCase();
}

function hasEntityCoverage(text: string, entity: string): boolean {
  const needle = entity.toLowerCase();
  if (needle.length < 2) return true;
  return text.includes(needle) || queryKey(text).includes(queryKey(needle));
}

function hasFreshCoverage(text: string): boolean {
  return /\b(?:latest|newest|current|new|recent|release|launch|announce|20\d\d)\b/i.test(text);
}

function hasBaselineCoverage(text: string): boolean {
  return /\b(?:older|previous|prior|last generation|legacy|earlier generation|baseline|generation)\b/i.test(
    text,
  );
}

function hasComparisonCoverage(text: string): boolean {
  return COMPARISON_EVIDENCE.test(text);
}

function comparisonQueries(prompt: string, currentYear: string): string[] {
  const queries: string[] = [];
  const sides = compareSides(prompt);
  if (sides) {
    queries.push(`${sides.left} vs ${sides.right} comparison ${currentYear}`);
    queries.push(`${sides.left} ${sides.right} benchmark review`);
    return queries;
  }
  const subject = subjectFromPrompt(prompt);
  if (!subject) return queries;
  if (BASELINE_PROMPT.test(prompt)) {
    queries.push(`${subject} previous generation models`);
    queries.push(`${subject} latest vs previous generation comparison`);
    queries.push(`${subject} older models comparison benchmarks ${currentYear}`);
  } else {
    queries.push(`${subject} comparison benchmark review ${currentYear}`);
    queries.push(`${subject} vs alternatives comparison ${currentYear}`);
  }
  return queries;
}

function dedupeAndFilter(
  candidates: string[],
  taken: Set<string>,
  max: number,
): string[] {
  const out: string[] = [];
  for (const candidate of candidates) {
    const query = normalizeSearchQuery(candidate);
    if (query.length < 4) continue;
    const key = queryKey(query);
    if (!key || taken.has(key)) continue;
    taken.add(key);
    out.push(query);
    if (out.length >= max) break;
  }
  return out;
}

/**
 * Decides whether the turn has enough evidence and, if not, generates the
 * targeted follow-up searches a strong researcher would run next: the missing
 * side of a comparison, uncovered named entities, or the comparison axis
 * itself. Deterministic so a thinking-only round can never replace a search.
 */
export function planEvidenceWave(snapshot: EvidenceSnapshot): EvidenceWave | null {
  const maxQueries = Math.max(1, Math.min(4, snapshot.maxQueries ?? 3));
  const prompt = compact(snapshot.prompt);
  const goals = (snapshot.goals ?? []).join(" \n ");
  const text = coverageText(snapshot);
  const taken = new Set(snapshot.queries.map((query) => queryKey(query)));
  const reasons: string[] = [];
  const candidates: string[] = [];
  const comparisonCandidates: string[] = [];
  const currentYear = String(snapshot.today.getUTCFullYear());

  const comparisonPrompt = COMPARISON_PROMPT.test(prompt) || COMPARISON_PROMPT.test(goals);
  const freshPrompt = FRESH_PROMPT.test(prompt) || FRESH_PROMPT.test(goals);
  const baselinePrompt = BASELINE_PROMPT.test(prompt) || BASELINE_PROMPT.test(goals);

  const comparisonQueryMissing =
    snapshot.requireComparisonQuery === true && !comparisonQueryPresent(snapshot);

  if (
    comparisonPrompt &&
    (snapshot.stage === "compare" || snapshot.requireComparisonQuery === true)
  ) {
    if (!hasComparisonCoverage(text) || comparisonQueryMissing) {
      reasons.push("comparison evidence");
      comparisonCandidates.push(...comparisonQueries(prompt, currentYear));
    }
    if (baselinePrompt && !hasBaselineCoverage(text)) {
      reasons.push("baseline generation");
      const subject = subjectFromPrompt(prompt);
      if (subject) {
        candidates.push(`${subject} previous generation lineup`);
        candidates.push(`${subject} older models features`);
      }
    }
  }

  if (freshPrompt && !hasFreshCoverage(text)) {
    reasons.push("current release facts");
    const subject = subjectFromPrompt(prompt);
    if (subject) {
      candidates.push(`${subject} latest release ${currentYear}`);
      candidates.push(`${subject} official announcement`);
    }
  }

  const entities = entitiesFrom(prompt);
  const uncovered = entities.filter((entity) => !hasEntityCoverage(text, entity)).slice(0, 2);
  for (const entity of uncovered) {
    reasons.push(`entity coverage: ${entity}`);
    candidates.push(`${entity} latest ${currentYear}`);
  }

  if (reasons.length === 0) return null;
  const ordered =
    snapshot.stage === "compare"
      ? [...comparisonCandidates, ...candidates]
      : [...candidates, ...comparisonCandidates];
  const queries = dedupeAndFilter(ordered, taken, maxQueries);
  if (queries.length === 0) return null;
  return { queries, reasons };
}

export function comparisonQueryPresent(snapshot: EvidenceSnapshot): boolean {
  const queries = snapshot.queries.join("\n");
  if (COMPARISON_EVIDENCE.test(queries)) return true;
  const sides = compareSides(snapshot.prompt);
  if (!sides) return false;
  const left = queryKey(sides.left);
  const right = queryKey(sides.right);
  if (!left || !right) return false;
  const combined = queryKey(queries);
  return combined.includes(left) && combined.includes(right);
}
