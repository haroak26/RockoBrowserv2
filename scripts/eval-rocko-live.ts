import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { runDecision } from "../server/lib/liquid";
import { runV4Pipeline } from "../server/lib/rocko/v4/kernel";
import { runV6Pipeline } from "../server/lib/rocko/v6/kernel";
import { runV7Pipeline } from "../server/lib/rocko/v7/kernel";
import { runV75Pipeline } from "../server/lib/rocko/v7_5/kernel";
import {
  createPipelineMetrics,
  type PipelineContext,
} from "../server/lib/rocko/shared/types";
import type { PipelineId, PipelineWireEvent } from "../server/lib/rocko/shared/events";

type EvalPipeline = "v4" | "v6" | "v7" | "v7.5";

interface LivePrompt {
  id: string;
  expected: string;
  message: string;
}

interface RunResult {
  pipeline: EvalPipeline;
  text: string;
  plan: Record<string, unknown> | null;
  verification: Record<string, unknown> | null;
  events: PipelineWireEvent[];
  metrics: ReturnType<typeof createPipelineMetrics>;
  ttftMs: number;
  totalMs: number;
  error: string | null;
  sourceCount: number;
  rawUrl: boolean;
  sourceSection: boolean;
  headings: number;
  words: number;
  quality: JudgeScore | null;
  judgeLabel: string | null;
}

interface JudgeScore {
  overall: number;
  directness: number;
  usefulness: number;
  accuracy_caution: number;
  structure: number;
  tone: number;
  concision: number;
  formatting: number;
}

interface JudgeResult {
  ranking: string[];
  best: string;
  scores: Record<string, JudgeScore>;
  one_line: string;
}

const PROMPTS: LivePrompt[] = [
  {
    id: "waitlist",
    expected: "answer/direct",
    message: "What is a waitlist?",
  },
  {
    id: "index-funds",
    expected: "answer/explain",
    message: "Explain how index funds work to someone who has never invested.",
  },
  {
    id: "ai-regulation",
    expected: "research/brief",
    message: "What are the latest developments in EU AI regulation?",
  },
  {
    id: "great-wall",
    expected: "research/fact-check",
    message:
      "Is it true that the Great Wall of China is visible from space with the naked eye?",
  },
  {
    id: "jensen-huang",
    expected: "fact-file/snapshot",
    message: "Build a fact file about Jensen Huang, the CEO of Nvidia.",
  },
  {
    id: "laptop-compare",
    expected: "compare/table",
    message:
      "Compare the Framework Laptop 13 and the MacBook Air M3 for a developer who travels.",
  },
  {
    id: "japan-plan",
    expected: "plan/steps",
    message: "Plan a two-week trip to Japan for first-time visitors.",
  },
  {
    id: "landlord-email",
    expected: "write/email",
    message:
      "Write a short email to my landlord asking them to fix the heating by Friday.",
  },
  {
    id: "debounce-code",
    expected: "code/solution",
    message:
      "Write a TypeScript function that debounces an async function and returns a cancel method.",
  },
];

const ALL_PIPELINES: EvalPipeline[] = ["v4", "v7", "v7.5"];

const JUDGE_MODEL = process.env.ROCKO_JUDGE_MODEL ?? "lfm2.5-24b-a2b";
const LIQUID_BASE = (process.env.LIQUID_BASE_URL ?? "https://api.liquid.ai").replace(/\/+$/, "");

function envDefaults(): void {
  process.env.ROCKO_MODEL ||= "lfm3-1.7b";
  process.env.ROCKO_DECISION_MODEL ||= "d1.2-ultra";
  process.env.ROCKO_DECISION_MODEL_FALLBACK ||= "d1.2";
  process.env.ROCKO_V4_PAGE_FETCHES ||= "1";
  process.env.ROCKO_V7_PAGE_FETCHES ||= "1";
  process.env.ROCKO_V75_PAGE_FETCHES ||= "1";
  process.env.ROCKO_V75_SEARCH_WAIT_MS ||= "3500";
  process.env.ROCKO_V75_SEARCH_TIMEOUT_MS ||= "10000";
}

function runnerFor(id: EvalPipeline) {
  if (id === "v4") return runV4Pipeline;
  if (id === "v6") return runV6Pipeline;
  if (id === "v7") return runV7Pipeline;
  return runV75Pipeline;
}

function contentOf(events: PipelineWireEvent[]): string {
  let text = "";
  for (const event of events) {
    if (event.type === "content") text += event.delta;
    if (event.type === "replace") text = event.text;
  }
  return text.trim();
}

