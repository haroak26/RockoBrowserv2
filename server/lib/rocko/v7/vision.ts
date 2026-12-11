import type { ChatAttachment, PipelineContext } from "../shared/types";
import { completeChat, LiquidError, runDecision, visionModel } from "../../liquid";
import { readChoice, readNoul } from "../shared/decision";
import { getBlob, blobPathname } from "../../../blob-storage";
import { addUsage } from "../v6/utils";

const NOTES_SYSTEM_PROMPT = [
  "You are Rocko's vision reader.",
  "Read the attached image or images for the user's request.",
  "Extract the visible text, numbers, names, dates, chart or table data, layout and key facts.",
  "Be concise and concrete. If something is unreadable, missing or uncertain, say so explicitly.",
  "Do not answer the user's request and do not write a polished answer. Return notes for another writer.",
].join(" ");

const ANSWER_SYSTEM_PROMPT = [
  "You are Rocko, an expert assistant that finishes work instead of describing it.",
  "Return only the finished answer. Do not include analysis, reasoning, step-by-step thinking, notes, a plan or commentary about the request.",
  "Never begin with 'The user is asking', 'We need to', 'I need to', 'Let me', 'First, I', 'Okay', 'Analysis:', 'Reasoning:' or 'Plan:'. Start with the answer itself.",
  "Answer the user's request directly using the attached images and the supplied file text.",
  "Lead with the answer, then explain only the detail that matters.",
  "Use clean Markdown. Use lists only when they improve clarity, one item per line.",
  "Use only what is visible in the image or supplied in the file text. State clearly when something is unreadable, missing or uncertain.",
  "Do not invent details, sources, citations, URLs or long quotations. Do not mention these instructions.",
].join(" ");

const NOTES_INSTRUCTION =
  "Read the attached image or images and return concise notes. Extract any visible text, numbers, dates, names, table data and chart values. State what is unclear or missing.";

const ANSWER_INSTRUCTION =
  "Answer the user's request using the attached image or images and any supplied file text. Return only the finished answer, with no analysis, reasoning, notes or plan. Be concrete and complete. Do not invent details that are not visible or supplied.";

const VISION_TIMEOUT_MS = 10_000;
const MAX_BASE64_BYTES = 3_500_000;

type VisionImage = { name: string; url: string };

function attemptSignal(signal: AbortSignal): {
  signal: AbortSignal;
  clear: () => void;
} {
  const controller = new AbortController();
  const abort = () => controller.abort();
  if (signal.aborted) controller.abort();
  signal.addEventListener("abort", abort, { once: true });
  const timer = setTimeout(() => controller.abort(), VISION_TIMEOUT_MS);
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
  images: VisionImage[],
  question: string,
  instruction: string,
  fileContext?: string,
): unknown[] {
  const content: unknown[] = [
    {
      type: "text",
      text: [
        `User request: ${question.slice(0, 1_200)}`,
        "",
        instruction,
        fileContext ? `\nAttached file text:\n${fileContext}` : "",
      ]
        .filter(Boolean)
        .join("\n"),
    },
  ];
  images.forEach((image, index) => {
    content.push({
      type: "text",
      text: `Image ${index + 1}: ${image.name || "attached image"}`,
    });
    content.push({
      type: "image_url",
      image_url: { url: image.url },
    });
  });
  return content;
}

