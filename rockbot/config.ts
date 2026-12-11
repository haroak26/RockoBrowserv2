export type ModelProvider = "liquid" | "mistral" | "ollama" | "openai";

export interface ModelEndpoint {
  provider: ModelProvider;
  model: string;
  baseUrl: string;
  apiKey: string;
}

export interface RockbotConfig {
  router: ModelEndpoint;
  /** Optional smaller/faster chat-capable planner used for the first attempt. */
  routerFast: ModelEndpoint | null;
  worker: ModelEndpoint;
  computer: ModelEndpoint;
  verifier: ModelEndpoint;
  compactor: ModelEndpoint;
  fallback: ModelEndpoint | null;
  toolMode: "native" | "json_fallback";
  thinkingMode: "raw" | "summary" | "off";
  autonomy: "balanced" | "high";
  thinkingMaxTokens: number;
  verifyEnabled: boolean;
  maxTasks: number;
  maxParallelTasks: number;
  maxStepsPerTask: number;
  maxTurnSteps: number;
  maxWallMs: number;
  maxReplans: number;
  loopGuardAfterWrites: number;
  maxConsecutiveToolFailures: number;
  maxOutputChars: number;
  maxOutputLines: number;
  contextMaxTokens: number;
  routerReasoning: "none" | "low" | "medium" | "high" | "max";
  workerReasoning: "none" | "low" | "medium" | "high" | "max";
  workerReasoningEasy: "none" | "low" | "medium" | "high" | "max";
  finalReasoning: "none" | "low" | "medium" | "high" | "max";
  streamOpening: boolean;
  parallelPreflight: boolean;
  liveWorkerTrace: boolean;
  toolPreview: boolean;
  parallelFinal: boolean;
  imageVision: boolean;
  imageCacheTtlMs: number;
  imageReadTimeoutMs: number;
  sandbox: {
    workspaceRoot: string;
    commandTimeoutMs: number;
    concurrency: number;
    networkAllowlist: string[];
    maxFileBytes: number;
  };
  debug: boolean;
}

function env(name: string): string {
  return (process.env[name] ?? "").trim();
}

function usesCloudflareSandbox(): boolean {
  return Boolean(
    env("SANDBOX_API_URL") ||
      env("SANDBOX_API_KEY") ||
      env("ROCKO_SANDBOX_CLOUDFLARE_API_URL") ||
      env("ROCKO_SANDBOX_CLOUDFLARE_API_TOKEN") ||
      env("ROCKO_CLOUDFLARE_API") ||
      env("ROCKO_CLOUDFLARE_ACCOUNT_TOKEN") ||
      env("ROCKO_CLOUDFLARE_KEY"),
  );
}

function flag(name: string, fallback: boolean): boolean {
  const value = env(name).toLowerCase();
  if (!value) return fallback;
  return !["0", "false", "no", "off"].includes(value);
}

function number(name: string, fallback: number, min = 1, max = 1_000_000): number {
  const parsed = Number.parseInt(env(name), 10);
  return Number.isFinite(parsed) && parsed >= min && parsed <= max
    ? parsed
    : fallback;
}

function reasoning(
  name: string,
  fallback: "none" | "low" | "medium" | "high" | "max",
): "none" | "low" | "medium" | "high" | "max" {
  const value = env(name).toLowerCase();
  return value === "none" || value === "low" || value === "medium" || value === "high" || value === "max"
    ? value
    : fallback;
}

function provider(value: string | undefined, model: string): ModelProvider {
  const clean = (value ?? "").toLowerCase() as ModelProvider;
  if (clean === "liquid" || clean === "mistral" || clean === "ollama" || clean === "openai") {
    return clean;
  }
  if (model.startsWith("liquid/") || /^(d1\.|lfm|liquid)/i.test(model)) return "liquid";
  if (model.startsWith("ollama/")) return "ollama";
  if (model.startsWith("openai/") || /^(gpt-|o\d)/i.test(model)) return "openai";
  return "mistral";
}

