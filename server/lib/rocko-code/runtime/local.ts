import { spawn, type ChildProcess } from "node:child_process";
import { promises as fs } from "node:fs";
import net from "node:net";
import path from "node:path";
import {
  codeApiOrigin,
  codeIdleTimeoutMs,
  codeModel,
  codeOpencodeBin,
  codeServerPassword,
  signCodeLlmToken,
} from "../config";
import { CODE_INSTRUCTIONS, opencodeConfigJson } from "../opencode-config";
import {
  flushPendingWorkspaceFiles,
  restoreWorkspaceFiles,
  syncWorkspaceFilesSoon,
} from "../file-store";
import type {
  CodeCommandOptions,
  CodeCommandResult,
  CodeRuntime,
  CodeRuntimeContext,
  CodeSandboxTools,
  CodeSessionSnapshot,
  CodeTerminal,
  CodeTerminalOptions,
} from "./types";

interface Session {
  child: ChildProcess;
  context: CodeRuntimeContext;
  pauseTimer: NodeJS.Timeout | null;
}

const sessions = new Map<string, Session>();
const starting = new Map<string, Promise<CodeRuntimeContext>>();
const ROOT = path.resolve(process.cwd(), ".local", "rocko-code");

function shellQuote(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`;
}

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.unref();
    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      if (!address || typeof address === "string") {
        server.close();
        reject(new Error("Could not allocate a local port."));
        return;
      }
      const { port } = address;
      server.close(() => resolve(port));
    });
  });
}

async function resolveBinary(): Promise<string> {
  const configured = path.resolve(process.cwd(), codeOpencodeBin());
  const fallback = path.resolve(
    process.cwd(),
    ".rocko-code",
    "opencode",
    "package",
    "bin",
    "opencode",
  );
  for (const candidate of [configured, fallback]) {
    try {
      await fs.access(candidate);
      return candidate;
    } catch {
      continue;
    }
  }
  throw new Error(
    "The Rocko Code opencode binary is missing. Run `npm run code:build` or set ROCKO_CODE_OPENCODE_BIN.",
  );
}

async function runCommand(
  command: string,
  options: CodeCommandOptions & { cwd?: string } = {},
): Promise<CodeCommandResult> {
  return new Promise((resolve) => {
    const child = spawn("/bin/bash", ["-lc", command], {
      cwd: options.cwd,
      env: {
        PATH: process.env.PATH || "/usr/local/bin:/usr/bin:/bin",
        HOME: process.env.HOME,
        LANG: process.env.LANG || "C.UTF-8",
        SHELL: process.env.SHELL || "/bin/bash",
        TMPDIR: process.env.TMPDIR || "/tmp",
        ...options.env,
      },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    let settled = false;
    const finish = (result: CodeCommandResult) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(result);
    };
    const timer = setTimeout(
      () => {
        child.kill("SIGKILL");
        finish({
          exitCode: -1,
          stdout,
          stderr: `${stderr}\nCommand timed out.`.trim(),
        });
      },
      Math.min(Math.max(options.timeoutMs ?? 120_000, 1_000), 10 * 60_000),
    );
    timer.unref?.();
    child.stdout?.on("data", (chunk) => {
      stdout += String(chunk);
      if (stdout.length > 2_000_000) stdout = stdout.slice(-1_500_000);
    });
    child.stderr?.on("data", (chunk) => {
      stderr += String(chunk);
      if (stderr.length > 500_000) stderr = stderr.slice(-400_000);
    });
    child.on("error", (error) => {
      finish({ exitCode: -1, stdout, stderr: error.message });
    });
    child.on("exit", (code) => {
      finish({ exitCode: code ?? -1, stdout, stderr });
    });
  });
}

/**
 * Local development terminal. It runs an interactive bash over pipes so the
 * dev experience matches the sandbox: a prompt, live output and a working
 * directory that persists between commands.
 */
function openLocalTerminal(
  directory: string,
  options: CodeTerminalOptions = {},
): Promise<CodeTerminal> {
  const child = spawn("/bin/bash", ["-i"], {
    cwd: options.cwd || directory,
    env: {
      PATH: process.env.PATH || "/usr/local/bin:/usr/bin:/bin",
      HOME: process.env.HOME,
      LANG: process.env.LANG || "C.UTF-8",
      TERM: "xterm-256color",
      SHELL: process.env.SHELL || "/bin/bash",
      ...options.env,
    },
    stdio: ["pipe", "pipe", "pipe"],
  });

  const dataHandlers: ((chunk: string) => void)[] = [];
  const exitHandlers: ((code: number) => void)[] = [];
  const emit = (chunk: string) => {
    for (const handler of dataHandlers) handler(chunk);
  };

  child.stdout?.on("data", (chunk) => emit(String(chunk)));
  child.stderr?.on("data", (chunk) => emit(String(chunk)));
  child.on("exit", (code) => {
    for (const handler of exitHandlers) handler(code ?? 0);
  });

  return Promise.resolve({
    write(data: string) {
      child.stdin?.write(data);
    },
    resize() {
      // Pipes have no window size to report.
    },
    close() {
      child.stdin?.end();
      child.kill("SIGHUP");
    },
    onData(callback: (chunk: string) => void) {
      dataHandlers.push(callback);
    },
    onExit(callback: (code: number) => void) {
      exitHandlers.push(callback);
    },
  });
}

async function isHealthy(baseUrl: string, authHeader: string): Promise<boolean> {
  try {
    const response = await fetch(`${baseUrl}/global/health`, {
      headers: { Authorization: authHeader },
      signal: AbortSignal.timeout(2_000),
      cache: "no-store",
    });
    return response.ok;
  } catch {
    return false;
  }
}

async function ensureRepo(
  directory: string,
  repoFullName: string,
  branch: string,
  gitToken: string,
): Promise<void> {
  try {
    await fs.access(path.join(directory, ".git"));
    return;
  } catch {
  }
  await fs.rm(directory, { recursive: true, force: true });
  await fs.mkdir(path.dirname(directory), { recursive: true });
  const token = gitToken.trim();
  const clone = await runCommand(
    [
      "git",
      ...(token
        ? [
            "-c",
            `credential.helper='!f() { echo username=x-access-token; echo "password=$ROCKO_GIT_TOKEN"; }; f'`,
          ]
        : []),
      "clone",
      "--depth",
      "1",
      "--single-branch",
      "--branch",
      shellQuote(branch),
      shellQuote(`https://github.com/${repoFullName}.git`),
      shellQuote(directory),
    ].join(" "),
    {
      timeoutMs: 8 * 60_000,
      env: {
        ...(token ? { ROCKO_GIT_TOKEN: token } : {}),
        GIT_TERMINAL_PROMPT: "0",
      },
    },
  );
  if (clone.exitCode !== 0) {
    throw new Error(clone.stderr.trim() || "Could not clone the repository.");
  }
}

