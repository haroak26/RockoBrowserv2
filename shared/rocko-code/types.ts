export const CODE_WORKSPACE_STATUSES = [
  "creating",
  "cloning",
  "starting",
  "ready",
  "sleeping",
  "error",
] as const;

export type CodeWorkspaceStatus = (typeof CODE_WORKSPACE_STATUSES)[number];

export const CODE_RUN_STATUSES = ["stopped", "starting", "running", "error"] as const;
export type CodeRunStatus = (typeof CODE_RUN_STATUSES)[number];

export const CODE_AGENT_KINDS = ["opencode", "claude"] as const;
export type CodeAgentKind = (typeof CODE_AGENT_KINDS)[number];

export const CODE_MODES = ["ask", "build", "plan"] as const;
export type CodeMode = (typeof CODE_MODES)[number];

export interface CodeWorkspace {
  id: string;
  installationId: string;
  repoOwner: string;
  repoName: string;
  repoFullName: string;
  defaultBranch: string;
  branch: string;
  status: CodeWorkspaceStatus;
  statusDetail: string | null;
  lastError: string | null;
  activeSessionId: string | null;
  sandboxId: string | null;
  previewUrl: string | null;
  previewPort: number | null;
  runStatus: CodeRunStatus;
  runCommand: string | null;
  createdAt: string;
  updatedAt: string;
  lastOpenedAt: string | null;
}

export interface GitHubInstallationInfo {
  installationId: string;
  accountLogin: string;
  accountType: string;
  avatarUrl: string | null;
}

export interface GitHubRepo {
  id: number;
  name: string;
  fullName: string;
  owner: string;
  ownerAvatarUrl: string | null;
  private: boolean;
  defaultBranch: string;
  description: string | null;
  language: string | null;
  updatedAt: string | null;
  installationId: string;
}

export interface GitHubBranch {
  name: string;
  commitSha: string | null;
}

export interface CodeStatus {
  enabled: boolean;
  configured: boolean;
  githubConfigured: boolean;
  sandboxConfigured: boolean;
  sandboxProvider: "daytona" | "cloudflare" | null;
  sandboxError: string | null;
  /** Whether the sandbox can actually be reached right now. */
  sandboxHealth: SandboxHealth;
  llmConfigured: boolean;
  claudeConfigured: boolean;
  installations: GitHubInstallationInfo[];
  models: CodeModelOption[];
  defaultModel: string;
  installUrl: string | null;
  manageUrl: string | null;
}

export type SandboxHealthState =
  | "ok"
  | "not_configured"
  | "auth_rejected"
  | "unreachable"
  | "at_capacity";

export interface SandboxHealth {
  state: SandboxHealthState;
  provider: "daytona" | "cloudflare" | null;
  message: string | null;
  checkedAt: string;
}

export interface CodeModelOption {
  id: string;
  label: string;
  /** Reasoning efforts accepted by the model, when it supports reasoning. */
  efforts?: string[];
}

export interface CodeSessionInfo {
  id: string;
  title: string;
  directory?: string;
  createdAt: number;
  updatedAt: number;
}

/** One match from a workspace-wide text search. */
export interface CodeSearchHit {
  path: string;
  line: number;
  text: string;
}

export interface CodeRunInfo {
  runStatus: CodeRunStatus;
  previewUrl: string | null;
  previewPort: number | null;
  command: string | null;
  log: string | null;
}

/** One start → stop interval of a workspace's dev server. */
export interface CodeRun {
  id: string;
  status: CodeRunStatus;
  startedAt: string;
  readyAt: string | null;
  stoppedAt: string | null;
}

export interface CodeAgentResult {
  sessionId: string;
  text: string;
  command?: string | null;
}

export interface CodeTodo {
  id: string;
  content: string;
  status: string;
  priority: string;
}

export interface CodeDiffSummary {
  file: string;
  additions: number;
  deletions: number;
}

export interface CodeGitFileChange {
  path: string;
  /** Single-character status: A add, M modify, D delete, R rename, C copy, U untracked. */
  status: string;
  /** True when the change is staged in the index. */
  staged: boolean;
  additions: number;
  deletions: number;
}

export interface CodeGitCommit {
  hash: string;
  shortHash: string;
  subject: string;
  author: string;
  date: string;
}