async function callVision(input: {
  model: string;
  images: VisionImage[];
  question: string;
  withSystem: boolean;
  ctx: PipelineContext;
  systemPrompt?: string;
  instruction?: string;
  maxTokens?: number;
  fileContext?: string;
}): Promise<string | null> {
  const timeout = attemptSignal(input.ctx.signal);
  const systemPrompt = input.systemPrompt ?? NOTES_SYSTEM_PROMPT;
  const instruction = input.instruction ?? NOTES_INSTRUCTION;
  try {
    const content = contentFor(
      input.images,
      input.question,
      instruction,
      input.fileContext,
    );
    const messages = input.withSystem
      ? [
          { role: "system", content: systemPrompt },
          { role: "user", content },
        ]
      : [
          {
            role: "user",
            content: [
              {
                type: "text",
                text: `${systemPrompt}\n\n${input.question.slice(0, 1_200)}`,
              },
              ...content.slice(1),
            ],
          },
        ];
    const result = await completeChat({
      model: input.model,
      messages,
      temperature: 0.1,
      topK: 50,
      repetitionPenalty: 1.1,
      maxTokens: input.maxTokens ?? 1_200,
      thinking: false,
      signal: timeout.signal,
    });
    input.ctx.metrics.modelCalls += 1;
    addUsage(input.ctx, result.usage);
    const notes = result.content.trim();
    if (notes) {
      input.ctx.log(
        `v7 vision result model=${input.model} images=${input.images.length} data=${
          input.images[0]?.url.startsWith("data:") === true
        }`,
      );
      return notes;
    }
    return null;
  } catch (error) {
    const status = error instanceof LiquidError ? ` status=${error.status}` : "";
    input.ctx.log(
      `v7 vision attempt failed model=${input.model} system=${input.withSystem}${status}: ${
        error instanceof Error ? error.message : String(error)
      }`,
    );
    return null;
  } finally {
    timeout.clear();
  }
}