function words(text: string): number {
  return text.trim() ? text.trim().split(/\s+/).length : 0;
}

function countHeadings(text: string): number {
  return (text.match(/^\s*#{1,6}\s+\S/gm) ?? []).length;
}

function hasRawUrl(text: string): boolean {
  return /https?:\/\/\S+/i.test(text.replace(/!\[[^\]]*\]\([^)]+\)/g, ""));
}

function hasSourceSection(text: string): boolean {
  return /(?:^|\n)\s*(?:#{1,4}\s*)?(?:\*\*)?(?:sources?|references?|citations?)(?:\*\*)?\s*:?\s*(?:\n|$)/i.test(
    text,
  );
}

async function runOne(
  pipeline: EvalPipeline,
  prompt: LivePrompt,
): Promise<RunResult> {
  const events: PipelineWireEvent[] = [];
  const controller = new AbortController();
  const startedAt = Date.now();
  let firstContentAt: number | null = null;
  const metrics = createPipelineMetrics(pipeline as PipelineId);
  const ctx: PipelineContext = {
    signal: controller.signal,
    write(event) {
      events.push(event);
      if (event.type === "content" && firstContentAt === null) {
        firstContentAt = Date.now();
      }
    },
    abort: () => controller.abort(),
    log: (line) => console.info(`[live] ${pipeline} ${line}`),
    recordBlock: () => {},
    metrics,
  };
  const timer = setTimeout(() => controller.abort(), 120_000);
  let error: string | null = null;
  try {
    await runnerFor(pipeline)(
      {
        messages: [{ role: "user", content: prompt.message }],
        clientKey: "live-eval",
      },
      ctx,
    );
  } catch (caught) {
    error = caught instanceof Error ? caught.message : String(caught);
  } finally {
    clearTimeout(timer);
  }
  const text = contentOf(events);
  const planEvent = events.find((event) => event.type === "plan");
  const verification = events.find(
    (event) => event.type === "verification" && event.status !== "pending",
  );
  const searchSources = events
    .filter((event) => event.type === "search_results")
    .flatMap((event) => event.sources);
  return {
    pipeline,
    text,
    plan: planEvent ? (planEvent as unknown as Record<string, unknown>) : null,
    verification: verification
      ? (verification as unknown as Record<string, unknown>)
      : null,
    events,
    metrics,
    ttftMs: firstContentAt === null ? Date.now() - startedAt : firstContentAt - startedAt,
    totalMs: Date.now() - startedAt,
    error,
    sourceCount: searchSources.length,
    rawUrl: hasRawUrl(text),
    sourceSection: hasSourceSection(text),
    headings: countHeadings(text),
    words: words(text),
    quality: null,
    judgeLabel: null,
  };
}

function parseJson(content: string): unknown {
  const start = content.indexOf("{");
  const end = content.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  try {
    return JSON.parse(content.slice(start, end + 1));
  } catch {
    return null;
  }
}

function score(value: unknown, max = 10): number {
  const numberValue = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(numberValue)) return 0;
  return Math.max(1, Math.min(max, numberValue));
}

function normalizeJudge(payload: unknown): JudgeResult | null {
  if (!payload || typeof payload !== "object") return null;
  const record = payload as Record<string, unknown>;
  const ranking = Array.isArray(record.ranking)
    ? record.ranking.filter((value): value is string => typeof value === "string")
    : [];
  const rawScores = record.scores;
  if (!rawScores || typeof rawScores !== "object") return null;
  const scores: Record<string, JudgeScore> = {};
  for (const label of ["A", "B", "C"]) {
    const entry = (rawScores as Record<string, unknown>)[label];
    if (!entry || typeof entry !== "object") continue;
    const value = entry as Record<string, unknown>;
    scores[label] = {
      overall: score(value.overall),
      directness: score(value.directness),
      usefulness: score(value.usefulness),
      accuracy_caution: score(value.accuracy_caution),
      structure: score(value.structure),
      tone: score(value.tone),
      concision: score(value.concision),
      formatting: score(value.formatting),
    };
  }
  if (ranking.length === 0 && !record.best) return null;
  return {
    ranking,
    best: typeof record.best === "string" ? record.best : ranking[0] ?? "",
    scores,
    one_line: typeof record.one_line === "string" ? record.one_line : "",
  };
}

