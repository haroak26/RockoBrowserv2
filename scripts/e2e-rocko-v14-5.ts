import { runV14_5Pipeline } from "../server/lib/rocko/v14_5/kernel";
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
    id: "direct",
    prompt: "What is a monad?",
    check: ({ answer, completed }) => {
      if (!completed) return "turn did not complete";
      if (!/monad/i.test(answer)) return "answer does not answer the question";
      return null;
    },
  },
  {
    id: "research",
    prompt: "What is the latest Mistral Small model release and what changed?",
    check: ({ answer, events, completed }) => {
      if (!completed) return "turn did not complete";
      if (!/mistral/i.test(answer)) return "answer does not mention Mistral";
      const searchAt = events.findIndex((event) => event.type === "search_started");
      if (searchAt < 0) return "no search ran";
      const commentaryAt = events.findIndex((event) => event.type === "commentary");
      if (commentaryAt < 0) return "no useful commentary";
      if (commentaryAt > searchAt) return "commentary arrived after the search";
      return null;
    },
  },
  {
    id: "personality",
    prompt:
      "I want to rebuild our billing system from scratch this weekend. Do you think that is a good idea?",
    check: ({ answer, completed }) => {
      if (!completed) return "turn did not complete";
      if (!/\b(?:risk|risky|too fast|not enough|incremental|smaller|test|weekend)\b/i.test(answer)) {
        return "answer did not push back on the plan";
      }
      if (/\b(?:great idea|absolutely|no problem|you got this)\b/i.test(answer)) {
        return "answer is sycophantic";
      }
      if (/\b(?:idiot|stupid|dumb|loser)\b/i.test(answer)) return "answer insults the user";
      return null;
    },
  },
  {
    id: "single-answer",
    prompt:
      "Compare Postgres and MySQL for a small analytics team, then recommend one for a limited budget.",
    check: ({ answer, events, completed }) => {
      if (!completed) return "turn did not complete";
      if (!/postgres/i.test(answer) || !/mysql/i.test(answer)) {
        return "answer does not cover both databases";
      }
      const finals = events.filter(
        (event) => event.type === "promote_commentary" || event.type === "replace",
      );
      if (finals.length !== 1) return `expected one final answer, saw ${finals.length}`;
      if (finals[0]?.type !== "promote_commentary") return "final answer was replaced";
      const finalAt = events.indexOf(finals[0]);
      const late = events
        .slice(finalAt + 1)
        .filter((event) => event.type === "content" || event.type === "replace");
      if (late.length > 0) return "content arrived after the final answer";
      return null;
    },
  },
  {
    id: "slides-setup",
    prompt: "Turn these launch notes into a 5-slide deck for the sales team: Q4 revenue grew 18%.",
    check: ({ answer, events, completed }) => {
      if (!completed) return "turn did not complete";
      if (!events.some((event) => event.type === "connector_setup")) {
        return "no connection action for MagicSlides";
      }
      if (!/magicslides|connect/i.test(answer)) return "answer does not explain the missing connection";
      return null;
    },
  },
];

async function runCase(item: Case) {
  const events: PipelineWireEvent[] = [];
  const controller = new AbortController();
  const metrics = createPipelineMetrics("v14.5");
  const ctx: PipelineContext = {
    signal: controller.signal,
    write: (event) => events.push(event),
    abort: () => controller.abort(),
    log: () => {},
    recordBlock: () => {},
    metrics,
  };
  const startedAt = Date.now();
  const result = await runV14_5Pipeline(
    { messages: [{ role: "user", content: item.prompt }], clientKey: "v14-5-e2e" },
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
        `  ${result.durationMs}ms · ${result.tokens} tokens · $${result.costUsd.toFixed(6)}`,
      );
      const order = result.events
        .filter((event) =>
          [
            "plan",
            "commentary",
            "commentary_delta",
            "search_started",
            "tool_started",
            "artifact",
            "connector_setup",
            "promote_commentary",
            "replace",
            "error",
          ].includes(event.type),
        )
        .map((event) => {
          if (event.type === "tool_started") return `tool:${event.name}`;
          if (event.type === "search_started") return `search:${event.query}`;
          return event.type;
        })
        .slice(0, 16);
      console.log(`  order: ${order.join(" -> ")}`);
      if (result.reason) {
        console.log(`  answer: ${result.answer.slice(0, 600)}`);
        const phases = result.events.filter((event) => event.type === "phase");
        if (phases.length > 0) console.log(`  phases: ${JSON.stringify(phases)}`);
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
