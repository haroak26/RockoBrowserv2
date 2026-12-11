import { assertPublicUrl } from "../../agent-tools";
import { blobPathname, getBlob } from "../../../blob-storage";
import { extractAttachmentText } from "../../chat-attachments";
import {
  isSandboxConfigured,
  readSandboxBytes,
  readSandboxFile,
  writeSandboxFile,
} from "../../sandbox";
import type { ChatAttachment } from "../shared/types";

export interface WorkspaceFile extends ChatAttachment {
  turn: number;
  path: string;
  messageId?: string;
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

export function attachmentPath(attachment: ChatAttachment, turn: number): string {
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
  attachment: ChatAttachment,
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
  attachment: ChatAttachment,
  turn: number,
): Promise<WorkspaceFile> {
  const path = attachmentPath(attachment, turn);
  const file: WorkspaceFile = { ...attachment, turn, path };
  if (!isSandboxConfigured()) return file;
  try {
    if (attachment.kind === "image") {
      const bytes = await loadAttachmentBytes(attachment);
      if (bytes) {
        await writeSandboxFile(owner, path, new Uint8Array(bytes));
        return file;
      }
    }
    if (attachment.text?.trim()) {
      await writeSandboxFile(owner, path, attachment.text);
      return file;
    }
    const bytes = await loadAttachmentBytes(attachment);
    if (bytes) await writeSandboxFile(owner, path, new Uint8Array(bytes));
  } catch {
    // The file stays in object storage; tools retry the sync on demand.
  }
  return file;
}

export async function syncAttachments(
  owner: string,
  attachments: ChatAttachment[],
  turn: number,
): Promise<WorkspaceFile[]> {
  const synced: WorkspaceFile[] = [];
  for (const attachment of attachments) {
    synced.push(await syncAttachment(owner, attachment, turn));
  }
  return synced;
}

export function workspaceManifest(files: WorkspaceFile[]): string {
  if (files.length === 0) return "";
  const lines = files
    .slice(-24)
    .map((file, index) => {
      const size = file.size > 0 ? `, ${Math.max(1, Math.round(file.size / 1024))} KB` : "";
      return `${index + 1}. ${file.name} (${file.kind}${size}) - turn ${file.turn} - ${file.path}`;
    });
  return [
    "CONVERSATION FILES (available on demand; contents are not in context unless attached to this turn):",
    ...lines,
    "Use list_attachments, view_image or inspect_file when a file is relevant. Never assume an earlier file is irrelevant.",
  ].join("\n");
}

export function findWorkspaceFile(
  files: WorkspaceFile[],
  query: string,
): WorkspaceFile | null {
  const needle = query.trim().toLowerCase();
  if (!needle) return null;
  return (
    files.find((file) => file.path.toLowerCase() === needle) ??
    files.find((file) => file.id.toLowerCase() === needle) ??
    files.find((file) => file.name.toLowerCase() === needle) ??
    files.find((file) => file.name.toLowerCase().includes(needle)) ??
    null
  );
}

export async function ensureWorkspaceFile(
  owner: string,
  file: WorkspaceFile,
): Promise<WorkspaceFile> {
  if (!isSandboxConfigured()) return file;
  try {
    const text = await readSandboxFile(owner, file.path);
    if (text.content.length > 0) return file;
  } catch {
    // Missing or binary; write it again below.
  }
  return syncAttachment(owner, file, file.turn);
}

export async function readWorkspaceBytes(
  owner: string,
  file: WorkspaceFile,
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
  file: WorkspaceFile,
): Promise<string | null> {
  await ensureWorkspaceFile(owner, file);
  try {
    const result = await readSandboxFile(owner, file.path);
    if (result.content.trim()) return result.content;
  } catch {
    // Fall through to the upload's extracted text.
  }
  if (file.text?.trim()) return file.text;
  return null;
}

export async function inspectWorkspaceFile(
  owner: string,
  file: WorkspaceFile,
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
  const text = await readWorkspaceText(owner, file);
  return { text, bytes };
}
