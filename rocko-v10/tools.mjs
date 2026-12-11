import { randomUUID } from "node:crypto";

const DEFAULT_SEARCH_RESULTS = 5;
const DEFAULT_OBS_CHARS = 3000;
const USER_AGENT = "rocko-v10/10.0";

function env(name) {
  return (process.env[name] ?? "").trim();
}

function numberEnv(name, fallback) {
  const parsed = Number.parseInt(env(name), 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

function stripHtml(html) {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/\s+/g, " ")
    .trim();
}

function decodeEntities(value) {
  return value
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&nbsp;/g, " ");
}

function source(url, title, excerpt) {
  return {
    title: (title || url || "").trim(),
    url: String(url || "").trim(),
    excerpt: String(excerpt || "").replace(/\s+/g, " ").trim().slice(0, 320),
  };
}

async function parallelSearch(query, objective) {
  const key = env("PARALLEL_API_KEY");
  if (!key) return [];
  const response = await fetch("https://api.parallel.ai/v1/search", {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-api-key": key },
    body: JSON.stringify({
      objective: objective || `Find information needed to answer: ${query}`,
      search_queries: [query],
      mode: "fast",
      max_chars_total: 6000,
      advanced_settings: { max_results: numberEnv("ROCKO_V10_SEARCH_RESULTS", DEFAULT_SEARCH_RESULTS) },
    }),
    signal: AbortSignal.timeout(15_000),
  });
  if (!response.ok) throw new Error(`parallel ${response.status}`);
  const data = await response.json();
  return (Array.isArray(data?.results) ? data.results : [])
    .map((item) =>
      source(
        item?.url,
        item?.title,
        Array.isArray(item?.excerpts) ? item.excerpts.join(" ") : item?.excerpt,
      ),
    )
    .filter((item) => item.url);
}

async function braveSearch(query) {
  const key = env("ROCKO_BRAVE_API_KEY") || env("BRAVE_API_KEY");
  if (!key) return [];
  const url = `https://api.search.brave.com/res/v1/web/search?q=${encodeURIComponent(query)}`;
  const response = await fetch(url, {
    headers: { Accept: "application/json", "X-Subscription-Token": key },
    signal: AbortSignal.timeout(12_000),
  });
  if (!response.ok) throw new Error(`brave ${response.status}`);
  const data = await response.json();
  return (Array.isArray(data?.web?.results) ? data.web.results : [])
    .map((item) => source(item?.url, item?.title, item?.description))
    .filter((item) => item.url);
}

async function tavilySearch(query) {
  const key = env("ROCKO_TAVILY_API_KEY") || env("TAVILY_API_KEY");
  if (!key) return [];
  const response = await fetch("https://api.tavily.com/search", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      query,
      max_results: numberEnv("ROCKO_V10_SEARCH_RESULTS", DEFAULT_SEARCH_RESULTS),
      api_key: key,
    }),
    signal: AbortSignal.timeout(15_000),
  });
  if (!response.ok) throw new Error(`tavily ${response.status}`);
  const data = await response.json();
  return (Array.isArray(data?.results) ? data.results : [])
    .map((item) => source(item?.url, item?.title, item?.content))
    .filter((item) => item.url);
}

function parseDdg(html) {
  const results = [];
  const linkPattern =
    /<a[^>]+class="[^"]*result__a[^"]*"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi;
  const snippetPattern =
    /<a[^>]+class="[^"]*result__snippet[^"]*"[^>]*>([\s\S]*?)<\/a>|<td[^>]+class="[^"]*result-snippet[^"]*"[^>]*>([\s\S]*?)<\/td>/gi;
  const snippets = [];
  let match;
  while ((match = snippetPattern.exec(html))) {
    snippets.push(stripHtml(match[1] || match[2] || ""));
  }
  let index = 0;
  while ((match = linkPattern.exec(html))) {
    const raw = decodeEntities(match[1]);
    let url = raw;
    try {
      const parsed = new URL(raw, "https://duckduckgo.com");
      url = parsed.searchParams.get("uddg") || raw;
    } catch {
      // Keep the raw href.
    }
    results.push(source(url, stripHtml(match[2]), snippets[index] || ""));
    index += 1;
  }
  return results;
}

async function ddgSearch(query, lite) {
  const endpoint = lite
    ? "https://lite.duckduckgo.com/lite/"
    : "https://html.duckduckgo.com/html/";
  const response = await fetch(endpoint, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      "User-Agent": `Mozilla/5.0 (compatible; ${USER_AGENT})`,
    },
    body: new URLSearchParams({ q: query }).toString(),
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) throw new Error(`duckduckgo ${response.status}`);
  const html = await response.text();
  if (html.toLowerCase().includes("anomaly")) {
    throw new Error("duckduckgo anomaly page");
  }
  return parseDdg(html);
}

async function webSearch(query, objective) {
  const providers = [
    () => parallelSearch(query, objective),
    () => braveSearch(query),
    () => tavilySearch(query),
    () => ddgSearch(query, true),
    () => ddgSearch(query, false),
  ];
  const errors = [];
  for (const provider of providers) {
    try {
      const results = await provider();
      if (results.length > 0) {
        return { results: results.slice(0, numberEnv("ROCKO_V10_SEARCH_RESULTS", DEFAULT_SEARCH_RESULTS)), provider: provider.name };
      }
    } catch (error) {
      errors.push(error instanceof Error ? error.message : String(error));
    }
  }
  return { results: [], errors };
}

