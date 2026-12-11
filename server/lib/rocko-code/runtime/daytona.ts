import path from "node:path";
import {
  exposeSandboxPort,
  openSandboxTerminal,
  pauseSandbox,
  readSandboxBytes,
  readSandboxFile,
  resolveSandboxId,
  runSandboxCommand,
  stopSandbox,
  writeSandboxFile,
} from "../../sandbox";
import {
  OPENCODE_HARNESS_VERSION,
  signCodeLlmToken,
} from "../config";
import {
  ensureCloudflarePreviewTunnel,
  isCloudflarePreviewTunnelConfigured,
} from "../preview-tunnel";
import {
  CODE_INSTRUCTIONS,
  buildOpencodeConfig,
} from "../opencode-config";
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

const OPENCODE_PORT = 4096;
const CODE_ROOT = "/workspace";
const CODE_HOME = "/workspace/home";
const CODE_CONFIG_ROOT = "/workspace/.rocko-code";
const CODE_BIN = `${CODE_CONFIG_ROOT}/bin/opencode`;
const SYSTEM_BIN = "/usr/local/bin/opencode";
const OPENCODE_LOG = `${CODE_CONFIG_ROOT}/opencode.log`;
const INSTRUCTIONS_PATH = `${CODE_CONFIG_ROOT}/instructions.md`;
const REPO_ROOT = "/workspace/rocko-code";
const IMPORT_DIR = `${CODE_CONFIG_ROOT}/tmp`;
const OPENCODE_DOWNLOAD = `https://github.com/anomalyco/opencode/releases/download/v${OPENCODE_HARNESS_VERSION}/opencode-linux-x64.tar.gz`;

interface Session {
  context: CodeRuntimeContext;
  owner: string;
  lastHealthyAt: number;
}

const sessions = new Map<string, Session>();
const starting = new Map<string, Promise<CodeRuntimeContext>>();

function shellQuote(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`;
}

function codeOwner(workspaceId: string): string {
  return `rocko-code:${workspaceId}`;
}

function authFor(): string {
  return "";
}

async function command(
  workspaceId: string,
  value: string,
  options: CodeCommandOptions = {},
): Promise<CodeCommandResult> {
  const result = await runSandboxCommand(codeOwner(workspaceId), {
    command: value,
    cwd: options.cwd,
    env: options.env,
    timeoutMs: Math.min(Math.max(options.timeoutMs ?? 120_000, 1_000), 10 * 60_000),
  });
  return {
    exitCode: result.exitCode,
    stdout: result.stdout,
    stderr: result.stderr,
  };
}

async function isHealthy(baseUrl: string, authHeader: string): Promise<boolean> {
  try {
    const response = await fetch(`${baseUrl}/global/health`, {
      headers: {
        ...(authHeader ? { Authorization: authHeader } : {}),
        "x-daytona-skip-preview-warning": "true",
      },
      signal: AbortSignal.timeout(4_000),
      cache: "no-store",
    });
    return response.ok;
  } catch {
    return false;
  }
}

async function localHealthy(
  workspaceId: string,
  authHeader: string,
): Promise<boolean> {
  const result = await command(
    workspaceId,
    `curl -fsS -o /dev/null -w '%{http_code}' --max-time 2 ${authHeader ? `-H ${shellQuote(`Authorization: ${authHeader}`)}` : ""} http://127.0.0.1:${OPENCODE_PORT}/global/health 2>/dev/null || true`,
    { timeoutMs: 8_000 },
  ).catch(() => null);
  return result?.stdout.trim() === "200";
}

async function ensureBinary(workspaceId: string): Promise<void> {
  const probe = await command(
    workspaceId,
    [
      `for bin in ${shellQuote(CODE_BIN)} ${shellQuote(SYSTEM_BIN)}; do`,
      '  if [ -x "$bin" ]; then "$bin" --version; exit $?; fi',
      "done",
      "exit 1",
    ].join("\n"),
    { timeoutMs: 20_000 },
  );
  if (probe.exitCode === 0 && probe.stdout.trim() === OPENCODE_HARNESS_VERSION) {
    return;
  }

  const download = process.env.ROCKO_CODE_OPENCODE_URL || OPENCODE_DOWNLOAD;
  const install = await command(
    workspaceId,
    [
      `mkdir -p ${shellQuote(`${CODE_CONFIG_ROOT}/bin`)} ${shellQuote(IMPORT_DIR)}`,
      `curl -fsSL --retry 3 --retry-delay 1 -o ${shellQuote(`${IMPORT_DIR}/opencode.tar.gz`)} ${shellQuote(download)}`,
      `tar -xzf ${shellQuote(`${IMPORT_DIR}/opencode.tar.gz`)} -C ${shellQuote(IMPORT_DIR)}`,
      `mv -f ${shellQuote(`${IMPORT_DIR}/opencode`)} ${shellQuote(CODE_BIN)}`,
      `chmod 755 ${shellQuote(CODE_BIN)}`,
      `rm -f ${shellQuote(`${IMPORT_DIR}/opencode.tar.gz`)}`,
      `${shellQuote(CODE_BIN)} --version`,
    ].join("\n"),
    { timeoutMs: 5 * 60_000 },
  );
  if (install.exitCode !== 0) {
    throw new Error(
      install.stderr.trim() ||
        "The sandbox could not download the opencode runtime. Bake opencode into the sandbox image or set ROCKO_CODE_OPENCODE_URL.",
    );
  }
}

