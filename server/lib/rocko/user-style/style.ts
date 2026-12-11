import { stripEmDashes } from "@shared/text";

export const STYLE_AXES = {
  formality: "0 casual, 1 formal",
  warmth: "0 detached, 1 warm",
  directness: "0 indirect, 1 blunt",
  assertiveness: "0 soft, 1 assertive",
  enthusiasm: "0 calm, 1 enthusiastic",
  humor: "0 serious, 1 humorous",
  playfulness: "0 plain, 1 playful",
  empathy: "0 matter-of-fact, 1 empathetic",
  confidence: "0 hedging, 1 confident",
  urgency: "0 relaxed, 1 urgent",
  verbosity: "0 terse, 1 detailed",
  sentence_length: "0 short sentences, 1 long sentences",
  sentence_variety: "0 uniform, 1 varied",
  clause_complexity: "0 simple, 1 complex",
  fragments: "0 complete sentences, 1 frequent fragments",
  questions: "0 statements, 1 frequent questions",
  imperatives: "0 indirect, 1 frequent commands",
  passive_voice: "0 active, 1 passive",
  first_person: "0 impersonal, 1 first person",
  contractions: "0 avoided, 1 frequent",
  slang: "0 none, 1 frequent",
  jargon: "0 plain, 1 specialist",
  technicality: "0 general, 1 technical",
  idioms: "0 none, 1 frequent",
  filler: "0 none, 1 frequent",
  profanity: "0 none, 1 frequent",
  emoji: "0 none, 1 frequent",
  paragraph_length: "0 short paragraphs, 1 long paragraphs",
  lists: "0 prose, 1 frequent lists",
  headings: "0 none, 1 frequent headings",
  exclamation: "0 none, 1 frequent",
  ellipses: "0 none, 1 frequent",
  semicolons: "0 none, 1 frequent",
  hedging: "0 none, 1 frequent",
  politeness: "0 blunt, 1 very polite",
  calls_to_action: "0 none, 1 frequent",
  storytelling: "0 factual, 1 narrative",
  specificity: "0 general, 1 specific",
  rhythm: "0 even, 1 punchy",
  conversationality: "0 formal writing, 1 conversational",
  expressiveness: "0 restrained, 1 expressive",
} as const;

export type StyleAxis = keyof typeof STYLE_AXES;
export type SpellingRegion = "us" | "uk" | "mixed" | "unknown";

export interface StyleSignals {
  axes: Partial<Record<StyleAxis, number>>;
  spellingRegion: SpellingRegion;
  confidence: number;
}

export interface MergedStyle extends StyleSignals {
  samples: number;
}

export interface StyleAxisEntry {
  key: StyleAxis;
  label: string;
  low: string;
  high: string;
  value: number | null;
}

function axisLabel(key: StyleAxis): string {
  const label = key.replace(/_/g, " ");
  return label.charAt(0).toUpperCase() + label.slice(1);
}

export function styleAxisEntries(style: MergedStyle | null): StyleAxisEntry[] {
  return AXIS_KEYS.map((key) => {
    const meaning = STYLE_AXES[key];
    const low = meaning.replace(/^0\s*/, "").split(", 1 ")[0]?.trim() ?? "";
    const high = meaning.split(", 1 ")[1]?.trim() ?? "";
    return {
      key,
      label: axisLabel(key),
      low,
      high,
      value: style?.axes[key] ?? null,
    };
  });
}

const AXIS_KEYS = Object.keys(STYLE_AXES) as StyleAxis[];

const SPELLING_VALUES = new Set<SpellingRegion>(["us", "uk", "mixed", "unknown"]);

function numberInRange(value: unknown): number | null {
  if (typeof value !== "number" || !Number.isFinite(value)) return null;
  return Math.max(0, Math.min(1, value));
}

export function parseStyleSignals(raw: string): StyleSignals | null {
  const start = raw.indexOf("{");
  const end = raw.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw.slice(start, end + 1));
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
  const record = parsed as Record<string, unknown>;
  const rawAxes =
    record.axes && typeof record.axes === "object" && !Array.isArray(record.axes)
      ? (record.axes as Record<string, unknown>)
      : {};
  const axes: Partial<Record<StyleAxis, number>> = {};
  for (const key of AXIS_KEYS) {
    const value = numberInRange(rawAxes[key]);
    if (value !== null) axes[key] = value;
  }
  if (Object.keys(axes).length === 0) return null;
  const spelling = String(record.spelling_region ?? "unknown").toLowerCase();
  return {
    axes,
    spellingRegion: SPELLING_VALUES.has(spelling as SpellingRegion)
      ? (spelling as SpellingRegion)
      : "unknown",
    confidence: numberInRange(record.confidence) ?? 0.6,
  };
}

