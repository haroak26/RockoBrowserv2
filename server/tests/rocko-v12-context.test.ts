import assert from "node:assert/strict";
import test from "node:test";
import {
  buildConversationMemory,
  cleanCommentary,
  createLedger,
  extractConstraints,
  fallbackCommentary,
  parseContextReview,
  recordStep,
  renderLedger,
  renderSourceDigest,
} from "../lib/rocko/v12/context";
import type { V12Plan, V12Task } from "../lib/rocko/v12/contracts";

function task(overrides: Partial<V12Task> = {}): V12Task {
  return {
    id: "t1",
    kind: "research",
    goal: "Find the latest OpenAI models",
    dependsOn: [],
    tools: "search",
    final: false,
    status: "running",
    ...overrides,
  };
}

function plan(tasks: V12Task[]): V12Plan {
  return { tasks, depth: "thorough", source: "d1", multiStep: tasks.length > 1 };
}

test("v12.5 compresses older turns into a small deterministic memory block", () => {
  const prior = Array.from({ length: 12 }, (_, index) => ({
    role: index % 2 === 0 ? ("user" as const) : ("assistant" as const),
    content:
      index % 2 === 0
        ? `Older question ${index}: compare option ${index} and option ${index + 1} for a UK team.`
        : `Older answer ${index}: option ${index} wins on price and option ${index + 1} wins on features.`,
  }));
  const memory = buildConversationMemory(prior, 700);
  assert.ok(memory.startsWith("CONVERSATION MEMORY"));
  assert.ok(memory.length <= 700);
  assert.match(memory, /Earlier asks:/);
  assert.match(memory, /Established in the conversation:/);
  assert.equal(memory.includes("Older question 11"), false);
  assert.equal(buildConversationMemory(prior.slice(-6), 700), "");
});

test("v12 context extracts explicit request constraints", () => {
  const constraints = extractConstraints(
    "Compare the top 3 CRMs in a table for a 5-person team. Use the latest pricing and write 300 words.",
    "21/11/26",
  );
  assert.ok(constraints.some((item) => item.includes("300 words")));
  assert.ok(constraints.some((item) => item.includes("top 3") || item.includes("3 requested")));
  assert.ok(constraints.some((item) => item.startsWith("Format: table")));
  assert.ok(constraints.some((item) => item.startsWith("Comparison required")));
  assert.ok(constraints.some((item) => item.includes("21/11/26")));
});

test("v12 context keeps grounded facts across stages and dedupes them", () => {
  const research = task();
  const compare = task({
    id: "t2",
    kind: "analysis",
    goal: "Compare the latest models with the previous generation",
    dependsOn: ["t1"],
  });
  const ledger = createLedger({
    objective: "Find the latest OpenAI models and compare them with the previous generation.",
    plan: plan([research, compare, task({ id: "t3", final: true, kind: "synthesize", tools: "none" })]),
    today: "2026-11-21",
    budgetChars: 3_200,
  });

  const first = recordStep(ledger, {
    task: research,
    turn: 1,
    review: {
      summary: "OpenAI's newest models are GPT-6.2 Astra and GPT-6.2 Sol.",
      facts: [
        "OpenAI released GPT-6.2 Astra and GPT-6.2 Sol on 17 November 2026 [1].",
        "OpenAI released GPT-6.2 Astra and GPT-6.2 Sol on 17 November 2026 [1].",
      ],
      entities: ["OpenAI", "GPT-6.2 Astra", "GPT-6.2 Sol"],
      open: ["Previous-generation launch dates are still missing."],
      onTask: true,
      next: "Compare them with GPT-6.1 and GPT-5.",
      commentary:
        "OpenAI's newest models are GPT-6.2 Astra and GPT-6.2 Sol, released on 17 November 2026. Next, I'll compare them with the previous generation.",
    },
    findings: "raw stage output",
    nextGoal: compare.goal,
    sources: 2,
    tools: 1,
    complete: true,
  });

  assert.equal(ledger.steps.length, 1);
  assert.equal(ledger.facts.length, 1);
  assert.equal(ledger.next, compare.goal);
  assert.ok(first.commentary?.includes("GPT-6.2 Astra"));
  assert.ok(first.commentary?.includes("previous generation"));

  recordStep(ledger, {
    task: compare,
    turn: 2,
    review: {
      summary: "GPT-6.2 improves reasoning over GPT-6.1 while keeping the same API surface.",
      facts: ["GPT-6.2 improves reasoning over GPT-6.1 [2]."],
      entities: ["GPT-6.1"],
      open: [],
      onTask: true,
      next: "Write the final answer.",
      commentary: "GPT-6.2 improves reasoning over GPT-6.1 without changing the API surface. I'll now write the final answer.",
    },
    findings: "raw stage output",
    nextGoal: null,
    sources: 1,
    tools: 0,
    complete: true,
  });

  assert.equal(ledger.steps.length, 2);
  assert.equal(ledger.facts.length, 2);
  assert.ok(ledger.entities.includes("GPT-6.1"));
});

