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
import { v4PageFetchLimit, v4SearchTimeoutMs, v4SearchWaitMs } from "./budget";
import type { V4Evidence, V4Plan } from "./types";

const MAX_NOTES_CHARS = 4_000;
const MAX_PAGE_CHARS = 1_800;
const PAGE_FETCH_TIMEOUT_MS = 1_500;
const EVIDENCE_DECISION_TIMEOUT_MS = 800;
const FOLLOW_UP_WAIT_MS = 2_000;

function cleanQuery(value: string): string {
  return value.replace(/\s+/g, " ").trim().slice(0, 180);
}

function sourceNotes(sources: WebSearchSource[], pages: V4Evidence["pages"]): string {
  if (sources.length === 0 && pages.length === 0) return "";
  const lines: string[] = [];
  const pageByUrl = new Map(pages.map((page) => [page.url, page]));
  sources.slice(0, 10).forEach((source, index) => {
    lines.push(`[${index + 1}] ${source.title}`);
    lines.push(source.url);
    if (source.publishDate) lines.push(`published: ${source.publishDate}`);
    if (source.imageUrl) lines.push(`image: ${source.imageUrl}`);
    if (source.excerpt) lines.push(source.excerpt.slice(0, 420));
    const page = pageByUrl.get(source.url);
    if (page?.text) lines.push(`source text: ${page.text.slice(0, MAX_PAGE_CHARS)}`);
    lines.push("");
  });
  for (const page of pages) {
    if (sources.some((source) => source.url === page.url)) continue;
    lines.push(`[page] ${page.title}`);
    lines.push(page.url);
    lines.push(page.text.slice(0, MAX_PAGE_CHARS));
    lines.push("");
  }
  return lines.join("\n").trim().slice(0, MAX_NOTES_CHARS);
}

function mergeSources(existing: WebSearchSource[], incoming: WebSearchSource[]): WebSearchSource[] {
  const seen = new Set(existing.map((source) => source.url));
  const merged = [...existing];
  for (const source of incoming) {
    if (seen.has(source.url)) continue;
    seen.add(source.url);
    merged.push(source);
  }
  return merged.slice(0, 10);
}

function searchController(signal: AbortSignal, ms: number): {
  signal: AbortSignal;
  clear: () => void;
  cancel: () => void;
} {
  const controller = new AbortController();
  const abort = () => controller.abort();
  if (signal.aborted) controller.abort();
  signal.addEventListener("abort", abort, { once: true });
  const timer = setTimeout(() => controller.abort(), ms);
  timer.unref?.();
  return {
    signal: controller.signal,
    clear: () => {
      clearTimeout(timer);
      signal.removeEventListener("abort", abort);
    },
    cancel: () => controller.abort(),
  };
}

async function within<T>(promise: Promise<T>, ms: number): Promise<T | null> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(null), ms);
    timer.unref?.();
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      () => {
        clearTimeout(timer);
        resolve(null);
      },
    );
  });
}

function readBoolean(answer: unknown): boolean | null {
  if (typeof answer === "boolean") return answer;
  if (typeof answer === "number") return answer >= 0.5;
  if (typeof answer === "string") {
    const value = answer.toLowerCase();
    if (["true", "yes", "1"].includes(value)) return true;
    if (["false", "no", "0"].includes(value)) return false;
  }
  if (answer && typeof answer === "object" && !Array.isArray(answer)) {
    const record = answer as Record<string, unknown>;
    const score = record.noul ?? record.probability ?? record.confidence;
    if (typeof score === "number") return score >= 0.5;
    if (typeof record.choice === "string") {
      return ["true", "yes"].includes(record.choice.toLowerCase());
    }
  }
  return null;
}

function readChoice(answer: unknown): string | null {
  if (typeof answer === "string") return answer;
  if (answer && typeof answer === "object" && !Array.isArray(answer)) {
    const record = answer as Record<string, unknown>;
    for (const candidate of [record.choice, record.value, record.label]) {
      if (typeof candidate === "string") return candidate;
    }
  }
  return null;
}

