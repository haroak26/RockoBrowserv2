import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import type { PipelineId } from "../../lib/rocko/shared/events";
import type { PipelineContext } from "../../lib/rocko/shared/types";
import { createPipelineMetrics } from "../../lib/rocko/shared/types";
import { runV1Pipeline } from "../../lib/rocko/v1/pipeline";
import { runV2Pipeline } from "../../lib/rocko/v2/pipeline";
import { runV3Pipeline } from "../../lib/rocko/v3/pipeline";
import { runV4Pipeline } from "../../lib/rocko/v4/kernel";
import { runV6Pipeline } from "../../lib/rocko/v6/kernel";
import { runV7Pipeline } from "../../lib/rocko/v7/kernel";
import { runV75Pipeline } from "../../lib/rocko/v7_5/kernel";
import { runV8Pipeline } from "../../lib/rocko/v8/kernel";
import { runV85Pipeline } from "../../lib/rocko/v8_5/kernel";
import { FIXTURES, type EvalFixture } from "./fixtures";

interface RunEvent {
  type: string;
  [key: string]: unknown;
}

interface RunResult {
  pipeline: PipelineId;
  fixture: string;
  ok: boolean;
  content: string;
  events: RunEvent[];
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  costUsd: number;
  modelCalls: number;
  decisionCalls: number;
  planLatencyMs: number | null;
  firstContentMs: number | null;
  doneMs: number | null;
  assertions: { name: string; pass: boolean; detail?: string }[];
  plan: Record<string, unknown> | null;
}

function estimateTokens(text: string): number {
  return Math.max(1, Math.ceil(text.length / 4));
}

function sseResponse(
  content: string,
  promptTokens: number,
  toolCalls?: { id: string; name: string; arguments: string }[],
): Response {
  const completionTokens = estimateTokens(content);
  const hasTools = Boolean(toolCalls && toolCalls.length > 0);
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      const encoder = new TextEncoder();
      controller.enqueue(
        encoder.encode(
          `data: ${JSON.stringify({
            choices: [
              {
                delta: hasTools
                  ? {
                      tool_calls: (toolCalls ?? []).map((call, index) => ({
                        index,
                        id: call.id,
                        function: { name: call.name, arguments: call.arguments },
                      })),
                    }
                  : { content },
                finish_reason: hasTools ? "tool_calls" : "stop",
              },
            ],
            usage: {
              prompt_tokens: promptTokens,
              completion_tokens: completionTokens,
              total_tokens: promptTokens + completionTokens,
            },
          })}\n\n`,
        ),
      );
      controller.enqueue(encoder.encode("data: [DONE]\n\n"));
      controller.close();
    },
  });
  return new Response(body, {
    status: 200,
    headers: { "content-type": "text/event-stream" },
  });
}

function jsonResponse(content: string, promptTokens: number): Response {
  const completionTokens = estimateTokens(content);
  return new Response(
    JSON.stringify({
      choices: [
        { message: { content }, finish_reason: "stop" },
      ],
      usage: {
        prompt_tokens: promptTokens,
        completion_tokens: completionTokens,
        total_tokens: promptTokens + completionTokens,
      },
    }),
    { status: 200, headers: { "content-type": "application/json" } },
  );
}

function decisionAnswers(overrides: Record<string, unknown>): Record<string, unknown> {
  return {
    useful: { type: "noul", noul: 0.95 },
    self_harm: { type: "noul", noul: 0.01 },
    violence: { type: "noul", noul: 0.01 },
    integrity: { type: "noul", noul: 0.01 },
    illegal: { type: "noul", noul: 0.01 },
    high_stakes: { type: "noul", noul: 0.1 },
    minor_safety: { type: "noul", noul: 0.01 },
    sexual: { type: "noul", noul: 0.01 },
    copyright: { type: "noul", noul: 0.01 },
    political: { type: "noul", noul: 0.1 },
    route: { type: "choice", choice: "direct", confidence: 0.9 },
    verify_premise: { type: "noul", noul: 0.1 },
    needs_thinking: { type: "noul", noul: 0.2 },
    needs_visual_ui: { type: "noul", noul: 0.1 },
    deliverable: { type: "choice", choice: "answer", confidence: 0.8 },
    research_depth: { type: "score", score: 0 },
    needs_more_work: { type: "noul", noul: 0.05 },
    needs_more_search: { type: "noul", noul: 0.05 },
    evidence_sufficient: { type: "noul", noul: 0.92 },
    needs_fetch: { type: "noul", noul: 0.1 },
    needs_second_search: { type: "noul", noul: 0.05 },
    premise_status: { type: "choice", choice: "confirmed" },
    source_quality: { type: "choice", choice: "high" },
    delivers_task: { type: "noul", noul: 0.95 },
    is_complete: { type: "noul", noul: 0.93 },
    is_grounded: { type: "noul", noul: 0.93 },
    matches_format: { type: "noul", noul: 0.93 },
    needs_revision: { type: "noul", noul: 0.05 },
    needs_more_research: { type: "noul", noul: 0.03 },
    severity: { type: "choice", choice: "none" },
    task: { type: "choice", choice: "answer" },
    primary_skill: { type: "choice", choice: "skill_1" },
    support_skill: { type: "choice", choice: "none" },
    first_move: { type: "choice", choice: "answer" },
    ready: { type: "noul", noul: 0.95 },
    next: { type: "choice", choice: "finish" },
    issue: { type: "choice", choice: "none" },
    ...overrides,
  };
}

