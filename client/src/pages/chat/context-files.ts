export interface ContextFile {
  id: string;
  name: string;
  size: number;
  type: string;
  /** When the file was added to the collection. */
  addedAt?: number;
  /** Downscaled data-URL preview for image uploads. */
  preview?: string;
  /** Extracted text for text-like uploads; other files keep metadata only. */
  text?: string;
}

export const MAX_CONTEXT_FILES = 8;
export const MAX_CONTEXT_FILE_BYTES = 50 * 1024 * 1024;
export const MAX_CONTEXT_FILE_LABEL = "50 MB";

const MAX_TEXT_BYTES = 200 * 1024;
const MAX_CONTEXT_CHARS = 120_000;
const TEXT_FILE_PATTERN =
  /\.(txt|md|markdown|csv|tsv|json|ya?ml|html?|css|scss|js|jsx|ts|tsx|py|rb|go|rs|java|c|cc|cpp|h|hpp|sql|xml|toml|ini|conf|log|sh)$/i;

export function newContextFileId(): string {
  return `file-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

const MAX_PREVIEW_EDGE = 320;

async function readImagePreview(file: File): Promise<string | undefined> {
  if (!file.type.startsWith("image/") || typeof document === "undefined") return undefined;
  if (typeof createImageBitmap !== "function") return undefined;
  try {
    const bitmap = await createImageBitmap(file);
    const scale = Math.min(
      1,
      MAX_PREVIEW_EDGE / Math.max(bitmap.width, bitmap.height),
    );
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const context = canvas.getContext("2d");
    if (!context) return undefined;
    context.fillStyle = "white";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close();
    return canvas.toDataURL("image/jpeg", 0.72);
  } catch {
    return undefined;
  }
}

export async function readContextFile(file: File): Promise<ContextFile | null> {
  if (file.size > MAX_CONTEXT_FILE_BYTES) return null;
  const entry: ContextFile = {
    id: newContextFileId(),
    name: file.name,
    size: file.size,
    type: file.type,
    addedAt: Date.now(),
  };
  if (file.type.startsWith("image/")) {
    entry.preview = await readImagePreview(file);
  }
  if (TEXT_FILE_PATTERN.test(file.name) && file.size <= MAX_TEXT_BYTES) {
    try {
      entry.text = (await file.text()).slice(0, MAX_CONTEXT_CHARS);
    } catch {
      // Keep metadata only when the text cannot be read.
    }
  }
  return entry;
}

export function formatContextFileSize(value: number): string {
  if (value < 1024) return `${value} B`;
  if (value < 1024 * 1024) return `${Math.round(value / 1024)} KB`;
  return `${(value / (1024 * 1024)).toFixed(1)} MB`;
}

export function contextFileType(file: ContextFile): string {
  const extension = file.name.split(".").pop()?.trim();
  if (extension && extension !== file.name) return extension.toUpperCase();
  const fromMime = file.type.split("/").pop()?.trim();
  return fromMime ? fromMime.toUpperCase() : "FILE";
}