function uniqueQueries(values: string[]): string[] {
  const seen = new Set<string>();
  const queries: string[] = [];
  for (const value of values) {
    const query = value.replace(/\s+/g, " ").trim().slice(0, 180);
    if (!query || seen.has(query.toLowerCase())) continue;
    seen.add(query.toLowerCase());
    queries.push(query);
  }
  return queries;
}

function candidateQueries(
  plan: V4Plan,
  sources: WebSearchSource[],
  searched: string[],
): string[] {
  const base = plan.queries[1] ?? plan.queries[0] ?? "";
  const extras = base
    ? [`${base} official`, `${base} explained`, `${base} latest`]
    : [];
  const topTitle = sources[0]?.title ?? "";
  const searchedSet = new Set(searched.map((query) => query.toLowerCase()));
  return uniqueQueries([...extras, topTitle])
    .filter((query) => !searchedSet.has(query.toLowerCase()))
    .slice(0, 6);
}

interface EvidenceDecision {
  needsMore: boolean;
  query: string | null;
}

async function decideEvidence(
  input: ResearchInput,
  evidence: V4Evidence,
  candidates: string[],
): Promise<EvidenceDecision | null> {
  if (candidates.length === 0) return null;
  const criteria: Record<string, string> = {};
  candidates.forEach((query, index) => {
    criteria[`query_${index + 1}`] = query;
  });
  criteria.none = "No further search is needed.";
  const result = await runDecision({
    state: {
      message: input.message.trim().slice(0, 3_000),
      today: new Date().toISOString().slice(0, 10),
      sources: evidence.sources.slice(0, 8).map((source) => ({
        title: source.title,
        url: source.url,
        excerpt: source.excerpt.slice(0, 360),
        published: source.publishDate,
      })),
    },
    questions: {
      evidence_sufficient: {
        type: "noul",
        instructions:
          "Do the supplied sources contain enough reliable information to answer the user's question accurately? Return true only when the key facts are supported.",
      },
      needs_more_search: {
        type: "noul",
        instructions:
          "Would one more targeted search materially improve the accuracy or completeness of this answer? Return false when the current sources already cover the question.",
      },
      next_query: {
        type: "choice",
        instructions:
          "If another search would help, choose the single best follow-up query. Otherwise choose none.",
        criteria,
      },
    },
    signal: input.ctx.signal,
    timeoutMs: EVIDENCE_DECISION_TIMEOUT_MS,
  }).catch(() => null);
  if (!result) return null;
  input.ctx.metrics.decisionCalls += 1;
  const needsMore = readBoolean(result.answers.needs_more_search) === true;
  const sufficient = readBoolean(result.answers.evidence_sufficient);
  if (!needsMore || sufficient === true) return { needsMore: false, query: null };
  const picked = readChoice(result.answers.next_query);
  if (!picked || picked.toLowerCase() === "none") {
    return { needsMore: false, query: null };
  }
  const direct = candidates.find(
    (candidate) => candidate.toLowerCase() === picked.toLowerCase(),
  );
  if (direct) return { needsMore: true, query: direct };
  const index = Number.parseInt(picked.replace("query_", ""), 10);
  return { needsMore: true, query: candidates[index - 1] ?? null };
}

