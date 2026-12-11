import path from "node:path";
import type { CodeWorkspace } from "../../../shared/rocko-code/types";
import {
  countStoredWorkspaceFiles,
  deleteStoredWorkspaceFile,
  listStoredWorkspaceFiles,
  markStoredWorkspaceFileSynced,
  readStoredWorkspaceFile,
  renameStoredWorkspaceFile,
  saveStoredWorkspaceDirectory,
  saveStoredWorkspaceFile,
  syncWorkspaceFilesSoon,
  type WorkspaceFileEntry,
} from "./file-store";
import { ensureWorkspaceRuntime } from "./opencode";
import { codeRuntime, type CodeRuntimeContext } from "./runtime";

/**
 * Where a file listing came from.
 *
 * - `live`   the sandbox answered and the tree is current.
 * - `saved`  the durable mirror answered. It is the source of truth for the
 *            tree, so browsing never depends on the sandbox being up.
 * - `empty`  neither source has anything yet.
 */
export type FileOrigin = "live" | "saved" | "empty";

export interface WorkspaceFileListing {
  files: WorkspaceFileEntry[];
  origin: FileOrigin;
  /** The sandbox could not be reached, so this listing is the saved copy. */
  sandboxOffline: boolean;
  /** Why the sandbox is unavailable, when it is. */
  message: string | null;
}

export interface WorkspaceFileContent {
  content: string;
  type: string;
  diff?: string;
  origin: FileOrigin;
  sandboxOffline: boolean;
}

export interface WorkspaceFileWriteResult {
  ok: true;
  /** True when the change reached the sandbox working tree. */
  applied: boolean;
  sandboxOffline: boolean;
  message: string | null;
}

const READ_TIMEOUT_MS = 10_000;
const PROVISION_TIMEOUT_MS = 45_000;

