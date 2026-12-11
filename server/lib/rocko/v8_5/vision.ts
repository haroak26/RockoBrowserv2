import type { ChatAttachment, PipelineContext } from "../shared/types";
import { completeChat, visionModel, visionModelFallback } from "../../liquid";
import { addUsage } from "./model";

/**
 * Mistral Small 4 reads images natively, so an image attachment becomes an
 * image part in the writer's own turn: one model, one call, no separate
 * vision pass, no lossy notes. The attachment URLs are public, which is
 * what the multimodal endpoint fetches.
 */
export function inlineImageParts(attachments: ChatAttachment[]): unknown[] {
  const parts: unknown[] = [];
  for (const image of attachments) {
    if (image.kind !== "image" || !image.url) continue;
    parts.push({ type: "image_url", image_url: { url: image.url } });
  }
  return parts.slice(0, 4);
}

const NOTES_SYSTEM_PROMPT = [
  "You are Rocko's image reader.",
  "Read the attached images for the user's request.",
  "Extract visible text, numbers, names, dates, chart or table data, layout and key visual facts.",
  "Be concise and concrete. If something is unreadable, missing or uncertain, say so.",
  "Do not answer the user's request. Return notes for a writer.",
].join(" ");

const NOTES_INSTRUCTION =
  "Return concise notes about these images. Extract any visible text, numbers, dates, names, table data and chart values. State what is unclear or missing.";

function timeoutSignal(signal: AbortSignal): { signal: AbortSignal; clear: () => void } {
  const controller = new AbortController();
  const abort = () => controller.abort();
  if (signal.aborted) controller.abort();
  signal.addEventListener("abort", abort, { once: true });
  const timer = setTimeout(() => controller.abort(), 10_000);
  timer.unref?.();
  return {
    signal: controller.signal,
    clear: () => {
      clearTimeout(timer);
      signal.removeEventListener("abort", abort);
    },
  };
}

function contentFor(
  images: { name: string; url: string }[],
  question: string,
): unknown[] {
  const content: unknown[] = [
    {
      type: "text",
      text: [
        `User request: ${question.slice(0, 1_200)}`,
        "",
        NOTES_INSTRUCTION,
      ].join("\n"),
    },
  ];
  images.forEach((image, index) => {
    content.push({ type: "text", text: `Image ${index + 1}: ${image.name}` });
    content.push({ type: "image_url", image_url: { url: image.url } });
  });
  return content;
}

/**
 * Fallback for the non-multimodal writer: a small Liquid vision model turns
 * the images into text notes before the writer runs. Used only when the
 * writer is Liquid rather than Mistral Small 4.
 */
async function callVision(input: {
  ctx: PipelineContext;
  images: { name: string; url: string }[];
  question: string;
}): Promise<string | null> {
  const models = [visionModel()];
  const fallback = visionModelFallback();
  if (fallback) models.push(fallback);
  for (const model of models) {
    const timeout = timeoutSignal(input.ctx.signal);
    try {
      const result = await completeChat({
        model,
        messages: [
          { role: "system", content: NOTES_SYSTEM_PROMPT },
          { role: "user", content: contentFor(input.images, input.question) },
        ],
        temperature: 0.1,
        maxTokens: 1_000,
        thinking: false,
        signal: timeout.signal,
      });
      input.ctx.metrics.modelCalls += 1;
      addUsage(input.ctx, result.usage);
      const content = result.content.trim();
      if (content) return content;
    } catch (error) {
      input.ctx.log(
        `v8.5 vision fallback failed model=${model}: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    } finally {
      timeout.clear();
    }
  }
  return null;
}

export async function readImageAttachments(input: {
  images: ChatAttachment[];
  question: string;
  ctx: PipelineContext;
}): Promise<string | null> {
  const images = input.images.filter((image) => image.kind === "image" && image.url).slice(0, 4);
  if (images.length === 0) return null;
  const direct = images.map((image) => ({ name: image.name, url: image.url }));
  return callVision({ ctx: input.ctx, images: direct, question: input.question });
}

export function applyImageNotes(
  attachments: ChatAttachment[],
  notes: string | null,
): void {
  if (!notes) return;
  for (const attachment of attachments) {
    if (attachment.kind === "image") attachment.notes = notes.slice(0, 2_000);
  }
}