async function fetchTopPages(
  input: ResearchInput,
  evidence: V4Evidence,
  limit: number,
): Promise<void> {
  if (limit <= 0 || evidence.sources.length === 0) return;
  const targets = evidence.sources.slice(0, limit);
  const stamp = Date.now();
  targets.forEach((source, index) => {
    input.ctx.write({
      type: "tool_started",
      id: `fetch_${stamp}_${index}`,
      name: "fetch_url",
      label: source.url,
    });
  });
  const results = await Promise.all(
    targets.map(async (source, index) => {
      const controller = searchController(input.ctx.signal, PAGE_FETCH_TIMEOUT_MS);
      try {
        const page = await fetchPageText(source.url, controller.signal);
        return { source, index, page };
      } catch {
        return { source, index, page: null };
      } finally {
        controller.clear();
      }
    }),
  );
  for (const result of results) {
    if (result.page) {
      evidence.pages.push({
        url: result.page.url,
        title: result.page.title || result.source.title,
        text: result.page.text,
      });
      input.ctx.write({
        type: "tool_result",
        id: `fetch_${stamp}_${result.index}`,
        status: "done",
        summary: `Read ${result.page.title || result.source.title} (${result.page.text.length.toLocaleString()} chars)`,
      });
    } else if (!input.ctx.signal.aborted) {
      input.ctx.write({
        type: "tool_result",
        id: `fetch_${stamp}_${result.index}`,
        status: "error",
        summary: "Could not read that page in time.",
      });
    }
  }
}

export function emptyEvidence(): V4Evidence {
  return {
    sources: [],
    pages: [],
    notes: "",
    queries: [],
    attempted: false,
    sufficient: false,
    usedImages: false,
  };
}

export interface ResearchInput {
  message: string;
  plan: V4Plan;
  route: AgentRoute;
  ctx: PipelineContext;
}

