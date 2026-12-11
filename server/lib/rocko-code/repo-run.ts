import path from "node:path";
import type { CodeRuntimeContext } from "./runtime";
import { codeRuntime } from "./runtime";
import { ensureShellRuntime } from "./opencode";
import { updateCodeWorkspace } from "./workspaces";
import { stopCloudflarePreviewTunnel } from "./preview-tunnel";
import {
  createCodeRun,
  finishActiveCodeRuns,
  finishCodeRun,
  getCodeRunLogPath,
  markCodeRunRunning,
} from "./runs";
import type { CodeWorkspace } from "../../../shared/rocko-code/types";

type PackageManager = "npm" | "pnpm" | "yarn" | "bun";

interface RepoPlan {
  manager: PackageManager;
  install: string;
  start: string;
  port: number;
  previewHint: boolean;
}

function shellQuote(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`;
}

async function fileExists(context: CodeRuntimeContext, relative: string): Promise<boolean> {
  const result = await context.run(`test -e ${shellQuote(relative)}`, {
    cwd: context.directory,
    timeoutMs: 10_000,
  });
  return result.exitCode === 0;
}

async function readOptional(
  context: CodeRuntimeContext,
  relative: string,
): Promise<string | null> {
  try {
    return await context.readFile(path.posix.join(context.directory, relative));
  } catch {
    return null;
  }
}

function detectManager(pkg: Record<string, unknown>): PackageManager {
  const declared = typeof pkg.packageManager === "string" ? pkg.packageManager : "";
  if (declared.startsWith("pnpm@")) return "pnpm";
  if (declared.startsWith("yarn@")) return "yarn";
  if (declared.startsWith("bun@")) return "bun";
  return "npm";
}

async function resolveManager(
  context: CodeRuntimeContext,
  pkg: Record<string, unknown>,
): Promise<PackageManager> {
  const declared = detectManager(pkg);
  if (declared !== "npm") return declared;
  if (await fileExists(context, "pnpm-lock.yaml")) return "pnpm";
  if (await fileExists(context, "yarn.lock")) return "yarn";
  if (await fileExists(context, "bun.lockb")) return "bun";
  if (await fileExists(context, "bun.lock")) return "bun";
  return "npm";
}

function installCommand(manager: PackageManager): string {
  switch (manager) {
    case "pnpm":
      return "pnpm install --prefer-offline";
    case "yarn":
      return "yarn install";
    case "bun":
      return "bun install";
    default:
      return "npm install --no-audit --no-fund";
  }
}

function runCommandFor(
  manager: PackageManager,
  script: string,
): string {
  if (manager === "npm") return `npm run ${script}`;
  if (manager === "bun") return `bun run ${script}`;
  return `${manager} run ${script}`;
}

function detectPort(
  script: string,
  dependencies: Record<string, unknown>,
  devDependencies: Record<string, unknown>,
): { port: number; previewHint: boolean } {
  const explicit = /(?:--port[=\s]+|-p\s+|PORT=)(\d{2,5})\b/.exec(script);
  if (explicit) {
    const port = Number.parseInt(explicit[1], 10);
    if (port > 0 && port < 65536) return { port, previewHint: true };
  }
  const deps = { ...dependencies, ...devDependencies };
  if (deps.next) return { port: 3000, previewHint: true };
  if (deps.vite) return { port: 5173, previewHint: true };
  if (deps.nuxt) return { port: 3000, previewHint: true };
  if (deps["react-scripts"]) return { port: 3000, previewHint: true };
  if (deps["@angular/cli"]) return { port: 4200, previewHint: true };
  return { port: 3000, previewHint: false };
}

/** The repository simply has no app to run — not a failure worth alarming over. */
export class RepoNotRunnableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "RepoNotRunnableError";
  }
}

async function buildPlan(context: CodeRuntimeContext): Promise<RepoPlan> {
  const manifest = await readOptional(context, ".rocko/app.json");
  if (manifest) {
    try {
      const parsed = JSON.parse(manifest) as {
        services?: Record<string, { command?: string; port?: number; preview?: boolean }>;
      };
      const services = Object.values(parsed.services ?? {});
      const preview = services.find((service) => service.preview && service.command);
      if (preview?.command && preview.port) {
        return {
          manager: "npm",
          install: "",
          start: preview.command,
          port: preview.port,
          previewHint: true,
        };
      }
    } catch {
      // Fall back to detecting from package.json.
    }
  }

  const raw = await readOptional(context, "package.json");
  if (!raw) {
    throw new RepoNotRunnableError(
      "This repository has no package.json, so there is no app to run. Use the editor and shell, or add a start script.",
    );
  }
  let pkg: Record<string, unknown>;
  try {
    pkg = JSON.parse(raw) as Record<string, unknown>;
  } catch {
    throw new Error("The package.json in this repository is not valid JSON.");
  }
  const scripts = (pkg.scripts ?? {}) as Record<string, unknown>;
  const scriptName = ["dev", "start", "serve", "preview"].find(
    (name) => typeof scripts[name] === "string" && String(scripts[name]).trim(),
  );
  if (!scriptName) {
    throw new RepoNotRunnableError(
      "package.json has no dev, start, serve or preview script, so there is no app to run yet.",
    );
  }
  const manager = await resolveManager(context, pkg);
  const dependencies = (pkg.dependencies ?? {}) as Record<string, unknown>;
  const devDependencies = (pkg.devDependencies ?? {}) as Record<string, unknown>;
  const { port, previewHint } = detectPort(
    String(scripts[scriptName]),
    dependencies,
    devDependencies,
  );
  const base = runCommandFor(manager, scriptName);
  const deps = { ...dependencies, ...devDependencies };
  let start = base;
  if (previewHint) {
    if (deps.next) start = `${base} -- -p ${port} -H 0.0.0.0`;
    else if (deps.vite) start = `${base} -- --host 0.0.0.0 --port ${port}`;
    else if (deps.nuxt) start = `${base} -- --host 0.0.0.0 --port ${port}`;
    else if (deps["react-scripts"]) start = `HOST=0.0.0.0 PORT=${port} ${base}`;
    else if (deps["@angular/cli"]) start = `${base} -- --host 0.0.0.0 --port ${port}`;
  }
  return {
    manager,
    install: installCommand(manager),
    start,
    port,
    previewHint,
  };
}

async function portResponds(
  context: CodeRuntimeContext,
  port: number,
): Promise<boolean> {
  const url = `http://127.0.0.1:${port}/`;
  const nodeProbe = [
    "node -e",
    shellQuote(
      `const http=require("http");` +
        `const r=http.get(${JSON.stringify(url)},(res)=>{console.log(res.statusCode);process.exit(0)});` +
        `r.on("error",()=>process.exit(1));` +
        `r.setTimeout(2500,()=>{r.destroy();process.exit(1)});`,
    ),
  ].join(" ");
  const result = await context.run(
    [
      `if command -v curl >/dev/null 2>&1; then`,
      `  curl -sS -o /dev/null -w '%{http_code}' --max-time 3 ${shellQuote(url)} 2>/dev/null || true`,
      `elif command -v wget >/dev/null 2>&1; then`,
      `  wget -q -O /dev/null -T 3 ${shellQuote(url)} 2>/dev/null && echo 200 || true`,
      `else`,
      `  ${nodeProbe} 2>/dev/null || true`,
      `fi`,
    ].join("\n"),
    { cwd: context.directory, timeoutMs: 12_000 },
  );
  const code = result.stdout.trim();
  return Boolean(code && code !== "000" && Number(code) > 0);
}