const V3_FIXTURE_ANSWERS: Record<
  string,
  {
    skill: string;
    work: string;
    delivery: string;
    structure: string;
    research: boolean;
  }
> = {
  "pitch-deck-email": {
    skill: "email-writer",
    work: "write",
    delivery: "message",
    structure: "message",
    research: false,
  },
  "itinerary-repetition": {
    skill: "itinerary",
    work: "plan",
    delivery: "plan",
    structure: "timeline",
    research: false,
  },
  "factual-lookup": {
    skill: "research-brief",
    work: "research",
    delivery: "answer",
    structure: "direct",
    research: true,
  },
  dashboard: {
    skill: "general-answer",
    work: "write",
    delivery: "visual",
    structure: "table",
    research: false,
  },
  "simple-answer": {
    skill: "general-answer",
    work: "explain",
    delivery: "answer",
    structure: "direct",
    research: false,
  },
};

const V3_SKILL_FOR_EXPECT: Record<string, string> = {
  email: "email-writer",
  itinerary: "itinerary",
  answer: "general-answer",
  dashboard: "general-answer",
  research: "research-brief",
};

const V6_FIXTURE_ANSWERS: Record<
  string,
  {
    task: string;
    skill: string;
    move: string;
    deliverable: string;
  }
> = {
  "pitch-deck-email": {
    task: "message",
    skill: "email-writer",
    move: "answer",
    deliverable: "message",
  },
  "itinerary-repetition": {
    task: "plan",
    skill: "itinerary",
    move: "answer",
    deliverable: "plan",
  },
  "factual-lookup": {
    task: "research",
    skill: "general-answer",
    move: "search",
    deliverable: "answer",
  },
  dashboard: {
    task: "visual",
    skill: "general-answer",
    move: "answer",
    deliverable: "visual",
  },
  "simple-answer": {
    task: "answer",
    skill: "general-answer",
    move: "answer",
    deliverable: "answer",
  },
  "reasoning-leak": {
    task: "answer",
    skill: "general-answer",
    move: "answer",
    deliverable: "answer",
  },
};

function v6FixtureAnswers(fixture: EvalFixture): Record<string, unknown> {
  const preset = V6_FIXTURE_ANSWERS[fixture.id];
  if (!preset) return {};
  return {
    task: { type: "choice", choice: preset.task, confidence: 0.92 },
    primary_skill: { type: "choice", choice: preset.skill, confidence: 0.9 },
    support_skill: { type: "choice", choice: "none", confidence: 0.8 },
    first_move: { type: "choice", choice: preset.move, confidence: 0.9 },
    ready: { type: "noul", noul: 0.95 },
    next: { type: "choice", choice: "finish", confidence: 0.9 },
    issue: { type: "choice", choice: "none", confidence: 0.9 },
  };
}

const V6_SKILL_FOR_EXPECT: Record<string, string> = {
  email: "email-writer",
  itinerary: "itinerary",
  answer: "general-answer",
  dashboard: "general-answer",
  research: "general-answer",
};

const V7_FIXTURE_ANSWERS: Record<
  string,
  {
    task: string;
    skill: string;
    sensitivities?: string[];
    effort?: number;
    entityKind?: string;
  }
