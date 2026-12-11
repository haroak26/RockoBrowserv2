import type { ChatAttachment } from "./chat-data";

const LIBRARY_KEY = "rocko.attachment-library";
const LIBRARY_LIMIT = 8;

export interface AttachmentLibraryItem {
  id: string;
  name: string;
  type: string;
  size: number;
  kind: "image" | "file";
  url: string;
  savedAt: number;
}

export function loadAttachmentLibrary(): AttachmentLibraryItem[] {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(LIBRARY_KEY) ?? "[]");
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((entry): entry is AttachmentLibraryItem => {
        if (!entry || typeof entry !== "object") return false;
        const record = entry as Record<string, unknown>;
        return (
          typeof record.id === "string" &&
          typeof record.name === "string" &&
          typeof record.type === "string" &&
          typeof record.size === "number" &&
          typeof record.url === "string" &&
          (record.kind === "image" || record.kind === "file") &&
          typeof record.savedAt === "number"
        );
      })
      .slice(0, LIBRARY_LIMIT);
  } catch {
    return [];
  }
}

function rememberAttachments(attachments: ChatAttachment[]): void {
  if (typeof localStorage === "undefined") return;
  try {
    const next = [
      ...attachments
        .filter((attachment) => !attachment.kind || attachment.url)
        .map((attachment) => ({
          id: attachment.id,
          name: attachment.name,
          type: attachment.type,
          size: attachment.size,
          kind: attachment.kind,
          url: attachment.url,
          savedAt: Date.now(),
        })),
      ...loadAttachmentLibrary(),
    ];
    const seen = new Set<string>();
    const unique = next.filter((entry) => {
      if (seen.has(entry.url)) return false;
      seen.add(entry.url);
      return true;
    });
    localStorage.setItem(LIBRARY_KEY, JSON.stringify(unique.slice(0, LIBRARY_LIMIT)));
  } catch {
    // Library metadata is best-effort.
  }
}

export async function uploadChatAttachments(
  files: File[],
): Promise<ChatAttachment[]> {
  if (files.length === 0) return [];
  const form = new FormData();
  for (const file of files) form.append("files", file);
  const response = await fetch("/api/chat/attachments", {
    method: "POST",
    body: form,
    credentials: "same-origin",
    cache: "no-store",
  });
  if (!response.ok) {
    let message = "Could not upload the files.";
    try {
      const body = (await response.json()) as { message?: unknown };
      if (typeof body.message === "string" && body.message.trim()) {
        message = body.message.trim();
      }
    } catch {
      // Keep the generic message.
    }
    throw new Error(message);
  }
  const body = (await response.json()) as { attachments?: unknown };
  if (!Array.isArray(body.attachments)) {
    throw new Error("The upload response was empty.");
  }
  const attachments = body.attachments.filter((entry): entry is ChatAttachment => {
    if (!entry || typeof entry !== "object") return false;
    const record = entry as Record<string, unknown>;
    return (
      typeof record.id === "string" &&
      typeof record.name === "string" &&
      typeof record.type === "string" &&
      typeof record.size === "number" &&
      (record.kind === "image" || record.kind === "file") &&
      typeof record.url === "string"
    );
  });
  rememberAttachments(attachments);
  return attachments;
}

export function formatAttachmentSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  if (bytes < 1_024) return `${bytes} B`;
  if (bytes < 1_024 * 1_024) return `${(bytes / 1_024).toFixed(1)} KB`;
  return `${(bytes / (1_024 * 1_024)).toFixed(1)} MB`;
}

export function attachmentExtension(name: string): string {
  const extension = name.split(".").pop()?.trim();
  return extension && extension !== name ? extension.toUpperCase() : "FILE";
}
