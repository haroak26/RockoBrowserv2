import type {
  PlannedTaskWire,
  TaskRunStatus,
  TurnUsageWire,
} from "../../shared/rockbot/events";

export interface Plan {
  needs_tools: boolean;
  tasks: PlannedTaskWire[];
  opening?: string;
  replanned?: boolean;
  fallbackReason?: string;
}

export interface TaskOutcome {
  taskId: string;
  title: string;
  index: number;
  status: TaskRunStatus;
  summary?: string;
  error?: string;
  durationMs: number;
  mutations?: number;
  replanReason?: string;
}

export interface LoopCheckInput {
  latest: string;
  taskTitle: string;
  planTitles: string[];
  successfulWrites: number;
  consecutiveFailures: number;
  recentActions: string[];
  requestedWrites: number;
  requestedTools: string[];
}

export interface LoopDecision {
  continue: boolean;
  reason?: string;
}

export interface HarnessUsage extends TurnUsageWire {
  calls: number;
}

export function emptyUsage(): HarnessUsage {
  return {
    promptTokens: 0,
    completionTokens: 0,
    totalTokens: 0,
    costUsd: 0,
    calls: 0,
  };
}

export function addUsage(
  current: HarnessUsage,
  usage: Record<string, number> | null | undefined,
  model: string,
): HarnessUsage {
  const prompt =
    usage?.prompt_tokens ??
    usage?.promptTokens ??
    usage?.prompt ??
    0;
  const completion =
    usage?.completion_tokens ??
    usage?.completionTokens ??
    usage?.completion ??
    0;
  const total =
    usage?.total_tokens ??
    usage?.totalTokens ??
    prompt + completion;
  const price = PRICES[model] ?? PRICES.default;
  const cost = (prompt * price.input + completion * price.output) / 1_000_000;
  return {
    promptTokens: current.promptTokens + prompt,
    completionTokens: current.completionTokens + completion,
    totalTokens: current.totalTokens + total,
    costUsd: current.costUsd + cost,
    calls: current.calls + 1,
  };
}

const PRICES: Record<string, { input: number; output: number }> = {
  "deepseek-v4-1-flash-1017": { input: 0.08, output: 0.2 },
  "mistral-medium-3-5": { input: 0.4, output: 2 },
  "mistral-small-2603": { input: 0.1, output: 0.3 },
  "d1.2-ultra": { input: 0.15, output: 0.6 },
  "d1.2": { input: 0.05, output: 0.2 },
  default: { input: 0.15, output: 0.6 },
};
