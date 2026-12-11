import type { ChatAttachment, PipelineContext } from "../shared/types";
import { blobPathname, getBlob } from "../../../blob-storage";
import type { ChatMessage, ModelClient } from "../../../../rockbot/models/client";
import { collect } from "../../../../rockbot/models/client";
import { addUsage, emptyUsage } from "../../../../rockbot/core/planner_types";
import { imageBytesToDataUrl } from "../v16/media";

const MAX_SOURCE_BYTES = 25 * 1024 * 1024;
const MAX_NOTES_CHARS = 2_400;
const DEFAULT_CACHE_TTL_MS = 30 * 60_000;
const NEGATIVE_TTL_MS = 60_000;
const DEFAULT_READ_TIMEOUT_MS = 10_000;

export interface RockbotImage extends ChatAttachment {
  turn: number;
  path?: string;
}

interface CacheEntry {
  notes: string | null;
  expires: number;
}

const noteCache = new Map<string, CacheEntry>();

export function clearImageNoteCache(): void {
  noteCache.clear();
}

function cacheKey(image: RockbotImage, focus?: string): string {
  return focus?.trim()
    ? `${image.id}:focus:${focus.trim().toLowerCase().slice(0, 160)}`
    : image.id || image.url;
}

function cached(key: string): string | null | undefined {
  const entry = noteCache.get(key);
  if (!entry) return undefined;
  if (entry.expires <= Date.now()) {
    noteCache.delete(key);
    return undefined;
  }
  return entry.notes;
}

function remember(
  key: string,
  notes: string | null,
  cacheTtlMs: number,
): void {
  if (noteCache.size > 120) {
    const oldest = noteCache.keys().next().value;
    if (oldest) noteCache.delete(oldest);
  }
  noteCache.set(key, {
    notes,
    expires: Date.now() + (notes ? cacheTtlMs : NEGATIVE_TTL_MS),
  });
}

async function streamToBuffer(
  body: AsyncIterable<Uint8Array>,
  signal: AbortSignal,
): Promise<Buffer | null> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of body) {
    if (signal.aborted) return null;
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buffer.length;
    if (total > MAX_SOURCE_BYTES) return null;
    chunks.push(buffer);
  }
  return chunks.length > 0 ? Buffer.concat(chunks) : null;
}

async function loadImageBytes(
  image: RockbotImage,
  signal: AbortSignal,
): Promise<Buffer | null> {
  const pathname = blobPathname(image.url);
  if (pathname) {
    try {
      const object = await getBlob(pathname);
      if (object) {
        const bytes = await streamToBuffer(
          object.body as unknown as AsyncIterable<Uint8Array>,
          signal,
        );
        if (bytes) return bytes;
      }
    } catch {
      // Fall through to the public URL.
    }
  }
  try {
    const response = await fetch(image.url, { signal, redirect: "follow" });
    if (!response.ok || !response.body) return null;
    const declared = Number(response.headers.get("content-length") ?? 0);
    if (Number.isFinite(declared) && declared > MAX_SOURCE_BYTES) return null;
    const bytes = Buffer.from(await response.arrayBuffer());
    return bytes.byteLength <= MAX_SOURCE_BYTES ? bytes : null;
  } catch {
    return null;
  }
}

function timeoutSignal(signal: AbortSignal, timeoutMs: number): {
  signal: AbortSignal;
  clear: () => void;
} {
  const controller = new AbortController();
  const abort = () => controller.abort();
  if (signal.aborted) controller.abort();
  signal.addEventListener("abort", abort, { once: true });
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  timer.unref?.();
  return {
    signal: controller.signal,
    clear: () => {
      clearTimeout(timer);
      signal.removeEventListener("abort", abort);
    },
  };
}

const SYSTEM_PROMPT = [
  "You are RockBot's image reader.",
  "Read the attached image carefully for another writer.",
  "Extract visible text exactly, including labels, numbers, dates, table data and chart values.",
  "Describe the subject, shapes, layout, colors and any visible brand mark or logo.",
  "The attachment filename is a hint only. Never claim a brand from color or filename alone; say clearly when only the filename suggests it.",
  "If something is blurred, cropped, unreadable or uncertain, say exactly which detail is uncertain.",
  "Return concise notes, not a polished answer and not a plan.",
].join(" ");

