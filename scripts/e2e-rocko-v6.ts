import { getChatPipeline, selectedPipelineId } from "../server/lib/rocko";
import { createPipelineMetrics, type PipelineContext } from "../server/lib/rocko/shared/types";

process.env.ROCKO_MODEL ||= "lfm3-1.7b";
process.env.LIQUID_BASE_URL ||= "https://api.liquid.ai";
delete process.env.ROCKO_MCP_SERVERS;

if (!process.env.LIQUID_API_KEY?.trim()) {
  throw new Error("LIQUID_API_KEY is required for the v6 live e2e run.");
}

interface Scenario {
  id: string;
  message: string;
  userName?: string;
  minChars: number;
  includes?: string[];
  requireSearch?: boolean;
  requireFetch?: boolean;
  skipWithoutSearch?: boolean;
}

const SCENARIOS: Scenario[] = [
  {
    id: "direct-answer",
    message:
      "Explain in two short sentences what a waitlist is and why an early-stage startup uses one.",
    userName: "Harry Oakley",
    minChars: 80,
    includes: ["waitlist"],
  },
  {
    id: "direct-write",
    message:
      "Write a short email to my investor Sam about our seed round and ask for feedback before Friday.",
    userName: "Harry Oakley",
    minChars: 120,
    includes: ["Subject:", "Sam"],
  },
  {
    id: "explicit-url",
    message:
      "Read https://example.com and tell me the exact heading shown on the page.",
    userName: "Harry Oakley",
    minChars: 5,
    requireFetch: true,
  },
  {
    id: "research",
    message: "What is the latest AI news today? Give a short, sourced answer.",
    userName: "Harry Oakley",
    minChars: 80,
    requireSearch: true,
    skipWithoutSearch: true,
  },
];

interface Captured {
  content: string;
  events: Record<string, unknown>[];
  errors: string[];
}

function captureContext(): { ctx: PipelineContext; captured: Captured } {
  const captured: Captured = { content: "", events: [], errors: [] };
  const controller = new AbortController();
  const ctx: PipelineContext = {
    signal: controller.signal,
    write(event) {
      captured.events.push(event as unknown as Record<string, unknown>);
      if (event.type === "content") captured.content += event.delta;
      if (event.type === "error") captured.errors.push(event.message ?? "unknown error");
    },
    abort: () => controller.abort(),
    log: () => {},
    recordBlock: () => {},
    metrics: createPipelineMetrics("v6"),
  };
  return { ctx, captured };
}

async function runScenario(scenario: Scenario): Promise<void> {
  const { ctx, captured } = captureContext();
  const startedAt = Date.now();
  const result = await getChatPipeline("v6").run(
    {
      messages: [{ role: "user", content: scenario.message }],
      userName: scenario.userName,
      clientKey: "e2e",
    },
    ctx,
  );
  const elapsed = Date.now() - startedAt;

  const plan = captured.events.find((event) => event.type === "plan");
  const done = captured.events.find((event) => event.type === "done");
  const activities = captured.events.filter((event) => event.type === "activity");
  const failures: string[] = [];
  const content = captured.content.trim();

  if (!result.completed) failures.push("pipeline did not complete");
  if (captured.errors.length > 0) failures.push(`error event: ${captured.errors.join("; ")}`);
  if (!plan || plan.pipeline !== "v6") failures.push("missing v6 plan event");
  if (!done || done.pipeline !== "v6") failures.push("missing v6 done event");
  if (content.length < scenario.minChars) {
    failures.push(`content too short (${content.length} < ${scenario.minChars})`);
  }
  for (const text of scenario.includes ?? []) {
    if (!content.toLowerCase().includes(text.toLowerCase())) failures.push(`missing "${text}"`);
  }
  if (ctx.metrics.totalTokens <= 0) failures.push("no Liquid usage reported");
  if (ctx.metrics.decisionCalls < 2) failures.push("expected d1.1 plan and review decisions");
  if (scenario.requireSearch && !captured.events.some((event) => event.type === "search_started")) {
    failures.push("expected a search event");
  }
  if (scenario.requireFetch && !captured.events.some((event) => event.type === "tool_started")) {
    failures.push("expected a page-read tool event");
  }
  const review = activities.find((event) => event.kind === "review" && event.status === "done");
  if (!review) failures.push("missing review step");
  if (/\b(Claude|Anthropic|Agent SDK)\b/.test(content)) {
    failures.push("answer leaked harness names");
  }
  if (/\[(?:insert|tbd|placeholder)[^\]]*\]/i.test(content)) {
    failures.push("answer contains placeholders");
  }

  console.log(`\n=== ${scenario.id} ===`);
  console.log(
    `model=${process.env.ROCKO_MODEL} tokens=${ctx.metrics.totalTokens} prompt=${ctx.metrics.promptTokens} completion=${ctx.metrics.completionTokens} modelCalls=${ctx.metrics.modelCalls} decisions=${ctx.metrics.decisionCalls} toolCalls=${ctx.metrics.toolCalls} ms=${elapsed}`,
  );
  console.log(
    `plan=${String(plan?.task ?? "-")} lane=${String(plan?.lane ?? "-")} review=${String(
      review?.label ?? "-",
    )} activities=${activities.length}`,
  );
  console.log(content.slice(0, 500));

  if (failures.length > 0) {
    throw new Error(`${scenario.id} failed: ${failures.join(" | ")}`);
  }
  console.log(`${scenario.id} PASS`);
}

async function main(): Promise<void> {
  console.log("Rocko v6 live e2e (Liquid upstream, no fetch mocks)");
  console.log(`model=${process.env.ROCKO_MODEL} base=${process.env.LIQUID_BASE_URL}`);
  if (!process.env.ROCKO_PIPELINE?.trim() && selectedPipelineId() !== "v6") {
    throw new Error(`expected v6 as the default pipeline, got ${selectedPipelineId()}`);
  }
  for (const scenario of SCENARIOS) {
    if (scenario.skipWithoutSearch && !process.env.PARALLEL_API_KEY?.trim()) {
      console.log(`\n=== ${scenario.id} === skipped (PARALLEL_API_KEY is not set)`);
      continue;
    }
    await runScenario(scenario);
  }
  console.log("\nv6 live e2e PASS");
}

main().catch((error) => {
  console.error(`\nv6 live e2e FAIL: ${error instanceof Error ? error.message : error}`);
  process.exit(1);
});
