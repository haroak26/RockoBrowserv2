import type { WebSearchSource } from "@shared/search";
import type { ChatAttachment, PipelineContext } from "../shared/types";
import { fetchPageText } from "../../agent-tools";
import { isWebSearchConfigured, searchImages, searchWeb } from "../../web-search";
import {
  v75MaxNotesChars,
  v75PageFetchLimit,
  v75PageFetchWaitMs,
  v75SearchTimeoutMs,
  v75SearchWaitMs,
} from "./config";
import { within } from "./model";
import { pickImageOrder } from "./image-decision";
import { queriesFor } from "./signals";
import type { V75Evidence, V75Plan, V75Signals } from "./types";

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

function rankSources(sources: WebSearchSource[], limit = 10): WebSearchSource[] {
  const seen = new Set<string>();
  const unique: WebSearchSource[] = [];
  for (const source of sources) {
    const key = `${normalizedUrl(source.url)}|${
      source.imageUrl ? normalizedUrl(source.imageUrl) : ""
    }`;
    if (!key || seen.has(key)) continue;
    seen.add(key);
    unique.push(source);
  }
  return unique
    .sort((left, right) => {
      const score = (source: WebSearchSource) => {
        const imageSize = Math.max(source.width ?? 0, source.height ?? 0);
        const imageScore = source.imageUrl
          ? 5 + (imageSize >= 800 ? 3 : imageSize >= 400 ? 2 : imageSize >= 200 ? 1 : -2)
          : 0;
        return (
          hostScore(source.url) +
          freshnessScore(source) +
          Math.min(3, (source.excerpt?.length ?? 0) / 200) +
          imageScore
        );
      };
      return score(right) - score(left);
    })
    .slice(0, limit);
}

function sourceNotes(
  sources: WebSearchSource[],
  pages: { url: string; title: string; text: string }[],
  images: WebSearchSource[],
  maxChars: number,
): string {
  const pageByUrl = new Map(pages.map((page) => [page.url, page]));
  const imageByUrl = new Map(
    images
      .filter((image) => image.imageUrl)
      .map((image) => [image.imageUrl as string, image]),
  );
  const lines: string[] = [];
  sources.forEach((source, index) => {
    const image = imageByUrl.get(source.imageUrl ?? "");
    lines.push(`[${index + 1}] ${source.title}`);
    if (source.publishDate) lines.push(`published: ${source.publishDate}`);
    if (source.excerpt) lines.push(source.excerpt.slice(0, 480));
    const page = pageByUrl.get(source.url);
    if (page?.text) lines.push(page.text.slice(0, 1_100));
    if (image?.imageUrl) lines.push(`image: ${image.imageUrl}`);
    lines.push("");
  });
  if (sources.length === 0) {
    images.slice(0, 3).forEach((image, index) => {
      if (!image.imageUrl) return;
      lines.push(`[image ${index + 1}] ${image.title}`);
      lines.push(`image: ${image.imageUrl}`);
      lines.push("");
    });
  }
  return lines.join("\n").trim().slice(0, maxChars);
}

export function emptyEvidence(): V75Evidence {
  return {
    sources: [],
    pages: [],
    images: [],
    notes: "",
    usedSearch: false,
    usedImages: false,
    query: "",
  };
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
    ...(attachment.kind === "image" ? { imageUrl: attachment.url } : {}),
  }));
}

