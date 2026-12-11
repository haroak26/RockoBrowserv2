import {
  failure,
  numberArg,
  stringArg,
  success,
  type Tool,
  type ToolResult,
} from "../base";

export function webSearchTool(): Tool {
  return {
    spec: {
      name: "web_search",
      description:
        "Search the web for current facts, news or sources. Returns titles, URLs and excerpts. Search before answering questions about current events.",
      parameters: {
        type: "object",
        additionalProperties: false,
        required: ["query"],
        properties: {
          query: { type: "string" },
          max_results: { type: "number", description: "1 to 10." },
        },
      },
      parallelSafe: true,
      risk: "network",
      defaultTimeoutS: 30,
      maxOutputChars: 20_000,
    },
    async run(args, ctx): Promise<ToolResult> {
      const query = stringArg(args, "query");
      if (!query) return failure("A search query is required.");
      if (!ctx.web) return failure("Web search is not configured in this environment.");
      const max = Math.min(Math.max(Math.round(numberArg(args, "max_results", 5)), 1), 10);
      try {
        const results = await ctx.web.search(query, {
          maxResults: max,
          signal: ctx.signal,
        });
        if (results.length === 0) return success(`No results for "${query}".`);
        return success(
          results
            .map(
              (result, index) =>
                `${index + 1}. ${result.title}\n${result.url}${
                  result.publishDate ? ` (${result.publishDate})` : ""
                }\n${result.excerpt}`,
            )
            .join("\n\n"),
        );
      } catch (error) {
        return failure(
          error instanceof Error ? error.message.slice(0, 1_000) : "Search failed.",
        );
      }
    },
  };
}

export function webFetchTool(): Tool {
  return {
    spec: {
      name: "web_fetch",
      description:
        "Fetch one URL and return it as readable text. Use it when search excerpts are not enough. Do not use it for pages you have already read this turn.",
      parameters: {
        type: "object",
        additionalProperties: false,
        required: ["url"],
        properties: {
          url: { type: "string" },
          prompt: {
            type: "string",
            description: "Optional: what to look for on the page.",
          },
        },
      },
      parallelSafe: true,
      risk: "network",
      defaultTimeoutS: 30,
      maxOutputChars: 40_000,
    },
    async run(args, ctx): Promise<ToolResult> {
      const url = stringArg(args, "url");
      if (!url) return failure("A URL is required.");
      if (!/^https?:\/\//i.test(url)) return failure("Only http and https URLs work.");
      if (!ctx.web) return failure("Web fetch is not configured in this environment.");
      try {
        const page = await ctx.web.fetch(url, ctx.signal);
        const prompt = stringArg(args, "prompt");
        return success(
          `# ${page.title || url}\n${url}\n\n${prompt ? `Focus: ${prompt}\n\n` : ""}${page.text}`,
        );
      } catch (error) {
        return failure(
          error instanceof Error ? error.message.slice(0, 1_000) : "Fetch failed.",
        );
      }
    },
  };
}
