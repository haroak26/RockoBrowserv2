import { assertPublicUrl } from "../../agent-tools";
import { blobPathname, getBlob } from "../../../blob-storage";
import { extractAttachmentText } from "../../chat-attachments";
import {
  isSandboxConfigured,
  readSandboxBytes,
  readSandboxFile,
  writeSandboxFile,
} from "../../sandbox";

export interface V16Attachment {
  id: string;
  name: string;
  type: string;
  size: number;
  kind: "image" | "file";
  url: string;
  text?: string;
}

export interface V16File extends V16Attachment {
  turn: number;
  path: string;
}

const ROOT = "/home/user/rocko/files";
const MAX_SYNC_BYTES = 25 * 1024 * 1024;

function safeName(name: string): string {
  const cleaned = name
    .replace(/[^a-zA-Z0-9._-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 120);
  return cleaned || "file";
}

export function attachmentPath(attachment: V16Attachment, turn: number): string {
  const id = attachment.id.replace(/[^a-zA-Z0-9_-]+/g, "").slice(0, 80) || "file";
  return `${ROOT}/${turn}-${id}-${safeName(attachment.name)}`;
}

async function streamToBuffer(body: AsyncIterable<Uint8Array>): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of body) {
    const buffer = Buffer.from(chunk);
    total += buffer.length;
    if (total > MAX_SYNC_BYTES) break;
    chunks.push(buffer);
  }
  return Buffer.concat(chunks);
}

export async function loadAttachmentBytes(
  attachment: V16Attachment,
  signal?: AbortSignal,
): Promise<Buffer | null> {
  if (!attachment.url) return null;
  const pathname = blobPathname(attachment.url);
  if (pathname) {
    const blob = await getBlob(pathname);
    if (!blob) return null;
    return streamToBuffer(blob.body);
  }
  await assertPublicUrl(new URL(attachment.url));
  const response = await fetch(attachment.url, {
    signal,
    redirect: "follow",
    headers: { Accept: "*/*" },
  });
  if (!response.ok || !response.body) return null;
  return streamToBuffer(response.body as unknown as AsyncIterable<Uint8Array>);
}

export async function syncAttachment(
  owner: string,
  attachment: V16Attachment,
  turn: number,
): Promise<V16File> {
  const path = attachmentPath(attachment, turn);
  const file: V16File = { ...attachment, turn, path };
  if (!isSandboxConfigured()) return file;
  try {
    if (attachment.text?.trim()) {
      await writeSandboxFile(owner, path, attachment.text);
      return file;
    }
    const bytes = await loadAttachmentBytes(attachment);
    if (bytes) await writeSandboxFile(owner, path, new Uint8Array(bytes));
  } catch {
    // Object storage remains the source of truth; tools retry on demand.
  }
  return file;
}

export async function syncAttachments(
  owner: string,
  attachments: V16Attachment[],
  turn: number,
): Promise<V16File[]> {
  const files: V16File[] = [];
  for (const attachment of attachments) {
    files.push(await syncAttachment(owner, attachment, turn));
  }
  return files;
}

export function workspaceManifest(files: V16File[]): string {
  if (files.length === 0) return "";
  const lines = files.slice(-24).map((file, index) => {
    const size = file.size > 0 ? `, ${Math.max(1, Math.round(file.size / 1024))} KB` : "";
    return `${index + 1}. ${file.name} (${file.kind}${size}) - turn ${file.turn} - ${file.path}`;
  });
  return [
    "CONVERSATION FILES (available on demand; contents are not in context unless attached to this turn):",
    ...lines,
    "Use list_attachments, view_image or inspect_file when a file is relevant.",
  ].join("\n");
}

export function findWorkspaceFile(files: V16File[], query: string): V16File | null {
  const needle = query.trim().toLowerCase();
  if (!needle) return null;
  return (
    files.find((file) => file.id.toLowerCase() === needle) ??
    files.find((file) => file.path.toLowerCase() === needle) ??
    files.find((file) => file.name.toLowerCase() === needle) ??
    files.find((file) => file.path.toLowerCase().endsWith(needle)) ??
    files.find((file) => file.name.toLowerCase().includes(needle)) ??
    null
  );
}

async function ensureWorkspaceFile(owner: string, file: V16File): Promise<void> {
  if (!isSandboxConfigured()) return;
  try {
    const text = await readSandboxFile(owner, file.path);
    if (text.content.length > 0) return;
  } catch {
    // Missing or binary; write it again below.
  }
  await syncAttachment(owner, file, file.turn);
}

export async function readWorkspaceBytes(
  owner: string,
  file: V16File,
): Promise<Uint8Array | null> {
  await ensureWorkspaceFile(owner, file);
  try {
    const result = await readSandboxBytes(owner, file.path);
    return result.bytes;
  } catch {
    try {
      const bytes = await loadAttachmentBytes(file);
      return bytes ? new Uint8Array(bytes) : null;
    } catch {
      return null;
    }
  }
}

export async function readWorkspaceText(
  owner: string,
  file: V16File,
): Promise<string | null> {
  await ensureWorkspaceFile(owner, file);
  try {
    const result = await readSandboxFile(owner, file.path);
    if (result.content.trim()) return result.content;
  } catch {
    // Fall through to the upload's extracted text.
  }
  return file.text?.trim() ? file.text : null;
}

export async function inspectWorkspaceFile(
  owner: string,
  file: V16File,
): Promise<{ text: string | null; bytes: Uint8Array | null }> {
  if (file.kind !== "image" && file.text?.trim()) {
    return { text: file.text, bytes: null };
  }
  const bytes = await readWorkspaceBytes(owner, file);
  if (file.kind === "image") return { text: null, bytes };
  const extracted = bytes
    ? await extractAttachmentText({
        name: file.name,
        type: file.type,
        buffer: Buffer.from(bytes),
      }).catch(() => null)
    : null;
  if (extracted?.text) return { text: extracted.text, bytes };
  return { text: await readWorkspaceText(owner, file), bytes };
}
