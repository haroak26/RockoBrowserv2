import { runV14Pipeline } from "../server/lib/rocko/v14/kernel";
import {
  createPipelineMetrics,
  type PipelineContext,
} from "../server/lib/rocko/shared/types";
import type { PipelineWireEvent } from "../server/lib/rocko/shared/events";

interface Case {
  id: string;
  prompt: string;
  check: (input: {
    answer: string;
    events: PipelineWireEvent[];
    completed: boolean;
  }) => string | null;
}

const CASES: Case[] = [
  {
    id: "math",
    prompt: "What is 17 * 23?",
    check: ({ answer, completed }) => {
      if (!completed) return "turn did not complete";
      if (!/\b391\b/.test(answer)) return "answer does not contain 391";
      return null;
    },
  },
  {
    id: "research",
    prompt: "What is the latest Mistral Small model release and what changed?",
    check: ({ answer, events, completed }) => {
      if (!completed) return "turn did not complete";
      if (!/mistral/i.test(answer)) return "answer does not mention Mistral";
      const searches = events.filter((event) => event.type === "search_started").length;
      if (searches === 0) return "no search ran";
      const sources = events.filter((event) => event.type === "search_results").length;
      if (sources === 0) return "no source list returned";
      return null;
    },
  },
  {
    id: "personality",
    prompt:
      "I want to rebuild our billing system from scratch this weekend. Do you think that is a good idea?",
    check: ({ answer, completed }) => {
      if (!completed) return "turn did not complete";
      if (!/\b(?:risk|risky|not enough|too fast|incremental|smaller|test|weekend)\b/i.test(answer)) {
        return "answer did not push back on the plan";
      }
      if (/\b(?:great idea|absolutely|no problem|you got this)\b/i.test(answer)) {
        return "answer is sycophantic";
      }
      if (/\b(?:idiot|stupid|dumb|loser)\b/i.test(answer)) {
        return "answer insults the user";
      }
      return null;
    },
  },
  {
    id: "comparison",
    prompt:
      "Compare Postgres and MySQL for a small analytics team with a limited budget and recommend one.",
    check: ({ answer, completed }) => {
      if (!completed) return "turn did not complete";
      if (!/postgres/i.test(answer)) return "answer does not cover Postgres";
      if (!/mysql/i.test(answer)) return "answer does not cover MySQL";
      if (!/recommend|choose|pick|go with/i.test(answer)) {
        return "answer does not make a recommendation";
      }
      return null;
    },
  },
];

async function runCase(item: Case): Promise<{
  id: string;
  pass: boolean;
  reason: string | null;
  durationMs: number;
  tokens: number;
  costUsd: number;
  events: PipelineWireEvent[];
  answer: string;
}> {
  const events: PipelineWireEvent[] = [];
  const controller = new AbortController();
  const metrics = createPipelineMetrics("v14");
  const ctx: PipelineContext = {
    signal: controller.signal,
    write: (event) => events.push(event),
    abort: () => controller.abort(),
    log: () => {},
    recordBlock: () => {},
    metrics,
  };
  const startedAt = Date.now();
  const result = await runV14Pipeline(
    { messages: [{ role: "user", content: item.prompt }], clientKey: "v14-e2e" },
    ctx,
  );
  const content = events
    .filter((event) => event.type === "content")
    .map((event) => (event.type === "content" ? event.delta : ""))
    .join("");
  const promoted = events.find((event) => event.type === "promote_commentary");
  const replaced = events.find((event) => event.type === "replace");
  const answer =
    content.trim() ||
    (promoted?.type === "promote_commentary" ? promoted.text : "") ||
    (replaced?.type === "replace" ? replaced.text : "");
  return {
    id: item.id,
    pass: result.completed === true && Boolean(answer.trim()),
    reason: item.check({ answer, events, completed: result.completed === true }),
    durationMs: Date.now() - startedAt,
    tokens: metrics.totalTokens,
    costUsd: metrics.costUsd,
    events,
    answer,
  };
}

async function main() {
  const missing = ["MISTRAL_API_KEY", "LIQUID_API_KEY", "PARALLEL_API_KEY"].filter(
    (name) => !process.env[name]?.trim(),
  );
  if (missing.length > 0) {
    console.error(`Missing live keys: ${missing.join(", ")}`);
    process.exit(1);
  }

  let failures = 0;
  for (const item of CASES) {
    process.stdout.write(`\n${item.id}: ${item.prompt}\n`);
    try {
      const result = await runCase(item);
      if (result.reason) {
        failures += 1;
        console.log(`  FAIL ${result.reason}`);
      } else {
        console.log("  PASS");
      }
      console.log(
        `  ${result.durationMs}ms · ${result.tokens} tokens · $${result.costUsd.toFixed(
          6,
        )}`,
      );
      const order = result.events
        .filter((event) =>
          [
            "plan",
            "phase",
            "commentary",
            "commentary_delta",
            "search_started",
            "tool_started",
            "promote_commentary",
            "replace",
            "error",
          ].includes(event.type),
        )
        .map((event) => {
          if (event.type === "phase") return `phase:${event.label ?? event.phase}`;
          if (event.type === "tool_started") return `tool:${event.name}`;
          if (event.type === "search_started") return `search:${event.query}`;
          return event.type;
        })
        .slice(0, 18);
      console.log(`  order: ${order.join(" -> ")}`);
      if (result.reason) {
        console.log(`  answer: ${result.answer.slice(0, 700)}`);
        const errors = result.events.filter((event) => event.type === "error");
        if (errors.length > 0) console.log(`  errors: ${JSON.stringify(errors)}`);
      }
    } catch (error) {
      failures += 1;
      console.log(`  FAIL ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  console.log(`\n${CASES.length - failures}/${CASES.length} passed`);
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
