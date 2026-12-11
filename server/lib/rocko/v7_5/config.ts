function envNumber(name: string, fallback: number, min: number, max: number): number {
  const parsed = Number.parseInt((process.env[name] ?? "").trim(), 10);
  return Number.isFinite(parsed) && parsed >= min && parsed <= max ? parsed : fallback;
}

function envFlag(name: string, fallback: boolean): boolean {
  const value = (process.env[name] ?? "").trim().toLowerCase();
  if (!value) return fallback;
  if (["0", "false", "no", "off"].includes(value)) return false;
  if (["1", "true", "yes", "on"].includes(value)) return true;
  return fallback;
}

export function v75RouteTimeoutMs(): number {
  return envNumber("ROCKO_V75_ROUTE_TIMEOUT_MS", 90_000, 30_000, 300_000);
}

export function v75PlanTimeoutMs(): number {
  return envNumber("ROCKO_V75_PLAN_TIMEOUT_MS", 900, 300, 4_000);
}

export function v75ImageDecisionTimeoutMs(): number {
  return envNumber("ROCKO_V75_IMAGE_DECISION_TIMEOUT_MS", 1_200, 300, 4_000);
}

export function v75BriefTimeoutMs(): number {
  return envNumber("ROCKO_V75_BRIEF_TIMEOUT_MS", 900, 300, 4_000);
}

export function v75BriefModelTimeoutMs(): number {
  return envNumber("ROCKO_V75_BRIEF_MODEL_TIMEOUT_MS", 15_000, 1_000, 30_000);
}

export function v75BriefMaxTokens(): number {
  return envNumber("ROCKO_V75_BRIEF_MAX_TOKENS", 1_400, 300, 8_192);
}

export function briefModel(): string {
  return (process.env.ROCKO_BRIEF_MODEL ?? "").trim() || "lfm3-omni-2b";
}

export function v75SearchWaitMs(): number {
  return envNumber("ROCKO_V75_SEARCH_WAIT_MS", 2_500, 400, 8_000);
}

export function v75SearchTimeoutMs(): number {
  return envNumber("ROCKO_V75_SEARCH_TIMEOUT_MS", 8_000, 1_000, 20_000);
}

export function v75PageFetchLimit(): number {
  return envNumber("ROCKO_V75_PAGE_FETCHES", 2, 0, 3);
}

export function v75PageFetchWaitMs(): number {
  return envNumber("ROCKO_V75_PAGE_FETCH_WAIT_MS", 1_500, 300, 5_000);
}

export function v75MaxNotesChars(): number {
  return envNumber("ROCKO_V75_MAX_NOTES_CHARS", 4_000, 1_000, 12_000);
}

export function v75MaxTokens(): number {
  return envNumber("ROCKO_V75_MAX_TOKENS", 2_048, 256, 8_192);
}

export function v75HistoryChars(): number {
  return envNumber("ROCKO_V75_HISTORY_CHARS", 8_000, 2_000, 32_000);
}

export function v75RepairMaxTokens(): number {
  return envNumber("ROCKO_V75_RESCUE_MAX_TOKENS", 1_200, 256, 4_096);
}

export function v75ChecksEnabled(): boolean {
  return envFlag("ROCKO_V75_CHECKS", true);
}

export function v75RepairOnFailures(): boolean {
  return envFlag("ROCKO_V75_REPAIR", true);
}

export function v75Debug(): boolean {
  return envFlag("ROCKO_V75_DEBUG", false);
}

export const SHAPE_MAX_TOKENS: Record<string, number> = {
  direct: 350,
  explain: 550,
  brief: 800,
  "fact-check": 600,
  snapshot: 900,
  timeline: 1_000,
  numbers: 800,
  qa: 1_000,
  table: 750,
  weighted: 750,
  steps: 900,
  "plan-timeline": 2_048,
  email: 450,
  message: 250,
  document: 900,
  solution: 2_400,
  debug: 1_200,
  review: 1_000,
  summarize: 500,
  rewrite: 700,
  extract: 500,
};

export const SHAPE_LENGTH_WORDS: Record<string, [number, number]> = {
  direct: [130, 240],
  explain: [200, 380],
  brief: [250, 450],
  "fact-check": [200, 350],
  snapshot: [300, 500],
  timeline: [300, 550],
  numbers: [300, 500],
  qa: [300, 550],
  table: [260, 450],
  weighted: [200, 420],
  steps: [200, 500],
  "plan-timeline": [450, 800],
  email: [60, 220],
  message: [20, 140],
  document: [250, 600],
  solution: [40, 400],
  debug: [80, 350],
  review: [100, 400],
  summarize: [60, 250],
  rewrite: [60, 400],
  extract: [40, 250],
};

export function maxTokensForShape(shapeId: string): number {
  return Math.min(v75MaxTokens(), SHAPE_MAX_TOKENS[shapeId] ?? 900);
}

export function lengthBudgetForShape(shapeId: string): string {
  const [min, max] = SHAPE_LENGTH_WORDS[shapeId] ?? [80, 350];
  return `${min}-${max} words`;
}
