import type { WebSearchSource } from "@shared/search";
import type { PipelineContext } from "../shared/types";
import { fetchPageText } from "../../agent-tools";
import { isWebSearchConfigured, searchWeb } from "../../web-search";
import {
  v85MaxNotesChars,
  v85PageFetchLimit,
  v85PageFetchWaitMs,
  v85SearchTimeoutMs,
} from "./config";
import { within, type ToolCallRecord } from "./model";

const MAX_SEARCHES_PER_TURN = 2;
const MAX_PAGE_READS_PER_TURN = 3;
const MAX_SOURCES = 8;
const PAGE_TEXT_CHARS = 2_200;

export interface ToolRegistry {
  sources: WebSearchSource[];
  pages: { url: string; title: string; text: string }[];
  searchCalls: number;
  pageReads: number;
  usedSearch: boolean;
}

export function createToolRegistry(): ToolRegistry {
  return { sources: [], pages: [], searchCalls: 0, pageReads: 0, usedSearch: false };
}

export function toolDefinitions(): unknown[] {
  return [
    {
      type: "function",
      function: {
        name: "web_search",
        description:
          "Search the public web for current or externally verifiable facts. Returns ranked sources as numbered notes; cite them as [1], [2].",
        parameters: {
          type: "object",
          properties: {
            query: {
              type: "string",
              description: "A focused search query of a few words.",
            },
          },
          required: ["query"],
        },
      },
    },
    {
      type: "function",
      function: {
        name: "read_page",
        description:
          "Read the full text of one specific public web page. Use it when a search result or the user's link needs to be opened.",
        parameters: {
          type: "object",
          properties: {
            url: {
              type: "string",
              description: "The full http or https URL of the page.",
            },
          },
          required: ["url"],
        },
      },
    },
  ];
}

