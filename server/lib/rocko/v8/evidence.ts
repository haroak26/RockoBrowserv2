import type { WebSearchSource } from "@shared/search";
import type { ChatAttachment, PipelineContext } from "../shared/types";
import { fetchPageText } from "../../agent-tools";
import { isWebSearchConfigured, searchWeb } from "../../web-search";
import {
  v8MaxNotesChars,
  v8PageFetchLimit,
  v8PageFetchWaitMs,
  v8SearchTimeoutMs,
} from "./config";
import { within } from "./model";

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

export interface TurnEvidence {
  sources: WebSearchSource[];
  pages: { url: string; title: string; text: string }[];
  /** Numbered notes the writer cites with [n]. Empty when nothing was found. */
  notes: string;
  usedSearch: boolean;
  query: string;
}

export function attachmentEvidence(attachments: ChatAttachment[]): WebSearchSource[] {
  return attachments.map((attachment) => ({
    title: attachment.name,
    url: attachment.url,
    publishDate: null,
    excerpt:
      attachment.kind === "image"
        ? attachment.notes ?? ""
        : attachment.text ?? "",
  }));
}

function sourceNotes(
  sources: WebSearchSource[],
  pages: { url: string; title: string; text: string }[],
  maxChars: number,
): string {
  const pageByUrl = new Map(pages.map((page) => [page.url, page]));
  const lines: string[] = [];
  sources.forEach((source, index) => {
    lines.push(`[${index + 1}] ${source.title}`);
    if (source.publishDate) lines.push(`published: ${source.publishDate}`);
    if (source.excerpt) lines.push(source.excerpt.slice(0, 480));
    const page = pageByUrl.get(source.url);
    if (page?.text) lines.push(page.text.slice(0, 1_100));
    lines.push("");
  });
  return lines.join("\n").trim().slice(0, maxChars);
}

export async function gatherEvidence(input: {
  objective: string;
  queries: string[];
  explicitUrl: string | null;
  attachments: ChatAttachment[];
  ctx: PipelineContext;
  prefetchedWeb?: Promise<WebSearchSource[] | null>;
}): Promise<TurnEvidence> {
  const evidence: TurnEvidence = {
    sources: [],
    pages: [],
    notes: "",
    usedSearch: false,
    query: input.queries[0] ?? "",
  };
  if (!isWebSearchConfigured()) return evidence;
  const attachments = attachmentEvidence(input.attachments);

  const controller = new AbortController();
  const abort = () => controller.abort();
  input.ctx.signal.addEventListener("abort", abort, { once: true });
  const timer = setTimeout(() => controller.abort(), v8SearchTimeoutMs());
  timer.unref?.();

  try {
    const queryLabel = input.queries.join(" · ").slice(0, 180);
    input.ctx.write({
      type: "search_started",
      id: "search_web",
      query: queryLabel,
      kind: "web",
    });
    // Consume the speculative search started during routing; only fall
    // back to a live search when it produced nothing.
    let web: WebSearchSource[] | null = null;
    if (input.prefetchedWeb) {
      web = await within(input.prefetchedWeb, v8SearchTimeoutMs());
    }
    if (!web) {
      web = await within(
        searchWeb(
          {
            objective: input.objective.slice(0, 800),
            queries: input.queries,
            location: input.ctx.country,
          },
          controller.signal,
        ),
        v8SearchTimeoutMs(),
      );
    }

    const results = rankSources(web ?? [], 6);
    evidence.usedSearch = results.length > 0;
    input.ctx.write({
      type: "search_results",
      id: "search_web",
      query: queryLabel,
      kind: "web",
      sources: results,
    });

    const limit = v8PageFetchLimit();
    const candidates = [
      ...(input.explicitUrl ? [input.explicitUrl] : []),
      ...results.map((source) => source.url),
    ].slice(0, limit);
    const pages = await Promise.all(
      candidates.map(async (url) => {
        try {
          return await within(fetchPageText(url, controller.signal), v8PageFetchWaitMs());
        } catch {
          return null;
        }
      }),
    );
    evidence.pages = pages.filter(
      (page): page is { url: string; title: string; text: string } => Boolean(page),
    );

    evidence.sources = rankSources([...results, ...attachments], 8);
    if (evidence.sources.length === 0) evidence.sources = attachments;
    evidence.notes = sourceNotes(evidence.sources, evidence.pages, v8MaxNotesChars());
    input.ctx.metrics.sourceCount = evidence.sources.length;
    return evidence;
  } catch {
    if (attachments.length > 0) {
      evidence.sources = attachments;
      evidence.notes = sourceNotes(attachments, [], v8MaxNotesChars());
    }
    return evidence;
  } finally {
    clearTimeout(timer);
    input.ctx.signal.removeEventListener("abort", abort);
  }
}
