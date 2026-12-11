import type {
  CodeDiffSummary,
  CodeMessageInfo,
  CodePart,
  CodeRun,
  CodeSearchHit,
  CodeServerEvent,
  CodeSessionInfo,
  CodeShipResult,
  CodeStatus,
  CodeTodo,
  CodeWorkspace,
  GitHubBranch,
  GitHubRepo,
} from "@shared/rocko-code/types";

export class CodeRequestError extends Error {
  readonly status: number;

  constructor(message: string, status = 0) {
    super(message);
    this.name = "CodeRequestError";
    this.status = status;
  }
}

async function readError(response: Response): Promise<CodeRequestError> {
  try {
    const payload = (await response.json()) as { message?: unknown };
    if (typeof payload.message === "string" && payload.message.trim()) {
      return new CodeRequestError(payload.message.trim(), response.status);
    }
  } catch {
  }
  if (response.status === 401) return new CodeRequestError("Sign in to use Rocko Code.", 401);
  if (response.status === 429) {
    return new CodeRequestError("You are moving too fast. Try again in a minute.", 429);
  }
  return new CodeRequestError("Rocko Code could not complete that request.", response.status);
}

async function request<T>(
  path: string,
  init?: RequestInit,
): Promise<T> {
  let response: Response;
  try {
    response = await fetch(path, {
      ...init,
      credentials: "same-origin",
      cache: "no-store",
      headers: {
        ...(init?.body ? { "Content-Type": "application/json" } : {}),
        ...(init?.headers ?? {}),
      },
    });
  } catch {
    throw new CodeRequestError("Rocko Code could not reach the server.", 0);
  }
  if (!response.ok) throw await readError(response);
  return (await response.json()) as T;
}

export function loadCodeStatus(): Promise<CodeStatus> {
  return request<CodeStatus>("/api/code/status");
}

export function disconnectGitHub(): Promise<{ ok: boolean }> {
  return request("/api/code/github", { method: "DELETE" });
}

export function loadGitHubRepos(): Promise<{
  repos: GitHubRepo[];
  installations: CodeStatus["installations"];
}> {
  return request("/api/code/github/repos");
}

export function loadBranches(
  owner: string,
  repo: string,
): Promise<{ branches: GitHubBranch[]; defaultBranch: string }> {
  return request(
    `/api/code/github/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/branches`,
  );
}

export function loadCodeWorkspaces(): Promise<{ workspaces: CodeWorkspace[] }> {
  return request("/api/code/workspaces");
}

export function getCodeWorkspace(id: string): Promise<{ workspace: CodeWorkspace }> {
  return request(`/api/code/workspaces/${encodeURIComponent(id)}`);
}

export function createCodeWorkspace(
  repoFullName: string,
  branch: string,
): Promise<{ workspace: CodeWorkspace }> {
  return request("/api/code/workspaces", {
    method: "POST",
    body: JSON.stringify({ repoFullName, branch }),
  });
}

export function createCodeWorkspaceFromUrl(
  url: string,
  branch?: string,
): Promise<{ workspace: CodeWorkspace }> {
  return request("/api/code/workspaces/url", {
    method: "POST",
    body: JSON.stringify({ url, ...(branch ? { branch } : {}) }),
  });
}

export function runCodeWorkspace(id: string): Promise<{ workspace: CodeWorkspace }> {
  return request(`/api/code/workspaces/${encodeURIComponent(id)}/run`, {
    method: "POST",
  });
}

export function stopCodeWorkspaceRun(id: string): Promise<{ workspace: CodeWorkspace }> {
  return request(`/api/code/workspaces/${encodeURIComponent(id)}/stop-run`, {
    method: "POST",
  });
}

export function loadCodeRunLogs(id: string): Promise<{ log: string }> {
  return request(`/api/code/workspaces/${encodeURIComponent(id)}/run-logs`);
}

export function loadCodeRuns(id: string): Promise<{ runs: CodeRun[] }> {
  return request(`/api/code/workspaces/${encodeURIComponent(id)}/runs`);
}

export function clearCodeRuns(id: string): Promise<{ cleared: number }> {
  return request(`/api/code/workspaces/${encodeURIComponent(id)}/runs`, {
    method: "DELETE",
  });
}

export function runWorkspaceShell(
  id: string,
  command: string,
  cwd = "",
): Promise<{ stdout: string; stderr: string; exitCode: number }> {
  return request(`/api/code/workspaces/${encodeURIComponent(id)}/shell`, {
    method: "POST",
    body: JSON.stringify({ command, ...(cwd ? { cwd } : {}) }),
  });
}

export function createCodeTerminalTicket(
  id: string,
): Promise<{ ticket: string; expiresAt: number }> {
  return request(`/api/code/workspaces/${encodeURIComponent(id)}/terminal`, {
    method: "POST",
  });
}

export function runClaudeCode(
  id: string,
  text: string,
  sessionId?: string | null,
): Promise<{ sessionId: string; text: string; command?: string | null }> {
  return request(`/api/code/workspaces/${encodeURIComponent(id)}/agents/claude`, {
    method: "POST",
    body: JSON.stringify({ text, ...(sessionId ? { sessionId } : {}) }),
  });
}

export function deleteCodeWorkspace(id: string): Promise<{ ok: boolean }> {
  return request(`/api/code/workspaces/${encodeURIComponent(id)}`, {
    method: "DELETE",
  });
}

export function wakeCodeWorkspace(id: string): Promise<{ workspace: CodeWorkspace }> {
  return request(`/api/code/workspaces/${encodeURIComponent(id)}/wake`, {
    method: "POST",
  });
}

