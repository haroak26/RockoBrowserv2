import { fetchPageText } from "../../agent-tools";
import { isWebSearchConfigured, searchWeb } from "../../web-search";
import type { WebProvider } from "../../../../rockbot/tools/base";

export function serverWebProvider(): WebProvider | undefined {
  return {
    async search(query, options) {
      if (!isWebSearchConfigured()) {
        throw new Error(
          "Web search is not configured. Do not invent current facts; say what could not be verified.",
        );
      }
      const sources = await searchWeb(
        {
          objective: query,
          queries: [query],
          maxResults: options.maxResults,
        },
        options.signal,
      );
      return sources.map((source) => ({
        title: source.title,
        url: source.url,
        excerpt: (source.excerpt ?? "").slice(0, 900),
        publishDate: source.publishDate ?? null,
      }));
    },
    async fetch(url, signal) {
      const page = await fetchPageText(url, signal);
      return { text: page.text, ...(page.title ? { title: page.title } : {}) };
    },
  };
}
