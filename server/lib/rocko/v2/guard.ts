import type { OutputFormat } from "../shared/events";
import { fixKnownTypos } from "./normalize";

const META_LINE_PATTERNS: RegExp[] = [
  /^final answer\s*:/i,
  /^answer\s*:/i,
  /^(?:now|okay|alright|sure)[,!.]?\s*(?:i'?ll|i will|let me)\b/i,
  /^(?:i'?ll|i will|let me)\s+(?:now\s+)?(?:write|produce|output|build|draft|provide|give)\b/i,
  /^given the complexity\b/i,
  /^the user (?:asked|explicitly|wants|said)\b/i,
  /^we need to\b/i,
  /^i need to\b/i,
  /^start with root\b/i,
  /^produce the answer\b/i,
  /^note:\s*the user\b/i,
  /^helper definitions\s*:/i,
];

const SCAFFOLD_LINE =
  /^(?:[A-Z][A-Za-z0-9_]*\s*=\s*[A-Z][A-Za-z0-9_]*\(|root\s*=|Stack\s*=\s*Stack\()/;

const INTERNAL_LEAK_PATTERNS: RegExp[] = [
  /\bsearch limits? (?:was |were )?(?:reached|hit)\b/i,
  /\bsearches? hit (?:the )?limit\b/i,
  /\bbudget reached\b/i,
  /\btool (?:limit|budget) (?:was )?(?:reached|hit)\b/i,
  /\btool calls? (?:cannot|can't|are not available)\b/i,
  /\b(?:no|without) (?:real-time|live) (?:web )?access\b/i,
  /\bi (?:cannot|can't|do not|don't) (?:verify|access) (?:this|that|the) (?:online|live|right now|in real time)\b/i,
  /\bi (?:cannot|can't) (?:use|call|access) (?:the )?tools?\b/i,
  /\bper (?:the )?instructions\b/i,
  /\b(?:my|the|your) (?:system|developer) prompt (?:says|tells|instructs|requires|forbids)\b/i,
  /\bfinal answer now\b/i,
  /\b(?:i(?:'m| am)|as) an? (?:ai|language model)\b/i,
  /\bas an ai\b/i,
];

function stripFencedScaffolding(text: string, format: OutputFormat): string {
  if (format === "code" || format === "visual") return text;
  return text.replace(/```(?:openui(?:-lang)?|markdown|md)?\s*\n([\s\S]*?)```/gi, (block, body: string) => {
    if (/^\s*(?:root\s*=|helper definitions)/im.test(body)) return "";
    return block;
  });
}

function stripScaffoldLines(text: string, format: OutputFormat): string {
  if (format === "visual" || format === "code") return text;
  const lines = text.split("\n");
  const kept: string[] = [];
  let inHelperBlock = false;
  for (const line of lines) {
    const trimmed = line.trim();
    if (/^helper definitions\s*:/i.test(trimmed)) {
      inHelperBlock = true;
      continue;
    }
    if (inHelperBlock) {
      if (trimmed === "" || SCAFFOLD_LINE.test(trimmed) || /^[A-Z][A-Za-z0-9_]*\s*=/.test(trimmed)) {
        continue;
      }
      inHelperBlock = false;
    }
    if (SCAFFOLD_LINE.test(trimmed)) continue;
    if (META_LINE_PATTERNS.some((pattern) => pattern.test(trimmed))) continue;
    kept.push(line);
  }
  return kept.join("\n");
}

function stripInternalLeaks(text: string): string {
  return text
    .split("\n")
    .map((line) =>
      line
        .split(/(?<=[.!?])\s+(?=[A-Z"'(])/)
        .filter(
          (sentence) =>
            !INTERNAL_LEAK_PATTERNS.some((pattern) => pattern.test(sentence)),
        )
        .join(" "),
    )
    .join("\n");
}

function normalizeSpacing(text: string): string {
  return text
    .replace(/\r\n/g, "\n")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .replace(/[ \t]{2,}/g, " ")
    .trim();
}

function normaliseForCompare(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function repeatedParagraphCut(text: string): number | null {
  const paragraphs = text.split(/\n{2,}/);
  if (paragraphs.length < 2) return null;
  const seen = new Map<string, number>();
  let offset = 0;
  let previousKey = "";
  let previousOffset = 0;
  for (let index = 0; index < paragraphs.length; index += 1) {
    const paragraph = paragraphs[index];
    const key = normaliseForCompare(paragraph);
    if (key.length >= 30) {
      const first = seen.get(key);
      if (first !== undefined) {
        if (
          previousKey.length > 0 &&
          previousKey.length <= 80 &&
          seen.has(previousKey)
        ) {
          return previousOffset;
        }
        return offset;
      }
    }
    seen.set(key, offset);
    if (key.length > 0) {
      previousKey = key;
      previousOffset = offset;
    }
    offset += paragraph.length + 2;
  }
  return null;
}

function repeatedShingleCut(text: string): number | null {
  const words = text.split(/\s+/);
  if (words.length < 24) return null;
  const window = 8;
  const seen = new Map<string, number>();
  for (let index = 0; index + window <= words.length; index += 1) {
    const key = words
      .slice(index, index + window)
      .join(" ")
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, "");
    const first = seen.get(key);
    if (first !== undefined && index - first >= 12) {
      const charIndex = text.indexOf(words[index]);
      if (charIndex > 200) {
        const boundary = text.lastIndexOf("\n\n", charIndex);
        return boundary > 120 ? boundary : charIndex;
      }
    }
    if (!seen.has(key)) seen.set(key, index);
  }
  return null;
}

function cutAt(text: string, index: number | null): { text: string; cut: boolean } {
  if (index === null || index <= 0) return { text, cut: false };
  return { text: text.slice(0, index).trimEnd(), cut: true };
}

export interface SanitizedAnswer {
  text: string;
  edits: { find: string; replace: string }[];
  cut: boolean;
  scaffoldingRemoved: boolean;
  leakRemoved: boolean;
  typoFixes: number;
}

export function sanitizeAnswer(raw: string, format: OutputFormat): SanitizedAnswer {
  let text = raw.replace(/\r\n/g, "\n");
  const beforeScaffold = text;
  text = stripFencedScaffolding(text, format);
  text = stripScaffoldLines(text, format);
  text = stripInternalLeaks(text);
  text = normalizeSpacing(text);

  const paragraphCut = repeatedParagraphCut(text);
  const shingleCut = paragraphCut ?? repeatedShingleCut(text);
  const cutResult = cutAt(text, shingleCut);
  text = cutResult.text;

  const typo =
    format === "code" ? { text, edits: [] } : fixKnownTypos(text);
  text = normalizeSpacing(typo.text.replace(/[—―]/g, "-"));

  return {
    text,
    edits: typo.edits,
    cut: cutResult.cut,
    scaffoldingRemoved: text !== beforeScaffold && /root\s*=/i.test(beforeScaffold),
    leakRemoved: INTERNAL_LEAK_PATTERNS.some((pattern) => pattern.test(raw)),
    typoFixes: typo.edits.length,
  };
}

const START_PREFIX_HOLD = 48;

function isProseLine(line: string): boolean {
  const trimmed = line.trim();
  if (trimmed.length < 12) return false;
  if (META_LINE_PATTERNS.some((pattern) => pattern.test(trimmed))) return false;
  if (/^(?:```|[)\]}]|root\s*=|helper definitions|[A-Za-z0-9_]+\s*=)/i.test(trimmed)) {
    return false;
  }
  if (/^[A-Z][A-Za-z0-9_]*\s*\(/.test(trimmed)) return false;
  if (/[{}\[\]]/.test(trimmed)) return false;
  return true;
}

export class StreamingGuard {
  private buffer = "";
  private started = false;
  private raw = "";
  private emitted = "";
  private streamCut = false;
  private checkCounter = 0;

  constructor(private readonly format: OutputFormat) {}

  push(delta: string): string {
    if (!delta) return "";
    this.raw += delta;
    if (this.started) {
      return this.safeDelta(delta);
    }
    if (this.streamCut) return "";
    this.buffer += delta;
    const suspiciousStart =
      this.format !== "code" &&
      /^\s*(?:```|root\s*=|Root\s*=|Helper definitions|Final Answer:)/i.test(
        this.buffer,
      );
    if (suspiciousStart) {
      const fences = this.buffer.match(/```/g)?.length ?? 0;
      if (fences % 2 === 1) return "";
      const cleaned = stripInternalLeaks(
        stripScaffoldLines(stripFencedScaffolding(this.buffer, this.format), this.format),
      );
      const lines = cleaned.split("\n");
      const proseIndex = lines.findIndex(isProseLine);
      if (proseIndex < 0) return "";
      this.started = true;
      const output = lines.slice(proseIndex).join("\n").replace(/^\s+/, "");
      this.buffer = "";
      this.emitted += output;
      return output;
    }
    if (this.buffer.length < START_PREFIX_HOLD && !this.buffer.includes("\n")) {
      return "";
    }
    const cleaned = stripInternalLeaks(
      stripScaffoldLines(stripFencedScaffolding(this.buffer, this.format), this.format),
    );
    const trimmed = cleaned.replace(/^\s+/, "");
    if (!trimmed.trim()) {
      this.buffer = "";
      return "";
    }
    this.started = true;
    const output = trimmed;
    this.buffer = "";
    this.emitted += output;
    return output;
  }

  private safeDelta(delta: string): string {
    if (this.streamCut) return "";
    let next = delta;
    for (const pattern of INTERNAL_LEAK_PATTERNS) {
      next = next.replace(pattern, "");
    }
    next = next.replace(/[—―]/g, "-");
    this.checkCounter += 1;
    if (this.checkCounter % 8 === 0 || next.length >= 24 || next.includes("\n\n")) {
      const combined = this.emitted + next;
      const cut = repeatedParagraphCut(combined) ?? repeatedShingleCut(combined);
      if (cut !== null && cut <= combined.length) {
        const allowed = combined.slice(this.emitted.length, cut);
        this.emitted = combined.slice(0, cut);
        this.streamCut = true;
        return allowed;
      }
    }
    this.emitted += next;
    return next;
  }

  finalize(): SanitizedAnswer {
    const sanitized = sanitizeAnswer(this.raw, this.format);
    return sanitized;
  }

  hasStarted(): boolean {
    return this.started;
  }
}
