export interface ChoiceAnswer {
  choice: string | null;
  confidence: number | null;
  probabilities: Record<string, number>;
}

export interface MultiChoiceAnswer {
  choices: string[];
  probabilities: Record<string, number>;
}

export interface ScoreAnswer {
  score: number | null;
  confidence: number | null;
  probabilities: Record<string, number>;
  legend: Record<string, string>;
}

export interface TextAnswer {
  text: string | null;
  span: [number, number] | null;
  found: number | null;
}

export interface NumberAnswer extends TextAnswer {
  number: number | null;
  unit: string | null;
}

export interface DateAnswer extends TextAnswer {
  date: string | null;
}

export interface SpanAnswer {
  text: string;
  span: [number, number] | null;
  found: number | null;
}

export interface ReadSpansAnswer {
  spans: SpanAnswer[];
  count: number;
  atLeast: boolean;
}

function recordOf(answer: unknown): Record<string, unknown> | null {
  return answer && typeof answer === "object" && !Array.isArray(answer)
    ? (answer as Record<string, unknown>)
    : null;
}

function numberOrNull(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim()) {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function stringOrNull(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function normalizeOption(value: string): string {
  return value.toLowerCase().replace(/[\s-]+/g, "_").trim();
}

function matchOption(value: string, allowed?: readonly string[]): string | null {
  if (!allowed) return value;
  const normalized = normalizeOption(value);
  return (
    allowed.find(
      (entry) =>
        entry === value ||
        normalizeOption(entry) === normalized ||
        normalizeOption(entry) === normalizeOption(value),
    ) ?? null
  );
}

function readSpan(value: unknown): [number, number] | null {
  if (!Array.isArray(value) || value.length < 2) return null;
  const start = numberOrNull(value[0]);
  const end = numberOrNull(value[1]);
  return start === null || end === null ? null : [start, end];
}

export function readProbabilities(answer: unknown): Record<string, number> {
  const record = recordOf(answer);
  const raw = recordOf(record?.probabilities);
  if (!raw) return {};
  const probabilities: Record<string, number> = {};
  for (const [key, value] of Object.entries(raw)) {
    const parsed = numberOrNull(value);
    if (parsed !== null) probabilities[key] = parsed;
  }
  return probabilities;
}

export function readConfidence(answer: unknown): number | null {
  const record = recordOf(answer);
  return numberOrNull(record?.confidence);
}

export function readNoul(answer: unknown): number | null {
  const record = recordOf(answer);
  if (!record) {
    const direct = numberOrNull(answer);
    return direct;
  }
  return numberOrNull(record.noul ?? record.probability ?? record.score);
}

export function readChoice(answer: unknown, allowed?: readonly string[]): string | null {
  const record = recordOf(answer);
  if (!record) {
    const direct = stringOrNull(answer);
    return direct ? matchOption(direct, allowed) : null;
  }
  for (const candidate of [record.choice, record.value, record.label, record.answer]) {
    const value = stringOrNull(candidate);
    if (!value) continue;
    const match = matchOption(value, allowed);
    if (match) return match;
  }
  return null;
}

export function readChoiceAnswer(answer: unknown, allowed?: readonly string[]): ChoiceAnswer {
  return {
    choice: readChoice(answer, allowed),
    confidence: readConfidence(answer),
    probabilities: readProbabilities(answer),
  };
}

export function readChoices(answer: unknown, allowed?: readonly string[]): MultiChoiceAnswer {
  const record = recordOf(answer);
  const probabilities = readProbabilities(answer);
  const values: string[] = [];
  if (record && Array.isArray(record.choices)) {
    for (const entry of record.choices) {
      const value = stringOrNull(entry);
      if (value) values.push(value);
    }
  }
  if (values.length === 0) {
    const single = readChoice(answer);
    if (single) values.push(single);
  }
  if (values.length === 0) {
    for (const [key, probability] of Object.entries(probabilities)) {
      if (probability >= 0.5) values.push(key);
    }
  }
  const seen = new Set<string>();
  const choices: string[] = [];
  for (const value of values) {
    const match = matchOption(value, allowed) ?? (allowed ? null : value);
    if (!match) continue;
    const key = match.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    choices.push(match);
  }
  choices.sort((left, right) => {
    const leftScore = probabilities[left] ?? probabilities[normalizeOption(left)] ?? 0;
    const rightScore = probabilities[right] ?? probabilities[normalizeOption(right)] ?? 0;
    return rightScore - leftScore;
  });
  return { choices, probabilities };
}

export function readBoolean(
  answer: unknown,
  threshold = 0.5,
  fallback = false,
): boolean {
  if (typeof answer === "boolean") return answer;
  if (typeof answer === "number" && Number.isFinite(answer)) return answer >= threshold;
  if (typeof answer === "string") {
    const value = answer.trim().toLowerCase();
    if (["true", "yes", "1"].includes(value)) return true;
    if (["false", "no", "0"].includes(value)) return false;
  }
  const probability = readNoul(answer);
  return probability === null ? fallback : probability >= threshold;
}

export function readScore(answer: unknown): ScoreAnswer {
  const record = recordOf(answer);
  const legendRaw = recordOf(record?.legend);
  const legend: Record<string, string> = {};
  if (legendRaw) {
    for (const [key, value] of Object.entries(legendRaw)) {
      const label = stringOrNull(value);
      if (label) legend[key] = label;
    }
  }
  return {
    score: numberOrNull(record?.score),
    confidence: numberOrNull(record?.confidence),
    probabilities: readProbabilities(answer),
    legend,
  };
}

export function readText(answer: unknown): TextAnswer {
  const record = recordOf(answer);
  return {
    text: stringOrNull(record?.text),
    span: readSpan(record?.span),
    found: numberOrNull(record?.found),
  };
}

export function readNumber(answer: unknown): NumberAnswer {
  const record = recordOf(answer);
  return {
    ...readText(answer),
    number: numberOrNull(record?.number),
    unit: stringOrNull(record?.unit),
  };
}

export function readDate(answer: unknown): DateAnswer {
  const record = recordOf(answer);
  return {
    ...readText(answer),
    date: stringOrNull(record?.date),
  };
}

export function readSpans(answer: unknown): ReadSpansAnswer {
  const record = recordOf(answer);
  const raw = Array.isArray(record?.spans) ? record.spans : [];
  const spans: SpanAnswer[] = [];
  for (const entry of raw) {
    const item = recordOf(entry);
    const text = stringOrNull(item?.text);
    if (!text) continue;
    spans.push({
      text,
      span: readSpan(item?.span),
      found: numberOrNull(item?.found),
    });
  }
  return {
    spans,
    count: numberOrNull(record?.count) ?? spans.length,
    atLeast: record?.at_least === true,
  };
}

export function readFound(answer: unknown): number | null {
  return numberOrNull(recordOf(answer)?.found);
}
