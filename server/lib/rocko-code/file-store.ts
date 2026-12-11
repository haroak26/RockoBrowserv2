import { gunzipSync, gzipSync } from "node:zlib";
import path from "node:path";
import { and, eq, inArray, sql } from "drizzle-orm";
import { db } from "../../db";
import { codeWorkspaceFiles, type CodeWorkspaceFileRow } from "../../../shared/schema";
import { ensureCodeFileSchema } from "./schema";
import type { CodeRuntimeContext } from "./runtime/types";

function shellQuote(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`;
}

export interface WorkspaceFileEntry {
  name: string;
  path: string;
  type: "file" | "directory";
  ignored: boolean;
  /** Bytes on disk. Directories report the sum of the files inside them. */
  size?: number;
}

export interface StoredFileContent {
  content: string;
  encoding: "utf8" | "base64";
  type?: "text" | "binary";
}

export type StoredFileKind = "file" | "directory";

const MAX_FILE_BYTES = 2_000_000;
const MAX_ARCHIVE_CHARS = 48_000_000;
const DB_BATCH = 200;

/**
 * A row whose `syncedAt` is the epoch has not made it into the sandbox yet.
 * The row is the newest truth for that path, so a full-tree sync must never
 * overwrite or delete it until the sandbox confirms it.
 */
const PENDING_SYNC = new Date(0);

function isPending(row: Pick<CodeWorkspaceFileRow, "syncedAt">): boolean {
  return new Date(row.syncedAt).getTime() <= 0;
}

function normalizePath(value: string): string | null {
  const clean = value
    .replace(/\\/g, "/")
    .replace(/^\.?\//, "")
    .replace(/\/+$/g, "");
  if (!clean || clean.length > 600 || clean.startsWith("/")) return null;
  if (clean.split("/").some((part) => !part || part === "." || part === "..")) {
    return null;
  }
  return clean;
}

/**
 * A directory to list. The empty string is the workspace root, which is a
 * valid target, so it is allowed through where a file path is not.
 */
function normalizeDirectory(value: string): string | null {
  if (!value.trim()) return "";
  return normalizePath(value);
}

function decodeStored(
  row: Pick<CodeWorkspaceFileRow, "content" | "encoding" | "kind">,
): StoredFileContent {
  if (row.kind === "directory") {
    return { content: "", encoding: "utf8", type: "text" };
  }
  if (row.encoding === "base64") {
    return { content: row.content, encoding: "base64", type: "binary" };
  }
  return { content: row.content, encoding: "utf8", type: "text" };
}

function encodeFile(bytes: Buffer): StoredFileContent | null {
  if (bytes.length > MAX_FILE_BYTES) return null;
  const text = bytes.toString("utf8");
  if (Buffer.from(text, "utf8").equals(bytes)) {
    return { content: text, encoding: "utf8", type: "text" };
  }
  return { content: bytes.toString("base64"), encoding: "base64", type: "binary" };
}

interface TarEntry {
  path: string;
  bytes: Buffer;
}

function paxPath(data: Buffer): string | null {
  const text = data.toString("utf8");
  const match = /^(\d+) path=/.exec(text);
  if (!match) return null;
  const start = match[0].length;
  const end = start + Number.parseInt(match[1] ?? "0", 10);
  return text.slice(start, end) || null;
}

function parseTar(buffer: Buffer): TarEntry[] {
  const entries: TarEntry[] = [];
  let longName: string | null = null;
  let offset = 0;

  while (offset + 512 <= buffer.length) {
    const header = buffer.subarray(offset, offset + 512);
    if (header.every((byte) => byte === 0)) break;
    const rawName = header.subarray(0, 100).toString("utf8").replace(/\0.*$/, "");
    const prefix = header.subarray(345, 500).toString("utf8").replace(/\0.*$/, "");
    const type = String.fromCharCode(header[156] ?? 48);
    const sizeText = header.subarray(124, 136).toString("ascii").replace(/[\0 ]+$/g, "");
    const size = Number.parseInt(sizeText.trim() || "0", 8) || 0;
    const dataStart = offset + 512;
    const dataEnd = Math.min(dataStart + size, buffer.length);
    const data = buffer.subarray(dataStart, dataEnd);
    offset = dataStart + Math.ceil(size / 512) * 512;

    if (type === "L") {
      longName = data.toString("utf8").replace(/\0.*$/, "");
      continue;
    }
    if (type === "x" || type === "g") {
      const pax = paxPath(data);
      if (pax) longName = pax;
      continue;
    }

    let path = longName ?? (prefix ? `${prefix}/${rawName}` : rawName);
    longName = null;
    path = path.replace(/\\/g, "/").replace(/^\.?\//, "").replace(/\/+$/g, "");
    if (!path) continue;
    if (type === "0" || type === "\0") entries.push({ path, bytes: Buffer.from(data) });
  }
  return entries;
}

function octal(value: number, length: number, terminator = "\0"): string {
  return `${value.toString(8).padStart(length - 1, "0")}${terminator}`;
}

function tarHeader(path: string, size: number, type: "0" | "L"): Buffer {
  const header = Buffer.alloc(512, 0);
  if (path.length <= 100) {
    header.write(path, 0, Math.min(path.length, 100), "utf8");
  } else {
    header.write(path.slice(0, 100), 0, 100, "utf8");
  }
  header.write("0000644\0", 100, 8, "ascii");
  header.write("0000000\0", 108, 8, "ascii");
  header.write("0000000\0", 116, 8, "ascii");
  header.write(octal(size, 12, " "), 124, 12, "ascii");
  header.write(octal(Math.floor(Date.now() / 1000), 12, " "), 136, 12, "ascii");
  header.write(type, 156, 1, "ascii");
  header.write("ustar\0", 257, 6, "ascii");
  header.write("00", 263, 2, "ascii");
  header.write("rocko", 265, 32, "ascii");
  header.write("rocko", 297, 32, "ascii");
  header.fill(" ", 148, 156, "ascii");
  let checksum = 0;
  for (const byte of header) checksum += byte;
  header.write(
    `${checksum.toString(8).padStart(6, "0")}\0 `,
    148,
    8,
    "ascii",
  );
  return header;
}

function tarEntry(path: string, bytes: Buffer): Buffer[] {
  const chunks: Buffer[] = [];
  const longName = path.length > 100 ? Buffer.from(`${path}\0`, "utf8") : null;
  if (longName) {
    chunks.push(tarHeader("././@LongLink", longName.length, "L"), longName);
    const padding = (512 - (longName.length % 512)) % 512;
    if (padding) chunks.push(Buffer.alloc(padding));
  }
  chunks.push(tarHeader(path, bytes.length, "0"), bytes);
  const padding = (512 - (bytes.length % 512)) % 512;
  if (padding) chunks.push(Buffer.alloc(padding));
  return chunks;
}

/**
 * Mirror the sandbox working tree into Postgres.
 *
 * The first mirror copies the whole tree. After that only the paths git
 * reports as changed are transferred, so a turn that touches one file does
 * not re-upload the whole repository.
 */
export async function syncWorkspaceFiles(
  context: CodeRuntimeContext,
  workspaceId: string,
  options: { full?: boolean } = {},
): Promise<{ files: number }> {
  await ensureCodeFileSchema();
  if (options.full) return fullMirror(context, workspaceId);
  const stored = await countStoredWorkspaceFiles(workspaceId);
  if (stored === 0) return fullMirror(context, workspaceId);
  // A mirror seeded by a cached read, an interrupted copy, or a previous
  // truncated run can be far smaller than the real tree. Compare against the
  // live path count and heal with a full copy instead of trusting an
  // incremental update that can never re-add the missing paths.
  const live = await countLiveWorkspaceFiles(context);
  if (live !== null && stored < live * 0.8) {
    return fullMirror(context, workspaceId);
  }
  return incrementalMirror(context, workspaceId);
}

/** Number of paths the working tree actually contains, or null when unknown. */
async function countLiveWorkspaceFiles(
  context: CodeRuntimeContext,
): Promise<number | null> {
  const result = await context
    .run(
      [
        "if git rev-parse --git-dir >/dev/null 2>&1; then",
        "  git ls-files -z --cached --others --exclude-standard -- . ':(exclude).rocko' | tr -cd '\\000' | wc -c",
        "else",
        "  find . -type f -not -path './node_modules/*' -not -path './.git/*' -not -path './.rocko/*' -not -path './dist/*' -not -path './coverage/*' -not -path './.next/*' | wc -l",
        "fi",
      ].join("\n"),
      { cwd: context.directory, timeoutMs: 60_000 },
    )
    .catch(() => null);
  if (!result || result.exitCode !== 0) return null;
  const value = Number.parseInt(result.stdout.trim(), 10);
  return Number.isFinite(value) ? value : null;
}

async function fullMirror(
  context: CodeRuntimeContext,
  workspaceId: string,
): Promise<{ files: number }> {
  const archive = await context.run(
    [
      "mkdir -p .rocko",
      // git knows the ignore rules; fall back to a plain listing when the
      // working tree is not a repository (the local dev runtime).
      "if git ls-files -z --cached --others --exclude-standard -- . ':(exclude).rocko' > .rocko/files.list 2>/dev/null; then",
      `  tar --null --verbatim-files-from --exclude='.rocko' --exclude='.rocko/*' -T .rocko/files.list -czf - | base64 -w0`,
      "else",
      "  find . -type f -not -path './node_modules/*' -not -path './.git/*' -not -path './.rocko/*' -not -path './dist/*' -not -path './coverage/*' -not -path './.next/*' -print0 > .rocko/files.list",
      `  tar --null --verbatim-files-from --exclude='.rocko' --exclude='.rocko/*' -T .rocko/files.list -czf - | base64 -w0`,
      "fi",
    ].join("\n"),
    { cwd: context.directory, timeoutMs: 3 * 60_000 },
  );
  if (archive.exitCode !== 0) {
    throw new Error(archive.stderr.trim() || "The workspace files could not be mirrored.");
  }
  const encoded = archive.stdout.replace(/\s+/g, "");
  if (!encoded) return { files: 0 };
  if (encoded.length > MAX_ARCHIVE_CHARS) {
    throw new Error("This workspace is too large to mirror.");
  }
  const entries = decodeArchive(encoded);
  if (entries === null) {
    throw new Error("The workspace files could not be read from the sandbox.");
  }
  const paths = new Set(entries.map((entry) => entry.path));
  const now = new Date();

  // Paths whose durable copy has not reached the sandbox yet. The sandbox tree
  // is stale for these, so the mirror must leave them alone.
  const pending = await pendingPaths(workspaceId);

  for (let index = 0; index < entries.length; index += DB_BATCH) {
    const values = entries
      .slice(index, index + DB_BATCH)
      .map((entry) => {
        if (pending.has(entry.path)) return null;
        const file = encodeFile(entry.bytes);
        if (!file) return null;
        return {
          workspaceId,
          path: entry.path,
          content: file.content,
          encoding: file.encoding,
          kind: "file" as const,
          sizeBytes: entry.bytes.length,
          syncedAt: now,
        };
      })
      .filter((value): value is NonNullable<typeof value> => value !== null);
    if (values.length === 0) continue;
    await db
      .insert(codeWorkspaceFiles)
      .values(values)
      .onConflictDoUpdate({
        target: [codeWorkspaceFiles.workspaceId, codeWorkspaceFiles.path],
        set: {
          content: sql`excluded.content`,
          encoding: sql`excluded.encoding`,
          kind: sql`excluded.kind`,
          sizeBytes: sql`excluded.size_bytes`,
          updatedAt: now,
          syncedAt: now,
        },
      });
  }

  const stored = await db
    .select({ path: codeWorkspaceFiles.path, kind: codeWorkspaceFiles.kind })
    .from(codeWorkspaceFiles)
    .where(eq(codeWorkspaceFiles.workspaceId, workspaceId));
  const removed = stored
    .filter((row) => row.kind === "file")
    .map((row) => row.path)
    .filter((path) => !paths.has(path) && !pending.has(path));
  await deletePaths(workspaceId, removed);
  return { files: entries.length };
}

/**
 * Copy only the paths git reports as changed, added or removed since the
 * last mirror. Falls back to a full mirror when git cannot answer.
 */
async function incrementalMirror(
  context: CodeRuntimeContext,
  workspaceId: string,
): Promise<{ files: number }> {
  const prepared = await context.run(
    [
      "mkdir -p .rocko",
      "if git rev-parse --git-dir >/dev/null 2>&1; then",
      "  { git ls-files -z --modified --others --exclude-standard -- . ':(exclude).rocko'; git diff --cached --name-only -z -- . ':(exclude).rocko'; } | sort -zu > .rocko/changed.list",
      "  git ls-files -z --deleted -- . ':(exclude).rocko' > .rocko/deleted.list",
      "  exit 0",
      "fi",
      "exit 42",
    ].join("\n"),
    { cwd: context.directory, timeoutMs: 60_000 },
  );
  if (prepared.exitCode !== 0) {
    return fullMirror(context, workspaceId);
  }

  const archived = await context.run(
    `test -s .rocko/changed.list && tar --null --verbatim-files-from --exclude='.rocko' --exclude='.rocko/*' -T .rocko/changed.list -czf - | base64 -w0 || true`,
    { cwd: context.directory, timeoutMs: 2 * 60_000 },
  );
  const encoded = archived.stdout.replace(/\s+/g, "");
  const entries = encoded ? decodeArchive(encoded) : null;
  if (entries === null) {
    return fullMirror(context, workspaceId);
  }
  const deleted = await context
    .run("cat .rocko/deleted.list", { cwd: context.directory, timeoutMs: 30_000 })
    .then((result) => splitNul(result.stdout))
    .catch(() => [] as string[]);

  const pending = await pendingPaths(workspaceId);
  const now = new Date();
  const touched = entries.filter((entry) => !pending.has(entry.path));

  for (let index = 0; index < touched.length; index += DB_BATCH) {
    const values = touched
      .slice(index, index + DB_BATCH)
      .map((entry) => {
        const file = encodeFile(entry.bytes);
        if (!file) return null;
        return {
          workspaceId,
          path: entry.path,
          content: file.content,
          encoding: file.encoding,
          kind: "file" as const,
          sizeBytes: entry.bytes.length,
          syncedAt: now,
        };
      })
      .filter((value): value is NonNullable<typeof value> => value !== null);
    if (values.length === 0) continue;
    await db
      .insert(codeWorkspaceFiles)
      .values(values)
      .onConflictDoUpdate({
        target: [codeWorkspaceFiles.workspaceId, codeWorkspaceFiles.path],
        set: {
          content: sql`excluded.content`,
          encoding: sql`excluded.encoding`,
          kind: sql`excluded.kind`,
          sizeBytes: sql`excluded.size_bytes`,
          updatedAt: now,
          syncedAt: now,
        },
      });
  }

  await deletePaths(
    workspaceId,
    deleted.filter((path) => !pending.has(path)),
  );
  return { files: touched.length };
}

function splitNul(value: string): string[] {
  return value.split("\0").filter(Boolean);
}

async function deletePaths(workspaceId: string, paths: string[]): Promise<void> {
  for (let index = 0; index < paths.length; index += DB_BATCH) {
    const batch = paths.slice(index, index + DB_BATCH);
    if (batch.length === 0) continue;
    await db
      .delete(codeWorkspaceFiles)
      .where(
        and(
          eq(codeWorkspaceFiles.workspaceId, workspaceId),
          inArray(codeWorkspaceFiles.path, batch),
        ),
      );
  }
}

/**
 * Decode a base64 gzip tar. Returns null when the archive is unreadable, so
 * the caller can fall back to a full mirror instead of trusting a partial read.
 */
function decodeArchive(encoded: string): TarEntry[] | null {
  try {
    return parseTar(gunzipSync(Buffer.from(encoded, "base64"))).filter(
      (entry) => entry.bytes.length <= MAX_FILE_BYTES,
    );
  } catch {
    return null;
  }
}

async function pendingPaths(workspaceId: string): Promise<Set<string>> {
  const rows = await db
    .select({ path: codeWorkspaceFiles.path, syncedAt: codeWorkspaceFiles.syncedAt })
    .from(codeWorkspaceFiles)
    .where(eq(codeWorkspaceFiles.workspaceId, workspaceId));
  return new Set(rows.filter((row) => isPending(row)).map((row) => row.path));
}

const syncing = new Map<string, Promise<{ files: number }>>();

/** Shared sync so concurrent API calls and session events do not duplicate work. */
export function syncWorkspaceFilesSoon(
  context: CodeRuntimeContext,
  workspaceId: string,
  options: { full?: boolean } = {},
): Promise<{ files: number }> {
  const key = options.full ? `${workspaceId}:full` : workspaceId;
  const pending = syncing.get(key);
  if (pending) return pending;
  const promise = syncWorkspaceFiles(context, workspaceId, options)
    .catch((error) => {
      console.error(
        "[rocko-code] file sync failed:",
        error instanceof Error ? error.message : error,
      );
      return { files: 0 };
    })
    .finally(() => {
      syncing.delete(key);
    });
  syncing.set(key, promise);
  return promise;
}

export async function listStoredWorkspaceFiles(
  workspaceId: string,
  parentPath = "",
): Promise<WorkspaceFileEntry[]> {
  await ensureCodeFileSchema();
  const parent = normalizeDirectory(parentPath);
  if (parent === null) return [];
  const rows = await db
    .select({
      path: codeWorkspaceFiles.path,
      kind: codeWorkspaceFiles.kind,
      sizeBytes: codeWorkspaceFiles.sizeBytes,
    })
    .from(codeWorkspaceFiles)
    .where(eq(codeWorkspaceFiles.workspaceId, workspaceId));

  const prefix = parent ? `${parent}/` : "";
  const children = new Map<string, WorkspaceFileEntry>();
  const sizes = new Map<string, number>();

  for (const row of rows) {
    const filePath = row.path;
    if (prefix && !filePath.startsWith(prefix)) continue;
    const relative = prefix ? filePath.slice(prefix.length) : filePath;
    if (!relative) continue;
    const slash = relative.indexOf("/");
    const name = slash === -1 ? relative : relative.slice(0, slash);
    const nested = slash !== -1;
    const type: WorkspaceFileEntry["type"] =
      nested || row.kind === "directory" ? "directory" : "file";

    const existing = children.get(name);
    if (existing && existing.type === "file" && type === "directory") continue;
    children.set(name, {
      name,
      path: prefix ? `${prefix}${name}` : name,
      type,
      ignored: false,
    });
    sizes.set(name, (sizes.get(name) ?? 0) + row.sizeBytes);
  }

  return [...children.values()]
    .map((entry) => ({ ...entry, size: sizes.get(entry.name) ?? 0 }))
    .sort((left, right) => {
      if (left.type !== right.type) return left.type === "directory" ? -1 : 1;
      return left.name.localeCompare(right.name);
    });
}

export async function readStoredWorkspaceFile(
  workspaceId: string,
  target: string,
): Promise<(StoredFileContent & { kind: StoredFileKind }) | null> {
  await ensureCodeFileSchema();
  const path = normalizePath(target);
  if (!path) return null;
  const rows = await db
    .select()
    .from(codeWorkspaceFiles)
    .where(
      and(
        eq(codeWorkspaceFiles.workspaceId, workspaceId),
        eq(codeWorkspaceFiles.path, path),
      ),
    )
    .limit(1);
  if (!rows[0]) return null;
  const kind: StoredFileKind = rows[0].kind === "directory" ? "directory" : "file";
  return { ...decodeStored(rows[0]), kind };
}

export async function saveStoredWorkspaceFile(
  workspaceId: string,
  target: string,
  content: string,
  synced = false,
  encoding: "utf8" | "base64" = "utf8",
  kind: StoredFileKind = "file",
): Promise<void> {
  await ensureCodeFileSchema();
  const path = normalizePath(target);
  if (!path) throw new Error("That file path is not allowed.");
  const sizeBytes = kind === "directory" ? 0 : Buffer.byteLength(content, "utf8");
  const now = new Date();
  const values = {
    workspaceId,
    path,
    content: kind === "directory" ? "" : content,
    encoding,
    kind,
    sizeBytes,
    updatedAt: now,
    syncedAt: synced ? now : PENDING_SYNC,
  };
  await db
    .insert(codeWorkspaceFiles)
    .values(values)
    .onConflictDoUpdate({
      target: [codeWorkspaceFiles.workspaceId, codeWorkspaceFiles.path],
      set: {
        content: values.content,
        encoding,
        kind,
        sizeBytes,
        updatedAt: now,
        syncedAt: synced ? now : PENDING_SYNC,
      },
    });
}

/** Record a directory so empty folders survive in the file browser. */
export async function saveStoredWorkspaceDirectory(
  workspaceId: string,
  target: string,
  synced = false,
): Promise<void> {
  await saveStoredWorkspaceFile(workspaceId, target, "", synced, "utf8", "directory");
}

/** Mark a durable file as confirmed present in the sandbox. */
export async function markStoredWorkspaceFileSynced(
  workspaceId: string,
  target: string,
): Promise<void> {
  await ensureCodeFileSchema();
  const path = normalizePath(target);
  if (!path) return;
  await db
    .update(codeWorkspaceFiles)
    .set({ syncedAt: new Date() })
    .where(
      and(
        eq(codeWorkspaceFiles.workspaceId, workspaceId),
        eq(codeWorkspaceFiles.path, path),
      ),
    );
}

/** Durable copy of every file still waiting to reach the sandbox. */
export async function listPendingWorkspaceFiles(
  workspaceId: string,
): Promise<
  { path: string; content: string; encoding: "utf8" | "base64"; kind: StoredFileKind }[]
> {
  await ensureCodeFileSchema();
  const rows = await db
    .select({
      path: codeWorkspaceFiles.path,
      content: codeWorkspaceFiles.content,
      encoding: codeWorkspaceFiles.encoding,
      kind: codeWorkspaceFiles.kind,
      syncedAt: codeWorkspaceFiles.syncedAt,
    })
    .from(codeWorkspaceFiles)
    .where(eq(codeWorkspaceFiles.workspaceId, workspaceId));
  return rows
    .filter((row) => isPending(row))
    .map((row) => ({
      path: row.path,
      content: row.content,
      encoding: row.encoding === "base64" ? "base64" : "utf8",
      kind: row.kind === "directory" ? "directory" : "file",
    }));
}

export async function deleteStoredWorkspaceFile(
  workspaceId: string,
  target: string,
): Promise<void> {
  await ensureCodeFileSchema();
  const path = normalizePath(target);
  if (!path) return;
  await db
    .delete(codeWorkspaceFiles)
    .where(
      and(
        eq(codeWorkspaceFiles.workspaceId, workspaceId),
        eq(codeWorkspaceFiles.path, path),
      ),
    );
  // Removing a directory removes everything inside it.
  await db
    .delete(codeWorkspaceFiles)
    .where(
      and(
        eq(codeWorkspaceFiles.workspaceId, workspaceId),
        sql`${codeWorkspaceFiles.path} LIKE ${`${path}/%`}`,
      ),
    );
}

/** Move a durable file to a new path, keeping its content and pending state. */
export async function renameStoredWorkspaceFile(
  workspaceId: string,
  from: string,
  to: string,
): Promise<void> {
  await ensureCodeFileSchema();
  const source = normalizePath(from);
  const target = normalizePath(to);
  if (!source || !target) throw new Error("That file path is not allowed.");
  const rows = await db
    .select()
    .from(codeWorkspaceFiles)
    .where(
      and(
        eq(codeWorkspaceFiles.workspaceId, workspaceId),
        eq(codeWorkspaceFiles.path, source),
      ),
    )
    .limit(1);
  const row = rows[0];
  if (!row) return;
  await db
    .insert(codeWorkspaceFiles)
    .values({
      workspaceId,
      path: target,
      content: row.content,
      encoding: row.encoding,
      kind: row.kind,
      sizeBytes: row.sizeBytes,
      updatedAt: new Date(),
      syncedAt: row.syncedAt,
    })
    .onConflictDoUpdate({
      target: [codeWorkspaceFiles.workspaceId, codeWorkspaceFiles.path],
      set: {
        content: row.content,
        encoding: row.encoding,
        kind: row.kind,
        sizeBytes: row.sizeBytes,
        updatedAt: new Date(),
        syncedAt: row.syncedAt,
      },
    });
  await deleteStoredWorkspaceFile(workspaceId, source);
}

/** Every file the durable store holds for a workspace, as a flat list. */
export async function listAllStoredWorkspaceFiles(
  workspaceId: string,
): Promise<{ path: string; size: number }[]> {
  await ensureCodeFileSchema();
  const rows = await db
    .select({
      path: codeWorkspaceFiles.path,
      kind: codeWorkspaceFiles.kind,
      sizeBytes: codeWorkspaceFiles.sizeBytes,
    })
    .from(codeWorkspaceFiles)
    .where(eq(codeWorkspaceFiles.workspaceId, workspaceId));
  return rows
    .filter((row) => row.kind !== "directory")
    .map((row) => ({ path: row.path, size: row.sizeBytes }))
    .sort((left, right) => left.path.localeCompare(right.path));
}

/** How many files the durable store holds for a workspace. */
export async function countStoredWorkspaceFiles(
  workspaceId: string,
): Promise<number> {
  await ensureCodeFileSchema();
  const rows = await db
    .select({ path: codeWorkspaceFiles.path })
    .from(codeWorkspaceFiles)
    .where(eq(codeWorkspaceFiles.workspaceId, workspaceId));
  return rows.length;
}

/** Put durable DB edits back into a newly cloned sandbox. */
export async function restoreWorkspaceFiles(
  context: CodeRuntimeContext,
  workspaceId: string,
): Promise<void> {
  const marker = await context
    .run("test -f .rocko/files-restored-v1 && echo yes || true", {
      cwd: context.directory,
      timeoutMs: 10_000,
    })
    .catch(() => null);
  if (marker?.stdout.trim() === "yes") return;

  const rows = await db
    .select()
    .from(codeWorkspaceFiles)
    .where(eq(codeWorkspaceFiles.workspaceId, workspaceId));
  const chunks: Buffer[] = [];
  const pending: string[] = [];
  const directories: string[] = [];
  for (const row of rows) {
    if (row.path.length > 500) continue;
    if (row.kind === "directory") {
      directories.push(row.path);
      continue;
    }
    const bytes =
      row.encoding === "base64"
        ? Buffer.from(row.content, "base64")
        : Buffer.from(row.content, "utf8");
    if (bytes.length > MAX_FILE_BYTES) continue;
    chunks.push(...tarEntry(row.path, bytes));
    if (isPending(row)) pending.push(row.path);
  }
  chunks.push(Buffer.alloc(1024));

  await context.run("mkdir -p .rocko", {
    cwd: context.directory,
    timeoutMs: 10_000,
  });
  if (directories.length > 0) {
    await context.run(
      `mkdir -p ${directories.map((entry) => shellQuote(entry)).join(" ")}`,
      { cwd: context.directory, timeoutMs: 30_000 },
    );
  }
  if (chunks.length > 2) {
    const tar = gzipSync(Buffer.concat(chunks));
    await context.writeFile(
      `${context.directory}/.rocko/files-restore.tar.gz`,
      new Uint8Array(tar),
    );
    await context.run(
      "tar -xzf .rocko/files-restore.tar.gz -C . && rm -f .rocko/files-restore.tar.gz",
      { cwd: context.directory, timeoutMs: 60_000 },
    );
  }
  await context.run(": > .rocko/files-restored-v1", {
    cwd: context.directory,
    timeoutMs: 10_000,
  });
  // The sandbox now holds these files, so they are no longer pending.
  for (const filePath of pending) {
    await markStoredWorkspaceFileSynced(workspaceId, filePath);
  }
  for (const directory of directories) {
    await markStoredWorkspaceFileSynced(workspaceId, directory);
  }
}

/**
 * Push only the files the sandbox has not confirmed yet. Used when the
 * sandbox is reachable again after an outage, so edits made while it was down
 * land in the working tree before the agent touches it.
 */
export async function flushPendingWorkspaceFiles(
  context: CodeRuntimeContext,
  workspaceId: string,
): Promise<{ pushed: number }> {
  const pending = await listPendingWorkspaceFiles(workspaceId);
  let pushed = 0;
  for (const file of pending) {
    const target = `${context.directory}/${file.path}`;
    if (file.kind === "directory") {
      await context.run(`mkdir -p ${shellQuote(target)}`, {
        cwd: context.directory,
        timeoutMs: 15_000,
      });
      await markStoredWorkspaceFileSynced(workspaceId, file.path);
      pushed += 1;
      continue;
    }
    const bytes =
      file.encoding === "base64"
        ? Buffer.from(file.content, "base64")
        : Buffer.from(file.content, "utf8");
    await context.run(`mkdir -p ${shellQuote(path.dirname(target))}`, {
      cwd: context.directory,
      timeoutMs: 15_000,
    });
    await context.writeFile(target, new Uint8Array(bytes));
    await markStoredWorkspaceFileSynced(workspaceId, file.path);
    pushed += 1;
  }
  return { pushed };
}
