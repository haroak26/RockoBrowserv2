import type { WebSearchSource } from "@shared/search";
import { runDecision } from "../../liquid";
import { fetchPageText } from "../../agent-tools";
import {
  isWebSearchConfigured,
  searchImages,
  searchWeb,
} from "../../web-search";
import type { AgentRoute } from "../shared/events";
import type { PipelineContext } from "../shared/types";
import {
  extractExplicitUrl,
  hasExplicitUrl,
} from "../shared/intent";
import { v3ResearchRounds, v3SearchBudget } from "./budget";
import type { V3Skill } from "./skills";
import {
  TRIAGE_AGENT_LABELS,
  readProbability,
  type TaskAgentData,
} from "./triage";
import type { TriageAgentWireResult } from "../shared/events";

const RESEARCH_TIMEOUT_MS = (() => {
  const parsed = Number.parseInt(
    (process.env.ROCKO_RESEARCH_TIMEOUT_MS ?? "").trim(),
    10,
  );
  return Number.isFinite(parsed) && parsed >= 1_000 && parsed <= 60_000
    ? parsed
    : 12_000;
})();

const MAX_NOTES_CHARS = 14_000;
const MAX_FETCH_CHARS = 7_000;

export interface FetchedSource {
  url: string;
  title: string;
  text: string;
}

export interface ResearchEvidence {
  sources: WebSearchSource[];
  pages: FetchedSource[];
  notes: string;
  queries: string[];
  rounds: number;
  sufficient: boolean;
  attempted: boolean;
  usedImages: boolean;
  premise: "confirmed" | "contradicted" | "unclear" | null;
}

export interface ResearchRun {
  agent: TriageAgentWireResult;
  evidence: ResearchEvidence;
  usages: unknown[];
  latencyMs: number;
}

export interface ResearchInput {
  message: string;
  history: string[];
  task: TaskAgentData;
  skill: V3Skill;
  route: AgentRoute;
  signal: AbortSignal;
  ctx: PipelineContext;
}

export function emptyEvidence(): ResearchEvidence {
  return {
    sources: [],
    pages: [],
    notes: "",
    queries: [],
    rounds: 0,
    sufficient: false,
    attempted: false,
    usedImages: false,
    premise: null,
  };
}