function normalizedUrl(value: string): string {
  try {
    const url = new URL(value);
    url.hash = "";
    url.search = "";
    return `${url.hostname.replace(/^www\./, "")}${url.pathname.replace(/\/+$/, "")}`.toLowerCase();
  } catch {
    return value.toLowerCase().replace(/[?#].*$/, "").replace(/\/+$/, "");
  }
}

function hostScore(value: string): number {
  try {
    const host = new URL(value).hostname.toLowerCase();
    if (host.endsWith(".gov") || host.endsWith(".edu")) return 5;
    if (
      /(?:who|un|worldbank|imf|oecd|europa|gov\.uk|nih|cdc|mayo|nature|science|reuters|apnews|bbc|ft|economist)\./.test(
        host,
      )
    ) {
      return 4;
    }
    if (host.endsWith(".org")) return 3;
    return 1;
  } catch {
    return 1;
  }
}

function freshnessScore(source: WebSearchSource): number {
  if (!source.publishDate) return 0;
  const parsed = Date.parse(source.publishDate);
  if (!Number.isFinite(parsed)) return 0;
  const days = Math.max(0, (Date.now() - parsed) / 86_400_000);
  if (days <= 7) return 5;
  if (days <= 30) return 4;
  if (days <= 180) return 3;
  if (days <= 365) return 1;
  return 0;
}

function rankSources(sources: WebSearchSource[], limit: number): WebSearchSource[] {
  const seen = new Set<string>();
  const unique: WebSearchSource[] = [];
  for (const source of sources) {
    const key = normalizedUrl(source.url);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    unique.push(source);
  }
  return unique
    .sort(
      (left, right) =>
        hostScore(right.url) +
        freshnessScore(right) +
        Math.min(3, (right.excerpt?.length ?? 0) / 200) -
        (hostScore(left.url) + freshnessScore(left) + Math.min(3, (left.excerpt?.length ?? 0) / 200)),
    )
    .slice(0, limit);
}

function mergeSources(registry: ToolRegistry, incoming: WebSearchSource[]): void {
  const seen = new Set(registry.sources.map((source) => normalizedUrl(source.url)));
  for (const source of incoming) {
    const key = normalizedUrl(source.url);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    registry.sources.push(source);
  }
  registry.sources = rankSources(registry.sources, MAX_SOURCES);
}

function sourceNotes(registry: ToolRegistry, maxChars: number): string {
  const pageByUrl = new Map(registry.pages.map((page) => [page.url, page]));
  const lines: string[] = [];
  registry.sources.forEach((source, index) => {
    lines.push(`[${index + 1}] ${source.title}`);
    if (source.publishDate) lines.push(`published: ${source.publishDate}`);
    if (source.excerpt) lines.push(source.excerpt.slice(0, 480));
    const page = pageByUrl.get(source.url);
    if (page?.text) lines.push(page.text.slice(0, 1_100));
    lines.push("");
  });
  return lines.join("\n").trim().slice(0, maxChars);
}

function readArguments(call: ToolCallRecord): Record<string, unknown> {
  if (!call.arguments) return {};
  try {
    const parsed = JSON.parse(call.arguments) as unknown;
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

function textArg(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

async function readPages(
  urls: string[],
  registry: ToolRegistry,
  ctx: PipelineContext,
): Promise<void> {
  const known = new Set(registry.pages.map((page) => page.url));
  const candidates = urls.filter((url) => !known.has(url)).slice(0, v85PageFetchLimit());
  if (candidates.length === 0) return;
  const pages = await Promise.all(
    candidates.map(async (url) => {
      try {
        return await within(fetchPageText(url, ctx.signal), v85PageFetchWaitMs());
      } catch {
        return null;
      }
    }),
  );
  for (const page of pages) {
    if (page && !known.has(page.url)) {
      known.add(page.url);
      registry.pages.push(page);
    }
  }
}

async function runWebSearch(input: {
  call: ToolCallRecord;
  args: Record<string, unknown>;
  objective: string;
  fallbackQueries: string[];
  prefetchedWeb?: Promise<WebSearchSource[] | null> | null;
  registry: ToolRegistry;
  ctx: PipelineContext;
}): Promise<string> {
  const { registry, ctx } = input;
  const query = textArg(input.args.query).slice(0, 180);
  const queries = query
    ? [query, ...input.fallbackQueries.filter((entry) => entry !== query)].slice(0, 3)
    : input.fallbackQueries;
  const queryLabel = queries.join(" · ").slice(0, 180);

  ctx.write({
    type: "search_started",
    id: input.call.id ?? "search_web",
    query: queryLabel,
    kind: "web",
  });
  ctx.write({
    type: "activity",
    id: `tool_${input.call.id ?? registry.searchCalls}`,
    kind: "research",
    label: "Searching the web",
    status: "running",
    detail: queryLabel,
  });

  const controller = new AbortController();
  const abort = () => controller.abort();
  ctx.signal.addEventListener("abort", abort, { once: true });
  const timer = setTimeout(() => controller.abort(), v85SearchTimeoutMs());
  timer.unref?.();

  try {
    // The speculative search started before the writer did. Only fall
    // back to a live search when it produced nothing.
    let web: WebSearchSource[] | null = null;
    if (input.prefetchedWeb) {
      web = await within(input.prefetchedWeb, v85SearchTimeoutMs());
    }
    if (!web) {
      web = await within(
        searchWeb(
          {
            objective: input.objective.slice(0, 800),
            queries,
            location: ctx.country,
          },
          controller.signal,
        ),
        v85SearchTimeoutMs(),
      );
    }

    const results = rankSources(web ?? [], 6);
    registry.usedSearch = results.length > 0;
    mergeSources(registry, results);
    await readPages(results.map((source) => source.url), registry, ctx);
    ctx.metrics.sourceCount = registry.sources.length;

    ctx.write({
      type: "search_results",
      id: input.call.id ?? "search_web",
      query: queryLabel,
      kind: "web",
      sources: registry.sources,
    });
    ctx.write({
      type: "activity",
      id: `tool_${input.call.id ?? registry.searchCalls}`,
      kind: "research",
      label: "Searched the web",
      status: registry.sources.length > 0 ? "done" : "error",
      detail:
        registry.sources.length > 0
          ? `${registry.sources.length} source${registry.sources.length === 1 ? "" : "s"}`
          : "No usable results",
    });

    const notes = sourceNotes(registry, v85MaxNotesChars());
    if (!notes) return "The search returned no usable results. Answer from what you already know.";
    return notes;
  } finally {
    clearTimeout(timer);
    ctx.signal.removeEventListener("abort", abort);
  }
}

async function runReadPage(input: {
  call: ToolCallRecord;
  args: Record<string, unknown>;
  registry: ToolRegistry;
  ctx: PipelineContext;
}): Promise<string> {
  const { registry, ctx } = input;
  const url = textArg(input.args.url);
  if (!/^https?:\/\//i.test(url)) {
    return "That is not a public http or https URL. Only public pages can be read.";
  }

  const label = (() => {
    try {
      return `Reading ${new URL(url).hostname.replace(/^www\./, "")}`;
    } catch {
      return "Reading the page";
    }
  })();
  ctx.write({
    type: "tool_started",
    id: input.call.id ?? "read_page",
    name: "read_page",
    label,
  });
  ctx.write({
    type: "activity",
    id: `tool_${input.call.id ?? registry.pageReads}`,
    kind: "research",
    label,
    status: "running",
  });

  try {
    const page = await within(fetchPageText(url, ctx.signal), v85PageFetchWaitMs() * 2);
    if (!page) {
      ctx.write({
        type: "tool_result",
        id: input.call.id ?? "read_page",
        status: "error",
        summary: "The page could not be read in time.",
      });
      ctx.write({
        type: "activity",
        id: `tool_${input.call.id ?? registry.pageReads}`,
        kind: "research",
        label,
        status: "error",
        detail: "Timed out",
      });
      return "The page could not be read in time. Answer from the sources you have.";
    }
    registry.pages.push(page);
    mergeSources(registry, [
      {
        title: page.title || page.url,
        url: page.url,
        publishDate: null,
        excerpt: "",
      },
    ]);
    ctx.metrics.sourceCount = registry.sources.length;
    ctx.write({
      type: "search_results",
      id: input.call.id ?? "read_page",
      query: page.title || page.url,
      kind: "web",
      sources: registry.sources,
    });
    ctx.write({
      type: "tool_result",
      id: input.call.id ?? "read_page",
      status: "done",
      summary: page.title || page.url,
    });
    ctx.write({
      type: "activity",
      id: `tool_${input.call.id ?? registry.pageReads}`,
      kind: "research",
      label,
      status: "done",
      detail: page.title || page.url,
    });
    return `Page: ${page.title || page.url}\n${page.text.slice(0, PAGE_TEXT_CHARS)}`;
  } catch (error) {
    const summary = error instanceof Error ? error.message : "The page could not be read.";
    ctx.write({
      type: "tool_result",
      id: input.call.id ?? "read_page",
      status: "error",
      summary,
    });
    ctx.write({
      type: "activity",
      id: `tool_${input.call.id ?? registry.pageReads}`,
      kind: "research",
      label,
      status: "error",
      detail: summary,
    });
    return `${summary} Answer from the sources you have.`;
  }
}

/**
 * Runs one tool call and returns the tool-result text. Budgets are hard:
 * a turn gets at most two searches and three page reads, so the loop stays
 * fast no matter how eager the writer is.
 */
export async function executeToolCall(input: {
  call: ToolCallRecord;
  objective: string;
  fallbackQueries: string[];
  prefetchedWeb?: Promise<WebSearchSource[] | null> | null;
  registry: ToolRegistry;
  ctx: PipelineContext;
}): Promise<string> {
  const name = input.call.name ?? "";
  const args = readArguments(input.call);
  if (name === "web_search") {
    if (input.registry.searchCalls >= MAX_SEARCHES_PER_TURN) {
      return "The search budget for this turn is used up. Answer from the numbered notes you already have.";
    }
    input.registry.searchCalls += 1;
    input.ctx.metrics.toolCalls += 1;
    if (!isWebSearchConfigured()) {
      return "Web search is not configured on this server. Answer from what you already know.";
    }
    return runWebSearch({ ...input, args });
  }
  if (name === "read_page") {
    if (input.registry.pageReads >= MAX_PAGE_READS_PER_TURN) {
      return "The page-reading budget for this turn is used up. Answer from the numbered notes you already have.";
    }
    input.registry.pageReads += 1;
    input.ctx.metrics.toolCalls += 1;
    return runReadPage({ ...input, args });
  }
  return `Unknown tool "${name}". Use web_search or read_page.`;
}

/**
 * Deterministic evidence pass for the non-tool writer (the Liquid fallback
 * provider): searches once, reads pages and returns the numbered notes for
 * the system prompt. The registry still fills, so the client source strip
 * and the citation checks behave exactly like the tool path.
 */
export async function preGatherEvidence(input: {
  objective: string;
  queries: string[];
  prefetchedWeb?: Promise<WebSearchSource[] | null> | null;
  registry: ToolRegistry;
  ctx: PipelineContext;
}): Promise<string> {
  if (!isWebSearchConfigured()) return "";
  return runWebSearch({
    call: { index: 0, id: "search_web" },
    args: {},
    objective: input.objective,
    fallbackQueries: input.queries,
    prefetchedWeb: input.prefetchedWeb ?? null,
    registry: input.registry,
    ctx: input.ctx,
  });
}
