import type { Express, Request, Response } from "express";
import { randomBytes } from "node:crypto";
import path from "node:path";
import { z } from "zod";
import type {
  CodeDiffSummary,
  CodeOpencodeEvent,
  CodeServerEvent,
  CodeWorkspace,
  GitHubRepo,
} from "../../shared/rocko-code/types";
import {
  parseCodeRepoFullName,
  parseGitHubRepoUrl,
} from "../../shared/rocko-code/types";
import {
  codeConfigured,
  codeEnabled,
  codeLlmConfigured,
  codeInstallUrl,
  codeManageUrl,
  codeMaxWorkspaces,
  codeModel,
  codeModels,
  githubAppConfigured,
  verifyCodeLlmToken,
} from "../lib/rocko-code/config";
import {
  createPullRequest,
  forgetInstallationToken,
  forgetRepoCache,
  getInstallation,
  GitHubAppError,
  installationToken,
  listBranches,
  listInstallationRepos,
} from "../lib/rocko-code/github-app";
import { codeModelsPayload, CodeLlmError, forwardOpencodeChat } from "../lib/rocko-code/llm";
import {
  codeModelEfforts,
  codeModelLabel,
  codeModelSupportsReasoning,
} from "../lib/rocko-code/opencode-config";
import {
  abortSession,
  createSession,
  ensureShellRuntime,
  ensureWorkspaceRuntime,
  fileDiff,
  listDiff,
  listMessages,
  listSessions,
  listTodos,
  OpencodeError,
  opencodeStream,
  promptSession,
  replyPermission,
} from "../lib/rocko-code/opencode";
import { parseSearchOutput } from "../lib/rocko-code/search";
import { codeRuntime } from "../lib/rocko-code/runtime";
import { issueCodeTerminalTicket } from "../lib/rocko-code/terminal";
import {
  clearRepoRunLogs,
  readRepoLog,
  startRepoRun,
  stopRepoRun,
} from "../lib/rocko-code/repo-run";
import {
  clearPastCodeRuns,
  finishActiveCodeRuns,
  listCodeRuns,
} from "../lib/rocko-code/runs";
import {
  ClaudeAgentError,
  claudeConfigured,
  runClaudeAgent,
} from "../lib/rocko-code/claude";
import {
  isSandboxConfigured,
  sandboxCredentialsError,
  sandboxHealth,
  sandboxProvider,
} from "../lib/sandbox";
import {
  getStoredWorkspaceSession,
  importStoredWorkspaceSession,
  listStoredWorkspaceSessions,
  syncWorkspaceSession,
  syncWorkspaceSessionSoon,
} from "../lib/rocko-code/session-store";
import { syncWorkspaceFilesSoon } from "../lib/rocko-code/file-store";
import {
  listWorkspaceFiles,
  readWorkspaceFile,
  writeWorkspaceFile,
} from "../lib/rocko-code/workspace-files";
import {
  countCodeWorkspaces,
  createCodeWorkspace,
  deleteAllInstallations,
  deleteInstallation,
  deleteCodeWorkspace,
  getCodeWorkspace,
  listCodeWorkspaces,
  listInstallations,
  markInterruptedWorkspaces,
  updateCodeWorkspace,
  upsertInstallation,
} from "../lib/rocko-code/workspaces";
import { apiRateLimiter, getPublicUrl, requireAuth } from "./helpers";

const param = (value: unknown): string => String(value ?? "").trim();

const createWorkspaceSchema = z.object({
  repoFullName: z.string().trim().min(3).max(200),
  branch: z.string().trim().min(1).max(200).optional(),
});

const createWorkspaceUrlSchema = z.object({
  url: z.string().trim().min(3).max(500),
  branch: z.string().trim().min(1).max(200).optional(),
});

const promptAttachmentSchema = z.object({
  filename: z.string().trim().max(200).optional(),
  mime: z.string().trim().max(80).regex(/^image\/(png|jpe?g|webp|gif)$/i),
  url: z
    .string()
    .trim()
    .max(8_000_000)
    .regex(/^data:image\/(png|jpe?g|webp|gif);base64,/i),
});

const promptSchema = z.object({
  text: z.string().trim().min(1).max(32_000),
  sessionId: z.string().trim().max(200).optional(),
  model: z.string().trim().max(120).optional(),
  agent: z.enum(["ask", "build", "plan"]).optional(),
  variant: z.enum(["none", "low", "high", "max"]).optional(),
  attachments: z.array(promptAttachmentSchema).max(4).optional(),
});

const permissionSchema = z.object({
  response: z.enum(["once", "always", "reject"]),
  sessionId: z.string().trim().max(200).optional(),
});

const shipSchema = z.object({
  title: z.string().trim().min(1).max(200),
  body: z.string().trim().max(10_000).optional(),
});

const sessionSchema = z.object({
  title: z.string().trim().min(1).max(160).optional(),
});

const claudeAgentSchema = z.object({
  text: z.string().trim().min(1).max(32_000),
  sessionId: z.string().trim().max(200).optional(),
});

const saveFileSchema = z.object({
  path: z.string().trim().min(1).max(400),
  content: z.string().max(2_000_000),
});