async function importSessionSnapshot(
  snapshot: CodeSessionSnapshot,
  workspace: { id: string; userId: string },
  directory: string,
): Promise<void> {
  const info = snapshot.info as { id?: unknown };
  const sessionId = typeof info.id === "string" ? info.id : String(Date.now());
  const target = path.join(ROOT, `import-${sessionId.replace(/[^A-Za-z0-9_-]/g, "")}.json`);
  await fs.mkdir(path.dirname(target), { recursive: true });
  await fs.writeFile(target, JSON.stringify(snapshot), "utf8");
  const binary = await resolveBinary();
  const result = await runCommand(`${shellQuote(binary)} import ${shellQuote(target)}`, {
    cwd: directory,
    timeoutMs: 2 * 60_000,
    env: {
      HOME: path.dirname(ROOT),
      OPENCODE_CONFIG_CONTENT: opencodeConfigJson(),
      OPENCODE_SERVER_PASSWORD: codeServerPassword(workspace.id),
      OPENCODE_SERVER_USERNAME: "rocko",
      ROCKO_CODE_LLM_TOKEN: signCodeLlmToken(workspace.id, workspace.userId),
      OPENCODE_DISABLE_AUTOUPDATE: "1",
      OPENCODE_DISABLE_MODELS_FETCH: "1",
      GIT_TERMINAL_PROMPT: "0",
    },
  });
  await fs.rm(target, { force: true });
  if (result.exitCode !== 0) {
    throw new Error(
      result.stderr.trim() || result.stdout.trim() || "Could not restore the session in the sandbox.",
    );
  }
}

async function startServer(
  workspace: { id: string; userId: string },
  directory: string,
  baseUrl: string,
  authHeader: string,
): Promise<ChildProcess> {
  const binary = await resolveBinary();
  const port = Number.parseInt(new URL(baseUrl).port, 10);
  const instructionsPath = path.join(directory, "..", `${workspace.id}-instructions.md`);
  await fs.writeFile(
    instructionsPath,
    CODE_INSTRUCTIONS,
    "utf8",
  );
  const child = spawn(
    binary,
    ["serve", `--hostname=127.0.0.1`, `--port=${port}`],
    {
      cwd: directory,
      env: {
        PATH: process.env.PATH || "/usr/local/bin:/usr/bin:/bin",
        HOME: path.dirname(ROOT),
        LANG: process.env.LANG || "C.UTF-8",
        SHELL: process.env.SHELL || "/bin/bash",
        TMPDIR: process.env.TMPDIR || "/tmp",
        OPENCODE_CONFIG_CONTENT: opencodeConfigJson({ instructionsPath }),
        OPENCODE_SERVER_PASSWORD: codeServerPassword(workspace.id),
        OPENCODE_SERVER_USERNAME: "rocko",
        ROCKO_CODE_LLM_TOKEN: signCodeLlmToken(workspace.id, workspace.userId),
        OPENCODE_DISABLE_AUTOUPDATE: "1",
        OPENCODE_DISABLE_MODELS_FETCH: "1",
        OPENCODE_DISABLE_TERMINAL_TITLE: "1",
        GIT_TERMINAL_PROMPT: "0",
      },
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
  let logs = "";
  child.stdout?.on("data", (chunk) => {
    logs = `${logs}${String(chunk)}`.slice(-4_000);
  });
  child.stderr?.on("data", (chunk) => {
    logs = `${logs}${String(chunk)}`.slice(-4_000);
  });
  const deadline = Date.now() + 25_000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) {
      throw new Error(`opencode exited with code ${child.exitCode}.`);
    }
    if (await isHealthy(baseUrl, authHeader)) return child;
    await new Promise((resolve) => setTimeout(resolve, 400));
  }
  child.kill("SIGKILL");
  throw new Error(
    logs.trim()
      ? `opencode did not start locally: ${logs.trim()}`
      : "opencode did not start locally.",
  );
}