async function portFromLog(
  context: CodeRuntimeContext,
  logPath: string,
): Promise<number | null> {
  const log = await readOptional(context, logPath);
  if (!log) return null;
  const matches = [
    ...log.matchAll(
      /(?:https?:\/\/)?(?:localhost|127\.0\.0\.1|0\.0\.0\.0)[:/](\d{2,5})\b/g,
    ),
  ];
  const ports = matches
    .map((match) => Number.parseInt(match[1], 10))
    .filter((port) => port > 0 && port < 65536);
  return ports.length > 0 ? ports[ports.length - 1] : null;
}

async function resolveLivePort(
  context: CodeRuntimeContext,
  expected: number,
  logPath: string,
): Promise<number | null> {
  if (await portResponds(context, expected)) return expected;
  const fromLog = await portFromLog(context, logPath);
  if (fromLog && fromLog !== expected && (await portResponds(context, fromLog))) {
    return fromLog;
  }
  return null;
}

async function stopPort(context: CodeRuntimeContext, port: number | null): Promise<void> {
  await context.run(
    [
      `if [ -f ${shellQuote(`.rocko/services/dev.pid`)} ]; then`,
      `  kill "$(cat ${shellQuote(`.rocko/services/dev.pid`)})" 2>/dev/null || true`,
      "fi",
      ...(port ? [`fuser -k ${port}/tcp 2>/dev/null || true`] : []),
    ].join("\n"),
    { cwd: context.directory, timeoutMs: 20_000 },
  );
}

