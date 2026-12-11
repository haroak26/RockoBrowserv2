import type {
  CodeDiffSummary,
  CodeMessageInfo,
  CodePart,
  CodeSessionInfo,
  CodeTodo,
  CodeWorkspace,
} from "../../../shared/rocko-code/types";
import { installationToken } from "./github-app";
import { codeRuntime, type CodeRuntimeContext } from "./runtime";
import { updateCodeWorkspace } from "./workspaces";

export class OpencodeError extends Error {
  readonly status: number;

  constructor(message: string, status = 0) {
    super(message);
    this.name = "OpencodeError";
    this.status = status;
  }
}

function requestHeaders(context: CodeRuntimeContext, extra?: HeadersInit): HeadersInit {
  return {
    ...(context.authHeader ? { Authorization: context.authHeader } : {}),
    "x-opencode-directory": encodeURIComponent(context.directory),
    "x-daytona-skip-preview-warning": "true",
    ...(extra ?? {}),
  };
}

async function readFailure(response: Response): Promise<string> {
  try {
    const payload = (await response.json()) as {
      message?: unknown;
      error?: unknown;
    };
    if (typeof payload.message === "string" && payload.message.trim()) {
      return payload.message.trim();
    }
    if (typeof payload.error === "string" && payload.error.trim()) {
      return payload.error.trim();
    }
  } catch {
  }
  if (response.status === 401) return "The sandbox rejected the Rocko Code connection.";
  if (response.status === 404) return "That Rocko Code session was not found.";
  if (response.status === 409) return "Rocko Code is still working on the previous message.";
  return `opencode request failed (${response.status}).`;
}

export async function ensureWorkspaceRuntime(
  workspace: CodeWorkspace,
  userId: string,
  options: { shellOnly?: boolean } = {},
): Promise<CodeRuntimeContext> {
  return codeRuntime().ensure(
    {
      id: workspace.id,
      userId,
      repoOwner: workspace.repoOwner,
      repoName: workspace.repoName,
      repoFullName: workspace.repoFullName,
      branch: workspace.branch,
      sandboxId: workspace.sandboxId,
    },
    {
      getGitToken: () =>
        workspace.installationId
          ? installationToken(workspace.installationId)
          : Promise.resolve(""),
      onSandbox: async (sandboxId) => {
        if (workspace.sandboxId !== sandboxId) {
          await updateCodeWorkspace(workspace.id, { sandboxId });
        }
      },
      shellOnly: options.shellOnly,
    },
  );
}

/** Boot only the sandbox + repository, for a shell that must not need the agent. */
export async function ensureShellRuntime(
  workspace: CodeWorkspace,
  userId: string,
): Promise<CodeRuntimeContext> {
  return ensureWorkspaceRuntime(workspace, userId, { shellOnly: true });
}

export async function opencodeJson<T>(
  context: CodeRuntimeContext,
  route: string,
  init?: RequestInit,
): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`${context.baseUrl}${route}`, {
      ...init,
      headers: requestHeaders(context, {
        Accept: "application/json",
        ...(init?.body ? { "Content-Type": "application/json" } : {}),
        ...(init?.headers ?? {}),
      }),
      cache: "no-store",
    });
  } catch {
    throw new OpencodeError("The Rocko Code sandbox is unreachable.", 502);
  }
  if (!response.ok) throw new OpencodeError(await readFailure(response), response.status);
  if (response.status === 204) return undefined as T;
  return (await response.json()) as T;
}

export async function opencodeStream(
  context: CodeRuntimeContext,
  route: string,
  signal: AbortSignal,
): Promise<Response> {
  try {
    const response = await fetch(`${context.baseUrl}${route}`, {
      headers: requestHeaders(context, { Accept: "text/event-stream" }),
      signal,
      cache: "no-store",
    });
    if (!response.ok) throw new OpencodeError(await readFailure(response), response.status);
    return response;
  } catch (error) {
    if (error instanceof OpencodeError) throw error;
    throw new OpencodeError("The Rocko Code sandbox is unreachable.", 502);
  }
}

interface OpenCodeSessionRow {
  id: string;
  title: string;
  directory?: string;
  time?: { created?: number; updated?: number };
}

function toSession(row: OpenCodeSessionRow): CodeSessionInfo {
  return {
    id: row.id,
    title: row.title || "New session",
    directory: row.directory,
    createdAt: row.time?.created ?? Date.now(),
    updatedAt: row.time?.updated ?? row.time?.created ?? Date.now(),
  };
}

export async function listSessions(context: CodeRuntimeContext): Promise<CodeSessionInfo[]> {
  const rows = await opencodeJson<OpenCodeSessionRow[]>(context, "/session");
  const directory = context.directory.replace(/\/+$/, "");
  return rows
    .filter(
      (row) =>
        !row.directory ||
        row.directory.replace(/\/+$/, "") === directory,
    )
    .map(toSession)
    .sort((left, right) => right.updatedAt - left.updatedAt);
}

export async function createSession(
  context: CodeRuntimeContext,
  title: string,
): Promise<CodeSessionInfo> {
  const row = await opencodeJson<OpenCodeSessionRow>(context, "/session", {
    method: "POST",
    body: JSON.stringify({ title }),
  });
  return toSession(row);
}