export async function runResearch(input: ResearchInput): Promise<V4Evidence> {
  const evidence = emptyEvidence();
  const objective = input.message.trim().slice(0, 500);
  const queries = input.plan.queries.map(cleanQuery).filter(Boolean);
  evidence.attempted = true;

  if (input.route === "images") {
    evidence.usedImages = true;
    if (!isWebSearchConfigured()) {
      input.ctx.metrics.fallbackReasons.push("search-not-configured");
      return evidence;
    }
    const id = `search_${Date.now()}`;
    const label = queries.join(" · ") || objective;
    input.ctx.write({
      type: "search_started",
      id,
      query: label.slice(0, 200),
      kind: "images",
      objective,
    });
    const controller = searchController(input.ctx.signal, v4SearchTimeoutMs());
    try {
      const sources = await within(
        searchImages({ objective, queries: queries.length > 0 ? queries : [objective] }, controller.signal),
        v4SearchWaitMs(),
      );
      if (sources) {
        evidence.sources = mergeSources(evidence.sources, sources);
        evidence.queries = queries;
        evidence.sufficient = sources.length > 0;
        input.ctx.write({
          type: "search_results",
          id,
          query: label.slice(0, 200),
          kind: "images",
          sources,
        });
      } else {
        input.ctx.metrics.fallbackReasons.push("search-wait-timeout");
        input.ctx.write({
          type: "search_error",
          id,
          query: label.slice(0, 200),
          kind: "images",
          message: "Image search is taking too long. Answering with what is available.",
        });
        controller.cancel();
      }
    } catch {
      if (!input.ctx.signal.aborted) {
        input.ctx.write({
          type: "search_error",
          id,
          query: label.slice(0, 200),
          kind: "images",
          message: "Image search failed.",
        });
      }
    } finally {
      controller.clear();
    }
    evidence.notes = sourceNotes(evidence.sources, evidence.pages);
    return evidence;
  }

  if (input.plan.explicitUrl) {
    const url = input.plan.explicitUrl.replace(/[),.;!?]+$/, "");
    const id = `fetch_${Date.now()}`;
    input.ctx.write({ type: "tool_started", id, name: "fetch_url", label: url });
    try {
      const page = await fetchPageText(url, input.ctx.signal);
      evidence.pages.push({
        url: page.url,
        title: page.title || page.url,
        text: page.text,
      });
      evidence.sources = [
        { title: page.title || page.url, url: page.url, publishDate: null, excerpt: "" },
      ];
      evidence.sufficient = page.text.trim().length > 200;
      input.ctx.write({
        type: "tool_result",
        id,
        status: "done",
        summary: `Read ${page.title || page.url} (${page.text.length.toLocaleString()} chars)`,
      });
    } catch {
      if (!input.ctx.signal.aborted) {
        input.ctx.write({
          type: "tool_result",
          id,
          status: "error",
          summary: "Could not open that page.",
        });
      }
    }
    evidence.notes = sourceNotes(evidence.sources, evidence.pages);
    return evidence;
  }

  if (!isWebSearchConfigured()) {
    input.ctx.metrics.fallbackReasons.push("search-not-configured");
    return evidence;
  }

  const searchQueries = queries.length > 0 ? queries : [objective];
  const id = `search_${Date.now()}`;
  const label = searchQueries.join(" · ").slice(0, 200);
  input.ctx.write({
    type: "search_started",
    id,
    query: label,
    kind: "web",
    objective,
  });

  const controller = searchController(input.ctx.signal, v4SearchTimeoutMs());
  try {
    const sources = await within(
      searchWeb({ objective, queries: searchQueries }, controller.signal),
      v4SearchWaitMs(),
    );
    if (sources) {
      evidence.sources = mergeSources(evidence.sources, sources);
      evidence.queries = searchQueries;
      evidence.sufficient = sources.length > 0;
      input.ctx.write({
        type: "search_results",
        id,
        query: label,
        kind: "web",
        sources,
      });
    } else {
      input.ctx.metrics.fallbackReasons.push("search-wait-timeout");
      input.ctx.write({
        type: "search_error",
        id,
        query: label,
        kind: "web",
        message: "Search is taking too long. Answering with the information available.",
      });
      controller.cancel();
    }
  } catch {
    if (!input.ctx.signal.aborted) {
      input.ctx.write({
        type: "search_error",
        id,
        query: label,
        kind: "web",
        message: "Search failed.",
      });
    }
  } finally {
    controller.clear();
  }

  if (
    evidence.sources.length > 0 &&
    (input.plan.complexity !== "low" ||
      (input.plan.skill.research && evidence.sources.length < 3))
  ) {
    const candidates = candidateQueries(input.plan, evidence.sources, evidence.queries);
    const decision = await decideEvidence(input, evidence, candidates);
    if (decision?.needsMore && decision.query && !input.ctx.signal.aborted) {
      const followUp = uniqueQueries([decision.query]).find(
        (query) => !evidence.queries.includes(query),
      );
      if (followUp) {
        const followId = `search_${Date.now()}_follow`;
        input.ctx.write({
          type: "search_started",
          id: followId,
          query: followUp,
          kind: "web",
          objective,
        });
        const followController = searchController(input.ctx.signal, v4SearchTimeoutMs());
        try {
          const sources = await within(
            searchWeb({ objective, queries: [followUp] }, followController.signal),
            FOLLOW_UP_WAIT_MS,
          );
          if (sources && sources.length > 0) {
            evidence.sources = mergeSources(evidence.sources, sources);
            evidence.queries.push(followUp);
            evidence.sufficient = true;
            input.ctx.write({
              type: "search_results",
              id: followId,
              query: followUp,
              kind: "web",
              sources,
            });
          } else {
            input.ctx.write({
              type: "search_error",
              id: followId,
              query: followUp,
              kind: "web",
              message: "No extra sources found.",
            });
          }
        } catch {
          if (!input.ctx.signal.aborted) {
            input.ctx.write({
              type: "search_error",
              id: followId,
              query: followUp,
              kind: "web",
              message: "Follow-up search failed.",
            });
          }
        } finally {
          followController.clear();
        }
      }
    }
  }

  if (evidence.sources.length > 0) {
    const pageLimit =
      input.plan.complexity === "high" ? 3 : input.plan.complexity === "medium" ? 2 : 1;
    await fetchTopPages(input, evidence, Math.min(v4PageFetchLimit(), pageLimit));
  }

  evidence.notes = sourceNotes(evidence.sources, evidence.pages);
  return evidence;
}