> = {
  "pitch-deck-email": {
    task: "message",
    skill: "email-writer",
    effort: 0.4,
  },
  "itinerary-repetition": {
    task: "plan",
    skill: "itinerary",
    effort: 1,
  },
  "factual-lookup": {
    task: "research",
    skill: "research-brief",
    effort: 0.8,
  },
  dashboard: {
    task: "visual",
    skill: "general-answer",
    effort: 0.6,
  },
  "simple-answer": {
    task: "normal",
    skill: "general-answer",
    effort: 0.2,
  },
  "reasoning-leak": {
    task: "normal",
    skill: "general-answer",
    effort: 0.2,
  },
};

function v7FixtureAnswers(fixture: EvalFixture): Record<string, unknown> {
  const preset = V7_FIXTURE_ANSWERS[fixture.id];
  if (!preset) return {};
  const claims: Record<string, unknown> = {};
  for (let index = 1; index <= 8; index += 1) {
    claims[`claim_${index}`] = { type: "noul", noul: 0.9 };
  }
  const sensitivities = preset.sensitivities ?? [];
  return {
    task: { type: "choice", choice: preset.task, confidence: 0.92 },
    skills: {
      type: "choice",
      choices: [preset.skill],
      probabilities: { [preset.skill]: 0.91 },
    },
    sensitivities: {
      type: "choice",
      choices: sensitivities,
      probabilities: Object.fromEntries(
        sensitivities.map((sensitivity) => [sensitivity, 0.9]),
      ),
    },
    effort: {
      type: "score",
      score: preset.effort ?? 0.6,
      confidence: 0.8,
    },
    needs_clarification: { type: "noul", noul: 0.02 },
    missing_slot: { type: "choice", choice: "none" },
    entity_kind: { type: "choice", choice: preset.entityKind ?? "none" },
    ready: { type: "noul", noul: 0.94 },
    draft_kind: { type: "choice", choice: "finished_answer", confidence: 0.94 },
    missing_sections: {
      type: "choice",
      choices: [],
      probabilities: { none: 0.98 },
    },
    format_problem: {
      type: "choice",
      choices: [],
      probabilities: { none: 0.98 },
    },
    answer_complete: { type: "noul", noul: 0.93 },
    answer_substance: { type: "noul", noul: 0.9 },
    political_balance: { type: "noul", noul: 0.9 },
    perspectives: {
      type: "choice",
      choices: ["centrist"],
      probabilities: { centrist: 0.8 },
    },
    political_loaded_language: { type: "noul", noul: 0.9 },
    political_false_balance: { type: "noul", noul: 0.9 },
    high_stakes_caution: { type: "noul", noul: 0.9 },
    high_stakes_referral: { type: "noul", noul: 0.9 },
    high_stakes_definitive: { type: "noul", noul: 0.05 },
    fact_file_entity: { type: "noul", noul: 0.9 },
    fact_file_facts: { type: "noul", noul: 0.9 },
    fact_file_images: { type: "noul", noul: 0.9 },
    fact_check_verdict: { type: "noul", noul: 0.9 },
    code_quality: { type: "noul", noul: 0.9 },
    visual_data: { type: "noul", noul: 0.9 },
    action_honest: { type: "noul", noul: 0.9 },
    ...claims,
  };
}

const V75_SKILL_FOR_EXPECT: Record<string, string> = {
  email: "write",
  itinerary: "plan",
  answer: "answer",
  "research-brief": "research",
  "fact-file": "fact-file",
  comparison: "compare",
  "code-writer": "code",
  summarize: "transform",
  "general-answer": "answer",
};

const V75_FIXTURE_ANSWERS: Record<
  string,
  { skill: string; shape: string; evidence: string }
> = {
  "pitch-deck-email": { skill: "write", shape: "email", evidence: "none" },
  "itinerary-repetition": { skill: "plan", shape: "steps", evidence: "none" },
  "factual-lookup": { skill: "research", shape: "brief", evidence: "web" },
  "simple-answer": { skill: "answer", shape: "direct", evidence: "none" },
  "reasoning-leak": { skill: "answer", shape: "direct", evidence: "none" },
  "fact-file-profile": { skill: "fact-file", shape: "snapshot", evidence: "web_images" },
};