export async function getSession(
  context: CodeRuntimeContext,
  sessionId: string,
): Promise<CodeSessionInfo> {
  const row = await opencodeJson<OpenCodeSessionRow>(
    context,
    `/session/${encodeURIComponent(sessionId)}`,
  );
  return toSession(row);
}

/**
 * The raw `Session.Info` object. Persisted verbatim so `opencode import` can
 * restore a thread in a fresh sandbox.
 */
export async function getSessionSnapshot(
  context: CodeRuntimeContext,
  sessionId: string,
): Promise<Record<string, unknown>> {
  return opencodeJson<Record<string, unknown>>(
    context,
    `/session/${encodeURIComponent(sessionId)}`,
  );
}

export async function exportSession(
  context: CodeRuntimeContext,
  sessionId: string,
): Promise<{
  info: Record<string, unknown>;
  messages: { info: CodeMessageInfo; parts: CodePart[] }[];
}> {
  const [info, messages] = await Promise.all([
    getSessionSnapshot(context, sessionId),
    listMessages(context, sessionId),
  ]);
  return { info, messages };
}

export async function promptSession(
  context: CodeRuntimeContext,
  sessionId: string,
  input: {
    text: string;
    model?: string;
    agent?: string;
    variant?: string;
    attachments?: { filename?: string; mime: string; url: string }[];
  },
): Promise<void> {
  const parts = [
    { type: "text", text: input.text },
    ...(input.attachments ?? []).map((attachment) => ({
      type: "file",
      mime: attachment.mime,
      ...(attachment.filename ? { filename: attachment.filename } : {}),
      url: attachment.url,
    })),
  ];
  await opencodeJson(
    context,
    `/session/${encodeURIComponent(sessionId)}/prompt_async`,
    {
      method: "POST",
      body: JSON.stringify({
        parts,
        ...(input.model
          ? { model: { providerID: "rocko", modelID: input.model } }
          : {}),
        ...(input.agent ? { agent: input.agent } : {}),
        ...(input.variant ? { variant: input.variant } : {}),
      }),
    },
  );
}

export async function abortSession(
  context: CodeRuntimeContext,
  sessionId: string,
): Promise<void> {
  await opencodeJson(context, `/session/${encodeURIComponent(sessionId)}/abort`, {
    method: "POST",
  });
}

export async function replyPermission(
  context: CodeRuntimeContext,
  sessionId: string,
  permissionId: string,
  response: "once" | "always" | "reject",
): Promise<void> {
  await opencodeJson(
    context,
    `/session/${encodeURIComponent(sessionId)}/permissions/${encodeURIComponent(permissionId)}`,
    {
      method: "POST",
      body: JSON.stringify({ response }),
    },
  );
}

export async function listMessages(
  context: CodeRuntimeContext,
  sessionId: string,
): Promise<{ info: CodeMessageInfo; parts: CodePart[] }[]> {
  return opencodeJson(
    context,
    `/session/${encodeURIComponent(sessionId)}/message`,
  );
}

export async function waitForSessionIdle(
  context: CodeRuntimeContext,
  sessionId: string,
  timeoutMs = 30 * 60_000,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  let seenBusy = false;
  await new Promise((resolve) => setTimeout(resolve, 750));
  while (Date.now() < deadline) {
    try {
      const statuses = await opencodeJson<Record<string, { type?: string }>>(
        context,
        "/session/status",
      );
      const status = statuses[sessionId]?.type;
      if (status === "busy" || status === "retry") seenBusy = true;
      if (status === "idle" || (!status && (seenBusy || Date.now() > deadline - timeoutMs + 5_000))) {
        return;
      }
    } catch {
      // The server is busy or restarting; keep waiting.
    }
    await new Promise((resolve) => setTimeout(resolve, 1_500));
  }
  throw new Error("The app build stage timed out.");
}

export async function listTodos(
  context: CodeRuntimeContext,
  sessionId: string,
): Promise<CodeTodo[]> {
  return opencodeJson(
    context,
    `/session/${encodeURIComponent(sessionId)}/todo`,
  );
}

interface OpenCodeDiffRow {
  file: string;
  additions: number;
  deletions: number;
}

export async function listDiff(
  context: CodeRuntimeContext,
  sessionId: string,
): Promise<CodeDiffSummary[]> {
  const rows = await opencodeJson<OpenCodeDiffRow[]>(
    context,
    `/session/${encodeURIComponent(sessionId)}/diff`,
  );
  return rows.map((row) => ({
    file: row.file,
    additions: row.additions,
    deletions: row.deletions,
  }));
}

export async function listFiles(
  context: CodeRuntimeContext,
  target = "",
): Promise<
  { name: string; path: string; type: "file" | "directory"; ignored: boolean }[]
> {
  // The current opencode FS API requires a path; "." means the workspace root.
  const params = new URLSearchParams({ path: target || "." });
  const rows = await opencodeJson<
    { name: string; path: string; type: "file" | "directory"; ignored: boolean }[]
  >(context, `/file${params.size ? `?${params.toString()}` : ""}`);
  return rows;
}

export async function readFileContent(
  context: CodeRuntimeContext,
  target: string,
): Promise<{ content: string; diff?: string; type?: string }> {
  const params = new URLSearchParams({ path: target });
  return opencodeJson(context, `/file/content?${params.toString()}`);
}

export async function fileDiff(
  context: CodeRuntimeContext,
  target: string,
): Promise<string> {
  const content = await readFileContent(context, target);
  return content.diff ?? "";
}
