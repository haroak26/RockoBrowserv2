import sharp from "sharp";
import { blobPathname, getBlob } from "../../../blob-storage";
import type { ChatAttachment } from "../shared/types";

/**
 * Mistral accepts very large files (up to 512MB per file), but shipping raw
 * uploads to a chat completion is slow and can break the request. Images are
 * therefore decoded, rotated, downscaled and re-encoded as JPEG before they
 * are inlined; documents travel as extracted text (the upload route already
 * caps that text). Everything here is best-effort: a bad image is skipped,
 * never fatal to the turn.
 */
const MAX_IMAGES = 4;
const MAX_SOURCE_BYTES = 25 * 1024 * 1024;
const MAX_IMAGE_BYTES = 1_200_000;
const MAX_TOTAL_INLINE_BYTES = 4 * 1024 * 1024;
const MAX_DIMENSION = 1_600;
const MAX_INPUT_PIXELS = 40_000_000;

export interface InlineMedia {
  parts: unknown[];
  names: string[];
  skipped: string[];
  bytes: number;
}

export interface InlineImageGuard {
  (url: string): Promise<void>;
}

/**
 * Read an uploaded image directly from object storage when possible. Going
 * back through the public `/api/objects/...` URL can fail behind host
 * routing, auth middleware or a proxy in front of the app, which used to
 * leave the model without the image and make it claim it could not read it.
 */
async function loadImageBytes(
  url: string,
  signal: AbortSignal,
): Promise<Buffer | null> {
  const pathname = blobPathname(url);
  if (pathname) {
    try {
      const object = await getBlob(pathname);
      if (object) {
        const chunks: Buffer[] = [];
        let total = 0;
        for await (const chunk of object.body) {
          if (signal.aborted) return null;
          const buffer = Buffer.isBuffer(chunk)
            ? chunk
            : Buffer.from(chunk as Uint8Array);
          total += buffer.length;
          if (total > MAX_SOURCE_BYTES) return null;
          chunks.push(buffer);
        }
        return chunks.length > 0 ? Buffer.concat(chunks) : null;
      }
    } catch {
      // Fall through to the public URL so object storage stays optional.
    }
  }

  const response = await fetch(url, { signal, redirect: "follow" });
  if (!response.ok) return null;
  const declared = Number(response.headers.get("content-length") ?? 0);
  if (Number.isFinite(declared) && declared > MAX_SOURCE_BYTES) return null;
  const buffer = Buffer.from(await response.arrayBuffer());
  return buffer.byteLength > MAX_SOURCE_BYTES ? null : buffer;
}

export async function compressImage(input: Buffer): Promise<Buffer | null> {
  try {
    const metadata = await sharp(input, {
      limitInputPixels: MAX_INPUT_PIXELS,
      animated: false,
    }).metadata();
    if (!metadata.width || !metadata.height) return null;
  } catch {
    return null;
  }

  let quality = 82;
  let dimension = MAX_DIMENSION;
  for (let attempt = 0; attempt < 4; attempt += 1) {
    try {
      const output = await sharp(input, {
        limitInputPixels: MAX_INPUT_PIXELS,
        animated: false,
      })
        .rotate()
        .resize({
          width: dimension,
          height: dimension,
          fit: "inside",
          withoutEnlargement: true,
        })
        .flatten({ background: "#ffffff" })
        .jpeg({ quality, mozjpeg: true })
        .toBuffer();
      if (output.length <= MAX_IMAGE_BYTES) return output;
    } catch {
      return null;
    }
    quality = Math.max(55, quality - 10);
    dimension = Math.round(dimension * 0.85);
  }
  return null;
}

export async function imageBytesToDataUrl(
  bytes: Uint8Array,
): Promise<{ dataUrl: string; width: number; height: number } | null> {
  try {
    const buffer = Buffer.from(bytes);
    const metadata = await sharp(buffer, {
      limitInputPixels: MAX_INPUT_PIXELS,
      animated: false,
    }).metadata();
    if (!metadata.width || !metadata.height) return null;
    const compressed = await compressImage(buffer);
    if (!compressed) return null;
    return {
      dataUrl: `data:image/jpeg;base64,${compressed.toString("base64")}`,
      width: metadata.width,
      height: metadata.height,
    };
  } catch {
    return null;
  }
}

export async function inlineCompressedImages(
  attachments: ChatAttachment[],
  signal: AbortSignal,
  guard?: InlineImageGuard,
): Promise<InlineMedia> {
  const images = attachments
    .filter((attachment) => attachment.kind === "image" && attachment.url)
    .slice(0, MAX_IMAGES);
  const parts: unknown[] = [];
  const names: string[] = [];
  const skipped: string[] = [];
  let bytes = 0;

  for (const image of images) {
    if (signal.aborted) break;
    try {
      if (guard) await guard(image.url);
      const buffer = await loadImageBytes(image.url, signal);
      if (!buffer) {
        skipped.push(image.name);
        continue;
      }
      const compressed = await compressImage(buffer);
      if (!compressed) {
        skipped.push(image.name);
        continue;
      }
      if (bytes + compressed.length > MAX_TOTAL_INLINE_BYTES) {
        skipped.push(image.name);
        continue;
      }
      bytes += compressed.length;
      parts.push({ type: "text", text: `Image ${names.length + 1}: ${image.name}` });
      parts.push({
        type: "image_url",
        image_url: { url: `data:image/jpeg;base64,${compressed.toString("base64")}` },
      });
      names.push(image.name);
    } catch {
      skipped.push(image.name);
    }
  }
  return { parts, names, skipped, bytes };
}

export function imageLinksFrom(attachments: ChatAttachment[]): ChatAttachment[] {
  return attachments.filter(
    (attachment) => attachment.kind === "image" && attachment.url,
  );
}