function safeRepoPath(value: string): string | null {
  const clean = value.replace(/\\/g, "/").replace(/^\.\//, "");
  if (!clean || clean.startsWith("/")) return null;
  if (clean.split("/").some((part) => !part || part === ".." || part === ".")) {
    return null;
  }
  return clean;
}

const runningRepoWorkspaces = new Set<string>();

type CodeSession = {
  codeGithubState?: { value: string; expiresAt: number };
};

type OpencodeSseEvent = {
  type?: string;
  properties?: Record<string, unknown>;
};

const LLM_WINDOW_MS = 60_000;
const LLM_MAX_REQUESTS = 240;
const llmHits = new Map<string, { count: number; resetAt: number }>();

function llmLimitAllows(key: string): boolean {
  const now = Date.now();
  const entry = llmHits.get(key);
  if (!entry || entry.resetAt <= now) {
    llmHits.set(key, { count: 1, resetAt: now + LLM_WINDOW_MS });
    return true;
  }
  if (entry.count >= LLM_MAX_REQUESTS) return false;
  entry.count += 1;
  return true;
}

function bearerToken(req: Request): string {
  const header = req.headers.authorization;
  if (typeof header === "string" && header.toLowerCase().startsWith("bearer ")) {
    return header.slice(7).trim();
  }
  return "";
}

function publicCodeUrl(req: Request, query = ""): string {
  return `${getPublicUrl(req)}/build/code${query}`;
}

function issueGithubState(req: Request): string {
  const state = randomBytes(24).toString("hex");
  (req.session as CodeSession).codeGithubState = {
    value: state,
    expiresAt: Date.now() + 10 * 60_000,
  };
  return state;
}

function consumeGithubState(req: Request, state: string): boolean {
  const session = req.session as CodeSession;
  const stored = session.codeGithubState;
  session.codeGithubState = undefined;
  return Boolean(
    stored &&
      stored.value === state &&
      stored.expiresAt > Date.now(),
  );
}

function errorMessage(error: unknown): string {
  if (error instanceof OpencodeError) return error.message;
  if (error instanceof ClaudeAgentError) return error.message;
  if (error instanceof GitHubAppError) return error.message;
  if (error instanceof Error) {
    const message = error.message
      .replace(/https:\/\/[^\s]*@github\.com/gi, "https://github.com")
      .slice(0, 500);
    if (/^unauthorized$/i.test(message) || /invalid credentials/i.test(message)) {
      return "Rocko Code's Sandbox rejected its credentials. Set a valid DAYTONA_API_KEY, then retry.";
    }
    return message;
  }
  return "Something went wrong.";
}

async function reposForUser(
  userId: string,
): Promise<{ repos: GitHubRepo[]; installations: Awaited<ReturnType<typeof listInstallations>> }> {
  const installations = await listInstallations(userId);
  const repos: GitHubRepo[] = [];
  const seen = new Set<string>();
  const removed = new Set<string>();
  for (const installation of installations) {
    try {
      const list = await listInstallationRepos(installation.installationId);
      for (const repo of list) {
        const key = repo.fullName.toLowerCase();
        if (seen.has(key)) continue;
        seen.add(key);
        repos.push(repo);
      }
    } catch (error) {
      if (error instanceof GitHubAppError && error.status === 404) {
        forgetInstallationToken(installation.installationId);
        forgetRepoCache(installation.installationId);
        await deleteInstallation(userId, installation.installationId);
        removed.add(installation.installationId);
      }
    }
  }
  repos.sort((left, right) =>
    (right.updatedAt ?? "").localeCompare(left.updatedAt ?? ""),
  );
  return {
    repos,
    installations: installations.filter(
      (installation) => !removed.has(installation.installationId),
    ),
  };
}

interface PublicRepoInfo {
  fullName: string;
  defaultBranch: string;
  private: boolean;
  description: string | null;
  language: string | null;
}

async function fetchPublicRepo(
  owner: string,
  repo: string,
): Promise<PublicRepoInfo | null> {
  let response: Awaited<ReturnType<typeof fetch>>;
  try {
    response = await fetch(
      `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`,
      {
        headers: {
          Accept: "application/vnd.github+json",
          "User-Agent": "rocko-code",
          "X-GitHub-Api-Version": "2022-11-28",
        },
        signal: AbortSignal.timeout(10_000),
        cache: "no-store",
      },
    );
  } catch {
    return null;
  }
  if (response.status === 404) return null;
  if (!response.ok) {
    throw new GitHubAppError(
      response.status === 403
        ? "GitHub is rate limiting repository lookups. Try again in a minute, or connect the GitHub App."
        : "GitHub could not look up that repository.",
      response.status,
    );
  }
  const payload = (await response.json()) as {
    full_name?: unknown;
    default_branch?: unknown;
    private?: unknown;
    description?: unknown;
    language?: unknown;
  };
  if (typeof payload.full_name !== "string") return null;
  return {
    fullName: payload.full_name,
    defaultBranch:
      typeof payload.default_branch === "string" && payload.default_branch.trim()
        ? payload.default_branch.trim()
        : "main",
    private: payload.private === true,
    description: typeof payload.description === "string" ? payload.description : null,
    language: typeof payload.language === "string" ? payload.language : null,
  };
}

async function findRepo(
  userId: string,
  fullName: string,
): Promise<GitHubRepo | null> {
  const { repos } = await reposForUser(userId);
  const needle = fullName.toLowerCase();
  return repos.find((repo) => repo.fullName.toLowerCase() === needle) ?? null;
}

async function setStatus(
  workspaceId: string,
  status: "creating" | "cloning" | "starting" | "ready" | "sleeping" | "error",
  detail: string | null,
  error: string | null = null,
): Promise<void> {
  await updateCodeWorkspace(workspaceId, {
    status,
    statusDetail: detail,
    lastError: error,
  });
}

async function provisionWorkspace(
  workspace: CodeWorkspace,
  userId: string,
): Promise<void> {
  try {
    await setStatus(workspace.id, "cloning", "Cloning the repository");
    await readyContext(workspace, userId);
  } catch (error) {
    console.error("[rocko-code] provision failed:", errorMessage(error));
    // The agent runtime (opencode) is not the workspace. If the sandbox and the
    // repository are healthy, open the workspace anyway so the file tree, shell
    // and preview work; only the agent features stay unavailable.
    const shell = await ensureShellRuntime(workspace, userId).catch(() => null);
    if (shell) {
      await setStatus(
        workspace.id,
        "ready",
        "Files and shell are ready. The agent runtime is unavailable.",
        null,
      );
      return;
    }
    await setStatus(
      workspace.id,
      "error",
      null,
      errorMessage(error) || "Could not start this workspace.",
    );
  }
}

async function readyContext(
  workspace: CodeWorkspace,
  userId: string,
): Promise<Awaited<ReturnType<typeof ensureWorkspaceRuntime>>> {
  const context = await ensureWorkspaceRuntime(workspace, userId);
  const sessions = await listSessions(context);
  let session = workspace.activeSessionId
    ? sessions.find((entry) => entry.id === workspace.activeSessionId)
    : undefined;
  if (!session) session = sessions[0];
  if (!session) {
    session = await createSession(context, `opencode · ${workspace.repoName}`);
  }
  if (
    workspace.status !== "ready" ||
    workspace.activeSessionId !== session.id ||
    workspace.sandboxId !== context.sandboxId
  ) {
    await updateCodeWorkspace(workspace.id, {
      status: "ready",
      statusDetail: null,
      lastError: null,
      activeSessionId: session.id,
      lastOpenedAt: new Date(),
      sandboxId: context.sandboxId,
    });
    workspace.status = "ready";
    workspace.statusDetail = null;
    workspace.lastError = null;
    workspace.activeSessionId = session.id;
    workspace.sandboxId = context.sandboxId;
  }
  return context;
}

function branchSlug(title: string): string {
  const slug = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);
  return slug || "change";
}