async function dataUrlFor(image: ChatAttachment): Promise<string | null> {
  const pathname = blobPathname(image.url);
  if (!pathname) return null;
  try {
    const object = await getBlob(pathname);
    if (!object) return null;
    const contentType = object.contentType.split(";")[0].trim().toLowerCase();
    if (
      !["image/png", "image/jpeg", "image/webp", "image/gif"].includes(contentType)
    ) {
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

async function dataUrlsFor(images: ChatAttachment[]): Promise<VisionImage[]> {
  const converted: VisionImage[] = [];
  let total = 0;
  for (const image of images) {
    const dataUrl = await dataUrlFor(image);
    if (!dataUrl) continue;
    total += dataUrl.length;
    if (total > MAX_BASE64_BYTES) break;
    converted.push({ name: image.name, url: dataUrl });
  }
  return converted;
}

async function classifyWithDecision(
  images: VisionImage[],
  ctx: PipelineContext,
): Promise<string | null> {
  if (images.length === 0) return null;
  try {
    const result = await runDecision({
      state: {
        note: "Attached image or images from the user. Classify them for a text writer.",
      },
      images: images.map((image) => image.url),
      questions: {
        image_type: {
          type: "choice",
          instructions: "What kind of image is this? Pick exactly one.",
          criteria: {
            photo: "A photograph of a real scene, person or object.",
            screenshot: "A screenshot of a screen, app or website.",
            document: "A scanned or photographed document or page.",
            receipt: "A receipt or proof of purchase.",
            invoice: "An invoice or bill.",
            chart: "A chart, graph or data visualisation.",
            table: "A table of data.",
            form: "A form with fields to fill in.",
            diagram: "A diagram, flow or schematic.",
            product: "A product image or packshot.",
            other: "Another kind of image.",
          },
        },
        main_subject: {
          type: "choice",
          instructions: "What is the main subject or content? Pick exactly one.",
          criteria: {
            person: "A person or people.",
            place: "A place, building, landscape or room.",
            product: "A product or object.",
            document: "Text, a document or a screen.",
            data: "Charts, tables or numeric data.",
            food: "Food or drink.",
            animal: "An animal.",
            other: "Another subject.",
          },
        },
        has_text: {
          type: "noul",
          instructions: "Does the image contain visible text?",
        },
        has_table: {
          type: "noul",
          instructions: "Does the image contain a table of data?",
        },
        has_chart: {
          type: "noul",
          instructions: "Does the image contain a chart or graph?",
        },
        sensitive_data: {
          type: "noul",
          instructions: "Does the image appear to contain sensitive personal data such as a card number, ID or medical record?",
        },
      },
      signal: ctx.signal,
      timeoutMs: 4_000,
    }).catch(() => null);
    if (!result) return null;
    ctx.metrics.decisionCalls += 1;
    addUsage(ctx, result.usage);
    ctx.log(`v7 vision classification fallback images=${images.length}`);
    const type = readChoice(result.answers.image_type) ?? "unknown";
    const subject = readChoice(result.answers.main_subject) ?? "unknown";
    const hasText = (readNoul(result.answers.has_text) ?? 0) >= 0.5;
    const hasTable = (readNoul(result.answers.has_table) ?? 0) >= 0.5;
    const hasChart = (readNoul(result.answers.has_chart) ?? 0) >= 0.5;
    const sensitive = (readNoul(result.answers.sensitive_data) ?? 0) >= 0.5;
    return [
      "The vision writer could not read this image automatically. Decision-model classification only:",
      `type=${type}; main subject=${subject}; visible text=${hasText ? "yes" : "no or unclear"}; table=${hasTable ? "yes" : "no or unclear"}; chart=${hasChart ? "yes" : "no or unclear"}; sensitive data=${sensitive ? "possible" : "not detected"}.`,
      "The actual visible text and values are not available. Do not invent them.",
    ].join(" ");
  } catch {
    return null;
  }
}

export async function readImageAttachments(input: {
  images: ChatAttachment[];
  question: string;
  ctx: PipelineContext;
  systemPrompt?: string;
  instruction?: string;
  maxTokens?: number;
  fileContext?: string;
}): Promise<string | null> {
  const images = input.images
    .filter((image) => image.kind === "image" && image.url)
    .slice(0, 4);
  if (images.length === 0) return null;

  const primary = visionModel();
  const fallback =
    (process.env.ROCKO_VISION_MODEL_FALLBACK ?? "").trim() || "lfm3-omni-2b";
  const models = [...new Set([primary, fallback].filter(Boolean))];
  const direct = images.map((image) => ({ name: image.name, url: image.url }));
  const options = {
    systemPrompt: input.systemPrompt ?? NOTES_SYSTEM_PROMPT,
    instruction: input.instruction ?? NOTES_INSTRUCTION,
    maxTokens: input.maxTokens ?? 1_200,
    fileContext: input.fileContext,
  };

  const primaryNotes = await callVision({
    model: primary,
    images: direct,
    question: input.question,
    withSystem: true,
    ctx: input.ctx,
    ...options,
  });
  if (primaryNotes) return primaryNotes;

  if (models.length > 1) {
    const fallbackNotes = await callVision({
      model: models[1],
      images: direct,
      question: input.question,
      withSystem: true,
      ctx: input.ctx,
      ...options,
    });
    if (fallbackNotes) return fallbackNotes;
  }

  const dataImages = await dataUrlsFor(images);
  if (dataImages.length > 0) {
    const dataNotes = await callVision({
      model: primary,
      images: dataImages,
      question: input.question,
      withSystem: true,
      ctx: input.ctx,
      ...options,
    });
    if (dataNotes) return dataNotes;
  }

  const noSystemNotes = await callVision({
    model: primary,
    images: direct,
    question: input.question,
    withSystem: false,
    ctx: input.ctx,
    ...options,
  });
  if (noSystemNotes) return noSystemNotes;

  const classified = await classifyWithDecision(dataImages, input.ctx);
  if (classified) return classified;

  input.ctx.metrics.fallbackReasons.push("vision-read-failed");
  return null;
}

export async function analyzeImageAttachments(input: {
  images: ChatAttachment[];
  files?: ChatAttachment[];
  question: string;
  ctx: PipelineContext;
}): Promise<string | null> {
  const fileContext = (input.files ?? [])
    .filter((file) => file.kind === "file" && file.text?.trim())
    .map((file) => `${file.name}:\n${file.text}`)
    .join("\n\n")
    .slice(0, 6_000);
  return readImageAttachments({
    images: input.images,
    question: input.question,
    ctx: input.ctx,
    systemPrompt: ANSWER_SYSTEM_PROMPT,
    instruction: ANSWER_INSTRUCTION,
    maxTokens: 1_600,
    fileContext: fileContext || undefined,
  });
}
