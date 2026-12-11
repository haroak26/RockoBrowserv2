export interface ReasoningOptions {
  task?: string;
  layout?: string;
}

export interface ReasoningDetection {
  detected: boolean;
  cutIndex: number;
  confidence: number;
  reason: string;
}

interface MetaPattern {
  pattern: RegExp;
  confidence: number;
  reason: string;
  relaxed?: boolean;
}

const RELAXED_TASKS = new Set([
  "plan",
  "create",
  "code",
  "message",
  "transform",
  "fact_file",
  "visual",
]);

const RELAXED_LAYOUTS = new Set(["code", "fact_file", "visual", "message"]);

const META_PATTERNS: MetaPattern[] = [
  {
    pattern:
      /^the user(?:'s)?\s+(?:request|question|prompt|message|intent)\s+(?:is|asks|wants|needs|seems)\b/i,
    confidence: 0.95,
    reason: "request analysis",
  },
  {
    pattern:
      /^the user\s+(?:is asking|is requesting|is looking for|is trying to|wants|needs|asked|said|says|likely|probably|seems to)\b/i,
    confidence: 0.95,
    reason: "request analysis",
  },
  {
    pattern:
      /^the (?:request|prompt|this request|this prompt)\s+(?:asks|asked|wants|needs|seems|is (?:asking|requesting|to|for|about|whether|that))\b/i,
    confidence: 0.95,
    reason: "request analysis",
  },
  {
    pattern:
      /^(?:we|i)\s+(?:need|should|must|have)\s+to\s+(?:answer|respond|write|explain|analy[sz]e|think|figure|determine|check|look|search|provide|craft|structure|address|make|consider|start|use)\b/i,
    confidence: 0.94,
    reason: "task planning",
    relaxed: true,
  },
  {
    pattern:
      /^(?:we|i)\s+(?:should|must|need|have)\s+(?:start|begin|write|answer|respond|explain|analy[sz]e|provide|craft|structure|draft|build|create|search|check|look|consider|figure|determine|address)\b/i,
    confidence: 0.9,
    reason: "task planning",
    relaxed: true,
  },
  {
    pattern:
      /^(?:i(?:'ll| will)|i(?:'m| am) (?:going to|planning to))\s+(?:now\s+)?(?:write|answer|respond|explain|analy[sz]e|provide|craft|structure|draft|build|create|search|check|look|start)\b/i,
    confidence: 0.92,
    reason: "task planning",
    relaxed: true,
  },
  {
    pattern:
      /^let me\s+(?:think|see|analy[sz]e|work|start|break|consider|figure|check|draft)\b/i,
    confidence: 0.94,
    reason: "task planning",
  },
  {
    pattern:
      /^(?:analysis|reasoning|thought process|scratchpad|internal notes)\s*:\s*(?:the user|we need|i need|i should|let me|first|okay|alright|we|i)\b/i,
    confidence: 0.96,
    reason: "analysis label",
  },
  {
    pattern:
      /^step\s*(?:1|one)\s*[:.)-]?\s*(?:the user|we need|i need|i should|understand|identify|analy[sz]e|figure|consider)\b/i,
    confidence: 0.88,
    reason: "step-by-step reasoning",
    relaxed: true,
  },
  {
    pattern:
      /^(?:first|1[.)])\s*[,:-]?\s*(?:the user|we need|i need|i should|i will|let me|understand|analy[sz]e|identify|figure out|consider (?:the|what))\b/i,
    confidence: 0.86,
    reason: "step-by-step reasoning",
    relaxed: true,
  },
  {
    pattern: /^based on (?:the|this) (?:request|prompt|question|message)\b/i,
    confidence: 0.9,
    reason: "request analysis",
  },
  {
    pattern: /^given (?:the|this) (?:request|prompt|question|complexity)\b/i,
    confidence: 0.9,
    reason: "request analysis",
  },
  {
    pattern:
      /^(?:the|this) (?:answer|response) (?:should|needs to|will|must) (?:include|cover|start with|explain|contain|focus|be written|be structured)\b/i,
    confidence: 0.9,
    reason: "answer planning",
  },
  {
    pattern: /^(?:i'm|i am) (?:being asked|supposed to)\b/i,
    confidence: 0.92,
    reason: "request analysis",
  },
  {
    pattern:
      /^to (?:answer|respond to) (?:this|the) (?:request|question|prompt|user)\b/i,
    confidence: 0.93,
    reason: "request analysis",
  },
  {
    pattern:
      /^(?:okay|alright|sure)[,!. ]+(?:so\s+)?(?:the user|the request|i need|i should|i will|we need|let me)\b/i,
    confidence: 0.92,
    reason: "reasoning opener",
  },
  {
    pattern:
      /^(?:okay|alright|sure)[,!. ]+(?:here(?:'s| is)|below is)\b/i,
    confidence: 0.82,
    reason: "answer preamble",
  },
  {
    pattern:
      /^(?:here(?:'s| is)|below is)\s+(?:the|a|my|your)?\s*(?:finished |final )?(?:answer|response|result|rewrite|version)\b/i,
    confidence: 0.84,
    reason: "answer preamble",
  },
  {
    pattern:
      /^here(?:'s| is) what i (?:found|learned|discovered|gathered|researched)\s*:/i,
    confidence: 0.84,
    reason: "answer preamble",
  },
  {
    pattern:
      /^based on (?:the|this|my|our) (?:search|results|evidence|sources|notes|research|findings|web search)\b/i,
    confidence: 0.9,
    reason: "evidence analysis",
  },
  {
    pattern:
      /^according to (?:the|these|my|our) (?:sources|results|evidence|notes|search|research|findings)\b/i,
    confidence: 0.9,
    reason: "evidence analysis",
  },
  {
    pattern:
      /^from (?:the|these|my|our) (?:search results|results|evidence|sources|notes|research|findings)\b/i,
    confidence: 0.9,
    reason: "evidence analysis",
  },
  {
    pattern:
      /^the (?:search|sources|results|evidence|notes|research|findings) (?:show|shows|indicate|indicates|suggest|suggests|state|states|say|says|point|points)\b/i,
    confidence: 0.9,
    reason: "evidence analysis",
  },
  {
    pattern:
      /^looking at (?:the|your|my|our) (?:request|sources|results|evidence|notes|search|options)\b/i,
    confidence: 0.92,
    reason: "evidence analysis",
  },
  {
    pattern:
      /^after (?:reviewing|searching|checking|reading|analy[sz]ing) (?:the|these|my|our) (?:sources|results|evidence|notes|request|search)\b/i,
    confidence: 0.9,
    reason: "evidence analysis",
    relaxed: true,
  },
  {
    pattern: /^my (?:task|goal|objective|job) (?:is|here)\b/i,
    confidence: 0.86,
    reason: "task planning",
    relaxed: true,
  },
  {
    pattern: /^let's (?:look|start|think|analy[sz]e|break|check|see)\b/i,
    confidence: 0.88,
    reason: "reasoning opener",
    relaxed: true,
  },
  {
    pattern: /^to (?:help|assist) (?:you|the user)\b/i,
    confidence: 0.84,
    reason: "answer preamble",
  },
];

const BARE_LABEL =
  /^(?:analysis|reasoning|thought process|scratchpad|internal notes)\s*:$/i;
const ANSWER_LABEL = /^(?:final answer|finished answer|answer|response)\s*:$/i;
const TRIVIAL_OPENER = /^(?:okay|alright|sure|well|so|hmm)[,.!]?$/i;

const ANSWER_MARKER =
  /(?:^|\n)\s*(?:#{1,4}\s*)?(?:\*\*)?(?:final answer|finished answer|answer|response|here(?:'s| is) (?:the|a|my|your)?\s*(?:finished |final )?(?:answer|response|result|rewrite|version))(?:\*\*)?\s*[:.]\s*/i;

interface Sentence {
  value: string;
  index: number;
}

function core(value: string): string {
  return value
    .replace(/^[\s>#*_`-]+/, "")
    .replace(/[\s*_`]+$/, "")
    .trim();
}

function sentences(text: string, limit = 7): Sentence[] {
  const values: Sentence[] = [];
  const matcher = /([^\n.!?]+[.!?]*)/g;
  let match: RegExpExecArray | null;
  while ((match = matcher.exec(text)) && values.length < limit) {
    const raw = match[1];
    const trimmed = raw.trim();
    if (trimmed) {
      values.push({
        value: trimmed,
        index: match.index + raw.indexOf(trimmed),
      });
    }
    if (match.index > 1_400) break;
  }
  return values;
}

function relaxed(options: ReasoningOptions): boolean {
  return (
    RELAXED_TASKS.has((options.task ?? "").trim().toLowerCase()) ||
    RELAXED_LAYOUTS.has((options.layout ?? "").trim().toLowerCase())
  );
}

function isMeta(value: string, options: ReasoningOptions): MetaPattern | null {
  const text = core(value);
  if (!text) return null;
  if (ANSWER_LABEL.test(text)) {
    return {
      pattern: ANSWER_LABEL,
      confidence: 0.8,
      reason: "answer label",
    };
  }
  if (BARE_LABEL.test(text)) {
    if ((options.task ?? "").trim().toLowerCase() === "analyze") return null;
    return {
      pattern: BARE_LABEL,
      confidence: 0.78,
      reason: "analysis label",
    };
  }
  for (const entry of META_PATTERNS) {
    if (entry.relaxed && relaxed(options)) continue;
    if (entry.pattern.test(text)) return entry;
  }
  return null;
}

export function looksLikeReasoning(
  text: string,
  options: ReasoningOptions = {},
): ReasoningDetection {
  const raw = text.trim();
  if (!raw) {
    return { detected: false, cutIndex: -1, confidence: 0, reason: "" };
  }
  if (raw.startsWith("```") || raw.startsWith("{")) {
    return { detected: false, cutIndex: -1, confidence: 0, reason: "" };
  }

  const parts = sentences(raw);
  let sawMeta = false;
  let sawOpener = false;
  let bestConfidence = 0;
  let reason = "";

  for (const part of parts) {
    const textValue = core(part.value);
    if (TRIVIAL_OPENER.test(textValue)) {
      sawOpener = true;
      continue;
    }
    const meta = isMeta(part.value, options);
    if (meta) {
      sawMeta = true;
      bestConfidence = Math.max(bestConfidence, meta.confidence);
      reason = meta.reason;
      continue;
    }
    if (sawMeta || sawOpener) {
      return {
        detected: true,
        cutIndex: part.index,
        confidence: Math.max(bestConfidence, 0.84),
        reason: reason || "reasoning preamble",
      };
    }
    return { detected: false, cutIndex: -1, confidence: 0, reason: "" };
  }

  if (sawMeta) {
    return {
      detected: true,
      cutIndex: -1,
      confidence: bestConfidence || 0.84,
      reason: reason || "reasoning preamble",
    };
  }
  return { detected: false, cutIndex: -1, confidence: 0, reason: "" };
}

function answerMarker(text: string): RegExpExecArray | null {
  return ANSWER_MARKER.exec(text);
}

export function stripReasoningPreamble(
  text: string,
  options: ReasoningOptions = {},
): string {
  const raw = text.trim();
  if (!raw) return "";
  const detection = looksLikeReasoning(raw, options);
  if (!detection.detected) return raw;

  const marker = answerMarker(raw);
  if (marker) {
    const after = raw.slice(marker.index + marker[0].length).trim();
    if (after) return after;
  }
  if (detection.cutIndex > 0) {
    const after = raw.slice(detection.cutIndex).trim();
    if (after) return after;
  }

  const paragraphs = raw.split(/\n{2,}/);
  for (let index = 1; index < paragraphs.length; index += 1) {
    const candidate = paragraphs.slice(index).join("\n\n").trim();
    if (!candidate) continue;
    if (!looksLikeReasoning(candidate, options).detected) return candidate;
  }
  return "";
}

const TRAILING_META: RegExp[] = [
  /\b(?:this|the) (?:answer|response|draft|brief|message|fact file|summary|comparison) (?:addresses|covers|follows|meets|fulfills?|satisfies|provides|includes|contains|adheres to)\b/i,
  /\b(?:this|the) (?:answer|response) (?:is|was) (?:clear|concise|complete|accurate|ready|structured|finished)\b/i,
  /\b(?:as|per) (?:your|the|my) (?:request|instructions|requirements|format|guidelines|directions)\b/i,
  /\bthe user(?:'s)? (?:is asking|asked|requested|wants|wanted|specified|provided|needs)\b/i,
  /\b(?:following|per) the (?:format|instructions|guidelines|shape|rules)\b/i,
];

function isTrailingMeta(sentence: string): boolean {
  const value = core(sentence);
  if (!value || value.length < 12) return false;
  return TRAILING_META.some((pattern) => pattern.test(value));
}

export function stripTrailingReasoning(text: string): string {
  const raw = text.trim();
  if (!raw || raw.startsWith("```")) return raw;
  let end = raw.length;
  for (let round = 0; round < 6; round += 1) {
    const before = raw.slice(0, end);
    const fences = [...before.matchAll(/^\s*```/gm)].length;
    if (fences % 2 === 1) break;
    const match = /([^\n.!?]+[.!?]*)\s*$/.exec(before);
    if (!match || match.index <= 0) break;
    if (!isTrailingMeta(match[1])) break;
    end = match.index;
  }
  return raw.slice(0, end).trim() || raw;
}

const SCRUB_MIN_CONFIDENCE = 0.9;
const SCRUB_MAX_SENTENCES = 8;
const SCRUB_WINDOW = 3_000;

/**
 * Removes stray meta sentences ("The user is asking...", "I should start
 * with...") from anywhere in the first part of a draft, not just the opening.
 * Returns "" when nearly the whole draft was meta, signalling an all-reasoning
 * reply that should be rewritten instead of shipped.
 */
export function scrubReasoningSentences(
  text: string,
  options: ReasoningOptions = {},
): string {
  const raw = text.trim();
  if (!raw || raw.length < 40) return raw;
  const totalWords = raw.split(/\s+/).length;
  if (totalWords === 0) return raw;

  const ranges: { start: number; end: number; drop: boolean }[] = [];
  let removedWords = 0;
  let removed = 0;
  const matcher = /([^\n.!?]+[.!?]*)/g;
  let match: RegExpExecArray | null;
  while ((match = matcher.exec(raw)) && removed < SCRUB_MAX_SENTENCES) {
    if (match.index > SCRUB_WINDOW) break;
    const sentence = match[1];
    const trimmed = sentence.trim();
    if (!trimmed || trimmed.length < 12) continue;
    if (trimmed.startsWith("|") || trimmed.startsWith("```")) continue;
    const meta = isMeta(trimmed, options);
    if (!meta || meta.confidence < SCRUB_MIN_CONFIDENCE) continue;
    const start = match.index + sentence.indexOf(trimmed);
    ranges.push({ start, end: start + trimmed.length, drop: true });
    removedWords += trimmed.split(/\s+/).length;
    removed += 1;
  }
  if (ranges.length === 0) return raw;
  if (removedWords >= Math.max(8, Math.ceil(totalWords * 0.75))) return "";

  let out = "";
  let cursor = 0;
  for (const range of ranges) {
    out += raw.slice(cursor, range.start);
    cursor = range.end;
  }
  out += raw.slice(cursor);
  return out.replace(/[ \t]{2,}/g, " ").replace(/ \n/g, "\n").trim();
}

export interface GatedChunk {
  emit: string;
  suppress: boolean;
}

export class AnswerStartGate {
  private buffer = "";
  private flushed = false;
  private suppressed = false;

  constructor(private readonly options: ReasoningOptions = {}) {}

  push(delta: string): GatedChunk {
    if (!delta) return { emit: "", suppress: this.suppressed };
    if (this.suppressed) return { emit: "", suppress: true };
    if (this.flushed) return { emit: delta, suppress: false };
    this.buffer += delta;
    if (!this.ready()) return { emit: "", suppress: false };
    return this.resolve();
  }

  drain(): GatedChunk {
    if (this.suppressed) return { emit: "", suppress: true };
    if (this.flushed || !this.buffer.trim()) return { emit: "", suppress: false };
    return this.resolve();
  }

  get isSuppressed(): boolean {
    return this.suppressed;
  }

  get hasStarted(): boolean {
    return this.flushed;
  }

  private ready(): boolean {
    if (this.buffer.length >= 240) return true;
    if (/[.!?](?:["'”’)\]]+)?(?:\s|$)/.test(this.buffer)) return true;
    return this.buffer.includes("\n");
  }

  private resolve(): GatedChunk {
    const trimmed = this.buffer.trim();
    if (TRIVIAL_OPENER.test(trimmed) && this.buffer.length < 240) {
      return { emit: "", suppress: false };
    }
    if (looksLikeReasoning(this.buffer, this.options).detected) {
      this.suppressed = true;
      this.buffer = "";
      return { emit: "", suppress: true };
    }
    this.flushed = true;
    const output = this.buffer;
    this.buffer = "";
    return { emit: output, suppress: false };
  }
}
