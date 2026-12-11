import path from "node:path";

export type UploadedImage = {
  contentType: string;
  ext: string;
};

const IMAGE_TYPES = {
  png: "image/png",
  jpg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  avif: "image/avif",
} as const;

function startsWith(buffer: Buffer, bytes: number[], offset = 0): boolean {
  if (buffer.length < offset + bytes.length) return false;
  return bytes.every((byte, index) => buffer[offset + index] === byte);
}

function ascii(buffer: Buffer, offset: number, length: number): string {
  return buffer.subarray(offset, offset + length).toString("ascii");
}

export function detectImage(buffer: Buffer): UploadedImage | null {
  if (!buffer || buffer.length < 12) return null;

  if (startsWith(buffer, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) {
    return { contentType: IMAGE_TYPES.png, ext: ".png" };
  }
  if (startsWith(buffer, [0xff, 0xd8, 0xff])) {
    return { contentType: IMAGE_TYPES.jpg, ext: ".jpg" };
  }
  const header = ascii(buffer, 0, 6);
  if (header === "GIF87a" || header === "GIF89a") {
    return { contentType: IMAGE_TYPES.gif, ext: ".gif" };
  }
  if (ascii(buffer, 0, 4) === "RIFF" && ascii(buffer, 8, 4) === "WEBP") {
    return { contentType: IMAGE_TYPES.webp, ext: ".webp" };
  }
  if (ascii(buffer, 4, 4) === "ftyp") {
    const brand = ascii(buffer, 8, 4);
    if (brand === "avif" || brand === "avis") {
      return { contentType: IMAGE_TYPES.avif, ext: ".avif" };
    }
  }

  return null;
}

export function validateImageUpload(file: Express.Multer.File | undefined): UploadedImage | null {
  if (!file?.buffer?.length) return null;
  return detectImage(file.buffer);
}

const DANGEROUS_EXTENSIONS = new Set([
  ".html",
  ".htm",
  ".xhtml",
  ".svg",
  ".xml",
  ".js",
  ".mjs",
  ".cjs",
  ".jsx",
  ".ts",
  ".tsx",
  ".php",
  ".wasm",
]);

export function safeUploadExtension(filename: string, fallback = ".bin"): string {
  const ext = path.extname(filename).toLowerCase();
  if (!/^\.[a-z0-9]{1,8}$/.test(ext)) return fallback;
  return DANGEROUS_EXTENSIONS.has(ext) ? fallback : ext;
}

export function attachmentUpload(file: Express.Multer.File): {
  contentType: string;
  ext: string;
  kind: "image" | "file";
} {
  const image = detectImage(file.buffer);
  if (image) return { ...image, kind: "image" };
  return {
    contentType: "application/octet-stream",
    ext: safeUploadExtension(file.originalname),
    kind: "file",
  };
}

export function isInlineImageContentType(value: string | null | undefined): boolean {
  const contentType = String(value ?? "").split(";")[0].trim().toLowerCase();
  return Object.values(IMAGE_TYPES).includes(contentType as (typeof IMAGE_TYPES)[keyof typeof IMAGE_TYPES]);
}