async function judgePrompt(
  prompt: LivePrompt,
  runs: RunResult[],
  index: number,
): Promise<{ result: JudgeResult | null; labels: Map<string, string> }> {
  const labels = new Map<string, string>();
  const usable = runs.filter((run) => run.text.trim());
  usable.forEach((run, offset) => {
    labels.set(run.pipeline, ["A", "B", "C"][(offset + index) % 3]);
  });
  if (usable.length < 2) return { result: null, labels };
  const answerBlocks = usable.map((run) => {
    const label = labels.get(run.pipeline)!;
    return `ANSWER ${label}\n${run.text.slice(0, 6_500)}`;
  });
  const instructions = [
    "You are a strict, impartial evaluator of assistant answers.",
    "The user request is below. Three answers were produced by different systems.",
    "Judge the answers as a product team would: directness, usefulness, accuracy and caution, structure, tone, concision and formatting.",
    "Do not reward length. Penalise padding, repetition, boilerplate headings, raw source lists, invented claims and answers that bury the point.",
    "Use the evidence available to you. If you cannot verify a fact, judge whether the answer is appropriately cautious rather than assuming it is true.",
    "Return only JSON, with no Markdown fences and no prose outside the object.",
    'Shape: {"ranking":["B","A","C"],"best":"B","scores":{"A":{"overall":8,"directness":8,"usefulness":8,"accuracy_caution":8,"structure":8,"tone":8,"concision":8,"formatting":8},"B":{...},"C":{...}},"one_line":"short reason"}',
    "Use every label that appears. Scores are 1-10.",
  ].join(" ");

  async function call(messages: { role: string; content: string }[]) {
    const response = await fetch(`${LIQUID_BASE}/openai/v1/chat/completions`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${process.env.LIQUID_API_KEY ?? ""}`,
      },
      body: JSON.stringify({
        model: JUDGE_MODEL,
        messages,
        max_tokens: 10_000,
        temperature: 0,
        stream: false,
      }),
    });
    if (!response.ok) return null;
    const payload = (await response.json()) as {
      choices?: { message?: { content?: string; reasoning_content?: string } }[];
    };
    const message = payload.choices?.[0]?.message;
    return (
      message?.content?.trim() ||
      message?.reasoning_content?.trim() ||
      ""
    );
  }

  const user = [
    `User request:\n${prompt.message}`,
    ...answerBlocks,
    "Return the JSON verdict now.",
  ].join("\n\n");
  const first = await call([
    { role: "system", content: instructions },
    { role: "user", content: user },
  ]);
  if (!first) return { result: null, labels };
  let parsed = normalizeJudge(parseJson(first));
  if (!parsed) {
    const repaired = await call([
      {
        role: "system",
        content: `${instructions} The previous reply was not valid JSON. Return only the JSON object.`,
      },
      { role: "user", content: user },
    ]);
    parsed = repaired ? normalizeJudge(parseJson(repaired)) : null;
  }
  return { result: parsed, labels };
}

function uxScore(run: RunResult): number {
  let scoreValue = 10;
  if (run.ttftMs > 3_000) scoreValue -= 1;
  if (run.ttftMs > 6_000) scoreValue -= 2;
  if (run.ttftMs > 10_000) scoreValue -= 3;
  if (run.totalMs > 20_000) scoreValue -= 1;
  if (run.totalMs > 40_000) scoreValue -= 2;
  if (run.rawUrl) scoreValue -= 2;
  if (run.sourceSection) scoreValue -= 2;
  if (run.words > 700) scoreValue -= 1;
  if (run.error) scoreValue -= 3;
  if (run.verification?.status === "failed") scoreValue -= 1;
  return Math.max(1, Math.min(10, Number(scoreValue.toFixed(1))));
}

function average(values: number[]): number {
  if (values.length === 0) return 0;
  return Number((values.reduce((sum, value) => sum + value, 0) / values.length).toFixed(2));
}

function pipelineLabel(run: RunResult): string {
  const skill = typeof run.plan?.skillId === "string"
    ? run.plan.skillId
    : typeof run.plan?.skill === "string"
      ? run.plan.skill
      : typeof run.plan?.task === "string"
        ? run.plan.task
        : "-";
  const shape = typeof run.plan?.shapeId === "string"
    ? run.plan.shapeId
    : typeof run.plan?.layout === "string"
      ? run.plan.layout
      : "-";
  return `${skill}/${shape}`;
}

function makeMarkdown(report: {
  generatedAt: string;
  judgeModel: string;
  results: RunResult[];
  judge: Record<string, JudgeResult | null>;
}): string {
  const lines: string[] = [];
  lines.push("# Rocko live eval");
  lines.push("");
  lines.push(`Generated: ${report.generatedAt}`);
  lines.push(`Judge: ${report.judgeModel}`);
  lines.push("");
  lines.push("## Aggregate");
  lines.push("");
  lines.push("| Pipeline | Runs | Judge quality | UX heuristic | Avg TTFT | Avg total | Avg words | Raw source leaks | Failed checks |");
  lines.push("| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |");
  for (const pipeline of ALL_PIPELINES) {
    const runs = report.results.filter((run) => run.pipeline === pipeline);
    const quality = runs.map((run) => run.quality?.overall ?? 0).filter((value) => value > 0);
    const ux = runs.map(uxScore);
    const leaks = runs.filter((run) => run.rawUrl || run.sourceSection).length;
    const failed = runs.filter((run) => run.verification?.status === "failed").length;
    lines.push(
      `| ${pipeline} | ${runs.length} | ${average(quality)} | ${average(ux)} | ${average(runs.map((run) => run.ttftMs))} ms | ${average(runs.map((run) => run.totalMs))} ms | ${average(runs.map((run) => run.words))} | ${leaks} | ${failed} |`,
    );
  }
  lines.push("");
  lines.push("## Per prompt");
  lines.push("");
  for (const prompt of PROMPTS) {
    const runs = report.results.filter(
      (run) => run.events.some((event) => event.type === "plan" || event.type === "content"),
    ).filter((run) => run.quality?.overall || run.text);
    const promptRuns = report.results.filter(
      (run) => (run as RunResult & { promptId?: string }).promptId === prompt.id,
    );
    if (promptRuns.length === 0) continue;
    lines.push(`### ${prompt.id}`);
    lines.push("");
    lines.push(`Request: ${prompt.message}`);
    lines.push("");
    lines.push("| Pipeline | Shape | Quality | UX | TTFT | Words | Checks |");
    lines.push("| --- | --- | ---: | ---: | ---: | ---: | --- |");
    for (const run of promptRuns) {
      lines.push(
        `| ${run.pipeline} | ${pipelineLabel(run)} | ${run.quality?.overall ?? "-"} | ${uxScore(run)} | ${run.ttftMs} ms | ${run.words} | ${String(run.verification?.status ?? "-")} |`,
      );
    }
    const verdict = report.judge[prompt.id];
    if (verdict) {
      lines.push("");
      lines.push(`Judge: best **${verdict.best}**. ${verdict.one_line}`);
    }
    lines.push("");
  }
  lines.push("## Raw runs");
  lines.push("");
  for (const run of report.results) {
    lines.push(`### ${run.pipeline} · ${pipelineLabel(run)}`);
    lines.push("");
    lines.push(`TTFT ${run.ttftMs} ms · total ${run.totalMs} ms · words ${run.words} · verification ${String(run.verification?.status ?? "-")}`);
    if (run.metrics.fallbackReasons.length > 0) {
      lines.push(`Fallbacks: ${run.metrics.fallbackReasons.join(", ")}`);
    }
    lines.push("");
    lines.push("```markdown");
    lines.push(run.text.slice(0, 8_000));
    lines.push("```");
    lines.push("");
  }
  return lines.join("\n");
}

async function main(): Promise<void> {
  envDefaults();
  const promptArg = process.argv.find((arg) => arg.startsWith("--prompt="))?.split("=")[1];
  const pipelineArg = process.argv.find((arg) => arg.startsWith("--pipelines="))?.split("=")[1];
  const noJudge = process.argv.includes("--no-judge");
  const prompts = promptArg
    ? PROMPTS.filter((prompt) => prompt.id === promptArg)
    : PROMPTS;
  const pipelines = (pipelineArg
    ? pipelineArg.split(",").map((value) => value.trim())
    : ALL_PIPELINES) as EvalPipeline[];
  if (prompts.length === 0) throw new Error(`Unknown prompt: ${promptArg}`);
  if (!process.env.LIQUID_API_KEY) throw new Error("LIQUID_API_KEY is not set.");

  const reportArg = process.argv.find((arg) => arg.startsWith("--report="))?.split("=")[1];
  const judgeOnly = process.argv.includes("--judge-only");
  if (judgeOnly) {
    const { readFile } = await import("node:fs/promises");
    const { readdir } = await import("node:fs/promises");
    const dir = path.resolve(process.cwd(), ".tmp", "rocko-live-eval");
    const file = reportArg
      ? path.resolve(reportArg)
      : path.join(
          dir,
          (await readdir(dir))
            .filter((name) => name.endsWith(".json"))
            .sort()
            .pop() ?? "",
        );
    const report = JSON.parse(await readFile(file, "utf8")) as {
      generatedAt: string;
      judgeModel: string;
      results: RunResult[];
      judge: Record<string, JudgeResult | null>;
    };
    for (let promptIndex = 0; promptIndex < prompts.length; promptIndex += 1) {
      const prompt = prompts[promptIndex];
      const promptRuns = report.results.filter(
        (run) => (run as RunResult & { promptId?: string }).promptId === prompt.id,
      );
      if (promptRuns.length < 2) continue;
      console.log(`judging ${prompt.id}...`);
      const verdict = await judgePrompt(prompt, promptRuns, promptIndex);
      report.judge[prompt.id] = verdict.result;
      for (const run of promptRuns) {
        const label = verdict.labels.get(run.pipeline);
        run.judgeLabel = label ?? null;
        run.quality = label ? verdict.result?.scores[label] ?? null : null;
      }
      console.log(verdict.result ? `  best ${verdict.result.best}` : "  failed");
    }
    const stamp = Date.now();
    await writeFile(
      path.join(dir, `${stamp}.json`),
      `${JSON.stringify(report, null, 2)}\n`,
      "utf8",
    );
    await writeFile(path.join(dir, `${stamp}.md`), makeMarkdown(report), "utf8");
    for (const pipeline of pipelines) {
      const runs = report.results.filter((run) => run.pipeline === pipeline);
      const quality = runs.map((run) => run.quality?.overall ?? 0).filter((value) => value > 0);
      console.log(
        `${pipeline.padEnd(5)} quality=${average(quality)} ux=${average(runs.map(uxScore))}`,
      );
    }
    console.log(`report: ${path.join(dir, `${stamp}.md`)}`);
    return;
  }

  const results: RunResult[] = [];
  const judge: Record<string, JudgeResult | null> = {};

  for (let promptIndex = 0; promptIndex < prompts.length; promptIndex += 1) {
    const prompt = prompts[promptIndex];
    console.log(`\n[${promptIndex + 1}/${prompts.length}] ${prompt.id}`);
    const promptRuns: RunResult[] = [];
    for (const pipeline of pipelines) {
      process.stdout.write(`  ${pipeline}... `);
      const run = await runOne(pipeline, prompt);
      (run as RunResult & { promptId?: string }).promptId = prompt.id;
      promptRuns.push(run);
      console.log(
        `${run.error ? `ERROR ${run.error}` : `${run.ttftMs}ms/${run.totalMs}ms ${run.words}w`}`,
      );
    }
    if (!noJudge) {
      process.stdout.write("  judge... ");
      const verdict = await judgePrompt(prompt, promptRuns, promptIndex);
      judge[prompt.id] = verdict.result;
      for (const run of promptRuns) {
        const label = verdict.labels.get(run.pipeline);
        run.judgeLabel = label ?? null;
        run.quality = label ? verdict.result?.scores[label] ?? null : null;
      }
      console.log(verdict.result ? `best ${verdict.result.best}` : "failed");
    }
    results.push(...promptRuns);
  }

  const generatedAt = new Date().toISOString();
  const report = { generatedAt, judgeModel: JUDGE_MODEL, results, judge };
  const dir = path.resolve(process.cwd(), ".tmp", "rocko-live-eval");
  await mkdir(dir, { recursive: true });
  const stamp = Date.now();
  await writeFile(
    path.join(dir, `${stamp}.json`),
    `${JSON.stringify(report, null, 2)}\n`,
    "utf8",
  );
  const markdown = makeMarkdown(report);
  await writeFile(path.join(dir, `${stamp}.md`), markdown, "utf8");

  console.log("\nAggregate");
  for (const pipeline of pipelines) {
    const runs = results.filter((run) => run.pipeline === pipeline);
    const quality = runs.map((run) => run.quality?.overall ?? 0).filter((value) => value > 0);
    const ux = runs.map(uxScore);
    const leaks = runs.filter((run) => run.rawUrl || run.sourceSection).length;
    console.log(
      `${pipeline.padEnd(5)} quality=${average(quality)} ux=${average(ux)} ttft=${average(
        runs.map((run) => run.ttftMs),
      )}ms total=${average(runs.map((run) => run.totalMs))}ms words=${average(
        runs.map((run) => run.words),
      )} leaks=${leaks} errors=${runs.filter((run) => run.error).length}`,
    );
  }
  console.log(`\nreport: ${path.join(dir, `${stamp}.md`)}`);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