function shellQuote(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`;
}

const workspaceShellSchema = z.object({
  command: z.string().trim().min(1).max(4_000),
  cwd: z.string().trim().max(500).optional(),
});

function safeShellCwd(value: string): string | null {
  const cleaned = value.replace(/\\/g, "/").replace(/^\/+|\/+$/g, "");
  if (!cleaned) return "";
  const parts = cleaned.split("/");
  if (parts.some((part) => !part || part === "." || part === "..")) return null;
  return parts.join("/");
}

function parseSseData(block: string): string | null {
  const lines: string[] = [];
  for (const raw of block.split("\n")) {
    const line = raw.endsWith("\r") ? raw.slice(0, -1) : raw;
    if (!line || line.startsWith(":")) continue;
    if (!line.startsWith("data:")) continue;
    let value = line.slice(5);
    if (value.startsWith(" ")) value = value.slice(1);
    lines.push(value);
  }
  return lines.length > 0 ? lines.join("\n") : null;
}

function eventSessionId(event: OpencodeSseEvent): string | null {
  const properties = event.properties ?? {};
  if (typeof properties.sessionID === "string") return properties.sessionID;
  if (event.type === "session.created" || event.type === "session.updated") {
    const info = properties.info as { id?: unknown } | undefined;
    if (info && typeof info.id === "string") return info.id;
  }
  const part = properties.part as { sessionID?: unknown } | undefined;
  if (part && typeof part.sessionID === "string") return part.sessionID;
  const permission = event.type === "permission.updated" ? properties : null;
  if (permission && typeof permission.sessionID === "string") {
    return permission.sessionID;
  }
  return null;
}

function normalizeEvent(event: OpencodeSseEvent): CodeOpencodeEvent | null {
  const type = event.type;
  const properties = event.properties ?? {};
  switch (type) {
    case "message.updated":
      return {
        type,
        properties: properties as unknown as {
          info: import("../../shared/rocko-code/types").CodeMessageInfo;
        },
      };
    case "message.removed":
    case "message.part.removed":
    case "permission.replied":
    case "session.idle":
    case "session.error":
    case "todo.updated":
    case "file.edited":
    case "session.status":
      return { type, properties } as unknown as CodeOpencodeEvent;
    case "message.part.updated":
      return {
        type,
        properties: properties as unknown as {
          part: import("../../shared/rocko-code/types").CodePart;
          delta?: string;
        },
      };
    case "message.part.delta":
      return {
        type,
        properties: properties as unknown as {
          sessionID: string;
          messageID: string;
          partID: string;
          field: string;
          delta: string;
        },
      };
    case "permission.updated":
      return {
        type,
        properties: properties as unknown as import("../../shared/rocko-code/types").CodePermission,
      };
    case "session.created":
    case "session.updated": {
      const info = properties.info as {
        id?: unknown;
        title?: unknown;
        directory?: unknown;
        time?: { created?: unknown; updated?: unknown };
      } | undefined;
      if (!info || typeof info.id !== "string") return null;
      return {
        type,
        properties: {
          info: {
            id: info.id,
            title: typeof info.title === "string" ? info.title : "New session",
            directory: typeof info.directory === "string" ? info.directory : undefined,
            createdAt: typeof info.time?.created === "number" ? info.time.created : Date.now(),
            updatedAt:
              typeof info.time?.updated === "number"
                ? info.time.updated
                : typeof info.time?.created === "number"
                  ? info.time.created
                  : Date.now(),
          },
        },
      };
    }
    case "session.diff": {
      const diff = Array.isArray(properties.diff) ? properties.diff : [];
      const summary: CodeDiffSummary[] = diff.map((entry) => {
        const row = entry as { file?: unknown; additions?: unknown; deletions?: unknown };
        return {
          file: typeof row.file === "string" ? row.file : "",
          additions: typeof row.additions === "number" ? row.additions : 0,
          deletions: typeof row.deletions === "number" ? row.deletions : 0,
        };
      });
      return {
        type,
        properties: {
          sessionID: typeof properties.sessionID === "string" ? properties.sessionID : "",
          diff: summary,
        },
      };
    }
    default:
      return null;
  }
}

function currentUserId(req: Request): string {
  return req.user?.id ?? "";
}

export function registerRockoCodeRoutes(app: Express): void {
  void markInterruptedWorkspaces().catch(() => undefined);

  app.post(
    "/api/code/llm/openai/v1/chat/completions",
    async (req: Request, res: Response) => {
      if (!codeEnabled()) {
        return res.status(503).json({ message: "Rocko Code is disabled." });
      }
      const token = bearerToken(req);
      const verified = token ? verifyCodeLlmToken(token) : null;
      if (!verified) {
        return res.status(401).json({ message: "Rocko Code token is invalid." });
      }
      if (!llmLimitAllows(verified.workspaceId)) {
        return res.status(429).json({ message: "Rocko Code is sending too many model calls." });
      }
      const workspace = await getCodeWorkspace(verified.userId, verified.workspaceId);
      if (!workspace) {
        return res.status(403).json({ message: "Rocko Code workspace is unavailable." });
      }
      const controller = new AbortController();
      res.on("close", () => controller.abort());
      try {
        const upstream = await forwardOpencodeChat(
          (req.body ?? {}) as never,
          controller.signal,
          `rocko-code-${verified.workspaceId}`,
        );
        res.status(upstream.status);
        const contentType = upstream.headers.get("content-type");
        if (contentType) res.setHeader("Content-Type", contentType);
        res.setHeader("Cache-Control", "no-store");
        res.setHeader("X-Accel-Buffering", "no");
        if (!upstream.body) return res.end();
        const reader = upstream.body.getReader();
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          if (value) res.write(Buffer.from(value));
        }
        return res.end();
      } catch (error) {
        if (controller.signal.aborted) return res.end();
        if (error instanceof CodeLlmError) {
          return res.status(error.status).json({ message: error.message });
        }
        console.error("[rocko-code] llm proxy failed:", error);
        return res.status(502).json({ message: "The OpenCode API is unreachable." });
      }
    },
  );

  app.get(
    "/api/code/llm/openai/v1/models",
    async (req: Request, res: Response) => {
      const token = bearerToken(req);
      const verified = token ? verifyCodeLlmToken(token) : null;
      if (!verified) {
        return res.status(401).json({ message: "Rocko Code token is invalid." });
      }
      return res.json(codeModelsPayload());
    },
  );

  app.get("/api/code/status", apiRateLimiter, requireAuth, async (req, res) => {
    try {
      const userId = currentUserId(req);
      const installations = await listInstallations(userId);
      const sandbox = await sandboxHealth();
      return res.json({
        enabled: codeEnabled(),
        configured: codeConfigured(),
        githubConfigured: githubAppConfigured(),
        sandboxConfigured: isSandboxConfigured(),
        sandboxProvider: sandboxProvider(),
        sandboxError: await sandboxCredentialsError(),
        sandboxHealth: sandbox,
        llmConfigured: codeLlmConfigured(),
        claudeConfigured: claudeConfigured(),
        installations,
        models: codeModels().map((id) => ({
          id,
          label: codeModelLabel(id),
          efforts: codeModelEfforts(id),
        })),
        defaultModel: codeModel(),
        installUrl: null,
        manageUrl: codeManageUrl(),
      });
    } catch (error) {
      console.error("[rocko-code] status failed:", error);
      return res.status(500).json({ message: "Could not load Rocko Code." });
    }
  });

  app.get("/api/code/github/connect", apiRateLimiter, requireAuth, (req, res) => {
    if (!codeEnabled() || !githubAppConfigured()) {
      return res.status(503).json({ message: "GitHub App is not configured." });
    }
    const state = issueGithubState(req);
    const url = codeInstallUrl(state);
    if (!url) return res.status(503).json({ message: "GitHub App is not configured." });
    return res.redirect(302, url);
  });

  app.get("/api/code/github/setup", requireAuth, async (req, res) => {
    const installationId = param(req.query.installation_id);
    const state = param(req.query.state);
    if (!installationId) {
      return res.redirect(302, publicCodeUrl(req, "?github=error&reason=installation"));
    }
    if (!consumeGithubState(req, state)) {
      return res.redirect(302, publicCodeUrl(req, "?github=error&reason=state"));
    }
    try {
      const info = await getInstallation(installationId);
      const userId = currentUserId(req);
      await upsertInstallation(userId, info);
      forgetRepoCache(installationId);
      forgetInstallationToken(installationId);
      return res.redirect(302, publicCodeUrl(req, "?github=connected"));
    } catch (error) {
      console.error("[rocko-code] github setup failed:", error);
      return res.redirect(302, publicCodeUrl(req, "?github=error&reason=github"));
    }
  });

  app.delete("/api/code/github", apiRateLimiter, requireAuth, async (req, res) => {
    try {
      await deleteAllInstallations(currentUserId(req));
      forgetRepoCache();
      return res.json({ ok: true });
    } catch (error) {
      console.error("[rocko-code] github disconnect failed:", error);
      return res.status(500).json({ message: "Could not disconnect GitHub." });
    }
  });

  app.get("/api/code/github/repos", apiRateLimiter, requireAuth, async (req, res) => {
    try {
      const { repos, installations } = await reposForUser(currentUserId(req));
      return res.json({ repos, installations });
    } catch (error) {
      console.error("[rocko-code] repo list failed:", error);
      return res.status(502).json({ message: errorMessage(error) });
    }
  });

  app.get(
    "/api/code/github/repos/:owner/:repo/branches",
    apiRateLimiter,
    requireAuth,
    async (req, res) => {
      try {
        const owner = param(req.params.owner);
        const repo = param(req.params.repo);
        const parsed = parseCodeRepoFullName(`${owner}/${repo}`);
        if (!parsed) return res.status(400).json({ message: "Invalid repository." });
        const match = await findRepo(currentUserId(req), `${owner}/${repo}`);
        if (!match) return res.status(404).json({ message: "Repository not found." });
        const branches = await listBranches(match.installationId, owner, repo);
        return res.json({ branches, defaultBranch: match.defaultBranch });
      } catch (error) {
        console.error("[rocko-code] branch list failed:", error);
        return res.status(502).json({ message: errorMessage(error) });
      }
    },
  );

  app.get("/api/code/workspaces", apiRateLimiter, requireAuth, async (req, res) => {
    try {
      const workspaces = await listCodeWorkspaces(currentUserId(req));
      return res.json({ workspaces });
    } catch (error) {
      console.error("[rocko-code] workspace list failed:", error);
      return res.status(500).json({ message: "Could not load code workspaces." });
    }
  });

  app.post("/api/code/workspaces", apiRateLimiter, requireAuth, async (req, res) => {
    if (!codeEnabled()) {
      return res.status(503).json({ message: "Rocko Code is disabled." });
    }
    const parsed = createWorkspaceSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ message: "Choose a repository to continue." });
    }
    const repoParts = parseCodeRepoFullName(parsed.data.repoFullName);
    if (!repoParts) {
      return res.status(400).json({ message: "Invalid repository." });
    }
    try {
      const userId = currentUserId(req);
      const repo = await findRepo(userId, parsed.data.repoFullName);
      if (!repo) {
        return res.status(403).json({ message: "Rocko Code does not have access to that repository." });
      }
      const branch = parsed.data.branch?.trim() || repo.defaultBranch;
      const branches = await listBranches(repo.installationId, repo.owner, repo.name);
      if (!branches.some((entry) => entry.name === branch)) {
        return res.status(400).json({ message: "That branch does not exist." });
      }
      const existing = (await listCodeWorkspaces(userId)).find(
        (workspace) =>
          workspace.repoFullName.toLowerCase() === repo.fullName.toLowerCase() &&
          workspace.branch === branch,
      );
      if (existing) {
        return res.json({ workspace: existing });
      }
      if ((await countCodeWorkspaces(userId)) >= codeMaxWorkspaces()) {
        return res.status(409).json({
          message: `You can keep up to ${codeMaxWorkspaces()} code workspaces. Delete one to continue.`,
        });
      }
      const workspace = await createCodeWorkspace({
        userId,
        installationId: repo.installationId,
        repoOwner: repo.owner,
        repoName: repo.name,
        repoFullName: repo.fullName,
        defaultBranch: repo.defaultBranch,
        branch,
      });
      void provisionWorkspace(workspace, userId);
      return res.status(202).json({ workspace });
    } catch (error) {
      console.error("[rocko-code] workspace create failed:", error);
      return res.status(502).json({ message: errorMessage(error) });
    }
  });

  app.post("/api/code/workspaces/url", apiRateLimiter, requireAuth, async (req, res) => {
    if (!codeEnabled()) {
      return res.status(503).json({ message: "Rocko Code is disabled." });
    }
    const parsed = createWorkspaceUrlSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ message: "Paste a GitHub repository URL." });
    }
    const ref = parseGitHubRepoUrl(parsed.data.url);
    if (!ref) {
      return res
        .status(400)
        .json({ message: "That is not a GitHub repository URL." });
    }
    try {
      const userId = currentUserId(req);
      let info: PublicRepoInfo;
      try {
        const found = await fetchPublicRepo(ref.owner, ref.repo);
        if (!found) {
          return res.status(404).json({ message: "Could not find that repository on GitHub." });
        }
        if (found.private) {
          return res.status(403).json({
            message:
              "That repository is private. Connect the GitHub App, then pick it from your repositories.",
          });
        }
        info = found;
      } catch (lookupError) {
        return res
          .status(lookupError instanceof GitHubAppError ? lookupError.status : 502)
          .json({ message: errorMessage(lookupError) });
      }

      const branch =
        parsed.data.branch?.trim() || ref.branch || info.defaultBranch;
      const existing = (await listCodeWorkspaces(userId)).find(
        (workspace) =>
          workspace.repoFullName.toLowerCase() === info.fullName.toLowerCase() &&
          workspace.branch === branch,
      );
      if (existing) return res.json({ workspace: existing });
      if ((await countCodeWorkspaces(userId)) >= codeMaxWorkspaces()) {
        return res.status(409).json({
          message: `You can keep up to ${codeMaxWorkspaces()} code workspaces. Delete one to continue.`,
        });
      }
      const workspace = await createCodeWorkspace({
        userId,
        installationId: "",
        repoOwner: ref.owner,
        repoName: ref.repo,
        repoFullName: info.fullName,
        defaultBranch: info.defaultBranch,
        branch,
      });
      void provisionWorkspace(workspace, userId);
      return res.status(202).json({ workspace });
    } catch (error) {
      console.error("[rocko-code] url workspace create failed:", error);
      return res.status(502).json({ message: errorMessage(error) });
    }
  });

  app.get("/api/code/workspaces/:id", apiRateLimiter, requireAuth, async (req, res) => {
    const userId = currentUserId(req);
    let workspace = await getCodeWorkspace(userId, param(req.params.id));
    if (!workspace) return res.status(404).json({ message: "Workspace not found." });
    // A Daytona pause/stop can kill the sandbox while the row still says the
    // app is running. Reconcile so the UI offers Run/Start instead of a dead
    // Stop button the user cannot recover from. Skip the first 30s so a
    // just-started workspace is never demoted while its tunnel warms up.
    const runningFor =
      workspace.runStatus === "running"
        ? Date.now() - new Date(workspace.updatedAt).getTime()
        : 0;
    if (workspace.runStatus === "running" && runningFor > 30_000) {
      const alive = await codeRuntime().alive?.(workspace.id);
      if (alive === false) {
        await finishActiveCodeRuns(workspace.id, "stopped").catch(() => undefined);
        await updateCodeWorkspace(workspace.id, {
          runStatus: "stopped",
          previewUrl: null,
          previewPort: null,
        });
        workspace = (await getCodeWorkspace(userId, workspace.id)) ?? workspace;
      }
    }
    return res.json({ workspace });
  });

  app.delete("/api/code/workspaces/:id", apiRateLimiter, requireAuth, async (req, res) => {
    const userId = currentUserId(req);
    const workspace = await getCodeWorkspace(userId, param(req.params.id));
    if (!workspace) return res.status(404).json({ message: "Workspace not found." });
    const runtime = codeRuntime();
    if (runtime.destroy) await runtime.destroy(workspace.id, workspace.sandboxId);
    else runtime.forget(workspace.id);
    await deleteCodeWorkspace(userId, workspace.id);
    return res.json({ ok: true });
  });

  app.post("/api/code/workspaces/:id/wake", apiRateLimiter, requireAuth, async (req, res) => {
    const userId = currentUserId(req);
    const workspace = await getCodeWorkspace(userId, param(req.params.id));
    if (!workspace) return res.status(404).json({ message: "Workspace not found." });
    try {
      codeRuntime().forget(workspace.id);
      await readyContext(workspace, userId);
      // Waking rebuilds the sandbox, so the dev server is not running any more.
      // Reset the run state so the toolbar offers Run instead of a dead Stop.
      await finishActiveCodeRuns(workspace.id, "stopped").catch(() => undefined);
      await updateCodeWorkspace(workspace.id, {
        runStatus: "stopped",
        previewUrl: null,
        previewPort: null,
      });
      const fresh = await getCodeWorkspace(userId, workspace.id);
      return res.json({ workspace: fresh });
    } catch (error) {
      // Same fallback as provisioning: a broken agent must not keep a healthy
      // sandbox/files/shell workspace asleep.
      const shell = await ensureShellRuntime(workspace, userId).catch(() => null);
      if (shell) {
        await setStatus(
          workspace.id,
          "ready",
          "Files and shell are ready. The agent runtime is unavailable.",
          null,
        );
        await finishActiveCodeRuns(workspace.id, "stopped").catch(() => undefined);
        await updateCodeWorkspace(workspace.id, {
          runStatus: "stopped",
          previewUrl: null,
          previewPort: null,
        });
        const fresh = await getCodeWorkspace(userId, workspace.id);
        return res.json({ workspace: fresh });
      }
      await setStatus(workspace.id, "error", null, errorMessage(error));
      return res.status(502).json({ message: errorMessage(error) });
    }
  });

  app.post("/api/code/workspaces/:id/sleep", apiRateLimiter, requireAuth, async (req, res) => {
    const userId = currentUserId(req);
    const workspace = await getCodeWorkspace(userId, param(req.params.id));
    if (!workspace) return res.status(404).json({ message: "Workspace not found." });
    // Never boot the sandbox just to pause it. When this process already has a
    // live context, mirror the tree and pause compute; otherwise leave the
    // provider's idle policy to suspend it. The disk survives either way.
    const context = codeRuntime().peek?.(workspace.id) ?? null;
    if (context) {
      if (workspace.activeSessionId) {
        await syncWorkspaceSession(context, workspace.id, workspace.activeSessionId).catch(
          () => undefined,
        );
      }
      await syncWorkspaceFilesSoon(context, workspace.id, { full: true }).catch(
        () => undefined,
      );
      await context.sleep().catch(() => undefined);
    }
    codeRuntime().forget(workspace.id);
    // Pausing stops the dev server and its tunnel. Reset the run state or the
    // UI keeps showing Stop for an app that is no longer running.
    await finishActiveCodeRuns(workspace.id, "stopped").catch(() => undefined);
    await updateCodeWorkspace(workspace.id, {
      status: "sleeping",
      statusDetail: "Paused",
      runStatus: "stopped",
      previewUrl: null,
      previewPort: null,
    });
    return res.json({ ok: true });
  });

  app.post("/api/code/workspaces/:id/run", apiRateLimiter, requireAuth, async (req, res) => {
    const userId = currentUserId(req);
    const workspace = await getCodeWorkspace(userId, param(req.params.id));
    if (!workspace) return res.status(404).json({ message: "Workspace not found." });
    if (runningRepoWorkspaces.has(workspace.id)) {
      return res.status(409).json({ message: "This workspace is already starting." });
    }
    runningRepoWorkspaces.add(workspace.id);
    const starting = (await updateCodeWorkspace(workspace.id, {
      runStatus: "starting",
      statusDetail: "Installing dependencies",
      lastError: null,
    })) ?? workspace;
    void startRepoRun(workspace, userId)
      .catch(async (error) => {
        console.error("[rocko-code] run failed:", errorMessage(error));
        await updateCodeWorkspace(workspace.id, {
          runStatus: "error",
          statusDetail: null,
          lastError: errorMessage(error),
        }).catch(() => undefined);
      })
      .finally(() => {
        runningRepoWorkspaces.delete(workspace.id);
      });
    return res.status(202).json({ workspace: starting });
  });

  app.post("/api/code/workspaces/:id/stop-run", apiRateLimiter, requireAuth, async (req, res) => {
    const userId = currentUserId(req);
    const workspace = await getCodeWorkspace(userId, param(req.params.id));
    if (!workspace) return res.status(404).json({ message: "Workspace not found." });
    try {
      await stopRepoRun(workspace, userId);
      const fresh = await getCodeWorkspace(userId, workspace.id);
      return res.json({ workspace: fresh });
    } catch (error) {
      return res.status(502).json({ message: errorMessage(error) });
    }
  });

  app.get("/api/code/workspaces/:id/run-logs", apiRateLimiter, requireAuth, async (req, res) => {
    const userId = currentUserId(req);
    const workspace = await getCodeWorkspace(userId, param(req.params.id));
    if (!workspace) return res.status(404).json({ message: "Workspace not found." });
    try {
      const log = await readRepoLog(workspace, userId);
      return res.json({ log });
    } catch (error) {
      return res.status(502).json({ message: errorMessage(error) });
    }
  });

  app.get("/api/code/workspaces/:id/runs", apiRateLimiter, requireAuth, async (req, res) => {
    const userId = currentUserId(req);
    const workspace = await getCodeWorkspace(userId, param(req.params.id));
    if (!workspace) return res.status(404).json({ message: "Workspace not found." });
    const runs = await listCodeRuns(workspace.id);
    return res.json({ runs });
  });

  app.delete("/api/code/workspaces/:id/runs", apiRateLimiter, requireAuth, async (req, res) => {
    const userId = currentUserId(req);
    const workspace = await getCodeWorkspace(userId, param(req.params.id));
    if (!workspace) return res.status(404).json({ message: "Workspace not found." });
    const { cleared, removedLogPaths } = await clearPastCodeRuns(workspace.id);
    // Best-effort log cleanup; never wakes a sleeping sandbox.
    await clearRepoRunLogs(workspace, removedLogPaths);
    return res.json({ cleared });
  });

  app.post(
    "/api/code/workspaces/:id/agents/claude",
    apiRateLimiter,
    requireAuth,
    async (req, res) => {
      const parsed = claudeAgentSchema.safeParse(req.body ?? {});
      if (!parsed.success) {
        return res.status(400).json({ message: "Write a message for Claude Code." });
      }
      const userId = currentUserId(req);
      const workspace = await getCodeWorkspace(userId, param(req.params.id));
      if (!workspace) return res.status(404).json({ message: "Workspace not found." });
      try {
        const result = await runClaudeAgent(workspace, userId, {
          text: parsed.data.text,
          sessionId: parsed.data.sessionId,
        });
        return res.json(result);
      } catch (error) {
        return res
          .status(error instanceof ClaudeAgentError ? error.status || 502 : 502)
          .json({ message: errorMessage(error) });
      }
    },
  );

  app.get(
    "/api/code/workspaces/:id/sessions",
    apiRateLimiter,
    requireAuth,
    async (req, res) => {
      const userId = currentUserId(req);
      const workspace = await getCodeWorkspace(userId, param(req.params.id));
      if (!workspace) return res.status(404).json({ message: "Workspace not found." });
      const stored = await listStoredWorkspaceSessions(workspace.id).catch(() => []);
      try {
        const context = await readyContext(workspace, userId);
        const live = await listSessions(context);
        const sessions = [...live];
        for (const session of stored) {
          if (!sessions.some((entry) => entry.id === session.id)) sessions.push(session);
        }
        sessions.sort((left, right) => right.updatedAt - left.updatedAt);
        let activeSessionId = workspace.activeSessionId;
        if (!activeSessionId || !sessions.some((entry) => entry.id === activeSessionId)) {
          activeSessionId = sessions[0]?.id ?? null;
          await updateCodeWorkspace(workspace.id, { activeSessionId });
        }
        return res.json({ sessions, activeSessionId });
      } catch (error) {
        if (stored.length > 0) {
          const activeSessionId =
            workspace.activeSessionId && stored.some((entry) => entry.id === workspace.activeSessionId)
              ? workspace.activeSessionId
              : stored[0]?.id ?? null;
          return res.json({ sessions: stored, activeSessionId });
        }
        return res.status(502).json({ message: errorMessage(error) });
      }
    },
  );

  app.post(
    "/api/code/workspaces/:id/sessions",
    apiRateLimiter,
    requireAuth,
    async (req, res) => {
      const parsed = sessionSchema.safeParse(req.body ?? {});
      if (!parsed.success) return res.status(400).json({ message: "Invalid session." });
      const userId = currentUserId(req);
      const workspace = await getCodeWorkspace(userId, param(req.params.id));
      if (!workspace) return res.status(404).json({ message: "Workspace not found." });
      try {
        const context = await readyContext(workspace, userId);
        const session = await createSession(
          context,
          parsed.data.title || `opencode · ${workspace.repoName}`,
        );
        await updateCodeWorkspace(workspace.id, { activeSessionId: session.id });
        return res.json({ session });
      } catch (error) {
        return res.status(502).json({ message: errorMessage(error) });
      }
    },
  );

  app.get(
    "/api/code/workspaces/:id/messages",
    apiRateLimiter,
    requireAuth,
    async (req, res) => {
      const userId = currentUserId(req);
      const workspace = await getCodeWorkspace(userId, param(req.params.id));
      if (!workspace) return res.status(404).json({ message: "Workspace not found." });
      const stored = await listStoredWorkspaceSessions(workspace.id).catch(() => []);
      const requested =
        param(req.query.session) || workspace.activeSessionId || stored[0]?.id || "";
      try {
        const context = await readyContext(workspace, userId);
        let sessionId = requested;
        if (!sessionId) {
          const sessions = await listSessions(context);
          const session =
            sessions[0] ??
            (await createSession(context, `opencode · ${workspace.repoName}`));
          sessionId = session.id;
          await updateCodeWorkspace(workspace.id, { activeSessionId: session.id });
        }
        if (workspace.activeSessionId !== sessionId) {
          await updateCodeWorkspace(workspace.id, { activeSessionId: sessionId });
        }
        let messages: Awaited<ReturnType<typeof listMessages>>;
        try {
          messages = await listMessages(context, sessionId);
          if (messages.length === 0 && stored.some((entry) => entry.id === sessionId)) {
            const restored = await importStoredWorkspaceSession(
              context,
              workspace.id,
              sessionId,
            ).catch(() => false);
            if (restored) {
              messages = await listMessages(context, sessionId).catch(() => messages);
            }
          }
        } catch (error) {
          const restored = await importStoredWorkspaceSession(
            context,
            workspace.id,
            sessionId,
          ).catch(() => false);
          if (restored) {
            messages = await listMessages(context, sessionId);
          } else if (error instanceof OpencodeError && error.status === 404) {
            const session = await createSession(
              context,
              `opencode · ${workspace.repoName}`,
            );
            sessionId = session.id;
            messages = [];
            await updateCodeWorkspace(workspace.id, { activeSessionId: session.id });
          } else {
            throw error;
          }
        }
        if (messages.length > 0) {
          void syncWorkspaceSession(context, workspace.id, sessionId).catch(() => undefined);
        }
        const [todos, diff] = await Promise.all([
          listTodos(context, sessionId).catch(() => []),
          listDiff(context, sessionId).catch(() => []),
        ]);
        return res.json({ sessionId, messages, todos, diff });
      } catch (error) {
        if (requested) {
          const snapshot = await getStoredWorkspaceSession(workspace.id, requested).catch(
            () => null,
          );
          if (snapshot) {
            return res.json({
              sessionId: requested,
              messages: snapshot.messages,
              todos: [],
              diff: [],
            });
          }
        }
        return res.status(502).json({ message: errorMessage(error) });
      }
    },
  );

  app.post(
    "/api/code/workspaces/:id/prompt",
    apiRateLimiter,
    requireAuth,
    async (req, res) => {
      if (!codeEnabled()) {
        return res.status(503).json({ message: "Rocko Code is disabled." });
      }
      const parsed = promptSchema.safeParse(req.body);
      if (!parsed.success) return res.status(400).json({ message: "Write a message first." });
      const input = parsed.data;
      const model = input.model?.trim() || codeModel();
      if (!codeModels().includes(model)) {
        return res.status(400).json({ message: "That model is not enabled." });
      }
      const userId = currentUserId(req);
      const workspace = await getCodeWorkspace(userId, param(req.params.id));
      if (!workspace) return res.status(404).json({ message: "Workspace not found." });
      try {
        const context = await readyContext(workspace, userId);
        const sessionId = input.sessionId || workspace.activeSessionId || "";
        if (!sessionId) {
          return res.status(409).json({ message: "The workspace has no active session yet." });
        }
        await promptSession(context, sessionId, {
          text: input.text,
          model,
          agent: input.agent ?? "build",
          attachments: input.attachments,
          variant: codeModelSupportsReasoning(model)
            ? input.variant ?? "high"
            : undefined,
        });
        syncWorkspaceSessionSoon(context, workspace.id, sessionId);
        await updateCodeWorkspace(workspace.id, { activeSessionId: sessionId });
        return res.status(202).json({ ok: true, sessionId });
      } catch (error) {
        if (error instanceof OpencodeError && error.status === 409) {
          return res.status(409).json({ message: error.message });
        }
        return res.status(502).json({ message: errorMessage(error) });
      }
    },
  );

  app.post(
    "/api/code/workspaces/:id/abort",
    apiRateLimiter,
    requireAuth,
    async (req, res) => {
      const userId = currentUserId(req);
      const workspace = await getCodeWorkspace(userId, param(req.params.id));
      if (!workspace) return res.status(404).json({ message: "Workspace not found." });
      try {
        const context = await readyContext(workspace, userId);
        const sessionId = param(req.body?.sessionId) || workspace.activeSessionId || "";
        if (sessionId) await abortSession(context, sessionId);
        return res.json({ ok: true });
      } catch (error) {
        return res.status(502).json({ message: errorMessage(error) });
      }
    },
  );

  app.post(
    "/api/code/workspaces/:id/permissions/:permissionId",
    apiRateLimiter,
    requireAuth,
    async (req, res) => {
      const parsed = permissionSchema.safeParse(req.body ?? {});
      if (!parsed.success) return res.status(400).json({ message: "Invalid permission response." });
      const userId = currentUserId(req);
      const workspace = await getCodeWorkspace(userId, param(req.params.id));
      if (!workspace) return res.status(404).json({ message: "Workspace not found." });
      try {
        const context = await readyContext(workspace, userId);
        const sessionId = parsed.data.sessionId || workspace.activeSessionId || "";
        if (!sessionId) return res.status(409).json({ message: "No active session." });
        await replyPermission(
          context,
          sessionId,
          param(req.params.permissionId),
          parsed.data.response,
        );
        return res.json({ ok: true });
      } catch (error) {
        return res.status(502).json({ message: errorMessage(error) });
      }
    },
  );

  app.get("/api/code/workspaces/:id/events", requireAuth, async (req, res) => {
    const userId = currentUserId(req);
    const workspace = await getCodeWorkspace(userId, param(req.params.id));
    if (!workspace) return res.status(404).json({ message: "Workspace not found." });
    const controller = new AbortController();
    res.on("close", () => controller.abort());
    let context: Awaited<ReturnType<typeof ensureWorkspaceRuntime>>;
    try {
      context = await readyContext(workspace, userId);
    } catch (error) {
      return res.status(502).json({ message: errorMessage(error) });
    }
    if (res.destroyed || controller.signal.aborted) return;
    const sessionFilter = param(req.query.session) || workspace.activeSessionId || "";
    let upstream: globalThis.Response;
    try {
      upstream = await opencodeStream(context, "/event", controller.signal);
    } catch (error) {
      return res.status(502).json({ message: errorMessage(error) });
    }
    if (!upstream.body) {
      return res.status(502).json({ message: "The Rocko Code event stream is unavailable." });
    }
    res.status(200);
    res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
    res.setHeader("Cache-Control", "no-cache, no-transform");
    res.setHeader("Connection", "keep-alive");
    res.setHeader("X-Accel-Buffering", "no");
    res.flushHeaders();

    let seq = 0;
    let closed = false;
    const write = (event: CodeServerEvent) => {
      if (closed || res.writableEnded || res.destroyed) return;
      try {
        res.write(`data: ${JSON.stringify(event)}\n\n`);
      } catch {
        closed = true;
      }
    };
    seq += 1;
    write({ type: "connected", seq, workspaceId: workspace.id });
    const heartbeat = setInterval(() => {
      codeRuntime().touch?.(workspace.id);
      seq += 1;
      write({ type: "heartbeat", seq });
    }, 15_000);
    heartbeat.unref?.();

    const reader = upstream.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        let boundary = buffer.indexOf("\n\n");
        while (boundary >= 0) {
          const block = buffer.slice(0, boundary);
          buffer = buffer.slice(boundary + 2);
          const data = parseSseData(block);
          if (data) {
            try {
              const event = JSON.parse(data) as OpencodeSseEvent;
              if (event && typeof event.type === "string") {
                const eventSession = eventSessionId(event);
                if (!sessionFilter || !eventSession || eventSession === sessionFilter) {
                  const normalized = normalizeEvent(event);
                  if (normalized) {
                    codeRuntime().touch?.(workspace.id);
                    seq += 1;
                    write({ ...normalized, seq } as CodeServerEvent);
                    if (
                      eventSession &&
                      (normalized.type === "session.idle" || normalized.type === "session.error")
                    ) {
                      void syncWorkspaceSession(context, workspace.id, eventSession).catch(
                        () => undefined,
                      );
                      // Mirror the working tree so the file browser keeps
                      // working when the sandbox is gone.
                      void syncWorkspaceFilesSoon(context, workspace.id).catch(
                        () => undefined,
                      );
                    }
                  }
                }
              }
            } catch {
            }
          }
          boundary = buffer.indexOf("\n\n");
        }
      }
    } catch {
    } finally {
      closed = true;
      clearInterval(heartbeat);
      if (!res.writableEnded && !res.destroyed) res.end();
    }
  });

  app.get("/api/code/workspaces/:id/files", apiRateLimiter, requireAuth, async (req, res) => {
    const userId = currentUserId(req);
    const workspace = await getCodeWorkspace(userId, param(req.params.id));
    if (!workspace) return res.status(404).json({ message: "Workspace not found." });
    try {
      const listing = await listWorkspaceFiles(workspace, userId, param(req.query.path));
      return res.json({
        files: listing.files,
        origin: listing.origin,
        sandboxOffline: listing.sandboxOffline,
        message: listing.message,
      });
    } catch (error) {
      return res.status(502).json({ message: errorMessage(error) });
    }
  });

  app.get("/api/code/workspaces/:id/search", apiRateLimiter, requireAuth, async (req, res) => {
    const query = param(req.query.q).trim();
    if (!query) return res.json({ results: [] });
    if (query.length > 200) {
      return res.status(400).json({ message: "Keep the search under 200 characters." });
    }
    const userId = currentUserId(req);
    const workspace = await getCodeWorkspace(userId, param(req.params.id));
    if (!workspace) return res.status(404).json({ message: "Workspace not found." });
    try {
      const context = await ensureShellRuntime(workspace, userId);
      const result = await context.run(
        [
          "grep -rIniI",
          "--exclude-dir=node_modules",
          "--exclude-dir=.git",
          "--exclude-dir=dist",
          "--exclude-dir=coverage",
          "--exclude-dir=.rocko",
          "--exclude=pnpm-lock.yaml",
          "--exclude=package-lock.json",
          `-e ${shellQuote(query)}`,
          ".",
        ].join(" "),
        { cwd: context.directory, timeoutMs: 20_000 },
      );
      if (result.exitCode === 127) {
        return res.status(503).json({ message: "Search is unavailable in this workspace." });
      }
      return res.json({ results: parseSearchOutput(result.stdout) });
    } catch (error) {
      return res.status(502).json({ message: errorMessage(error) });
    }
  });

  app.get("/api/code/workspaces/:id/file", apiRateLimiter, requireAuth, async (req, res) => {
    const userId = currentUserId(req);
    const workspace = await getCodeWorkspace(userId, param(req.params.id));
    if (!workspace) return res.status(404).json({ message: "Workspace not found." });
    const target = param(req.query.path);
    if (!target) return res.status(400).json({ message: "A file path is required." });
    try {
      const content = await readWorkspaceFile(workspace, target);
      if (!content) return res.status(404).json({ message: "That file was not found." });
      return res.json(content);
    } catch (error) {
      return res.status(502).json({ message: errorMessage(error) });
    }
  });

  app.put("/api/code/workspaces/:id/file", apiRateLimiter, requireAuth, async (req, res) => {
    const parsed = saveFileSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ message: "A file path and content are required." });
    }
    const target = safeRepoPath(parsed.data.path);
    if (!target) return res.status(400).json({ message: "That file path is not allowed." });
    const userId = currentUserId(req);
    const workspace = await getCodeWorkspace(userId, param(req.params.id));
    if (!workspace) return res.status(404).json({ message: "Workspace not found." });
    try {
      const result = await writeWorkspaceFile(workspace, target, parsed.data.content);
      return res.json({
        ok: true,
        applied: result.applied,
        sandboxOffline: result.sandboxOffline,
        message: result.message,
      });
    } catch (error) {
      return res.status(502).json({ message: errorMessage(error) });
    }
  });

  app.get("/api/code/workspaces/:id/file-diff", apiRateLimiter, requireAuth, async (req, res) => {
    const userId = currentUserId(req);
    const workspace = await getCodeWorkspace(userId, param(req.params.id));
    if (!workspace) return res.status(404).json({ message: "Workspace not found." });
    const target = param(req.query.path);
    if (!target) return res.status(400).json({ message: "A file path is required." });
    try {
      const context = await readyContext(workspace, userId);
      const diff = await fileDiff(context, target);
      return res.json({ diff });
    } catch (error) {
      return res.status(502).json({ message: errorMessage(error) });
    }
  });

  app.post("/api/code/workspaces/:id/shell", apiRateLimiter, requireAuth, async (req, res) => {
    const parsed = workspaceShellSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ message: "Add a command." });
    const userId = currentUserId(req);
    const workspace = await getCodeWorkspace(userId, param(req.params.id));
    if (!workspace) return res.status(404).json({ message: "Workspace not found." });
    const relative = safeShellCwd(parsed.data.cwd ?? "");
    if (relative === null) {
      return res.status(400).json({ message: "That directory is not allowed." });
    }
    try {
      const context = await ensureShellRuntime(workspace, userId);
      const cwd = relative ? path.join(context.directory, relative) : context.directory;
      const result = await context.run(parsed.data.command, {
        cwd,
        timeoutMs: 120_000,
      });
      // A command can create or change files, so refresh the mirror.
      void syncWorkspaceFilesSoon(context, workspace.id).catch(() => undefined);
      return res.json({
        stdout: result.stdout.slice(0, 200_000),
        stderr: result.stderr.slice(0, 200_000),
        exitCode: result.exitCode,
      });
    } catch (error) {
      return res.status(502).json({ message: errorMessage(error) });
    }
  });

  app.post(
    "/api/code/workspaces/:id/terminal",
    apiRateLimiter,
    requireAuth,
    async (req, res) => {
      const userId = currentUserId(req);
      const workspace = await getCodeWorkspace(userId, param(req.params.id));
      if (!workspace) return res.status(404).json({ message: "Workspace not found." });
      const { ticket, expiresAt } = issueCodeTerminalTicket(workspace.id, userId);
      return res.json({ ticket, expiresAt });
    },
  );

  app.get("/api/code/workspaces/:id/diff", apiRateLimiter, requireAuth, async (req, res) => {
    const userId = currentUserId(req);
    const workspace = await getCodeWorkspace(userId, param(req.params.id));
    if (!workspace) return res.status(404).json({ message: "Workspace not found." });
    try {
      const context = await readyContext(workspace, userId);
      const sessionId = param(req.query.session) || workspace.activeSessionId || "";
      if (!sessionId) return res.json({ diff: [] });
      const diff = await listDiff(context, sessionId);
      return res.json({ diff });
    } catch (error) {
      return res.status(502).json({ message: errorMessage(error) });
    }
  });

  app.post("/api/code/workspaces/:id/ship", apiRateLimiter, requireAuth, async (req, res) => {
    const parsed = shipSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ message: "Add a pull request title." });
    const userId = currentUserId(req);
    const workspace = await getCodeWorkspace(userId, param(req.params.id));
    if (!workspace) return res.status(404).json({ message: "Workspace not found." });
    try {
      const context = await ensureShellRuntime(workspace, userId);
      const status = await context.run("git status --porcelain", {
        cwd: context.directory,
        timeoutMs: 30_000,
      });
      if (status.exitCode !== 0) {
        return res.status(422).json({ message: status.stderr.trim() || "Could not inspect the repository." });
      }
      const ahead = await context.run(
        `git rev-list --count origin/${shellQuote(workspace.branch)}..HEAD`,
        { cwd: context.directory, timeoutMs: 30_000 },
      );
      const aheadCount =
        ahead.exitCode === 0 ? Number.parseInt(ahead.stdout.trim(), 10) || 0 : 0;
      if (!status.stdout.trim() && aheadCount === 0) {
        return res.status(400).json({ message: "There are no changes to ship yet." });
      }
      const branch = `rocko-code/${branchSlug(parsed.data.title)}-${Date.now().toString(36)}`;
      const token = await installationToken(workspace.installationId);
      const helper =
        `credential.helper='!f() { echo username=x-access-token; echo "password=$ROCKO_GIT_TOKEN"; }; f'`;
      const checkout = await context.run(
        `git checkout -b ${shellQuote(branch)}`,
        { cwd: context.directory, timeoutMs: 60_000 },
      );
      if (checkout.exitCode !== 0) {
        return res.status(422).json({ message: checkout.stderr.trim() || "Could not create the branch." });
      }
      if (status.stdout.trim()) {
        const commit = await context.run(
          [
            "git",
            "add",
            "-A",
            "&&",
            "git",
            "-c",
            "user.name=Rocko Code",
            "-c",
            "user.email=code@askrocko.com",
            "-c",
            "core.hooksPath=/dev/null",
            "commit",
            "-m",
            shellQuote(parsed.data.title),
          ].join(" "),
          { cwd: context.directory, timeoutMs: 2 * 60_000 },
        );
        if (commit.exitCode !== 0) {
          return res.status(422).json({ message: commit.stderr.trim() || "Could not commit the changes." });
        }
      }
      const push = await context.run(
        `git -c core.hooksPath=/dev/null -c ${helper} push origin HEAD`,
        {
          cwd: context.directory,
          timeoutMs: 4 * 60_000,
          env: { ROCKO_GIT_TOKEN: token, GIT_TERMINAL_PROMPT: "0" },
        },
      );
      if (push.exitCode !== 0) {
        return res.status(422).json({ message: push.stderr.trim() || "Could not push the branch." });
      }
      const pull = await createPullRequest(workspace.installationId, {
        owner: workspace.repoOwner,
        repo: workspace.repoName,
        title: parsed.data.title,
        head: branch,
        base: workspace.branch,
        body:
          parsed.data.body ||
          `Shipped from Rocko Code.\n\nWorkspace: \`${workspace.repoFullName}\` (${workspace.branch}).`,
      });
      return res.json({
        url: pull.url,
        branch,
        number: pull.number,
        created: pull.created,
      });
    } catch (error) {
      console.error("[rocko-code] ship failed:", errorMessage(error));
      return res.status(502).json({ message: errorMessage(error) });
    }
  });
}