export function sleepCodeWorkspace(id: string): Promise<{ ok: boolean }> {
  return request(`/api/code/workspaces/${encodeURIComponent(id)}/sleep`, {
    method: "POST",
  });
}

export function loadCodeSessions(id: string): Promise<{
  sessions: CodeSessionInfo[];
  activeSessionId: string | null;
}> {
  return request(`/api/code/workspaces/${encodeURIComponent(id)}/sessions`);
}

export function createCodeSession(
  id: string,
  title?: string,
): Promise<{ session: CodeSessionInfo }> {
  return request(`/api/code/workspaces/${encodeURIComponent(id)}/sessions`, {
    method: "POST",
    body: JSON.stringify(title ? { title } : {}),
  });
}

export interface CodeMessagesPayload {
  sessionId: string;
  messages: { info: CodeMessageInfo; parts: CodePart[] }[];
  todos: CodeTodo[];
  diff: CodeDiffSummary[];
}

export function loadCodeMessages(
  id: string,
  sessionId?: string | null,
): Promise<CodeMessagesPayload> {
  const query = sessionId ? `?session=${encodeURIComponent(sessionId)}` : "";
  return request(
    `/api/code/workspaces/${encodeURIComponent(id)}/messages${query}`,
  );
}

export function sendCodePrompt(
  id: string,
  input: {
    text: string;
    sessionId?: string | null;
    model?: string;
    agent?: "ask" | "build" | "plan";
    variant?: "none" | "low" | "high" | "max";
    attachments?: { filename?: string; mime: string; url: string }[];
  },
): Promise<{ ok: boolean; sessionId: string }> {
  return request(`/api/code/workspaces/${encodeURIComponent(id)}/prompt`, {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export function abortCodeRun(
  id: string,
  sessionId?: string | null,
): Promise<{ ok: boolean }> {
  return request(`/api/code/workspaces/${encodeURIComponent(id)}/abort`, {
    method: "POST",
    body: JSON.stringify({ sessionId }),
  });
}

export function decideCodePermission(
  id: string,
  permissionId: string,
  response: "once" | "always" | "reject",
  sessionId?: string | null,
): Promise<{ ok: boolean }> {
  return request(
    `/api/code/workspaces/${encodeURIComponent(id)}/permissions/${encodeURIComponent(permissionId)}`,
    {
      method: "POST",
      body: JSON.stringify({ response, sessionId }),
    },
  );
}

export interface CodeFileEntry {
  name: string;
  path: string;
  type: "file" | "directory";
  ignored: boolean;
  size?: number;
}

export interface CodeFilesPayload {
  files: CodeFileEntry[];
  /** Where the listing came from: the live sandbox or the saved mirror. */
  origin?: "live" | "saved" | "empty";
  /** The sandbox could not be reached, so this listing is the saved copy. */
  sandboxOffline?: boolean;
  message?: string | null;
}

export function loadCodeFiles(
  id: string,
  path?: string,
): Promise<CodeFilesPayload> {
  const query = path ? `?path=${encodeURIComponent(path)}` : "";
  return request(`/api/code/workspaces/${encodeURIComponent(id)}/files${query}`);
}

export function loadCodeFile(
  id: string,
  path: string,
): Promise<{
  content: string;
  diff?: string;
  type?: string;
  origin?: "live" | "saved" | "empty";
  sandboxOffline?: boolean;
}> {
  return request(
    `/api/code/workspaces/${encodeURIComponent(id)}/file?path=${encodeURIComponent(path)}`,
  );
}

export function searchCodeWorkspace(
  id: string,
  query: string,
): Promise<{ results: CodeSearchHit[] }> {
  return request(
    `/api/code/workspaces/${encodeURIComponent(id)}/search?q=${encodeURIComponent(query)}`,
  );
}

export function saveCodeFile(
  id: string,
  path: string,
  content: string,
): Promise<{
  ok: boolean;
  /** False when the edit was saved but has not reached the sandbox yet. */
  applied?: boolean;
  sandboxOffline?: boolean;
  message?: string | null;
}> {
  return request(`/api/code/workspaces/${encodeURIComponent(id)}/file`, {
    method: "PUT",
    body: JSON.stringify({ path, content }),
  });
}

export function loadCodeDiff(
  id: string,
  sessionId?: string | null,
): Promise<{ diff: CodeDiffSummary[] }> {
  const query = sessionId ? `?session=${encodeURIComponent(sessionId)}` : "";
  return request(
    `/api/code/workspaces/${encodeURIComponent(id)}/diff${query}`,
  );
}

export function loadCodeFileDiff(
  id: string,
  path: string,
): Promise<{ diff: string }> {
  return request(
    `/api/code/workspaces/${encodeURIComponent(id)}/file-diff?path=${encodeURIComponent(path)}`,
  );
}

export function shipCodeWorkspace(
  id: string,
  title: string,
  body?: string,
): Promise<CodeShipResult> {
  return request(`/api/code/workspaces/${encodeURIComponent(id)}/ship`, {
    method: "POST",
    body: JSON.stringify({ title, body }),
  });
}

export function parseCodeEvent(data: string): CodeServerEvent | null {
  try {
    const parsed = JSON.parse(data) as CodeServerEvent;
    if (
      parsed &&
      typeof parsed === "object" &&
      typeof parsed.type === "string" &&
      typeof parsed.seq === "number"
    ) {
      return parsed;
    }
  } catch {
    return null;
  }
  return null;
}