export function mergeStyleSamples(samples: StyleSignals[]): MergedStyle {
  const totals = new Map<StyleAxis, { sum: number; weight: number }>();
  const spellingCounts = new Map<SpellingRegion, number>();
  for (const sample of samples) {
    const weight = Math.max(0.1, sample.confidence);
    for (const [key, value] of Object.entries(sample.axes) as [
      StyleAxis,
      number,
    ][]) {
      const entry = totals.get(key) ?? { sum: 0, weight: 0 };
      entry.sum += value * weight;
      entry.weight += weight;
      totals.set(key, entry);
    }
    if (sample.spellingRegion !== "unknown") {
      spellingCounts.set(
        sample.spellingRegion,
        (spellingCounts.get(sample.spellingRegion) ?? 0) + weight,
      );
    }
  }
  const axes: Partial<Record<StyleAxis, number>> = {};
  for (const [key, entry] of totals) {
    if (entry.weight > 0) axes[key] = entry.sum / entry.weight;
  }
  let spellingRegion: SpellingRegion = "unknown";
  let best = 0;
  for (const [region, weight] of spellingCounts) {
    if (weight > best) {
      best = weight;
      spellingRegion = region;
    }
  }
  return {
    axes,
    spellingRegion,
    confidence:
      samples.reduce((sum, sample) => sum + sample.confidence, 0) /
      Math.max(1, samples.length),
    samples: samples.length,
  };
}

function pick(
  style: MergedStyle,
  key: StyleAxis,
  low: string,
  middle: string,
  high: string,
): string {
  const value = style.axes[key];
  if (value === undefined) return middle;
  if (value <= 0.35) return low;
  if (value >= 0.68) return high;
  return middle;
}

export function contentTemperature(style: MergedStyle): number {
  const expressive =
    (style.axes.expressiveness ?? 0.5) * 0.45 +
    (style.axes.playfulness ?? 0.5) * 0.25 +
    (style.axes.humor ?? 0.5) * 0.15 +
    (style.axes.formality ?? 0.5) * -0.15;
  return Math.max(0.3, Math.min(0.85, 0.55 + expressive * 0.3));
}

export function compileStyleInstructions(style: MergedStyle): string {
  const spelling =
    style.spellingRegion === "us"
      ? "Use US English spelling."
      : style.spellingRegion === "uk"
        ? "Use UK English spelling."
        : style.spellingRegion === "mixed"
          ? "Use the spelling convention the user used most consistently. If it is mixed, prefer the dominant form."
          : "Use the user's regional spelling only when it is clear; otherwise use standard English.";
  const lines = [
    "USER STYLE",
    "Use this skill only when writing content as the user: emails, messages, replies, posts, captions, bios, documents, scripts, reports and other user-facing prose.",
    "Never use it for RockBot's own chat answer, commentary, thinking or code.",
    `Voice: ${pick(style, "formality", "casual", "neutral", "formal")}, ${pick(style, "warmth", "detached", "warm", "very warm")}, ${pick(style, "directness", "indirect", "direct", "blunt")}, ${pick(style, "conversationality", "formal", "conversational", "very conversational")}.`,
    `Tone: ${pick(style, "assertiveness", "soft", "balanced", "assertive")}; ${pick(style, "enthusiasm", "calm", "measured", "enthusiastic")}; ${pick(style, "humor", "serious", "occasionally light", "humorous")}.`,
    `Sentences: ${pick(style, "sentence_length", "short", "medium-length", "long")} with ${pick(style, "sentence_variety", "even", "some variation", "strong variation")}. ${pick(style, "clause_complexity", "keep clauses simple", "mix simple and complex clauses", "use complex clauses")}.`,
    `Structure: ${pick(style, "verbosity", "be concise", "give moderate detail", "be detailed")}; ${pick(style, "paragraph_length", "short paragraphs", "medium paragraphs", "longer paragraphs")}; ${pick(style, "lists", "prefer prose", "use lists when helpful", "use lists often")}.`,
    `Diction: ${pick(style, "contractions", "avoid contractions", "use contractions naturally", "use contractions freely")}; ${pick(style, "technicality", "plain language", "some technical detail", "technical language")}; ${pick(style, "jargon", "avoid jargon", "light jargon", "specialist jargon")}.`,
    `Punctuation: ${pick(style, "exclamation", "no exclamation marks", "occasional exclamation marks", "frequent exclamation marks")}; ${pick(style, "hedging", "avoid hedging", "some hedging", "frequent hedging")}; ${pick(style, "politeness", "direct", "polite", "very polite")}.`,
    spelling,
    "Always use correct spelling and grammar. Do not copy the user's typos, accidental misspellings or grammar errors.",
    "Never use em dashes or en dashes. Use commas, full stops, colons or parentheses instead.",
    "Preserve the user's meaning. Do not add greetings, sign-offs, emojis or formality unless the profile calls for them.",
  ];
  return stripEmDashes(lines.join("\n"));
}

export function styleAxisList(): string {
  return Object.entries(STYLE_AXES)
    .map(([key, meaning]) => `${key}: ${meaning}`)
    .join("\n");
}