function userContent(
  image: RockbotImage,
  focus: string | undefined,
  dataUrl: string,
): ChatMessage {
  const text = [
    `Attachment: ${image.name}`,
    focus?.trim() ? `Focus: ${focus.trim().slice(0, 1_200)}` : "Task: describe the image in detail.",
    "Report only what is visible. If the filename suggests context that the image does not show, say so.",
  ].join("\n");
  return {
    role: "user",
    content: [
      { type: "text", text },
      { type: "image_url", image_url: { url: dataUrl } },
    ],
  };
}

export interface RockbotImageReaderInput {
  client: ModelClient;
  fallbackClient?: ModelClient | null;
  signal: AbortSignal;
  context: PipelineContext;
  cacheTtlMs?: number;
  readTimeoutMs?: number;
}

export class RockbotImageReader {
  private readonly cacheTtlMs: number;
  private readonly readTimeoutMs: number;

  constructor(private readonly deps: RockbotImageReaderInput) {
    this.cacheTtlMs = deps.cacheTtlMs ?? DEFAULT_CACHE_TTL_MS;
    this.readTimeoutMs = deps.readTimeoutMs ?? DEFAULT_READ_TIMEOUT_MS;
  }

  async read(
    image: RockbotImage,
    focus?: string,
    signal: AbortSignal = this.deps.signal,
  ): Promise<string | null> {
    const key = cacheKey(image, focus);
    const hit = cached(key);
    if (hit !== undefined) return hit;
    if (signal.aborted) return null;

    const bytes = await loadImageBytes(image, signal);
    if (!bytes) {
      remember(key, null, this.cacheTtlMs);
      this.deps.context.log(`image read failed: ${image.name} could not be loaded`);
      return null;
    }
    const rendered = await imageBytesToDataUrl(new Uint8Array(bytes));
    if (!rendered) {
      remember(key, null, this.cacheTtlMs);
      this.deps.context.log(`image read failed: ${image.name} could not be decoded`);
      return null;
    }

    const messages: ChatMessage[] = [
      { role: "system", content: SYSTEM_PROMPT },
      userContent(image, focus, rendered.dataUrl),
    ];

    const clients = [this.deps.client, this.deps.fallbackClient].filter(
      (client, index, list): client is ModelClient =>
        Boolean(client) && list.findIndex((entry) => entry?.model === client?.model) === index,
    );

    for (const client of clients) {
      const timeout = timeoutSignal(signal, this.readTimeoutMs);
      try {
        const message = await collect(
          client.stream(messages, null, {
            temperature: 0.1,
            maxTokens: 700,
            reasoningEffort: "none",
            signal: timeout.signal,
          }),
        );
        const usage = addUsage(emptyUsage(), message.usage, client.model);
        this.deps.context.metrics.modelCalls += usage.calls;
        this.deps.context.metrics.promptTokens += usage.promptTokens;
        this.deps.context.metrics.completionTokens += usage.completionTokens;
        this.deps.context.metrics.totalTokens += usage.totalTokens;
        this.deps.context.metrics.costUsd += usage.costUsd;
        const notes = message.content.trim();
        if (notes) {
          const clipped = notes.slice(0, MAX_NOTES_CHARS);
          remember(key, clipped, this.cacheTtlMs);
          this.deps.context.log(
            `image read ok: ${image.name} model=${client.model} bytes=${rendered.dataUrl.length}`,
          );
          return clipped;
        }
      } catch (error) {
        this.deps.context.log(
          `image read failed: ${image.name} model=${client.model}: ${
            error instanceof Error ? error.message.slice(0, 200) : String(error)
          }`,
        );
      } finally {
        timeout.clear();
      }
    }

    remember(key, null, this.cacheTtlMs);
    this.deps.context.metrics.fallbackReasons.push("image-read-failed");
    return null;
  }
}
