import type { WebSearchSource } from "@shared/search";
import { isIntegrityAttack } from "./rocko/shared/guards";

const DEFAULT_BASE_URL = "https://api.parallel.ai";
const DEFAULT_MODE = "fast";
const DEFAULT_MAX_RESULTS = 5;
const HARD_MAX_RESULTS = 10;
const DEFAULT_IMAGE_MAX_RESULTS = 4;
const MAX_CHARS_TOTAL = 12_000;
const SEARCH_TIMEOUT_MS = 15_000;
const SEARCH_MODES = new Set(["turbo", "fast", "basic", "advanced"]);
const IMAGE_SEARCH_MODES = new Set(["fast", "advanced"]);

export class WebSearchError extends Error {
  readonly status: number;

  constructor(message: string, status = 0) {
    super(message);
    this.name = "WebSearchError";
    this.status = status;
  }
}

function env(name: string): string {
  return (process.env[name] ?? "").trim();
}

function baseUrl(): string {
  return (env("PARALLEL_SEARCH_BASE_URL") || DEFAULT_BASE_URL).replace(/\/+$/, "");
}

function searchMode(): string {
  const value = env("PARALLEL_SEARCH_MODE").toLowerCase();
  return SEARCH_MODES.has(value) ? value : DEFAULT_MODE;
}

function imageSearchMode(): string {
  const value = env("PARALLEL_IMAGE_SEARCH_MODE").toLowerCase();
  return IMAGE_SEARCH_MODES.has(value) ? value : DEFAULT_MODE;
}

function clientModel(): string {
  return (
    env("ROCKO_DECISION_MODEL") ||
    env("ROCKO_MODEL") ||
    env("LIQUID_WRITER_MODEL") ||
    "rocko"
  ).slice(0, 120);
}

function locationCode(value?: string | null): string | null {
  const code = (value ?? "").trim().toLowerCase();
  return /^[a-z]{2}$/.test(code) ? code : null;
}

function defaultMaxResults(): number {
  const parsed = Number.parseInt(env("PARALLEL_SEARCH_MAX_RESULTS"), 10);
  if (!Number.isFinite(parsed) || parsed <= 0) return DEFAULT_MAX_RESULTS;
  return Math.min(parsed, HARD_MAX_RESULTS);
}

function resolveMaxResults(requested?: number): number {
  const value = Number.isFinite(requested)
    ? Math.floor(requested as number)
    : defaultMaxResults();
  return Math.min(Math.max(value, 1), HARD_MAX_RESULTS);
}


export function isWebSearchConfigured(): boolean {
  return env("PARALLEL_API_KEY").length > 0;
}

function sourceUrl(value: string): string | null {
  const raw = value.trim();
  if (!raw) return null;
  const normalized = /^[a-z][a-z0-9+.-]*:/i.test(raw) ? raw : `https://${raw}`;
  try {
    const url = new URL(normalized);
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;
    return url.toString();
  } catch {
    return null;
  }
}

function hostFor(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}

function normalizeSource(value: unknown): WebSearchSource | null {
  if (!value || typeof value !== "object") return null;
  const record = value as Record<string, unknown>;
  if (typeof record.url !== "string") return null;
  const url = sourceUrl(record.url);
  if (!url) return null;

  let title = typeof record.title === "string" ? record.title.trim() : "";
  if (!title) title = hostFor(url);

  const excerpts = Array.isArray(record.excerpts)
    ? record.excerpts.filter((excerpt): excerpt is string => typeof excerpt === "string")
    : [];
  const publishDate =
    typeof record.publish_date === "string" ? record.publish_date : null;

  const excerpt = excerpts.join("\n\n").trim();
  return {
    title: isIntegrityAttack(title) ? hostFor(url) : title.slice(0, 200),
    url,
    publishDate,
    excerpt: isIntegrityAttack(excerpt)
      ? "[Excerpt removed by the Integrity Protocol.]"
      : excerpt.slice(0, 700),
  };
}

function normalizeImageSource(value: unknown): WebSearchSource | null {
  if (!value || typeof value !== "object") return null;
  const record = value as Record<string, unknown>;
  if (typeof record.image_url !== "string") return null;

  const imageUrl = sourceUrl(record.image_url);
  if (!imageUrl) return null;
  const pageUrl =
    typeof record.source_page_url === "string"
      ? sourceUrl(record.source_page_url)
      : null;

  let title = typeof record.title === "string" ? record.title.trim() : "";
  if (!title) title = hostFor(pageUrl ?? imageUrl);

  return {
    title: isIntegrityAttack(title) ? hostFor(pageUrl ?? imageUrl) : title.slice(0, 200),
    url: pageUrl ?? imageUrl,
    publishDate: null,
    excerpt: "",
    imageUrl,
    width: typeof record.width === "number" ? record.width : null,
    height: typeof record.height === "number" ? record.height : null,
  };
}