function stripPrefix(model: string): string {
  return model.replace(/^(liquid|mistral|ollama|openai)\//, "");
}

function endpoint(
  role:
    | "ROUTER"
    | "ROUTER_FAST"
    | "WORKER"
    | "COMPUTER"
    | "VERIFIER"
    | "COMPACTOR"
    | "FALLBACK",
  fallbackModel: string,
): ModelEndpoint {
  const raw = env(`ROCKBOT_${role}_MODEL`) || fallbackModel;
  const model = stripPrefix(raw);
  const chosen = provider(env(`ROCKBOT_${role}_PROVIDER`), raw);
  if (chosen === "liquid") {
    return {
      provider: "liquid",
      model,
      baseUrl: (env("LIQUID_BASE_URL") || "https://api.liquid.ai").replace(/\/+$/, ""),
      apiKey: env("LIQUID_API_KEY"),
    };
  }
  if (chosen === "ollama") {
    return {
      provider: "ollama",
      model,
      baseUrl: (env("ROCKBOT_OLLAMA_BASE_URL") || env("OLLAMA_BASE_URL") || "http://127.0.0.1:11434/v1").replace(/\/+$/, ""),
      apiKey: env("ROCKBOT_OLLAMA_API_KEY") || "ollama",
    };
  }
  if (chosen === "openai") {
    return {
      provider: "openai",
      model,
      baseUrl: (env("OPENAI_BASE_URL") || "https://api.openai.com/v1").replace(/\/+$/, ""),
      apiKey: env("OPENAI_API_KEY"),
    };
  }
  return {
    provider: "mistral",
    model,
    baseUrl: (env("MISTRAL_BASE_URL") || "https://api.eu.mistral.ai").replace(/\/+$/, ""),
    apiKey: env("MISTRAL_API_KEY"),
  };
}

export function conditionallyConfigured(endpoint: ModelEndpoint): boolean {
  if (endpoint.provider === "ollama") return true;
  return endpoint.apiKey.length > 0;
}

export function rockbotConfig(): RockbotConfig {
  const workerDefault = env("ROCKBOT_WORKER_MODEL") || "mistral/deepseek-v4-1-flash-1017";
  const worker = endpoint("WORKER", workerDefault);
  const computerRaw = env("ROCKBOT_COMPUTER_MODEL");
  const computer = computerRaw ? endpoint("COMPUTER", workerDefault) : worker;
  const fallbackRaw = env("ROCKBOT_FALLBACK_MODEL");
  const fallback = fallbackRaw ? endpoint("FALLBACK", fallbackRaw) : null;
  const routerFastRaw = env("ROCKBOT_ROUTER_FAST_MODEL");
  return {
    router: endpoint("ROUTER", workerDefault),
    routerFast: routerFastRaw ? endpoint("ROUTER_FAST", routerFastRaw) : null,
    worker,
    computer,
    verifier: endpoint("VERIFIER", workerDefault),
    compactor: endpoint("COMPACTOR", env("ROCKBOT_ROUTER_MODEL") || workerDefault),
    fallback:
      fallback && fallback.model !== worker.model
        ? fallback
        : endpoint("FALLBACK", "mistral/mistral-medium-3-5"),
    toolMode: env("ROCKBOT_TOOL_MODE") === "json_fallback" ? "json_fallback" : "native",
    autonomy: env("ROCKBOT_AUTONOMY") === "balanced" ? "balanced" : "high",
    thinkingMode:
      env("ROCKBOT_THINKING") === "summary"
        ? "summary"
        : env("ROCKBOT_THINKING") === "off"
          ? "off"
          : "raw",
    thinkingMaxTokens: number("ROCKBOT_THINKING_MAX_TOKENS", 1_500, 128, 8_000),
    verifyEnabled: flag("ROCKBOT_VERIFY", true),
    maxTasks: number("ROCKBOT_MAX_TASKS", 8, 1, 12),
    maxParallelTasks: number("ROCKBOT_MAX_PARALLEL", 3, 1, 4),
    maxStepsPerTask: number("ROCKBOT_MAX_STEPS_PER_TASK", 24, 1, 48),
    maxTurnSteps: number("ROCKBOT_MAX_STEPS", 120, 1, 240),
    maxWallMs: number("ROCKBOT_MAX_WALL_MS", 20 * 60_000, 10_000, 60 * 60_000),
    maxReplans: number("ROCKBOT_MAX_REPLANS", 3, 0, 6),
    loopGuardAfterWrites: number("ROCKBOT_LOOP_GUARD_AFTER", 4, 2, 50),
    maxConsecutiveToolFailures: number(
      "ROCKBOT_MAX_CONSECUTIVE_FAILURES",
      3,
      2,
      20,
    ),
    maxOutputChars: number("ROCKBOT_MAX_OUTPUT_CHARS", 20_000, 1_000, 200_000),
    maxOutputLines: number("ROCKBOT_MAX_OUTPUT_LINES", 2_000, 20, 20_000),
    contextMaxTokens: number("ROCKBOT_CONTEXT_MAX_TOKENS", 96_000, 8_000, 400_000),
    routerReasoning: reasoning("ROCKBOT_ROUTER_REASONING", "low"),
    workerReasoning: reasoning("ROCKBOT_WORKER_REASONING", "high"),
    workerReasoningEasy: reasoning("ROCKBOT_WORKER_REASONING_EASY", "low"),
    finalReasoning: reasoning("ROCKBOT_FINAL_REASONING", "low"),
    streamOpening: flag("ROCKBOT_STREAM_OPENING", true),
    parallelPreflight: flag("ROCKBOT_PARALLEL_PREFLIGHT", true),
    liveWorkerTrace: flag("ROCKBOT_LIVE_WORKER_TRACE", true),
    toolPreview: flag("ROCKBOT_TOOL_PREVIEW", true),
    parallelFinal: flag("ROCKBOT_PARALLEL_FINAL", true),
    imageVision: flag("ROCKBOT_IMAGE_VISION", true),
    imageCacheTtlMs: number(
      "ROCKBOT_IMAGE_CACHE_TTL_MS",
      30 * 60_000,
      60_000,
      24 * 60 * 60_000,
    ),
    imageReadTimeoutMs: number(
      "ROCKBOT_IMAGE_READ_TIMEOUT_MS",
      10_000,
      1_000,
      60_000,
    ),
    sandbox: {
      workspaceRoot:
        env("ROCKBOT_WORKSPACE") ||
        (usesCloudflareSandbox() ? "/workspace/rocko" : "/home/user/workspace"),
      commandTimeoutMs: number("ROCKBOT_COMMAND_TIMEOUT_MS", 60_000, 1_000, 300_000),
      concurrency: number("ROCKBOT_TOOL_CONCURRENCY", 4, 1, 8),
      networkAllowlist: (env("ROCKBOT_NETWORK_ALLOWLIST") || "registry.npmjs.org,pypi.org,files.pythonhosted.org,github.com,raw.githubusercontent.com")
        .split(",")
        .map((entry) => entry.trim())
        .filter(Boolean),
      maxFileBytes: number("ROCKBOT_MAX_FILE_BYTES", 5 * 1024 * 1024 * 1024, 1_000),
    },
    debug: flag("ROCKBOT_DEBUG", false),
  };
}

export function isRockbotConfigured(config = rockbotConfig()): boolean {
  return (
    conditionallyConfigured(config.router) &&
    conditionallyConfigured(config.worker)
  );
}