async function ensureRepo(
  workspaceId: string,
  directory: string,
  repoFullName: string,
  branch: string,
  gitToken: string,
): Promise<void> {
  const check = await command(
    workspaceId,
    `test -d ${shellQuote(path.posix.join(directory, ".git"))}`,
    { timeoutMs: 10_000 },
  );
  if (check.exitCode === 0) return;

  await command(workspaceId, `rm -rf ${shellQuote(directory)}`, {
    timeoutMs: 30_000,
  });
  const token = gitToken.trim();
  const clone = await command(
    workspaceId,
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

async function ensureInstructions(workspaceId: string): Promise<void> {
  await writeSandboxFile(
    codeOwner(workspaceId),
    INSTRUCTIONS_PATH,
    CODE_INSTRUCTIONS,
  );
}

function baseEnv(workspaceId: string, userId: string): Record<string, string> {
  return {
    HOME: CODE_HOME,
    PATH: `${CODE_CONFIG_ROOT}/bin:/usr/local/bin:/usr/bin:/usr/local/bin:/bin`,
    XDG_CONFIG_HOME: `${CODE_HOME}/.config`,
    XDG_DATA_HOME: `${CODE_HOME}/.local/share`,
    OPENCODE_CONFIG_CONTENT: JSON.stringify(
      buildOpencodeConfig({ instructionsPath: INSTRUCTIONS_PATH }),
    ),
    ROCKO_CODE_LLM_TOKEN: signCodeLlmToken(workspaceId, userId),
    OPENCODE_DISABLE_AUTOUPDATE: "1",
    OPENCODE_DISABLE_MODELS_FETCH: "1",
    OPENCODE_DISABLE_TERMINAL_TITLE: "1",
    GIT_TERMINAL_PROMPT: "0",
  };
}

async function startServer(
  workspaceId: string,
  userId: string,
  directory: string,
): Promise<void> {
  await command(
    workspaceId,
    `mkdir -p ${shellQuote(`${CODE_CONFIG_ROOT}/bin`)} ${shellQuote(CODE_HOME)}`,
    { timeoutMs: 10_000 },
  );
  await command(workspaceId, "pkill -x opencode >/dev/null 2>&1 || true", {
    timeoutMs: 10_000,
  }).catch(() => undefined);
  const bin = `$(test -x ${shellQuote(CODE_BIN)} && echo ${shellQuote(CODE_BIN)} || echo ${shellQuote(SYSTEM_BIN)})`;
  await command(
    workspaceId,
    `nohup ${bin} serve --hostname 0.0.0.0 --port ${OPENCODE_PORT} > ${shellQuote(
      OPENCODE_LOG,
    )} 2>&1 & echo $!`,
    {
      cwd: directory,
      env: baseEnv(workspaceId, userId),
      timeoutMs: 20_000,
    },
  );

  const authHeader = authFor();
  const deadline = Date.now() + 45_000;
  while (Date.now() < deadline) {
    if (await localHealthy(workspaceId, authHeader)) return;
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  const log = await command(workspaceId, `tail -n 40 ${shellQuote(OPENCODE_LOG)}`, {
    timeoutMs: 10_000,
  }).catch(() => null);
  throw new Error(
    log?.stdout?.trim()
      ? `opencode did not start: ${log.stdout.trim()}`
      : "opencode did not start in the sandbox.",
  );
}

async function ensureTunnel(
  workspaceId: string,
  port: number,
  fresh = false,
): Promise<string> {
  if (port !== OPENCODE_PORT && isCloudflarePreviewTunnelConfigured()) {
    return ensureCloudflarePreviewTunnel({
      workspaceId,
      port,
      run: (value, options) => command(workspaceId, value, options),
    });
  }
  const tunnel = await exposeSandboxPort(
    codeOwner(workspaceId),
    port,
    null,
    { fresh },
  );
  if (process.env.ROCKO_CODE_REQUIRE_NAMED_TUNNEL === "1" && !tunnel.name) {
    throw new Error(
      "Rocko Code needs a named preview URL, but this sandbox provider only issues signed Daytona preview URLs.",
    );
  }
  return tunnel.url.replace(/\/+$/, "");
}

function sessionFor(workspaceId: string): Session | null {
  return sessions.get(workspaceId) ?? null;
}

function remember(workspaceId: string, context: CodeRuntimeContext): void {
  sessions.set(workspaceId, {
    context,
    owner: codeOwner(workspaceId),
    lastHealthyAt: Date.now(),
  });
}

async function contextFor(
  workspace: { id: string; userId: string; sandboxId: string | null },
  directory: string,
  options: {
    getGitToken?: () => Promise<string>;
    repoFullName?: string;
    branch?: string;
    onSandbox?: (sandboxId: string) => Promise<void> | void;
    shellOnly?: boolean;
  },
): Promise<CodeRuntimeContext> {
  const workspaceId = workspace.id;
  const owner = codeOwner(workspaceId);
  const sandboxId = await resolveSandboxId(owner);

  if (!options.shellOnly) await ensureBinary(workspaceId);
  await command(workspaceId, `mkdir -p ${shellQuote(directory)}`, {
    timeoutMs: 15_000,
  });
  if (options.repoFullName && options.branch && options.getGitToken) {
    await ensureRepo(
      workspaceId,
      directory,
      options.repoFullName,
      options.branch,
      await options.getGitToken(),
    );
  }
  if (!options.shellOnly) await ensureInstructions(workspaceId);

  const authHeader = authFor();
  const tools: CodeSandboxTools = {
    sandboxId,
    directory,
    run: (value, commandOptions = {}) =>
      command(workspaceId, value, commandOptions),
    readFile: async (target) =>
      (await readSandboxFile(owner, target, sandboxId)).content,
    readBytes: async (target) =>
      (await readSandboxBytes(owner, target, sandboxId)).bytes,
    writeFile: async (target, data) => {
      await writeSandboxFile(owner, target, data, sandboxId);
    },
    publicUrl: (port) => ensureTunnel(workspaceId, port),
  };
  const fileContext: CodeRuntimeContext = {
    workspaceId,
    sandboxId,
    kind: "daytona",
    directory,
    baseUrl: "",
    authHeader,
    run: tools.run,
    readFile: tools.readFile,
    writeFile: tools.writeFile,
    sleep: async () => {
      await pauseSandbox(owner, sandboxId);
    },
  };
  // Put durable edits back into the working tree, push anything that was
  // waiting on an unreachable sandbox, then mirror the tree so the file
  // browser keeps working without a live sandbox.
  await restoreWorkspaceFiles(fileContext, workspaceId).catch((error) => {
    console.error(
      "[rocko-code] file restore failed:",
      error instanceof Error ? error.message : error,
    );
  });
  await flushPendingWorkspaceFiles(fileContext, workspaceId).catch((error) => {
    console.error(
      "[rocko-code] pending file flush failed:",
      error instanceof Error ? error.message : error,
    );
  });
  await syncWorkspaceFilesSoon(fileContext, workspaceId, { full: true }).catch((error) => {
    console.error(
      "[rocko-code] file mirror failed:",
      error instanceof Error ? error.message : error,
    );
  });
  if (options.shellOnly) {
    return {
      ...fileContext,
      readBytes: tools.readBytes,
      openTerminal: (terminalOptions) =>
        openTerminal(workspaceId, sandboxId, directory, terminalOptions),
    };
  }
  await startServer(workspaceId, workspace.userId, directory);
  const baseUrl = await ensureTunnel(workspaceId, OPENCODE_PORT);
  let healthy = false;
  for (let attempt = 0; attempt < 30; attempt += 1) {
    if (await isHealthy(baseUrl, authHeader)) {
      healthy = true;
      break;
    }
    await new Promise((resolve) => setTimeout(resolve, 1_000));
  }
  if (!healthy) {
    const log = await command(workspaceId, `tail -n 40 ${shellQuote(OPENCODE_LOG)}`, {
      timeoutMs: 10_000,
    }).catch(() => null);
    throw new Error(
      log?.stdout?.trim()
        ? `The Daytona preview for opencode is not responding yet: ${log.stdout.trim()}`
        : "The Daytona preview for opencode is not responding yet.",
    );
  }
  await options.onSandbox?.(sandboxId);

  const context: CodeRuntimeContext = {
    workspaceId,
    sandboxId,
    kind: "daytona",
    directory,
    baseUrl,
    authHeader,
    publicUrl: (port) => ensureTunnel(workspaceId, port),
    run: tools.run,
    readFile: tools.readFile,
    readBytes: tools.readBytes,
    writeFile: tools.writeFile,
    importSession: (snapshot) =>
      importSessionSnapshot(workspaceId, workspace.userId, snapshot, directory),
    openTerminal: (terminalOptions) =>
      openTerminal(workspaceId, sandboxId, directory, terminalOptions),
    sleep: async () => {
      await pauseSandbox(owner, sandboxId);
    },
  };

  remember(workspaceId, context);
  return context;
}

async function openTerminal(
  workspaceId: string,
  sandboxId: string,
  directory: string,
  options: CodeTerminalOptions = {},
): Promise<CodeTerminal> {
  return openSandboxTerminal(
    codeOwner(workspaceId),
    {
      cwd: options.cwd || directory,
      env: options.env,
      cols: options.cols,
      rows: options.rows,
    },
    sandboxId,
  );
}

async function importSessionSnapshot(
  workspaceId: string,
  userId: string,
  snapshot: CodeSessionSnapshot,
  directory: string,
): Promise<void> {
  const info = snapshot.info as { id?: unknown };
  const sessionId = typeof info.id === "string" ? info.id : String(Date.now());
  const target = `${IMPORT_DIR}/rocko-code-import-${sessionId.replace(/[^A-Za-z0-9_-]/g, "")}.json`;
  await writeSandboxFile(
    codeOwner(workspaceId),
    target,
    JSON.stringify(snapshot),
  );
  const bin = `$(test -x ${shellQuote(CODE_BIN)} && echo ${shellQuote(CODE_BIN)} || echo ${shellQuote(SYSTEM_BIN)})`;
  const result = await command(
    workspaceId,
    `${bin} import ${shellQuote(target)}`,
    {
      cwd: directory,
      timeoutMs: 2 * 60_000,
      env: baseEnv(workspaceId, userId),
    },
  );
  await command(workspaceId, `rm -f ${shellQuote(target)}`, {
    timeoutMs: 10_000,
  }).catch(() => undefined);
  if (result.exitCode !== 0) {
    throw new Error(
      result.stderr.trim() ||
        result.stdout.trim() ||
        "Could not restore the session in the sandbox.",
    );
  }
}

async function ensureSession(
  workspace: {
    id: string;
    userId: string;
    sandboxId: string | null;
  },
  options: {
    getGitToken?: () => Promise<string>;
    repoFullName?: string;
    branch?: string;
    onSandbox?: (sandboxId: string) => Promise<void> | void;
  },
): Promise<CodeRuntimeContext> {
  const existing = sessionFor(workspace.id);
  if (existing) {
    if (Date.now() - existing.lastHealthyAt < 15_000) {
      existing.lastHealthyAt = Date.now();
      return existing.context;
    }
    if (await isHealthy(existing.context.baseUrl, existing.context.authHeader)) {
      existing.lastHealthyAt = Date.now();
      return existing.context;
    }
    if (await localHealthy(workspace.id, existing.context.authHeader)) {
      existing.context.baseUrl = await ensureTunnel(workspace.id, OPENCODE_PORT, true);
      existing.lastHealthyAt = Date.now();
      return existing.context;
    }
    sessions.delete(workspace.id);
  }

  const pending = starting.get(workspace.id);
  if (pending) return pending;

  const directory = path.posix.join(REPO_ROOT, workspace.id);
  const promise = contextFor(workspace, directory, options)
    .finally(() => starting.delete(workspace.id));
  starting.set(workspace.id, promise);
  return promise;
}

function forget(workspaceId: string): void {
  sessions.delete(workspaceId);
  starting.delete(workspaceId);
}

export const daytonaCodeRuntime: CodeRuntime = {
  async ensure(workspace, options) {
    if (options.shellOnly) {
      const existing = sessionFor(workspace.id);
      if (existing?.context.openTerminal) return existing.context;
      const directory = path.posix.join(REPO_ROOT, workspace.id);
      return contextFor(workspace, directory, {
        getGitToken: options.getGitToken,
        repoFullName: workspace.repoFullName,
        branch: workspace.branch,
        onSandbox: options.onSandbox,
        shellOnly: true,
      });
    }
    return ensureSession(workspace, {
      getGitToken: options.getGitToken,
      repoFullName: workspace.repoFullName,
      branch: workspace.branch,
      onSandbox: options.onSandbox,
    });
  },
  forget,
  peek(workspaceId) {
    return sessionFor(workspaceId)?.context ?? null;
  },
  async alive(workspaceId) {
    const session = sessionFor(workspaceId);
    if (!session) return false;
    return isHealthy(session.context.baseUrl, session.context.authHeader);
  },
  touch(workspaceId) {
    const session = sessions.get(workspaceId);
    if (session) session.lastHealthyAt = Date.now();
  },
  async destroy(workspaceId) {
    forget(workspaceId);
    await stopSandbox(codeOwner(workspaceId)).catch(() => undefined);
  },
};
