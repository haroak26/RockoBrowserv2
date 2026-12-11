import { writeFileSync } from "node:fs";
import sharp from "sharp";
import {
  createPipelineMetrics,
  type ChatAttachment,
  type ChatTurnInput,
  type PipelineContext,
} from "../server/lib/rocko/shared/types";
import type { PipelineWireEvent } from "../server/lib/rocko/shared/events";
import { runV11Pipeline } from "../server/lib/rocko/v11/kernel";

interface E2ECase {
  label: string;
  prompt: string;
  mode?: "direct" | "agentic";
  depth?: "concise" | "thorough";
  attachments?: ChatAttachment[];
}

const swatch = await sharp({
  create: { width: 96, height: 96, channels: 3, background: { r: 255, g: 0, b: 0 } },
})
  .png()
  .toBuffer();

const CASES: E2ECase[] = [
  {
    label: "current-events comparison with a typo",
    prompt:
      "What was the latest models released by OpenAI and how do they compare to the older geneTation",
  },
  {
    label: "multi-part plan + math",
    prompt:
      "Plan a 3-day Lisbon itinerary for first-time visitors, then calculate the total cost for 2 people if the hotel is 120 euros per night for 3 nights and food is 45 euros per day per person, and also list 3 local dishes they should try.",
    depth: "thorough",
  },
  {
    label: "typo-heavy direct explanation",
    prompt: "Explian the difrence between TCP and UDP in one paragrpah.",
    mode: "direct",
  },
  {
    label: "file + image attachments",
    prompt:
      "What is the access code in the attached file, and what color is the attached image? Answer in one short sentence.",
    mode: "direct",
    attachments: [
      {
        id: "file1",
        name: "notes.txt",
        type: "text/plain",
        size: 32,
        kind: "file",
        url: "https://example.com/notes.txt",
        text: "The access code is ORANGE-42.",
      },
      {
        id: "img1",
        name: "swatch.png",
        type: "image/png",
        size: swatch.length,
        kind: "image",
        url: `data:image/png;base64,${swatch.toString("base64")}`,
      },
    ],
  },
];

function finalText(events: PipelineWireEvent[]): string {
  for (let index = events.length - 1; index >= 0; index -= 1) {
    const event = events[index];
    if (event?.type === "replace") return event.text;
    if (event?.type === "promote_commentary") return event.text;
  }
  return events
    .filter((event): event is Extract<PipelineWireEvent, { type: "content" }> =>
      event.type === "content",
    )
    .map((event) => event.delta)
    .join("");
}

function summarize(label: string, prompt: string, events: PipelineWireEvent[], ctx: PipelineContext, ttft: number, total: number): string {
  const plan = events.find((event) => event.type === "plan");
  const verification = events.find((event) => event.type === "verification");
  const done = events.find((event) => event.type === "done");
  const searches = events.filter((event) => event.type === "search_results").length;
  const tools = events.filter((event) => event.type === "tool_started").length;
  const answer = finalText(events);
  const lines = [
    "=".repeat(80),
    `CASE: ${label}`,
    `PROMPT: ${prompt}`,
    `LANE: ${plan?.type === "plan" ? `${plan.lane} (${plan.source})` : "?"}`,
    `TTFT: ${ttft}ms · TOTAL: ${total}ms`,
    `EVENTS: plan/verification/done=${Boolean(plan)}/${Boolean(verification)}/${Boolean(done)} · searches=${searches} · tools=${tools}`,
    `METRICS: tokens=${ctx.metrics.totalTokens} cost=$${ctx.metrics.costUsd.toFixed(6)} decisions=${ctx.metrics.decisionCalls} tools=${ctx.metrics.toolCalls} sources=${ctx.metrics.sourceCount} typoFixes=${ctx.metrics.typoFixes}`,
    verification?.type === "verification"
      ? `CHECKS: ${verification.checks.map((check) => `${check.id}=${check.status}${check.detail ? ` (${check.detail})` : ""}`).join(" · ")}`
      : "CHECKS: none",
    done?.type === "done" ? `DONE: turns=${done.turns} finish=${done.finishReason}` : "DONE: missing",
    "-".repeat(80),
    answer,
    "=".repeat(80),
    "",
  ];
  return lines.join("\n");
}

async function main(): Promise<void> {
  const report: string[] = [];
  for (const testCase of CASES) {
    if (testCase.mode) process.env.ROCKO_V11_MODE = testCase.mode;
    else delete process.env.ROCKO_V11_MODE;
    if (testCase.depth) process.env.ROCKO_V11_DEPTH = testCase.depth;
    else delete process.env.ROCKO_V11_DEPTH;

    const events: PipelineWireEvent[] = [];
    const startedAt = Date.now();
    let ttft = 0;
    const controller = new AbortController();
    const ctx: PipelineContext = {
      signal: controller.signal,
      write: (event) => {
        if (!ttft && (event.type === "content" || event.type === "commentary_delta")) {
          ttft = Date.now() - startedAt;
        }
        events.push(event);
      },
      abort: () => controller.abort(),
      log: (line) => console.log(`[rocko] ${line}`),
      recordBlock: () => {},
      metrics: createPipelineMetrics("v11"),
    };
    const input: ChatTurnInput = {
      messages: [{ role: "user", content: testCase.prompt }],
      clientKey: "e2e",
      ...(testCase.attachments ? { attachments: testCase.attachments } : {}),
    };

    console.log(`\n▶ ${testCase.label}`);
    await runV11Pipeline(input, ctx);
    const total = Date.now() - startedAt;
    report.push(summarize(testCase.label, testCase.prompt, events, ctx, ttft, total));
  }
  writeFileSync("/tmp/opencode/e2e-v11.log", report.join("\n"));
  console.log(`\nReport written to /tmp/opencode/e2e-v11.log`);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