export async function readRepoLog(
  workspace: CodeWorkspace,
  userId: string,
  lines = 200,
  options: { wake?: boolean; logPath?: string | null } = {},
): Promise<string> {
  let logPath = options.logPath ?? null;
  if (!logPath) {
    try {
      logPath = await getCodeRunLogPath(workspace.id);
    } catch {
      // Older databases without the runs table still have the legacy file.
      logPath = ".rocko/logs/dev.log";
    }
  }
  // A cleared workspace has run records but no log path: show nothing rather
  // than resurrecting the old `dev.log` contents.
  if (!logPath) return "";
  // Reading the console should not spin up a sandbox: use the cached runtime
  // unless the caller explicitly needs to wake the workspace.
  const context = options.wake
    ? await ensureShellRuntime(workspace, userId)
    : (codeRuntime().peek?.(workspace.id) ?? null);
  if (!context) return "";
  const result = await context.run(
    `tail -n ${Math.max(1, Math.min(lines, 2000))} ${shellQuote(
      logPath,
    )} 2>/dev/null || true`,
    { cwd: context.directory, timeoutMs: 15_000 },
  );
  return result.stdout;
}

export async function stopRepoRun(
  workspace: CodeWorkspace,
  userId: string,
): Promise<void> {
  // The sandbox may already be gone (Daytona stop/sleep deletes it), in which
  // case waking it just to kill the dev server would be slow and pointless.
  // Always record the stopped state so the UI flips back to Start/Run.
  if (workspace.status !== "sleeping") {
    // Only reach into the sandbox if this process already has a live session.
    // Waking a stopped Daytona sandbox just to stop it would block the button.
    const context = codeRuntime().peek?.(workspace.id) ?? null;
    if (context) {
      try {
        await stopCloudflarePreviewTunnel({
          port: workspace.previewPort,
          run: (command, options) => context.run(command, options),
        });
        await stopPort(context, workspace.previewPort);
      } catch (error) {
        console.error(
          "[rocko-code] stop-run could not reach the sandbox:",
          error instanceof Error ? error.message : error,
        );
      }
    }
  }
  await finishActiveCodeRuns(workspace.id, "stopped").catch(() => undefined);
  await updateCodeWorkspace(workspace.id, {
    runStatus: "stopped",
    statusDetail: null,
    previewUrl: null,
    previewPort: null,
  });
}

/**
 * Remove completed run log files from the sandbox. Never wakes a sleeping
 * sandbox: the files disappear with it anyway. The active run's log path is
 * never in `removedLogPaths`, so the current run keeps streaming.
 */
export async function clearRepoRunLogs(
  workspace: CodeWorkspace,
  removedLogPaths: string[],
): Promise<void> {
  if (removedLogPaths.length === 0) return;
  const context = codeRuntime().peek?.(workspace.id) ?? null;
  if (!context) return;
  const commands = removedLogPaths.map(
    (logPath) => `rm -f ${shellQuote(logPath)} 2>/dev/null || true`,
  );
  await context
    .run(commands.join("\n"), { cwd: context.directory, timeoutMs: 10_000 })
    .catch(() => undefined);
}