test("v12 context ledger rendering carries objective, steps, facts and next action", () => {
  const ledger = createLedger({
    objective: "Compare the latest MacBook Pro and Dell XPS.",
    plan: plan([task({ goal: "Gather current MacBook Pro and Dell XPS models" })]),
    today: "2026-11-21",
    budgetChars: 3_200,
  });
  recordStep(ledger, {
    task: task({ goal: "Gather current MacBook Pro and Dell XPS models" }),
    turn: 1,
    review: {
      summary: "Apple's current model is the MacBook Pro M5; Dell's is the XPS 14.",
      facts: ["The MacBook Pro M5 starts at $1,999 [1].", "The Dell XPS 14 starts at $1,499 [2]."],
      entities: ["MacBook Pro M5", "Dell XPS 14"],
      open: ["Battery runtime for the XPS 14 is missing."],
      onTask: true,
      next: "Compare performance and battery life.",
      commentary: null,
    },
    findings: "raw",
    nextGoal: "Compare performance and battery life.",
    sources: 2,
    tools: 1,
    complete: true,
  });

  const rendered = renderLedger(ledger, { budgetChars: 3_200 });
  assert.match(rendered, /CONTEXT|Objective:/);
  assert.match(rendered, /COMPLETED STEPS:/);
  assert.match(rendered, /MacBook Pro M5/);
  assert.match(rendered, /STILL OPEN:/);
  assert.match(rendered, /Next: Compare performance/);
  assert.match(rendered, /ENTITIES TO KEEP CONSISTENT:/);
});

test("v12 commentary is concrete prose, not a source-count filler", () => {
  assert.equal(cleanCommentary("Found 4 sources for this step."), null);
  assert.equal(cleanCommentary("The task is still running and I need to gather information."), null);
  const good = cleanCommentary(
    "OpenAI's latest models are GPT-6.2 Astra and GPT-6.2 Sol, launched on 17 November 2026. Next, I'll compare them with the previous generation.",
  );
  assert.ok(good?.includes("GPT-6.2 Astra"));
  assert.equal(good?.includes("[1]"), false);
});

test("v12 fallback commentary is built from real findings and next goal", () => {
  const commentary = fallbackCommentary({
    summary: "Gemini 4 Carbon, Argon, Hydrogen and Neon are Google's newest models.",
    facts: [],
    nextGoal: "Compare them with Gemini 3 and Gemini 2.5.",
  });
  assert.ok(commentary?.includes("Gemini 4 Carbon"));
  assert.match(commentary ?? "", /compare them with Gemini 3/i);
});

test("v12 steward review parses snake-case JSON and rejects process commentary", () => {
  const review = parseContextReview(
    JSON.stringify({
      summary: "OpenAI's newest models are GPT-6.2 Astra and Sol.",
      facts: ["GPT-6.2 Astra launched on 17 November 2026 [1]."],
      entities: ["OpenAI", "GPT-6.2 Astra"],
      open_questions: ["Previous-generation dates are missing."],
      on_task: true,
      next_step: "Compare with the previous generation.",
      commentary:
        "OpenAI's newest models are GPT-6.2 Astra and Sol, launched on 17 November 2026. Next, I'll compare them with the previous generation.",
    }),
  );
  assert.ok(review);
  assert.equal(review?.onTask, true);
  assert.equal(review?.facts.length, 1);
  assert.match(review?.facts[0] ?? "", /\[1\]/);
  assert.ok(review?.commentary?.includes("GPT-6.2 Astra"));

  const rejected = parseContextReview(
    JSON.stringify({
      summary: "Searched.",
      facts: [],
      commentary: "Found 3 sources for this task.",
      on_task: true,
    }),
  );
  assert.equal(rejected?.commentary, null);
});

test("v12 source digest keeps citation numbers aligned with the source list", () => {
  const digest = renderSourceDigest([
    { title: "OpenAI release", url: "https://example.com/openai" },
    { title: "Duplicate", url: "https://example.com/openai" },
    { title: "Pricing", url: "https://example.com/pricing" },
  ]);
  assert.match(digest, /\[1\] OpenAI release/);
  assert.match(digest, /\[3\] Pricing/);
  assert.equal(digest.includes("[2] Duplicate"), false);
});
