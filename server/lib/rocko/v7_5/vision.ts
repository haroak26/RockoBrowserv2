import {
  completeChat,
  LiquidError,
  visionModel,
  visionModelFallback,
} from "../../liquid";
import { blobPathname, getBlob } from "../../../blob-storage";
import type { ChatAttachment, PipelineContext } from "../shared/types";
import { addUsage } from "./model";

const NOTES_SYSTEM_PROMPT = [
  "You are Rocko's image reader.",
  "Read the attached images for the user's request.",
  "Extract visible text, numbers, names, dates, chart or table data, layout and key visual facts.",
  "Be concise and concrete. If something is unreadable, missing or uncertain, say so.",
  "Do not answer the user's request. Return notes for a writer.",
].join(" ");

const NOTES_INSTRUCTION =
  "Return concise notes about these images. Extract any visible text, numbers, dates, names, table data and chart values. State what is unclear or missing.";

const MAX_BASE64_BYTES = 3_500_000;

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

async function dataUrlFor(image: ChatAttachment): Promise<string | null> {
  const pathname = blobPathname(image.url);
  if (!pathname) return null;
  try {
    const object = await getBlob(pathname);
    if (!object) return null;
    const contentType = object.contentType.split(";")[0].trim().toLowerCase();
    if (!["image/png", "image/jpeg", "image/webp", "image/gif"].includes(contentType)) {
      return null;
    }
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const chunk of object.body) {
      const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array);
      size += buffer.length;
      if (size > MAX_BASE64_BYTES) return null;
      chunks.push(buffer);
    }
    if (chunks.length === 0) return null;
    return `data:${contentType};base64,${Buffer.concat(chunks).toString("base64")}`;
  } catch {
    return null;
  }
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
      const status = error instanceof LiquidError ? ` status=${error.status}` : "";
      input.ctx.log(
        `v7.5 vision attempt failed model=${model}${status}: ${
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
  const first = await callVision({ ctx: input.ctx, images: direct, question: input.question });
  if (first) return first;
  const dataUrls: { name: string; url: string }[] = [];
  let total = 0;
  for (const image of images) {
    const dataUrl = await dataUrlFor(image);
    if (!dataUrl) continue;
    total += dataUrl.length;
    if (total > MAX_BASE64_BYTES) break;
    dataUrls.push({ name: image.name, url: dataUrl });
  }
  if (dataUrls.length === 0) return null;
  return callVision({ ctx: input.ctx, images: dataUrls, question: input.question });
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