export async function gatherEvidence(input: {
  plan: V75Plan;
  signals: V75Signals;
  attachments: ChatAttachment[];
  ctx: PipelineContext;
  prefetchedWeb?: Promise<WebSearchSource[] | null>;
}): Promise<V75Evidence> {
  const evidence = emptyEvidence();
  const queries = queriesFor(input.plan.message, input.signals);
  evidence.query = queries[0] ?? "";
  const attachments = attachmentEvidence(input.attachments);

  if (input.plan.evidenceNeed === "none") {
    if (attachments.length > 0) {
      evidence.sources = attachments;
      evidence.notes = sourceNotes(
        evidence.sources,
        [],
        [],
        v75MaxNotesChars(),
      );
    }
    return evidence;
  }

  if (!isWebSearchConfigured()) {
    evidence.notes = "";
    return evidence;
  }

  const controller = new AbortController();
  const abort = () => controller.abort();
  input.ctx.signal.addEventListener("abort", abort, { once: true });
  const timer = setTimeout(() => controller.abort(), v75SearchTimeoutMs());
  timer.unref?.();

  try {
    const wantsImages = input.plan.evidenceNeed === "web+images";
    const queryLabel = queries.join(" · ").slice(0, 180);
    input.ctx.write({
      type: "search_started",
      id: "search_web",
      query: queryLabel,
      kind: "web",
    });
    if (wantsImages) {
      input.ctx.write({
        type: "search_started",
        id: "search_images",
        query: queryLabel,
        kind: "images",
      });
    }
    // Kick off the image search first so it overlaps the web result await.
    const imagesPromise: Promise<WebSearchSource[] | null> = wantsImages
      ? within(
          searchImages(
            {
              objective: input.plan.message.slice(0, 800),
              queries,
              location: input.ctx.country,
            },
            controller.signal,
          ),
          v75SearchWaitMs(),
        )
      : Promise.resolve([]);

    // Consume the speculative search started during planning; only fall
    // back to a live search when it produced nothing.
    let web: WebSearchSource[] | null = null;
    if (input.prefetchedWeb) {
      web = await within(input.prefetchedWeb, v75SearchWaitMs());
    }
    if (!web) {
      web = await within(
        searchWeb(
          {
            objective: input.plan.message.slice(0, 800),
            queries,
            location: input.ctx.country,
          },
          controller.signal,
        ),
        v75SearchWaitMs(),
      );
    }
    const images = await imagesPromise;
    const webResults = rankSources(web ?? [], 6);
    const imageResults = rankSources(images ?? [], 4).filter(
      (source) => source.imageUrl,
    );
    evidence.usedSearch = webResults.length > 0;
    input.ctx.write({
      type: "search_results",
      id: "search_web",
      query: queryLabel,
      kind: "web",
      sources: webResults,
    });

    // Page reads and the hero-image decision run concurrently: both only need
    // the search results, not each other.
    const imagePromise = wantsImages
      ? pickImageOrder({
          plan: input.plan,
          images: imageResults,
          ctx: input.ctx,
        })
      : Promise.resolve(imageResults);
    const limit = v75PageFetchLimit();
    const candidates = [
      ...(input.signals.explicitUrl ? [input.signals.explicitUrl] : []),
      ...webResults.map((source) => source.url),
    ].slice(0, limit);
    const pagesPromise = Promise.all(
      candidates.map(async (url) => {
        try {
          return await within(fetchPageText(url, controller.signal), v75PageFetchWaitMs());
        } catch {
          return null;
        }
      }),
    );

    const [pageResults, selectedImages] = await Promise.all([
      pagesPromise,
      imagePromise,
    ]);
    const pages = pageResults.filter(
      (page): page is { url: string; title: string; text: string } =>
        Boolean(page),
    );

    evidence.usedImages = selectedImages.length > 0;
    evidence.images = selectedImages;
    if (wantsImages) {
      input.ctx.write({
        type: "search_results",
        id: "search_images",
        query: queryLabel,
        kind: "images",
        sources: selectedImages,
      });
    }

    evidence.pages = pages;

    evidence.sources = rankSources([...webResults, ...attachments], 8);
    if (evidence.sources.length === 0) evidence.sources = attachments;
    evidence.notes = sourceNotes(
      evidence.sources,
      evidence.pages,
      evidence.images,
      v75MaxNotesChars(),
    );
    input.ctx.metrics.sourceCount = evidence.sources.length;
    return evidence;
  } catch {
    if (attachments.length > 0) {
      evidence.sources = attachments;
      evidence.notes = sourceNotes(
        attachments,
        [],
        [],
        v75MaxNotesChars(),
      );
    }
    return evidence;
  } finally {
    clearTimeout(timer);
    input.ctx.signal.removeEventListener("abort", abort);
  }
}