export async function startRepoRun(
  workspace: CodeWorkspace,
  userId: string,
): Promise<{ previewUrl: string | null; previewPort: number; command: string; log: string }> {
  // Running the app only needs the sandbox and repository, never the agent.
  const context = await ensureShellRuntime(workspace, userId);
  // Every start is a new run with its own log file. `dev.log` points at the
  // current run so existing port/log readers keep working unchanged.
  const { run, logPath } = await createCodeRun(workspace.id);
  try {
    await updateCodeWorkspace(workspace.id, {
      runStatus: "starting",
      statusDetail: "Installing dependencies",
      lastError: null,
    });

    const plan = await buildPlan(context);
    await stopPort(context, plan.port);

    if (plan.install) {
      const hasModules = await fileExists(context, "node_modules");
      if (!hasModules) {
        const installed = await context.run(plan.install, {
          cwd: context.directory,
          timeoutMs: 8 * 60_000,
          env: { CI: "1" },
        });
        if (installed.exitCode !== 0) {
          const log = `${installed.stdout}\n${installed.stderr}`.trim();
          await updateCodeWorkspace(workspace.id, {
            runStatus: "error",
            statusDetail: null,
            lastError:
              log.slice(-1500) ||
              "Dependencies did not install. Check the package manager output.",
          });
          throw new Error(log.slice(-1500) || "Dependencies did not install.");
        }
      }
    }

    await updateCodeWorkspace(workspace.id, {
      runStatus: "starting",
      statusDetail: "Starting the dev server",
    });
    const launch = [
      `mkdir -p ${shellQuote(".rocko/logs")} ${shellQuote(".rocko/services")}`,
      `setsid nohup sh -lc ${shellQuote(plan.start)} > ${shellQuote(
        logPath,
      )} 2>&1 < /dev/null &`,
      `echo $! > ${shellQuote(".rocko/services/dev.pid")}`,
    ].join("\n");
    const started = await context.run(launch, {
      cwd: context.directory,
      timeoutMs: 20_000,
      env: {
        PORT: String(plan.port),
        HOST: "0.0.0.0",
        BROWSER: "none",
        NODE_ENV: "development",
      },
    }).catch(() => null);
    if (started && started.exitCode !== 0) {
      const detail = (started.stderr || started.stdout).trim();
      await updateCodeWorkspace(workspace.id, {
        runStatus: "error",
        statusDetail: null,
        lastError: detail.slice(-1500) || "Could not start the dev server.",
      });
      throw new Error(detail.slice(-1500) || "Could not start the dev server.");
    }

    const deadline = Date.now() + 120_000;
    while (Date.now() < deadline) {
      const livePort = await resolveLivePort(context, plan.port, logPath);
      if (livePort) {
        const previewUrl = (await context.publicUrl?.(livePort)) ?? null;
        await markCodeRunRunning(run.id).catch(() => undefined);
        await updateCodeWorkspace(workspace.id, {
          runStatus: "running",
          statusDetail: null,
          lastError: null,
          previewUrl,
          previewPort: livePort,
          runCommand: plan.start,
        });
        return {
          previewUrl,
          previewPort: livePort,
          command: plan.start,
          log: "",
        };
      }
      await new Promise((resolve) => setTimeout(resolve, 1_500));
    }

    const log = await readRepoLog(workspace, userId, 80, { logPath }).catch(
      () => "",
    );
    await updateCodeWorkspace(workspace.id, {
      runStatus: "error",
      statusDetail: null,
      lastError: log.slice(-1500) || "The dev server did not start in time.",
    });
    throw new Error(log.trim() || "The dev server did not start in time.");
  } catch (error) {
    if (error instanceof RepoNotRunnableError) {
      // Not an error state: the workspace stays usable in the editor/shell and
      // the Preview pane explains why there is nothing to run.
      await finishCodeRun(run.id, "stopped").catch(() => undefined);
      await updateCodeWorkspace(workspace.id, {
        runStatus: "stopped",
        statusDetail: error.message,
        lastError: null,
        previewUrl: null,
        previewPort: null,
      });
      return { previewUrl: null, previewPort: 0, command: "", log: "" };
    }
    await finishCodeRun(run.id, "error").catch(() => undefined);
    throw error;
  }
}