function cleanQuery(message: string): string {
  return message
    .replace(/https?:\/\/[^\s<>"']+/gi, " ")
    .replace(/[`*_#>]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 220);
}

function buildQueries(
  message: string,
  task: TaskAgentData,
  skill: V3Skill,
  extra = false,
): string[] {
  const clean = cleanQuery(message);
  const queries = new Set<string>();
  if (clean) queries.add(clean);
  if (task.complexity.id === "high" || skill.research) {
    queries.add(`${skill.label} ${clean}`.trim().slice(0, 220));
  }
  if (extra) {
    const year = new Date().getFullYear();
    queries.add(`${clean} ${year}`.slice(0, 220));
    queries.add(`${clean} latest evidence`.slice(0, 220));
  }
  return [...queries].filter(Boolean).slice(0, 4);
}

function sourceNotes(
  sources: WebSearchSource[],
  pages: FetchedSource[],
  premise: ResearchEvidence["premise"] = null,
): string {
  if (sources.length === 0 && pages.length === 0) return "";
  const lines: string[] = [];
  if (premise === "contradicted") {
    lines.push(
      "The evidence contradicts the user's factual premise. Correct it clearly and explain what the sources show.",
      "",
    );
  } else if (premise === "confirmed") {
    lines.push("The evidence supports the user's factual premise.", "");
  }
  const pageByUrl = new Map(pages.map((page) => [page.url, page]));
  sources.slice(0, 8).forEach((source, index) => {
    lines.push(`[${index + 1}] ${source.title}`);
    lines.push(`page: ${source.url}`);
    if (source.publishDate) lines.push(`published: ${source.publishDate}`);
    if (source.imageUrl) lines.push(`image: ${source.imageUrl}`);
    if (source.excerpt) lines.push(source.excerpt.slice(0, 700));
    const page = pageByUrl.get(source.url);
    if (page?.text) lines.push(`full text: ${page.text.slice(0, MAX_FETCH_CHARS)}`);
    lines.push("");
  });
  for (const page of pages) {
    if (sources.some((source) => source.url === page.url)) continue;
    lines.push(`[page] ${page.title}`);
    lines.push(`page: ${page.url}`);
    lines.push(page.text.slice(0, MAX_FETCH_CHARS));
    lines.push("");
  }
  return lines.join("\n").trim().slice(0, MAX_NOTES_CHARS);
}

function mergeSources(
  existing: WebSearchSource[],
  incoming: WebSearchSource[],
): WebSearchSource[] {
  const seen = new Set(existing.map((source) => source.url));
  const merged = [...existing];
  for (const source of incoming) {
    if (seen.has(source.url)) continue;
    seen.add(source.url);
    merged.push(source);
  }
  return merged.slice(0, 10);
}

async function decideEvidence(
  input: ResearchInput,
  evidence: ResearchEvidence,
  signal: AbortSignal,
): Promise<{
  sufficient: boolean;
  needsFetch: boolean;
  needsSecondSearch: boolean;
  premise: ResearchEvidence["premise"];
  usage: unknown;
} | null> {
  const result = await runDecision({
    state: {
      message: input.message.trim().slice(0, 4_000),
      today: new Date().toISOString().slice(0, 10),
      task: {
        work: input.task.work.label,
        output: input.task.delivery.label,
        effort: input.task.complexity.label,
        verifyPremise: input.task.verifyPremise,
      },
      sources: evidence.sources.slice(0, 8).map((source) => ({
        title: source.title,
        url: source.url,
        excerpt: source.excerpt.slice(0, 350),
        published: source.publishDate,
      })),
      pages: evidence.pages.map((page) => ({
        title: page.title,
        url: page.url,
        length: page.text.length,
      })),
    },
    questions: {
      evidence_sufficient: {
        type: "noul",
        instructions:
          "Do the supplied sources contain enough reliable information to answer the user's request accurately? Return true only when the key facts are supported. Missing or thin evidence is false.",
      },
      needs_fetch: {
        type: "noul",
        instructions:
          "Would opening the most relevant full page materially improve the accuracy of the answer? Return true when the excerpts are too thin or the request needs detail from the page.",
      },
      needs_second_search: {
        type: "noul",
        instructions:
          "Do the results miss an important part of the request, or look stale or off-topic? Return true when another, more specific search is likely to find better evidence.",
      },
      premise_status: {
        type: "choice",
        instructions:
          "Does the evidence confirm or contradict the user's factual premise? Choose unclear when there is no checkable premise.",
        criteria: {
          confirmed: "The evidence supports the user's premise.",
          contradicted: "The evidence clearly contradicts the user's premise.",
          unclear: "There is no checkable premise or the evidence is inconclusive.",
        },
      },
      source_quality: {
        type: "choice",
        instructions:
          "How reliable are the supplied sources for this request?",
        criteria: {
          high: "Primary or well-established sources that directly answer the request.",
          medium: "Useful sources with some gaps or weaker authority.",
          low: "Thin, stale or off-topic sources that should not be trusted alone.",
        },
      },
    },
    signal,
    timeoutMs: RESEARCH_TIMEOUT_MS,
  });
  if (!result) return null;
  const sufficient = (readProbability(result.answers.evidence_sufficient) ?? 0) >= 0.55;
  const needsFetch = (readProbability(result.answers.needs_fetch) ?? 0) >= 0.55;
  const needsSecondSearch =
    (readProbability(result.answers.needs_second_search) ?? 0) >= 0.55;
  const premiseRaw = result.answers.premise_status;
  const premiseChoice =
    premiseRaw && typeof premiseRaw === "object"
      ? String((premiseRaw as Record<string, unknown>).choice ?? "")
      : typeof premiseRaw === "string"
        ? premiseRaw
        : "";
  const premise =
    premiseChoice === "confirmed" || premiseChoice === "contradicted"
      ? premiseChoice
      : premiseChoice === "unclear"
        ? "unclear"
        : null;
  return {
    sufficient,
    needsFetch,
    needsSecondSearch,
    premise,
    usage: result.usage,
  };
}

async function searchSources(
  input: ResearchInput,
  evidence: ResearchEvidence,
  queries: string[],
  extra: boolean,
): Promise<void> {
  const objective = input.message.trim().slice(0, 500);
  for (const query of queries.slice(0, extra ? 2 : 3)) {
    if (input.signal.aborted) return;
    if (evidence.queries.includes(query)) continue;
    evidence.queries.push(query);
    const id = `search_${Date.now()}_${evidence.queries.length}`;
    input.ctx.write({
      type: "search_started",
      id,
      query,
      kind: evidence.usedImages ? "images" : "web",
      objective,
    });
    try {
      const sources = evidence.usedImages
        ? await searchImages({ objective, queries: [query] }, input.signal)
        : await searchWeb({ objective, queries: [query] }, input.signal);
      evidence.sources = mergeSources(evidence.sources, sources);
      input.ctx.write({
        type: "search_results",
        id,
        query,
        kind: evidence.usedImages ? "images" : "web",
        sources,
      });
    } catch (error) {
      if (input.signal.aborted) return;
      const detail = error instanceof Error ? error.message : "Search failed.";
      input.ctx.write({
        type: "search_error",
        id,
        query,
        kind: evidence.usedImages ? "images" : "web",
        message: detail,
      });
    }
  }
}

async function fetchTopSources(
  input: ResearchInput,
  evidence: ResearchEvidence,
  limit: number,
): Promise<void> {
  const opened = new Set(evidence.pages.map((page) => page.url));
  const targets = evidence.sources
    .filter((source) => source.url && !opened.has(source.url))
    .slice(0, Math.max(0, limit));
  for (const source of targets) {
    if (input.signal.aborted) return;
    const id = `fetch_${Date.now()}_${evidence.pages.length}`;
    input.ctx.write({
      type: "tool_started",
      id,
      name: "fetch_url",
      label: source.url,
    });
    try {
      const page = await fetchPageText(source.url, input.signal);
      evidence.pages.push({
        url: page.url,
        title: page.title || source.title,
        text: page.text.slice(0, MAX_FETCH_CHARS),
      });
      input.ctx.write({
        type: "tool_result",
        id,
        status: "done",
        summary: `Read ${page.title || page.url} (${page.text.length.toLocaleString()} chars)`,
      });
    } catch (error) {
      if (input.signal.aborted) return;
      const detail = error instanceof Error ? error.message : "Could not open that page.";
      input.ctx.write({ type: "tool_result", id, status: "error", summary: detail });
    }
  }
}

export async function runResearchAgent(input: ResearchInput): Promise<ResearchRun> {
  const started = Date.now();
  const evidence = emptyEvidence();
  const usages: unknown[] = [];
  const maxRounds = Math.max(1, Math.min(v3ResearchRounds(), v3SearchBudget(input.route, input.task.searchDepth)));
  let source: "d1" | "heuristic" = "heuristic";
  let detail = "No external research was needed.";
  let headline = "No research needed";

  const explicitUrl = extractExplicitUrl(input.message);

  if (input.route === "images") {
    evidence.attempted = true;
    evidence.usedImages = true;
    if (!isWebSearchConfigured()) {
      detail = "Image search is not connected; answering from knowledge.";
    } else {
      await searchSources(
        input,
        evidence,
        buildQueries(input.message, input.task, input.skill),
        false,
      );
      evidence.sufficient = evidence.sources.length >= 2;
      headline =
        evidence.sources.length > 0
          ? `${evidence.sources.length} images found`
          : "No images found";
      detail = evidence.queries.join(" · ");
    }
  } else if (explicitUrl) {
    evidence.attempted = true;
    const url = explicitUrl.replace(/[),.;!?]+$/, "");
    const id = `fetch_${Date.now()}`;
    input.ctx.write({ type: "tool_started", id, name: "fetch_url", label: url });
    try {
      const page = await fetchPageText(url, input.signal);
      evidence.pages.push({ url: page.url, title: page.title || page.url, text: page.text });
      evidence.sources = [
        { title: page.title || page.url, url: page.url, publishDate: null, excerpt: "" },
      ];
      evidence.sufficient = page.text.trim().length > 200;
      headline = `Read ${page.title || url}`;
      detail = `${page.text.length.toLocaleString()} characters`;
      input.ctx.write({
        type: "tool_result",
        id,
        status: "done",
        summary: `Read ${page.title || page.url} (${page.text.length.toLocaleString()} chars)`,
      });
    } catch (error) {
      if (input.signal.aborted) {
        return {
          agent: researchAgent(evidence, started, source, "Research cancelled.", "Cancelled"),
          evidence: {
        ...evidence,
        notes: sourceNotes(evidence.sources, evidence.pages, evidence.premise),
      },
          usages,
          latencyMs: Date.now() - started,
        };
      }
      const message = error instanceof Error ? error.message : "Could not open that page.";
      headline = "Could not read that page";
      detail = message;
      input.ctx.write({ type: "tool_result", id, status: "error", summary: message });
    }
  } else if (!isWebSearchConfigured()) {
    input.ctx.metrics.fallbackReasons.push("search-not-configured");
    evidence.attempted = true;
    detail = "Web search is not connected; answering from durable knowledge.";
    headline = "Search unavailable";
  } else {
    evidence.attempted = true;
    await searchSources(
      input,
      evidence,
      buildQueries(input.message, input.task, input.skill),
      false,
    );
    let decision = await decideEvidence(input, evidence, input.signal).catch(() => null);
    if (decision?.usage) usages.push(decision.usage);
    if (decision) {
      source = "d1";
      evidence.premise = decision.premise;
    }

    if (decision?.needsFetch) {
      await fetchTopSources(
        input,
        evidence,
        input.task.complexity.id === "high" || input.skill.research ? 2 : 1,
      );
    }
    if (decision?.needsSecondSearch && maxRounds > 1) {
      evidence.rounds += 1;
      await searchSources(
        input,
        evidence,
        buildQueries(input.message, input.task, input.skill, true),
        true,
      );
      decision = await decideEvidence(input, evidence, input.signal).catch(() => null);
      if (decision?.usage) usages.push(decision.usage);
      if (decision?.premise) evidence.premise = decision.premise;
      if (decision?.needsFetch && evidence.pages.length === 0) {
        await fetchTopSources(input, evidence, 1);
      }
    }
    evidence.sufficient = decision?.sufficient ?? evidence.sources.length > 0;
    headline =
      evidence.sources.length > 0
        ? `${evidence.sources.length} sources reviewed`
        : "No sources found";
    detail =
      evidence.queries.length > 0
        ? `Queries: ${evidence.queries.join(" · ")}`
        : "No queries were run.";
  }

  if (input.signal.aborted) {
    return {
      agent: researchAgent(evidence, started, source, "Research cancelled.", "Cancelled"),
      evidence: {
        ...evidence,
        notes: sourceNotes(evidence.sources, evidence.pages, evidence.premise),
      },
      usages,
      latencyMs: Date.now() - started,
    };
  }

  evidence.notes = sourceNotes(evidence.sources, evidence.pages, evidence.premise);
  return {
    agent: researchAgent(evidence, started, source, detail, headline),
    evidence,
    usages,
    latencyMs: Date.now() - started,
  };
}

function researchAgent(
  evidence: ResearchEvidence,
  started: number,
  source: "d1" | "heuristic",
  detail: string,
  headline: string,
): TriageAgentWireResult {
  return {
    id: "research",
    label: TRIAGE_AGENT_LABELS.research,
    status: "done",
    source,
    latencyMs: Date.now() - started,
    headline,
    detail,
    confidence: evidence.sufficient ? 0.82 : 0.52,
    fields: [
      { label: "Sources", value: String(evidence.sources.length) },
      { label: "Pages", value: String(evidence.pages.length) },
      { label: "Evidence", value: evidence.sufficient ? "Sufficient" : "Partial" },
      { label: "Rounds", value: String(evidence.rounds + 1) },
    ],
  };
}

export async function runResearchFollowUp(
  input: ResearchInput,
  reason: string,
): Promise<ResearchRun> {
  const started = Date.now();
  const evidence = emptyEvidence();
  const usages: unknown[] = [];
  if (input.route !== "web" || !isWebSearchConfigured()) {
    return {
      agent: researchAgent(evidence, started, "heuristic", "No search connection available.", "No extra research"),
      evidence,
      usages,
      latencyMs: Date.now() - started,
    };
  }
  evidence.attempted = true;
  const clean = cleanQuery(input.message);
  const query = `${clean} ${reason || "official source"}`
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 220);
  await searchSources(input, evidence, [query], false);
  if (evidence.sources.length > 0) {
    await fetchTopSources(input, evidence, input.task.complexity.id === "high" ? 2 : 1);
  }
  evidence.sufficient = evidence.sources.length > 0;
  evidence.notes = sourceNotes(evidence.sources, evidence.pages, evidence.premise);
  return {
    agent: researchAgent(
      evidence,
      started,
      "heuristic",
      query,
      evidence.sources.length > 0
        ? `${evidence.sources.length} extra sources reviewed`
        : "No extra sources found",
    ),
    evidence,
    usages,
    latencyMs: Date.now() - started,
  };
}
