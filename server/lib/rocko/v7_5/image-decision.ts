import type { WebSearchSource } from "@shared/search";
import type { PipelineContext } from "../shared/types";
import { v75ImageDecisionTimeoutMs } from "./config";
import { decide, readChoice } from "./decision";
import { addUsage } from "./model";
import type { V75Plan } from "./types";

function hostFor(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return "";
  }
}

function sizeLabel(image: WebSearchSource): string {
  return image.width && image.height
    ? `${image.width}x${image.height}`
    : "size unknown";
}

export async function pickImageOrder(input: {
  plan: V75Plan;
  images: WebSearchSource[];
  ctx: PipelineContext;
}): Promise<WebSearchSource[]> {
  const { ctx, plan } = input;
  const candidates = input.images
    .filter((image) => image.imageUrl)
    .slice(0, 6);
  if (candidates.length < 2 || ctx.signal.aborted) return input.images;

  const ids = candidates.map((_, index) => `image_${index + 1}`);
  const criteria: Record<string, string> = {};
  candidates.forEach((image, index) => {
    const host = hostFor(image.url);
    criteria[ids[index]] = [
      image.title || "untitled",
      host,
      sizeLabel(image),
    ]
      .filter(Boolean)
      .join(" · ");
  });

  const result = await decide({
    state: {
      request: plan.message.slice(0, 1_500),
      today: new Date().toISOString().slice(0, 10),
      candidates: candidates.map((image, index) => ({
        id: ids[index],
        title: image.title.slice(0, 160),
        source: hostFor(image.url),
        width: image.width,
        height: image.height,
      })),
    },
    questions: {
      image: {
        type: "choice",
        instructions:
          "Choose the single image that best illustrates the user's request. Prefer a clear, high-resolution photo of the exact subject from a trustworthy source. Avoid logos, charts, screenshots, watermarked stock images, unrelated results, and images that could mislead.",
        criteria,
      },
    },
    signal: ctx.signal,
    timeoutMs: v75ImageDecisionTimeoutMs(),
  });
  if (!result) return input.images;

  ctx.metrics.decisionCalls += 1;
  addUsage(ctx, result.usage);
  const chosen = readChoice(result.answers.image, ids);
  const index = chosen ? ids.indexOf(chosen) : -1;
  if (index <= 0) return input.images;

  const picked = candidates[index];
  return [picked, ...input.images.filter((image) => image !== picked)];
}