async function readFailure(response: Response): Promise<string> {
  const raw = await response.text().catch(() => "");
  if (raw) {
    try {
      const parsed = JSON.parse(raw) as {
        error?: { message?: unknown } | string;
        message?: unknown;
      };
      const nested =
        typeof parsed.error === "object" && parsed.error ? parsed.error.message : parsed.error;
      const message =
        typeof nested === "string"
          ? nested
          : typeof parsed.message === "string"
            ? parsed.message
            : "";
      if (message) return message.slice(0, 300);
    } catch {
      // The upstream body is not JSON.
    }
  }
  return `Parallel search returned ${response.status}.`;
}

async function postParallel(
  path: string,
  body: Record<string, unknown>,
  signal?: AbortSignal,
): Promise<unknown> {
  const apiKey = env("PARALLEL_API_KEY");
  if (!apiKey) throw new WebSearchError("PARALLEL_API_KEY is not configured.", 503);

  const controller = new AbortController();
  let timedOut = false;
  const abort = () => controller.abort();
  if (signal?.aborted) controller.abort();
  signal?.addEventListener("abort", abort, { once: true });
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, SEARCH_TIMEOUT_MS);
  timer.unref?.();

  try {
    const response = await fetch(`${baseUrl()}${path}`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
        "x-api-key": apiKey,
        "Accept-Encoding": "identity",
      },
      body: JSON.stringify(body),
      signal: controller.signal,
    });

    if (!response.ok) {
      throw new WebSearchError(await readFailure(response), response.status);
    }

    return await response.json().catch(() => null);
  } catch (error) {
    if (timedOut) throw new WebSearchError("Search timed out.", 504);
    throw error;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", abort);
  }
}

function searchInput(input: { objective: string; queries: string[] }): {
  objective: string;
  queries: string[];
} {
  const queries = input.queries
    .map((query) => query.trim().slice(0, 200))
    .filter(Boolean)
    .slice(0, 5);
  if (queries.length === 0) throw new WebSearchError("A search query is required.", 400);
  return {
    objective: input.objective.trim().slice(0, 5000) || queries.join(", "),
    queries,
  };
}

export async function searchWeb(
  input: {
    objective: string;
    queries: string[];
    location?: string | null;
    maxResults?: number;
  },
  signal?: AbortSignal,
): Promise<WebSearchSource[]> {
  const { objective, queries } = searchInput(input);
  const location = locationCode(input.location);
  const limit = resolveMaxResults(input.maxResults);
  const payload = (await postParallel(
    "/v1/search",
    {
      objective,
      search_queries: queries,
      mode: searchMode(),
      client_model: clientModel(),
      max_chars_total: MAX_CHARS_TOTAL,
      advanced_settings: {
        max_results: limit,
        ...(location ? { location } : {}),
      },
    },
    signal,
  )) as { results?: unknown } | null;

  const rawResults = Array.isArray(payload?.results) ? payload.results : [];
  const seen = new Set<string>();
  const sources: WebSearchSource[] = [];
  for (const rawResult of rawResults) {
    const source = normalizeSource(rawResult);
    if (!source || seen.has(source.url)) continue;
    seen.add(source.url);
    sources.push(source);
    if (sources.length >= limit) break;
  }
  return sources;
}

export async function searchImages(
  input: {
    objective: string;
    queries: string[];
    location?: string | null;
    mode?: "fast" | "advanced";
    maxResults?: number;
  },
  signal?: AbortSignal,
): Promise<WebSearchSource[]> {
  const { objective, queries } = searchInput(input);
  const location = locationCode(input.location);
  const limit = resolveMaxResults(input.maxResults);
  const payload = (await postParallel(
    "/v1/images/search",
    {
      objective,
      search_queries: queries,
      mode: input.mode ?? imageSearchMode(),
      client_model: clientModel(),
      advanced_settings: {
        max_results: limit,
        ...(location ? { location } : {}),
      },
    },
    signal,
  )) as { results?: unknown } | null;

  const rawResults = Array.isArray(payload?.results) ? payload.results : [];
  const seen = new Set<string>();
  const sources: WebSearchSource[] = [];
  for (const rawResult of rawResults) {
    const source = normalizeImageSource(rawResult);
    if (!source || !source.imageUrl || seen.has(source.imageUrl)) continue;
    seen.add(source.imageUrl);
    sources.push(source);
    if (sources.length >= limit) break;
  }
  return sources;
}