function scheduleStop(workspaceId: string, session: Session): void {
  if (session.pauseTimer) clearTimeout(session.pauseTimer);
  session.pauseTimer = setTimeout(() => {
    if (sessions.get(workspaceId) !== session) return;
    sessions.delete(workspaceId);
    session.child.kill("SIGTERM");
  }, codeIdleTimeoutMs());
  session.pauseTimer.unref?.();
}

async function createSession(
  workspace: {
    id: string;
    userId: string;
    repoFullName: string;
    branch: string;
  },
  options: {
    getGitToken: () => Promise<string>;
  },
): Promise<CodeRuntimeContext> {
  if (process.env.NODE_ENV === "production") {
    throw new Error("The local Rocko Code runtime is disabled in production.");
  }
  const directory = path.join(ROOT, workspace.id, "repo");
  await fs.mkdir(path.dirname(directory), { recursive: true });
  await ensureRepo(
    directory,
    workspace.repoFullName,
    workspace.branch,
    await options.getGitToken(),
  );
  const port = await freePort();
  const baseUrl = `http://127.0.0.1:${port}`;
  const authHeader = `Basic ${Buffer.from(
    `rocko:${codeServerPassword(workspace.id)}`,
  ).toString("base64")}`;
  const child = await startServer(workspace, directory, baseUrl, authHeader);

  const context: CodeRuntimeContext = {
    workspaceId: workspace.id,
    sandboxId: `local-${workspace.id}`,
    kind: "local",
    directory,
    baseUrl,
    authHeader,
    publicUrl: (port) => `http://127.0.0.1:${port}`,
    run: (command, commandOptions = {}) => runCommand(command, commandOptions),
    readFile: (target) => fs.readFile(target, "utf8"),
    readBytes: (target) => fs.readFile(target),
    writeFile: async (target, data) => {
      await fs.mkdir(path.dirname(target), { recursive: true });
      await fs.writeFile(target, data);
    },
    importSession: (snapshot) => importSessionSnapshot(snapshot, workspace, directory),
    openTerminal: (terminalOptions) =>
      openLocalTerminal(directory, terminalOptions),
    sleep: async () => {
      sessions.delete(workspace.id);
      child.kill("SIGTERM");
    },
  };
  const session: Session = { child, context, pauseTimer: null };
  sessions.set(workspace.id, session);
  scheduleStop(workspace.id, session);
  return context;
}

export const localCodeRuntime: CodeRuntime = {
  async ensure(workspace, options) {
    const existing = sessions.get(workspace.id);
    if (existing && existing.child.exitCode === null) {
      scheduleStop(workspace.id, existing);
      return existing.context;
    }
    sessions.delete(workspace.id);
    const pending = starting.get(workspace.id);
    if (pending) return pending;
    const promise = createSession(workspace, options).finally(() => {
      starting.delete(workspace.id);
    });
    starting.set(workspace.id, promise);
    return promise;
  },
  forget(workspaceId) {
    const session = sessions.get(workspaceId);
    if (session?.pauseTimer) clearTimeout(session.pauseTimer);
    session?.child.kill("SIGTERM");
    sessions.delete(workspaceId);
    starting.delete(workspaceId);
  },
  peek(workspaceId) {
    return sessions.get(workspaceId)?.context ?? null;
  },
  async alive(workspaceId) {
    const session = sessions.get(workspaceId);
    if (!session || session.child.exitCode !== null || session.child.killed) return false;
    return isHealthy(session.context.baseUrl, session.context.authHeader);
  },
  touch(workspaceId) {
    const session = sessions.get(workspaceId);
    if (session) scheduleStop(workspaceId, session);
  },
  async destroy(workspaceId) {
    const session = sessions.get(workspaceId);
    if (session?.pauseTimer) clearTimeout(session.pauseTimer);
    session?.child.kill("SIGTERM");
    sessions.delete(workspaceId);
    starting.delete(workspaceId);
    await fs.rm(path.join(ROOT, workspaceId), { recursive: true, force: true }).catch(() => undefined);
  },
};

export function localCodeApiOrigin(): string {
  return codeApiOrigin();
}

export function localCodeModel(): string {
  return codeModel();
}