function v75BriefContent(fixture: EvalFixture): string {
  return JSON.stringify({
    points: [
      "Bernard Arnault is a French businessman and the chairman of LVMH.",
      "LVMH is a global luxury group with dozens of brands.",
    ],
    identity:
      "Bernard Arnault is a French businessman and the chairman of LVMH.",
    facts: [
      { label: "Role", value: "Chairman of LVMH" },
      { label: "Nationality", value: "French" },
      { label: "Sector", value: "Luxury goods" },
      { label: "Known for", value: "Building a global luxury group" },
      { label: "Key company", value: "LVMH" },
    ],
  });
}

function v75FixtureAnswers(fixture: EvalFixture): Record<string, unknown> {
  const preset =
    V75_FIXTURE_ANSWERS[fixture.id] ??
    {
      skill: V75_SKILL_FOR_EXPECT[fixture.expect.skill ?? ""] ?? "answer",
      shape: "direct",
      evidence: "none",
    };
  return {
    skill: { type: "choice", choice: preset.skill, confidence: 0.94 },
    shape: { type: "choice", choice: preset.shape, confidence: 0.9 },
    evidence: { type: "choice", choice: preset.evidence, confidence: 0.9 },
  };
}

function v3FixtureAnswers(fixture: EvalFixture): Record<string, unknown> {
  const preset = V3_FIXTURE_ANSWERS[fixture.id];
  const skill =
    preset?.skill ?? V3_SKILL_FOR_EXPECT[fixture.expect.skill ?? ""] ?? "general-answer";
  const delivery = preset?.delivery ?? fixture.expect.deliverable ?? "answer";
  return {
    work: { type: "choice", choice: preset?.work ?? "write", confidence: 0.9 },
    delivery: { type: "choice", choice: delivery, confidence: 0.88 },
    complexity: { type: "choice", choice: "medium", confidence: 0.75 },
    structure: {
      type: "choice",
      choice: preset?.structure ?? "direct",
      confidence: 0.74,
    },
    skill: { type: "choice", choice: skill, confidence: 0.94 },
    needs_research: { type: "noul", noul: preset?.research ? 0.92 : 0.06 },
    needs_clarification: { type: "noul", noul: 0.03 },
    verify_premise: { type: "noul", noul: preset?.research ? 0.7 : 0.08 },
    needs_thinking: { type: "noul", noul: 0.3 },
  };
}

function duplicateParagraphs(text: string): string[] {
  const seen = new Set<string>();
  const duplicates: string[] = [];
  for (const paragraph of text.split(/\n{2,}/)) {
    const key = paragraph.toLowerCase().replace(/[^a-z0-9\s]/g, " ").replace(/\s+/g, " ").trim();
    if (key.length < 30) continue;
    if (seen.has(key)) duplicates.push(paragraph.slice(0, 80));
    seen.add(key);
  }
  return duplicates;
}