export interface CodeGitStatus {
  branch: string;
  upstream: string;
  ahead: number;
  behind: number;
  remoteUrl: string | null;
  defaultBranch: string | null;
  files: CodeGitFileChange[];
  commits: CodeGitCommit[];
}

export interface CodeFileDiff extends CodeDiffSummary {
  before?: string;
  after?: string;
}

export interface CodePermission {
  id: string;
  type: string;
  pattern?: string | string[];
  sessionID: string;
  messageID: string;
  callID?: string;
  title: string;
  metadata?: Record<string, unknown>;
  time: { created: number };
}

export type CodeMessageError = {
  name?: string;
  message?: string;
  data?: { message?: string };
};

export interface CodeUserMessage {
  id: string;
  sessionID: string;
  role: "user";
  time: { created: number };
  agent?: string;
  model?: { providerID?: string; modelID?: string };
}

export interface CodeAssistantMessage {
  id: string;
  sessionID: string;
  role: "assistant";
  time: { created: number; completed?: number };
  parentID?: string;
  modelID?: string;
  providerID?: string;
  mode?: string;
  error?: CodeMessageError | null;
  cost?: number;
  tokens?: {
    input?: number;
    output?: number;
    reasoning?: number;
  };
}

export type CodeMessageInfo = CodeUserMessage | CodeAssistantMessage;

export interface CodeTextPart {
  id: string;
  sessionID: string;
  messageID: string;
  type: "text";
  text: string;
  synthetic?: boolean;
  ignored?: boolean;
  time?: { start: number; end?: number };
}

export interface CodeReasoningPart {
  id: string;
  sessionID: string;
  messageID: string;
  type: "reasoning";
  text: string;
  time?: { start: number; end?: number };
}

export interface CodeFilePart {
  id: string;
  sessionID: string;
  messageID: string;
  type: "file";
  mime: string;
  filename?: string;
  url: string;
}

export interface CodeToolState {
  status: "pending" | "running" | "completed" | "error";
  input?: Record<string, unknown>;
  raw?: string;
  title?: string;
  output?: string;
  error?: string;
  metadata?: Record<string, unknown>;
  time?: { start?: number; end?: number };
  attachments?: CodeFilePart[];
}

export interface CodeToolPart {
  id: string;
  sessionID: string;
  messageID: string;
  type: "tool";
  callID: string;
  tool: string;
  state: CodeToolState;
  metadata?: Record<string, unknown>;
}

export interface CodeStepPart {
  id: string;
  sessionID: string;
  messageID: string;
  type: "step-start" | "step-finish";
  reason?: string;
  cost?: number;
  tokens?: {
    input?: number;
    output?: number;
    reasoning?: number;
  };
  snapshot?: string;
}

export interface CodePatchPart {
  id: string;
  sessionID: string;
  messageID: string;
  type: "patch";
  hash: string;
  files: string[];
}

export interface CodeRetryPart {
  id: string;
  sessionID: string;
  messageID: string;
  type: "retry";
  attempt: number;
  error?: CodeMessageError;
  time?: { created: number };
}

export interface CodeSnapshotPart {
  id: string;
  sessionID: string;
  messageID: string;
  type: "snapshot";
  snapshot: string;
}

export interface CodeCompactionPart {
  id: string;
  sessionID: string;
  messageID: string;
  type: "compaction";
  auto: boolean;
}

export interface CodeSubtaskPart {
  id: string;
  sessionID: string;
  messageID: string;
  type: "subtask";
  prompt: string;
  description: string;
  agent: string;
}

export interface CodeAgentPart {
  id: string;
  sessionID: string;
  messageID: string;
  type: "agent";
  name: string;
}

export type CodePart =
  | CodeTextPart
  | CodeReasoningPart
  | CodeFilePart
  | CodeToolPart
  | CodeStepPart
  | CodePatchPart
  | CodeSnapshotPart
  | CodeRetryPart
  | CodeCompactionPart
  | CodeSubtaskPart
  | CodeAgentPart;

export type CodeSessionStatus =
  | { type: "idle" }
  | { type: "busy" }
  | { type: "retry"; attempt: number; message: string; next: number };