async function fetchPage(url) {
  const response = await fetch(url, {
    headers: {
      "User-Agent": `Mozilla/5.0 (compatible; ${USER_AGENT})`,
      Accept: "text/html,application/xhtml+xml,text/plain;q=0.9,*/*;q=0.5",
    },
    signal: AbortSignal.timeout(12_000),
  });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const contentType = response.headers.get("content-type") || "";
  const raw = await response.text();
  const text = contentType.toLowerCase().includes("html") ? stripHtml(raw) : raw;
  return text.slice(0, numberEnv("ROCKO_V10_OBS_CHARS", DEFAULT_OBS_CHARS));
}

function evaluateExpression(expression) {
  const input = String(expression || "").replace(/,/g, "").replace(/\s+/g, "");
  let index = 0;
  const peek = () => input[index];
  const eat = (value) => {
    if (input.startsWith(value, index)) {
      index += value.length;
      return true;
    }
    return false;
  };
  const parseNumber = () => {
    const match = /^(?:\d+(?:\.\d*)?|\.\d+)/.exec(input.slice(index));
    if (!match) throw new Error("expected number");
    index += match[0].length;
    return Number.parseFloat(match[0]);
  };
  const parsePrimary = () => {
    if (eat("(")) {
      const value = parseExpr();
      if (!eat(")")) throw new Error("missing )");
      return value;
    }
    return parseNumber();
  };
  const parseUnary = () => {
    if (eat("+")) return parseUnary();
    if (eat("-")) return -parseUnary();
    return parsePrimary();
  };
  const parsePower = () => {
    const left = parseUnary();
    if (eat("**")) {
      const right = parsePower();
      if (Math.abs(right) > 64) throw new Error("exponent too large");
      return left ** right;
    }
    return left;
  };
  const parseTerm = () => {
    let value = parsePower();
    while (index < input.length) {
      if (eat("*")) value *= parsePower();
      else if (eat("/")) value /= parsePower();
      else if (eat("%")) value %= parsePower();
      else break;
    }
    return value;
  };
  const parseExpr = () => {
    let value = parseTerm();
    while (index < input.length) {
      if (eat("+")) value += parseTerm();
      else if (eat("-")) value -= parseTerm();
      else break;
    }
    return value;
  };
  if (!input || !/^[0-9.+\-*/%()]+$/.test(input)) {
    throw new Error("unsupported expression");
  }
  const result = parseExpr();
  if (index !== input.length) throw new Error("unexpected input");
  if (!Number.isFinite(result)) throw new Error("result is not finite");
  return result;
}

function formatResults(query, results, offset) {
  if (results.length === 0) return `SEARCH RESULTS for "${query}": none found.`;
  const lines = [`SEARCH RESULTS for "${query}":`];
  results.forEach((item, index) => {
    lines.push(
      `${offset + index + 1}. ${item.title || item.url}\n   ${item.url}\n   ${item.excerpt}`,
    );
  });
  return lines.join("\n");
}

export function createRockoTools({ emit }) {
  let sourceOffset = 0;
  let searches = 0;
  let fetches = 0;
  const searchBudget = numberEnv("ROCKO_V10_SEARCH_BUDGET", 3);
  const fetchBudget = numberEnv("ROCKO_V10_FETCH_BUDGET", 3);

  const run = async (name, arg, work) => {
    emit({ kind: "tool_start", name, arg: String(arg).slice(0, 300) });
    let text;
    try {
      const result = await work();
      text = result.text.slice(
        0,
        numberEnv("ROCKO_V10_OBS_CHARS", DEFAULT_OBS_CHARS) * 2,
      );
      emit({
        kind: "tool",
        name,
        ok: true,
        arg: String(arg).slice(0, 300),
        chars: text.length,
        preview: text.slice(0, 240),
        sources: result.sources || [],
      });
    } catch (error) {
      text = `TOOL ERROR: ${error instanceof Error ? error.message : String(error)}`;
      emit({
        kind: "tool",
        name,
        ok: false,
        arg: String(arg).slice(0, 300),
        chars: text.length,
        preview: text,
        sources: [],
      });
    }
    return { content: [{ type: "text", text }] };
  };

  return {
    web_search: (args, objective) =>
      run("web_search", args?.query ?? "", async () => {
        const query = String(args?.query ?? "").trim();
        if (!query) throw new Error("query is required");
        if (searches >= searchBudget) {
          throw new Error(
            `search limit reached (${searchBudget}); use the results already gathered.`,
          );
        }
        const { results } = await webSearch(
          query,
          String(objective ?? "").trim(),
        );
        searches += 1;
        const text = formatResults(query, results, sourceOffset);
        sourceOffset += results.length;
        return { text, sources: results };
      }),
    fetch_url: (args) =>
      run("fetch_url", args?.url ?? "", async () => {
        const url = String(args?.url ?? "").trim();
        if (!/^https?:\/\//i.test(url)) {
          throw new Error("url must start with http:// or https://");
        }
        if (fetches >= fetchBudget) {
          throw new Error(
            `page-read limit reached (${fetchBudget}); use the results already gathered.`,
          );
        }
        const text = await fetchPage(url);
        fetches += 1;
        return {
          text: `PAGE CONTENT from ${url} (truncated):\n${text}`,
          sources: [],
        };
      }),
    calculator: (args) =>
      run("calculator", args?.expression ?? "", async () => {
        const expression = String(args?.expression ?? "").trim();
        if (!expression) throw new Error("expression is required");
        const value = evaluateExpression(expression);
        return { text: `CALCULATOR: ${expression} = ${value}`, sources: [] };
      }),
  };
}

export { evaluateExpression, stripHtml, randomUUID };