function relativePath(value: string): string | null {
  const clean = value.replace(/\\/g, "/").replace(/^\.?\//, "").replace(/\/+$/g, "");
  if (!clean || clean.startsWith("/")) return null;
  if (clean.split("/").some((part) => !part || part === "." || part === "..")) return null;
  return clean;
}

/**
 * A path to list. The empty string is the workspace root, which is a valid
 * target, so it is allowed through where a file path is not.
 */
function relativeDirectory(value: string): string | null {
  if (!value.trim()) return "";
  return relativePath(value);
}

function shellQuote(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`;
}

/**
 * The runtime context for a workspace if this process already has a live
 * sandbox for it. Returns null rather than booting a sandbox: the durable
 * mirror exists so that browsing files never requires one.
 */
export function liveContext(workspaceId: string): CodeRuntimeContext | null {
  return codeRuntime().peek?.(workspaceId) ?? null;
}

/**
 * Run work with a deadline. Returns null when the deadline passes or the work
 * fails, so a wedged sandbox cannot hold a request open.
 */
async function within<T>(work: Promise<T>, ms: number): Promise<T | null> {
  let timer: NodeJS.Timeout | undefined;
  const guard = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), ms);
    timer.unref?.();
  });
  try {
    return (await Promise.race([work.catch(() => null), guard])) ?? null;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export function offlineMessage(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error ?? "");
  if (/not configured/i.test(message)) {
    return "The sandbox is not configured on this deployment.";
  }
  if (/credential|unauthorized|forbidden|\b401\b|\b403\b/i.test(message)) {
    return "The sandbox rejected its credentials.";
  }
  if (/capacity|\b503\b|too many/i.test(message)) {
    return "The sandbox is at capacity. Try again in a moment.";
  }
  return "The sandbox is unavailable right now.";
}

/**
 * List a directory of a workspace.
 *
 * The durable mirror is the primary source: it answers in milliseconds and it
 * answers even when the sandbox provider is down, at capacity or has lost its
 * credentials. A live sandbox refreshes the mirror in the background so the
 * tree stays current without the browser waiting on the sandbox.
 */
export async function listWorkspaceFiles(
  workspace: CodeWorkspace,
  userId: string,
  target = "",
): Promise<WorkspaceFileListing> {
  const relative = relativeDirectory(target);
  if (relative === null) {
    return { files: [], origin: "empty", sandboxOffline: false, message: null };
  }

  const seeded = (await countStoredWorkspaceFiles(workspace.id)) > 0;
  if (seeded) {
    const saved = await listStoredWorkspaceFiles(workspace.id, relative);
    const context = liveContext(workspace.id);
    if (context) void syncWorkspaceFilesSoon(context, workspace.id).catch(() => undefined);
    return { files: saved, origin: "saved", sandboxOffline: false, message: null };
  }

  // Nothing has been mirrored yet. A workspace that never reached the sandbox
  // has to be provisioned once before it has files.
  if (workspace.status === "error") {
    return {
      files: [],
      origin: "empty",
      sandboxOffline: true,
      message:
        workspace.lastError ||
        "This workspace could not start, so its files are not available yet.",
    };
  }
  if (workspace.status === "sleeping") {
    return {
      files: [],
      origin: "empty",
      sandboxOffline: true,
      message: "This workspace is paused. Start it to load its files.",
    };
  }

  const context = await provision(workspace, userId);
  if (context) {
    // Answer from the sandbox right away and fill the mirror in the
    // background, so the first open of a workspace is not held up by a
    // full-tree copy.
    const live = await liveListing(context, relative);
    void syncWorkspaceFilesSoon(context, workspace.id).catch(() => undefined);
    if (live && live.length > 0) {
      return { files: live, origin: "live", sandboxOffline: false, message: null };
    }
  }

  return {
    files: [],
    origin: "empty",
    sandboxOffline: true,
    message: "The sandbox is unavailable, so this workspace has no files to show yet.",
  };
}

async function provision(
  workspace: CodeWorkspace,
  userId: string,
): Promise<CodeRuntimeContext | null> {
  return within(
    ensureWorkspaceRuntime(workspace, userId).catch(() => null),
    PROVISION_TIMEOUT_MS,
  );
}

async function liveListing(
  context: CodeRuntimeContext,
  relative: string,
): Promise<WorkspaceFileEntry[] | null> {
  // Prefer the same file set the mirror uses, so the tree does not change
  // shape when the mirror takes over from the sandbox.
  const scope = relative || ".";
  const listed = await within(
    context.run(
      `git ls-files -z --cached --others --exclude-standard -- ${shellQuote(scope)}`,
      { cwd: context.directory, timeoutMs: READ_TIMEOUT_MS },
    ),
    READ_TIMEOUT_MS + 2_000,
  );
  if (listed && listed.exitCode === 0) {
    return treeFromPaths(splitNul(listed.stdout), relative);
  }

  // No git repository: fall back to a plain directory listing.
  const target = relative
    ? path.posix.join(context.directory, relative)
    : context.directory;
  const result = await within(
    context.run(
      `find ${shellQuote(target)} -maxdepth 1 -mindepth 1 -not -name node_modules -not -name .git -not -name .rocko -not -name dist -not -name coverage -not -name .next -printf '%y\\t%s\\t%f\\n' 2>/dev/null | sort`,
      { cwd: context.directory, timeoutMs: READ_TIMEOUT_MS },
    ),
    READ_TIMEOUT_MS + 2_000,
  );
  if (!result || result.exitCode !== 0) return null;
  const entries: WorkspaceFileEntry[] = [];
  for (const line of result.stdout.split("\n")) {
    if (!line) continue;
    const [type, size, name] = line.split("\t");
    if (!name) continue;
    entries.push({
      name,
      path: relative ? `${relative}/${name}` : name,
      type: type === "d" ? "directory" : "file",
      ignored: false,
      size: Number(size) || 0,
    });
  }
  return entries.sort((left, right) => {
    if (left.type !== right.type) return left.type === "directory" ? -1 : 1;
    return left.name.localeCompare(right.name);
  });
}

function splitNul(value: string): string[] {
  return value.split("\0").filter(Boolean);
}

/** Build one directory level out of a flat list of repository paths. */
function treeFromPaths(paths: string[], relative: string): WorkspaceFileEntry[] {
  const prefix = relative ? `${relative}/` : "";
  const children = new Map<string, WorkspaceFileEntry>();
  for (const raw of paths) {
    if (prefix && !raw.startsWith(prefix)) continue;
    const rest = prefix ? raw.slice(prefix.length) : raw;
    if (!rest) continue;
    const slash = rest.indexOf("/");
    const name = slash === -1 ? rest : rest.slice(0, slash);
    if (!name || children.has(name)) continue;
    children.set(name, {
      name,
      path: prefix ? `${prefix}${name}` : name,
      type: slash === -1 ? "file" : "directory",
      ignored: false,
      size: 0,
    });
  }
  return [...children.values()].sort((left, right) => {
    if (left.type !== right.type) return left.type === "directory" ? -1 : 1;
    return left.name.localeCompare(right.name);
  });
}

/**
 * Read a file.
 *
 * A live sandbox gives the freshest content. The durable mirror answers when
 * the sandbox is down, so the editor keeps working through an outage.
 */
export async function readWorkspaceFile(
  workspace: CodeWorkspace,
  target: string,
): Promise<WorkspaceFileContent | null> {
  const relative = relativePath(target);
  if (!relative) return null;

  const context = liveContext(workspace.id);
  if (context) {
    const live = await liveContent(context, relative);
    if (live !== null) {
      void saveStoredWorkspaceFile(workspace.id, relative, live.content, true).catch(
        () => undefined,
      );
      return { ...live, origin: "live", sandboxOffline: false };
    }
  }

  const saved = await readStoredWorkspaceFile(workspace.id, relative);
  if (!saved || saved.kind === "directory") return null;
  return {
    content: saved.content,
    type: saved.type === "binary" ? "binary" : "text",
    origin: "saved",
    sandboxOffline: false,
  };
}

async function liveContent(
  context: CodeRuntimeContext,
  relative: string,
): Promise<{ content: string; type: string } | null> {
  const target = path.posix.join(context.directory, relative);
  return within(
    context.readFile(target).then((content) => ({ content, type: "text" })),
    READ_TIMEOUT_MS,
  );
}

/**
 * Save a file.
 *
 * The durable mirror is written first so the edit is never lost, then the
 * change is pushed into the sandbox working tree. When the sandbox is down the
 * edit stays pending and is flushed the next time the sandbox is reachable.
 */
export async function writeWorkspaceFile(
  workspace: CodeWorkspace,
  target: string,
  content: string,
): Promise<WorkspaceFileWriteResult> {
  const relative = relativePath(target);
  if (!relative) throw new Error("That file path is not allowed.");

  await saveStoredWorkspaceFile(workspace.id, relative, content, false);

  const context = liveContext(workspace.id);
  if (!context) {
    return {
      ok: true,
      applied: false,
      sandboxOffline: true,
      message:
        "Saved. The sandbox is offline, so this change will be applied when it reconnects.",
    };
  }

  try {
    const absolute = path.posix.join(context.directory, relative);
    await context.run(`mkdir -p ${shellQuote(path.posix.dirname(absolute))}`, {
      cwd: context.directory,
      timeoutMs: 15_000,
    });
    await context.writeFile(absolute, content);
    await markStoredWorkspaceFileSynced(workspace.id, relative);
    return { ok: true, applied: true, sandboxOffline: false, message: null };
  } catch (error) {
    return {
      ok: true,
      applied: false,
      sandboxOffline: true,
      message: `Saved, but the sandbox is unavailable right now (${offlineMessage(error)}).`,
    };
  }
}

/** Create a directory in the durable mirror and in the sandbox. */
export async function writeWorkspaceDirectory(
  workspace: CodeWorkspace,
  target: string,
): Promise<WorkspaceFileWriteResult> {
  const relative = relativePath(target);
  if (!relative) throw new Error("That file path is not allowed.");

  await saveStoredWorkspaceDirectory(workspace.id, relative, false);

  const context = liveContext(workspace.id);
  if (!context) {
    return {
      ok: true,
      applied: false,
      sandboxOffline: true,
      message:
        "Created. The sandbox is offline, so this folder will be applied when it reconnects.",
    };
  }
  try {
    const absolute = path.posix.join(context.directory, relative);
    await context.run(`mkdir -p ${shellQuote(absolute)}`, {
      cwd: context.directory,
      timeoutMs: 15_000,
    });
    await markStoredWorkspaceFileSynced(workspace.id, relative);
    return { ok: true, applied: true, sandboxOffline: false, message: null };
  } catch (error) {
    return {
      ok: true,
      applied: false,
      sandboxOffline: true,
      message: `Created, but the sandbox is unavailable right now (${offlineMessage(error)}).`,
    };
  }
}

/** Delete a file or folder from the durable mirror and the sandbox. */
export async function deleteWorkspaceFile(
  workspace: CodeWorkspace,
  target: string,
): Promise<WorkspaceFileWriteResult> {
  const relative = relativePath(target);
  if (!relative) throw new Error("That file path is not allowed.");

  await deleteStoredWorkspaceFile(workspace.id, relative);

  const context = liveContext(workspace.id);
  if (!context) {
    return {
      ok: true,
      applied: false,
      sandboxOffline: true,
      message:
        "Deleted. The sandbox is offline, so this change will be applied when it reconnects.",
    };
  }
  try {
    const absolute = path.posix.join(context.directory, relative);
    await context.run(`rm -rf ${shellQuote(absolute)}`, {
      cwd: context.directory,
      timeoutMs: 20_000,
    });
    return { ok: true, applied: true, sandboxOffline: false, message: null };
  } catch (error) {
    return {
      ok: true,
      applied: false,
      sandboxOffline: true,
      message: `Deleted, but the sandbox is unavailable right now (${offlineMessage(error)}).`,
    };
  }
}

/** Move a file or folder in the durable mirror and the sandbox. */
export async function renameWorkspaceFile(
  workspace: CodeWorkspace,
  from: string,
  to: string,
): Promise<WorkspaceFileWriteResult> {
  const source = relativePath(from);
  const target = relativePath(to);
  if (!source || !target) throw new Error("That file path is not allowed.");

  await renameStoredWorkspaceFile(workspace.id, source, target);

  const context = liveContext(workspace.id);
  if (!context) {
    return {
      ok: true,
      applied: false,
      sandboxOffline: true,
      message:
        "Renamed. The sandbox is offline, so this change will be applied when it reconnects.",
    };
  }
  try {
    const fromPath = path.posix.join(context.directory, source);
    const toPath = path.posix.join(context.directory, target);
    await context.run(
      `mkdir -p ${shellQuote(path.posix.dirname(toPath))} && mv ${shellQuote(fromPath)} ${shellQuote(toPath)}`,
      { cwd: context.directory, timeoutMs: 20_000 },
    );
    return { ok: true, applied: true, sandboxOffline: false, message: null };
  } catch (error) {
    return {
      ok: true,
      applied: false,
      sandboxOffline: true,
      message: `Renamed, but the sandbox is unavailable right now (${offlineMessage(error)}).`,
    };
  }
}