export type CodeOpencodeEvent =
  | { type: "message.updated"; properties: { info: CodeMessageInfo } }
  | {
      type: "message.removed";
      properties: { sessionID: string; messageID: string };
    }
  | {
      type: "message.part.updated";
      properties: { part: CodePart; delta?: string };
    }
  | {
      type: "message.part.delta";
      properties: {
        sessionID: string;
        messageID: string;
        partID: string;
        field: string;
        delta: string;
      };
    }
  | {
      type: "message.part.removed";
      properties: { sessionID: string; messageID: string; partID: string };
    }
  | { type: "permission.updated"; properties: CodePermission }
  | {
      type: "permission.replied";
      properties: {
        sessionID: string;
        permissionID: string;
        response: string;
      };
    }
  | {
      type: "session.status";
      properties: { sessionID: string; status: CodeSessionStatus };
    }
  | { type: "session.idle"; properties: { sessionID: string } }
  | {
      type: "session.error";
      properties: { sessionID?: string; error?: CodeMessageError };
    }
  | {
      type: "session.diff";
      properties: { sessionID: string; diff: CodeDiffSummary[] };
    }
  | {
      type: "todo.updated";
      properties: { sessionID: string; todos: CodeTodo[] };
    }
  | { type: "file.edited"; properties: { file: string } }
  | { type: "session.created"; properties: { info: CodeSessionInfo } }
  | { type: "session.updated"; properties: { info: CodeSessionInfo } };

export type CodeServerEvent =
  | { type: "connected"; seq: number; workspaceId: string }
  | { type: "workspace.status"; seq: number; workspace: CodeWorkspace }
  | { type: "heartbeat"; seq: number }
  | ({ seq: number } & CodeOpencodeEvent);

export interface CodePromptRequest {
  text: string;
  model?: string;
  agent?: CodeMode;
  variant?: string;
}

export interface CodeShipRequest {
  title: string;
  body?: string;
}

export interface CodeShipResult {
  url: string;
  branch: string;
  number: number | null;
  created: boolean;
}

export interface CodeCreateWorkspaceRequest {
  repoFullName: string;
  branch?: string;
}

export function codeRepoFullName(owner: string, repo: string): string {
  return `${owner}/${repo}`;
}

export function isSafeGitHubName(value: string): boolean {
  return /^[A-Za-z0-9_.-]{1,100}$/.test(value) && value !== "." && value !== "..";
}

export function parseCodeRepoFullName(value: string): {
  owner: string;
  repo: string;
} | null {
  const trimmed = value.trim();
  if (!trimmed.includes("/")) return null;
  const parts = trimmed.split("/");
  if (parts.length !== 2) return null;
  const [owner, repo] = parts;
  if (!owner || !repo) return null;
  if (!isSafeGitHubName(owner) || !isSafeGitHubName(repo)) return null;
  return { owner, repo };
}

/**
 * Parse a pasted GitHub repository reference into owner/repo and an optional
 * branch. Accepts full URLs, `github.com/owner/repo`, `git@github.com:...`
 * and bare `owner/repo` strings.
 */
export function parseGitHubRepoUrl(value: string): {
  owner: string;
  repo: string;
  branch?: string;
} | null {
  let raw = value.trim();
  if (!raw) return null;
  if (/^https?:\/\//i.test(raw)) {
    try {
      const host = new URL(raw).hostname.toLowerCase();
      if (host !== "github.com" && host !== "www.github.com") return null;
    } catch {
      return null;
    }
  } else if (/^git@/i.test(raw) && !/^git@github\.com:/i.test(raw)) {
    return null;
  }
  raw = raw.replace(/^git@github\.com:/i, "");
  raw = raw.replace(/^https?:\/\//i, "");
  raw = raw.replace(/^www\./i, "");
  raw = raw.replace(/^github\.com\//i, "");
  raw = raw.replace(/\.git$/i, "");
  raw = raw.replace(/^\/+/, "");

  const [path] = raw.split(/[?#]/, 1);
  const segments = path.split("/").filter(Boolean);
  if (segments.length < 2) return null;
  const [owner, repo, ...rest] = segments;
  if (!owner || !repo) return null;
  if (!isSafeGitHubName(owner) || !isSafeGitHubName(repo)) return null;

  let branch: string | undefined;
  if (rest[0] === "tree" && rest.length > 1) {
    branch = rest.slice(1).join("/");
  }
  return { owner, repo: repo.replace(/\.git$/i, ""), ...(branch ? { branch } : {}) };
}