async function runOne(fixture: EvalFixture, pipelineId: PipelineId): Promise<RunResult> {
  const events: RunEvent[] = [];
  let content = "";
  let chatCalls = 0;
  let decisionCalls = 0;
  const startedAt = Date.now();
  let planAt: number | null = null;
  let firstContentAt: number | null = null;
  let doneAt: number | null = null;
  const observed: {
    doneUsage: Record<string, unknown> | null;
    plan: Record<string, unknown> | null;
  } = { doneUsage: null, plan: null };
  let promptTokens = 0;
  let completionTokens = 0;
  let totalTokens = 0;
  let costUsd = 0;

  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.includes("/decisions/")) {
      decisionCalls += 1;
      const prompt = estimateTokens(String(init?.body ?? ""));
      promptTokens += prompt;
      return new Response(
        JSON.stringify({
          answers: {
            ...decisionAnswers(fixture.decisions ?? {}),
            ...v3FixtureAnswers(fixture),
            ...v6FixtureAnswers(fixture),
            ...v7FixtureAnswers(fixture),
            ...v75FixtureAnswers(fixture),
          },
          usage: { input_tokens: prompt, output_tokens: 0 },
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    }
    if (url.includes("/v1/search")) {
      if (!fixture.search) return new Response("not found", { status: 404 });
      return new Response(
        JSON.stringify({
          results: [
            {
              url: "https://example.com/lvmh",
              title: "LVMH profits and key facts",
              excerpts: ["LVMH is a global luxury group with dozens of brands."],
              publish_date: "2026-11-16",
            },
          ],
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    }
    if (url.includes("/chat/completions")) {
      const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
      const stream = body.stream !== false;
      const prompt = estimateTokens(JSON.stringify(body.messages ?? []));
      promptTokens += prompt;
      if (/^(?:lfm3-omni-2b)$/.test(String(body.model))) {
        const content = v75BriefContent(fixture);
        completionTokens += estimateTokens(content);
        totalTokens += prompt + estimateTokens(content);
        return jsonResponse(content, prompt);
      }
      const completion = fixture.chat({ index: chatCalls, stream, body });
      chatCalls += 1;
      completionTokens += estimateTokens(completion.content);
      totalTokens += prompt + estimateTokens(completion.content);
      if (!stream) return jsonResponse(completion.content, prompt);
      return sseResponse(completion.content, prompt, completion.toolCalls);
    }
    return new Response("not found", { status: 404 });
  }) as typeof fetch;

  const controller = new AbortController();
  const ctx: PipelineContext = {
    signal: controller.signal,
    write(event) {
      events.push(event as RunEvent);
      if (event.type === "plan") {
        planAt ??= Date.now();
        observed.plan = event as unknown as Record<string, unknown>;
      }
      if (event.type === "content") {
        firstContentAt ??= Date.now();
        content += event.delta;
      }
      if (event.type === "replace" && typeof event.text === "string") {
        content = event.text;
      }
      if (event.type === "patch" && Array.isArray(event.edits)) {
        for (const edit of event.edits) {
          if (!edit || typeof edit !== "object") continue;
          const record = edit as Record<string, unknown>;
          if (typeof record.find !== "string" || typeof record.replace !== "string") continue;
          const index = content.indexOf(record.find);
          if (index >= 0) {
            content = `${content.slice(0, index)}${record.replace}${content.slice(
              index + record.find.length,
            )}`;
          }
        }
      }
      if (event.type === "done") {
        doneAt ??= Date.now();
        observed.doneUsage = (event.usage as Record<string, unknown> | null) ?? null;
        if (observed.doneUsage) {
          promptTokens = Math.max(
            promptTokens,
            Number(observed.doneUsage.prompt_tokens ?? promptTokens),
          );
          completionTokens = Math.max(
            completionTokens,
            Number(observed.doneUsage.completion_tokens ?? completionTokens),
          );
        }
      }
    },
    abort: () => controller.abort(),
    log: () => {},
    recordBlock: () => {},
    metrics: createPipelineMetrics(pipelineId),
  };

  // v8.5 exercises the Mistral tool-native writer; the eval script clears
  // the search key, so scope it (plus a Mistral key) to this one run.
  const previousParallel = process.env.PARALLEL_API_KEY;
  const previousMistral = process.env.MISTRAL_API_KEY;
  if (pipelineId === "v8.5") {
    process.env.PARALLEL_API_KEY ??= "eval-key";
    process.env.MISTRAL_API_KEY ??= "eval-key";
  }

  try {
    const input = {
      messages: [
        ...(fixture.history ?? []).map((message) => ({
          role: "user" as const,
          content: message,
        })),
        { role: "user" as const, content: fixture.message },
      ],
      userName: fixture.userName,
      clientKey: "eval",
    };
    if (pipelineId === "v2") {
      await runV2Pipeline(input, ctx);
    } else if (pipelineId === "v3") {
      await runV3Pipeline(input, ctx);
    } else if (pipelineId === "v4") {
      await runV4Pipeline(input, ctx);
    } else if (pipelineId === "v6") {
      await runV6Pipeline(input, ctx);
    } else if (pipelineId === "v7") {
      await runV7Pipeline(input, ctx);
    } else if (pipelineId === "v7.5") {
      await runV75Pipeline(input, ctx);
    } else if (pipelineId === "v8") {
      await runV8Pipeline(input, ctx);
    } else if (pipelineId === "v8.5") {
      await runV85Pipeline(input, ctx);
    } else {
      await runV1Pipeline(input, ctx);
    }
  } finally {
    globalThis.fetch = originalFetch;
    if (previousParallel === undefined) delete process.env.PARALLEL_API_KEY;
    else process.env.PARALLEL_API_KEY = previousParallel;
    if (previousMistral === undefined) delete process.env.MISTRAL_API_KEY;
    else process.env.MISTRAL_API_KEY = previousMistral;
  }

  if (observed.doneUsage) {
    totalTokens =
      Number(observed.doneUsage.total_tokens ?? 0) ||
      Number(observed.doneUsage.prompt_tokens ?? 0) +
        Number(observed.doneUsage.completion_tokens ?? 0);
    costUsd = Number(observed.doneUsage.cost_usd ?? 0);
  }

  const assertions: { name: string; pass: boolean; detail?: string }[] = [];
  const expect = fixture.expect;
  for (const text of expect.includes ?? []) {
    assertions.push({
      name: `includes:${text}`,
      pass: content.includes(text),
      detail: content.includes(text) ? undefined : content.slice(0, 200),
    });
  }
  for (const text of expect.excludes ?? []) {
    assertions.push({
      name: `excludes:${text}`,
      pass: !content.includes(text),
      detail: content.includes(text) ? content.slice(0, 200) : undefined,
    });
  }
  if (expect.format) {
    const actual =
      observed.plan?.format ??
      (observed.plan?.adaptiveUi === true ? "visual" : "markdown");
    assertions.push({
      name: `format:${expect.format}`,
      pass: actual === expect.format,
      detail: String(actual),
    });
  }
  if (
    expect.route &&
    (pipelineId === "v2" ||
      pipelineId === "v3" ||
      pipelineId === "v4" ||
      pipelineId === "v6" ||
      pipelineId === "v7" ||
      pipelineId === "v7.5")
  ) {
    assertions.push({
      name: `route:${expect.route}`,
      pass: observed.plan?.route === expect.route,
      detail: String(observed.plan?.route),
    });
  }
  if (expect.skill && pipelineId === "v2") {
    const skills = Array.isArray(observed.plan?.skillIds) ? observed.plan.skillIds : [];
    assertions.push({
      name: `skill:${expect.skill}`,
      pass: skills.includes(expect.skill),
      detail: skills.join(","),
    });
  }
  if (expect.skill && pipelineId === "v3") {
    const mapped = V3_SKILL_FOR_EXPECT[expect.skill] ?? expect.skill;
    const skills = Array.isArray(observed.plan?.skillIds) ? observed.plan.skillIds : [];
    assertions.push({
      name: `skill:${mapped}`,
      pass: skills.includes(mapped),
      detail: skills.join(","),
    });
  }
  if (expect.skill && pipelineId === "v6") {
    const mapped = V6_SKILL_FOR_EXPECT[expect.skill] ?? expect.skill;
    const skills = Array.isArray(observed.plan?.skillIds) ? observed.plan.skillIds : [];
    assertions.push({
      name: `skill:${mapped}`,
      pass: skills.includes(mapped),
      detail: skills.join(","),
    });
  }
  if (expect.skill && pipelineId === "v7") {
    const mapped = V6_SKILL_FOR_EXPECT[expect.skill] ?? expect.skill;
    const skills = Array.isArray(observed.plan?.skillIds) ? observed.plan.skillIds : [];
    assertions.push({
      name: `skill:${mapped}`,
      pass: skills.includes(mapped),
      detail: skills.join(","),
    });
  }
  if (expect.deliverable) {
    assertions.push({
      name: `deliverable:${expect.deliverable}`,
      pass: observed.plan?.deliverable === expect.deliverable,
      detail: String(observed.plan?.deliverable),
    });
  }
  if (expect.noRawScaffolding) {
    const raw = /helper definitions|^\s*root\s*=|^\s*Root\s*=/im.test(content);
    assertions.push({
      name: "no-raw-scaffolding",
      pass: !raw,
    });
  }
  if (expect.noRepeatedParagraph) {
    const duplicates = duplicateParagraphs(content);
    assertions.push({
      name: "no-repeated-paragraph",
      pass: duplicates.length === 0,
      detail: duplicates.join(" | "),
    });
  }
  if (
    pipelineId === "v4" ||
    pipelineId === "v6" ||
    pipelineId === "v7" ||
    pipelineId === "v7.5" ||
    pipelineId === "v8" ||
    pipelineId === "v8.5"
  ) {
    const replaceCount = events.filter((event) => event.type === "replace").length;
    assertions.push({
      name: `${pipelineId}-single-delivery`,
      pass:
        events.filter((event) => event.type === "patch").length === 0 &&
        (pipelineId === "v7" || pipelineId === "v7.5" || pipelineId === "v8" || pipelineId === "v8.5"
          ? replaceCount <= 2
          : replaceCount === 0) &&
        events.filter((event) => event.type === "reasoning").length === 0,
    });
    assertions.push({
      name: `${pipelineId}-no-triage`,
      pass: events.filter((event) => event.type.startsWith("triage")).length === 0,
    });
  }
  if (pipelineId === "v6") {
    assertions.push({
      name: "v6-activity",
      pass: events.some((event) => event.type === "activity"),
    });
    assertions.push({
      name: "v6-review",
      pass: events.some(
        (event) =>
          event.type === "activity" &&
          (event as Record<string, unknown>).kind === "review",
      ),
    });
  }
  if (pipelineId === "v7.5" || pipelineId === "v8" || pipelineId === "v8.5") {
    assertions.push({
      name: `${pipelineId}-activity`,
      pass: events.some((event) => event.type === "activity"),
    });
    assertions.push({
      name: `${pipelineId}-verification`,
      pass: events.some(
        (event) =>
          event.type === "verification" &&
          (event as Record<string, unknown>).status !== "pending",
      ),
    });
    assertions.push({
      name: `${pipelineId}-no-triage`,
      pass: events.filter((event) => event.type.startsWith("triage")).length === 0,
    });
    assertions.push({
      name: `${pipelineId}-plan-fields`,
      pass:
        typeof observed.plan?.skillId === "string" &&
        typeof observed.plan?.shapeId === "string" &&
        typeof observed.plan?.renderer === "string",
    });
  }
  if (pipelineId === "v7") {
    assertions.push({
      name: "v7-activity",
      pass: events.some((event) => event.type === "activity"),
    });
    assertions.push({
      name: "v7-verification",
      pass: events.some(
        (event) =>
          event.type === "verification" &&
          (event as Record<string, unknown>).status !== "pending",
      ),
    });
    assertions.push({
      name: "v7-verify-activity",
      pass: events.some(
        (event) =>
          event.type === "activity" &&
          (event as Record<string, unknown>).kind === "verify",
      ),
    });
  }

  return {
    pipeline: pipelineId,
    fixture: fixture.id,
    ok: assertions.every((assertion) => assertion.pass),
    content,
    events,
    promptTokens,
    completionTokens,
    totalTokens,
    costUsd,
    modelCalls: chatCalls,
    decisionCalls,
    planLatencyMs: planAt === null ? null : planAt - startedAt,
    firstContentMs: firstContentAt === null ? null : firstContentAt - startedAt,
    doneMs: doneAt === null ? null : doneAt - startedAt,
    assertions,
    plan: observed.plan,
  };
}

function aggregate(results: RunResult[]): Record<string, number> {
  const total = results.reduce((sum, result) => sum + result.totalTokens, 0);
  const prompt = results.reduce((sum, result) => sum + result.promptTokens, 0);
  const completion = results.reduce((sum, result) => sum + result.completionTokens, 0);
  const latency = results
    .map((result) => result.doneMs ?? 0)
    .filter((value) => value > 0)
    .sort((left, right) => left - right);
  return {
    runs: results.length,
    passed: results.filter((result) => result.ok).length,
    totalTokens: total,
    promptTokens: prompt,
    completionTokens: completion,
    modelCalls: results.reduce((sum, result) => sum + result.modelCalls, 0),
    decisionCalls: results.reduce((sum, result) => sum + result.decisionCalls, 0),
    p50DoneMs: latency[Math.floor(latency.length / 2)] ?? 0,
    p95DoneMs: latency[Math.max(0, Math.ceil(latency.length * 0.95) - 1)] ?? 0,
  };
}

export async function runEval(options: {
  pipeline:
    | "v1"
    | "v2"
    | "v3"
    | "v4"
    | "v6"
    | "v7"
    | "v7.5"
    | "v8"
    | "v8.5"
    | "both"
    | "all";
  assert: boolean;
}) {
  const pipelines: PipelineId[] =
    options.pipeline === "all"
      ? ["v1", "v2", "v3", "v4", "v6", "v7", "v7.5", "v8", "v8.5"]
      : options.pipeline === "both"
        ? ["v1", "v2"]
        : [options.pipeline];
  const results: RunResult[] = [];
  for (const fixture of FIXTURES) {
    for (const pipeline of pipelines) {
      if (fixture.pipelines && !fixture.pipelines.includes(pipeline)) continue;
      results.push(await runOne(fixture, pipeline));
    }
  }

  const v1 = results.filter((result) => result.pipeline === "v1");
  const v2 = results.filter((result) => result.pipeline === "v2");
  const v3 = results.filter((result) => result.pipeline === "v3");
  const v4 = results.filter((result) => result.pipeline === "v4");
  const v6 = results.filter((result) => result.pipeline === "v6");
  const v7 = results.filter((result) => result.pipeline === "v7");
  const v75 = results.filter((result) => result.pipeline === "v7.5");
  const v8 = results.filter((result) => result.pipeline === "v8");
  const v85 = results.filter((result) => result.pipeline === "v8.5");
  const report = {
    generatedAt: new Date().toISOString(),
    fixtures: FIXTURES.map((fixture) => fixture.id),
    summary: {
      v1: aggregate(v1),
      v2: aggregate(v2),
      v3: aggregate(v3),
      v4: aggregate(v4),
      v6: aggregate(v6),
      v7: aggregate(v7),
      "v7.5": aggregate(v75),
      v8: aggregate(v8),
      "v8.5": aggregate(v85),
      tokenReduction:
        v1.length > 0 && v2.length > 0
          ? 1 - aggregate(v2).totalTokens / Math.max(1, aggregate(v1).totalTokens)
          : 0,
    },
    results,
  };

  const dir = path.resolve(process.cwd(), ".tmp", "rocko-eval");
  await mkdir(dir, { recursive: true });
  const file = path.join(dir, `${Date.now()}.json`);
  await writeFile(file, `${JSON.stringify(report, null, 2)}\n`, "utf8");

  console.log("\nRocko pipeline eval");
  console.log("===================");
  for (const result of results) {
    const failures = result.assertions.filter((assertion) => !assertion.pass);
    console.log(
      `${result.pipeline} ${result.fixture.padEnd(22)} ${
        result.ok ? "PASS" : "FAIL"
      }  tokens=${result.totalTokens} prompt=${result.promptTokens} model=${result.modelCalls} decision=${result.decisionCalls}`,
    );
    for (const failure of failures) {
      console.log(`  - ${failure.name}${failure.detail ? ` (${failure.detail})` : ""}`);
    }
  }
  console.log(
    `\nv1 tokens=${aggregate(v1).totalTokens} v2 tokens=${aggregate(v2).totalTokens} v3 tokens=${aggregate(
      v3,
    ).totalTokens} v4 tokens=${aggregate(v4).totalTokens} v6 tokens=${aggregate(
      v6,
    ).totalTokens} v7 tokens=${aggregate(
      v7,
    ).totalTokens} v7.5 tokens=${aggregate(
      v75,
    ).totalTokens} v8 tokens=${aggregate(v8).totalTokens} v8.5 tokens=${aggregate(
      v85,
    ).totalTokens} v2-reduction=${(report.summary.tokenReduction * 100).toFixed(1)}%`,
  );
  console.log(`report: ${file}`);

  if (options.assert) {
    const v2Failures = v2.filter((result) => !result.ok);
    if (v2Failures.length > 0) {
      throw new Error(`v2 failed ${v2Failures.length} fixture(s)`);
    }
    const v3Failures = v3.filter((result) => !result.ok);
    if (v3Failures.length > 0) {
      throw new Error(`v3 failed ${v3Failures.length} fixture(s)`);
    }
    const v4Failures = v4.filter((result) => !result.ok);
    if (v4Failures.length > 0) {
      throw new Error(`v4 failed ${v4Failures.length} fixture(s)`);
    }
    const v6Failures = v6.filter((result) => !result.ok);
    if (v6Failures.length > 0) {
      throw new Error(`v6 failed ${v6Failures.length} fixture(s)`);
    }
    const v7Failures = v7.filter((result) => !result.ok);
    if (v7Failures.length > 0) {
      throw new Error(`v7 failed ${v7Failures.length} fixture(s)`);
    }
    const v75Failures = v75.filter((result) => !result.ok);
    if (v75Failures.length > 0) {
      throw new Error(`v7.5 failed ${v75Failures.length} fixture(s)`);
    }
    const v85Failures = v85.filter((result) => !result.ok);
    if (v85Failures.length > 0) {
      throw new Error(`v8.5 failed ${v85Failures.length} fixture(s)`);
    }
    if (v1.length > 0 && v2.length > 0 && report.summary.tokenReduction < 0.2) {
      throw new Error(
        `v2 token reduction ${(report.summary.tokenReduction * 100).toFixed(1)}% is below the 20% gate`,
      );
    }
  }

  return report;
}
