import type { Resources, Sandbox } from "@daytona/sdk/v2";
import { DEFAULT_V2_API_URL } from "@daytona/sdk/v2";
import {
  daytonaApiKey,
  daytonaIdleSeconds,
  daytonaName,
  daytonaOwnerLabel,
  daytonaRegion,
  daytonaResources,
  daytonaV2,
  isDaytonaConfigured,
} from "../daytona/client";
import type {
  SandboxCommandResult,
  SandboxFileEntry,
  SandboxRunOptions,
  SandboxSummary,
  SandboxTerminal,
  SandboxTerminalOptions,
} from "./types";

const WORKSPACE = "/workspace";
const DEFAULT_TIMEOUT_MS = 15 * 60_000;
const MAX_TIMEOUT_MS = 15 * 60_000;
const TUNNEL_CACHE_MS = 6 * 24 * 60 * 60_000;
const NODE_VERSION = env("ROCKO_DAYTONA_NODE_VERSION") || "24.10.0";
const PNPM_VERSION = "10.18.0";

interface Session {
  sandbox: Sandbox;
  startedAt: number;
  bootstrapped: boolean;
}

const sessions = new Map<string, Session>();
const starting = new Map<string, Promise<Session>>();
const tunnels = new Map<string, { url: string; at: number }>();

function env(name: string): string {
  return (process.env[name] ?? "").trim();
}

function shellQuote(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`;
}

let authProbe: { at: number; error: string | null } | null = null;
const AUTH_PROBE_TTL_MS = 60_000;

const SANDBOX_AUTH_ERROR =
  "Rocko Code's Sandbox rejected its credentials. Set a valid DAYTONA_API_KEY, then retry.";

/**
 * Lightweight, cached check that the configured Daytona key is accepted by the
 * API. Returns a friendly message when the key is invalid so the UI can warn
 * before a user imports a repository that cannot be provisioned.
 */
export async function probeDaytonaAuth(force = false): Promise<string | null> {
  if (!isDaytonaConfigured()) {
    return "Rocko Code's sandbox is not configured. Set DAYTONA_API_KEY to import and run repositories.";
  }
  if (!force && authProbe && Date.now() - authProbe.at < AUTH_PROBE_TTL_MS) {
    return authProbe.error;
  }
  const base = (
    env("DAYTONA_V2_API_URL") ||
    env("DAYTONA_API_URL") ||
    DEFAULT_V2_API_URL
  ).replace(/\/+$/, "");
  let error: string | null = null;
  try {
    const response = await fetch(`${base}/sandboxes?limit=1`, {
      headers: { Authorization: `Bearer ${daytonaApiKey()}` },
      signal: AbortSignal.timeout(5_000),
    });
    if (response.status === 401 || response.status === 403) {
      error = SANDBOX_AUTH_ERROR;
    }
  } catch {
    // Network hiccups should not block importing; provisioning reports failures.
    error = null;
  }
  authProbe = { at: Date.now(), error };
  return error;
}


function downloadOrigin(): string {
  const explicit =
    env("PUBLIC_URL") || env("ROCKO_PUBLIC_URL") || env("ROCKO_CODE_API_ORIGIN");
  if (explicit) return explicit.replace(/\/+$/, "");
  return `http://localhost:${env("PORT") || "5000"}`;
}

function offlineSummary(): SandboxSummary {
  return {
    configured: isDaytonaConfigured(),
    provider: "daytona",
    sandboxId: null,
    template: null,
    state: null,
    startedAt: null,
    endAt: null,
    cpuCount: null,
    memoryMB: null,
  };
}

function summaryOf(session: Session): SandboxSummary {
  const sandbox = session.sandbox;
  const state =
    sandbox.state === "started" ||
    sandbox.state === "starting" ||
    sandbox.state === "creating"
      ? "running"
      : sandbox.state === "paused" || sandbox.state === "stopped"
        ? "paused"
        : null;
  return {
    configured: true,
    provider: "daytona",
    sandboxId: sandbox.id,
    template: "daytona-linux",
    state,
    startedAt: new Date(session.startedAt).toISOString(),
    endAt: null,
    cpuCount: sandbox.cpu ?? null,
    memoryMB: sandbox.memory ? Math.round(sandbox.memory * 1024) : null,
  };
}

function isGone(sandbox: Sandbox): boolean {
  return sandbox.state === "destroyed" || sandbox.state === "destroying";
}

function isUsable(sandbox: Sandbox): boolean {
  return sandbox.state !== "destroyed" && sandbox.state !== "destroying";
}

function sessionFor(owner: string, sandboxId?: string | null): Session | null {
  const current = sessions.get(owner);
  if (!current) return null;
  if (sandboxId && current.sandbox.id !== sandboxId) return null;
  if (isGone(current.sandbox)) {
    sessions.delete(owner);
    return null;
  }
  return current;
}

async function findExisting(owner: string): Promise<Sandbox | null> {
  const v2 = daytonaV2();
  const region = daytonaRegion();
  const name = daytonaName("rocko-sbx", owner);
  const label = daytonaOwnerLabel(owner);
  try {
    const matches = await v2.findByName(name, region ? { region } : {});
    const found = matches.find(isUsable);
    if (found) return found;
  } catch {
    // Search may be unavailable on this deployment; fall through.
  }
  try {
    const result = await v2.search({
      ...(region ? { region } : {}),
      labels: { rocko_owner: label },
      limit: 10,
    });
    const found = result.items.find(isUsable);
    if (found) return found;
  } catch {
    // Fall through to create.
  }
  return null;
}

function isRegionUnavailable(error: unknown): boolean {
  const code = (error as { code?: unknown } | null)?.code;
  if (typeof code === "string" && code.toUpperCase() === "REGION_UNAVAILABLE") {
    return true;
  }
  const message = error instanceof Error ? error.message : String(error);
  return /region\b.*(unavailable|not available|not enabled)/i.test(message);
}

async function createSandbox(owner: string): Promise<Sandbox> {
  const configuredRegion = daytonaRegion();
  const create = (region: string) =>
    daytonaV2().create({
      ...(region ? { region } : {}),
      name: daytonaName("rocko-sbx", owner),
      labels: {
        rocko: "sandbox",
        rocko_owner: daytonaOwnerLabel(owner),
      },
      resources: daytonaResources(),
      persistent: true,
      lifecyclePolicy: {
        idleExpirySeconds: daytonaIdleSeconds(),
        onIdleTimeout: "pause",
      },
      waitSeconds: 120,
    });

  try {
    return await create(configuredRegion);
  } catch (error) {
    // `eu`-style names are geo groups, not create-capable region IDs. When a
    // configured region is rejected, fall back to the organization default
    // (which is what happens when the region header is omitted).
    if (configuredRegion && isRegionUnavailable(error)) {
      console.warn(
        `[daytona] region "${configuredRegion}" is unavailable for creates; retrying with the organization default region.`,
      );
      try {
        return await create("");
      } catch (retryError) {
        console.error("[daytona] default-region create failed:", retryError);
        throw new Error(
          `Daytona could not create a sandbox. Region "${configuredRegion}" was unavailable and the organization default region also failed. Set DAYTONA_TARGET to a region ID from \`daytona region list\`, or leave it unset to use the default.`,
        );
      }
    }
    if (isRegionUnavailable(error)) {
      throw new Error(
        "Daytona has no region enabled for creates on this organization. Set DAYTONA_TARGET to a region ID from `daytona region list`, or leave it unset to use the default.",
      );
    }
    throw error;
  }
}

async function ensureStarted(sandbox: Sandbox): Promise<void> {
  if (sandbox.state === "started") return;
  if (sandbox.state === "error") {
    throw new Error(sandbox.error || "The Daytona sandbox failed to start.");
  }
  const v2 = daytonaV2();
  if (sandbox.state === "paused") {
    await v2.resume(sandbox, { timeoutSeconds: 120 });
    return;
  }
  if (
    sandbox.state === "stopped" ||
    sandbox.state === "creating" ||
    sandbox.state === "starting" ||
    sandbox.state === "unknown"
  ) {
    await v2.start(sandbox, { timeoutSeconds: 120 });
  }
}

async function bootstrap(session: Session): Promise<void> {
  if (session.bootstrapped || env("ROCKO_DAYTONA_BOOTSTRAP") === "0") {
    session.bootstrapped = true;
    return;
  }
  const marker = `${WORKSPACE}/.rocko/daytona-ready-${NODE_VERSION}-v2`;
  const probe = await session.sandbox.process.run(
    `test -f ${shellQuote(marker)} && echo ready || true`,
    { timeoutSeconds: 30 },
  );
  if (probe.stdout.trim() === "ready") {
    session.bootstrapped = true;
    return;
  }

  const step = async (command: string, timeoutSeconds = 300) => {
    const result = await session.sandbox.process.run(command, {
      timeoutSeconds,
      executionTimeoutSeconds: timeoutSeconds,
    });
    if (result.exitCode !== 0) {
      throw new Error(
        result.stderr.trim() ||
          result.stdout.trim() ||
          `Daytona setup failed: ${command.slice(0, 120)}`,
      );
    }
    return result;
  };

  await step(`mkdir -p ${WORKSPACE}/home ${WORKSPACE}/.rocko`);

  const tools = await session.sandbox.process.run(
    "command -v node && command -v npm && command -v rg && command -v jq || true",
    { timeoutSeconds: 30 },
  );
  if (!tools.stdout.includes("node") || !tools.stdout.includes("npm")) {
    const install = await session.sandbox.process.run(
      [
        `curl -fsSL --retry 3 --retry-delay 2 -o /tmp/node.tar.gz https://nodejs.org/dist/v${NODE_VERSION}/node-v${NODE_VERSION}-linux-x64.tar.gz`,
        "tar -xzf /tmp/node.tar.gz -C /usr/local --strip-components=1",
        "rm -f /tmp/node.tar.gz",
        `npm install -g pnpm@${PNPM_VERSION}`,
      ].join(" && "),
      { timeoutSeconds: 600, executionTimeoutSeconds: 600 },
    );
    if (install.exitCode !== 0) {
      const apt = await session.sandbox.process.run(
        [
          "apt-get update -qq",
          "DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends nodejs npm",
          `npm install -g pnpm@${PNPM_VERSION}`,
        ].join(" && "),
        { timeoutSeconds: 600, executionTimeoutSeconds: 600 },
      );
      if (apt.exitCode !== 0) {
        throw new Error(
          apt.stderr.trim() ||
            install.stderr.trim() ||
            "Node.js could not be installed in the Daytona sandbox.",
        );
      }
    }
  }

  if (!tools.stdout.includes("rg") || !tools.stdout.includes("jq")) {
    await session.sandbox.process
      .run(
        [
          "apt-get update -qq",
          "DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends ripgrep jq procps",
        ].join(" && "),
        { timeoutSeconds: 300, executionTimeoutSeconds: 300 },
      )
      .catch(() => undefined);
  }

  const postgres = await session.sandbox.process.run(
    "command -v initdb && command -v pg_ctl && command -v psql && id rocko >/dev/null 2>&1 && echo ready || true",
    { timeoutSeconds: 30 },
  );
  if (!postgres.stdout.includes("ready")) {
    const install = await session.sandbox.process.run(
      [
        "printf '#!/bin/sh\\nexit 101\\n' > /usr/sbin/policy-rc.d",
        "apt-get update -qq",
        "DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends postgresql postgresql-client",
        "rm -f /usr/sbin/policy-rc.d",
        "PG_BIN=$(dirname $(find /usr/lib/postgresql -name initdb | head -1))",
        'for bin in initdb pg_ctl psql createdb pg_isready; do ln -sf "$PG_BIN/$bin" "/usr/local/bin/$bin"; done',
        "id rocko >/dev/null 2>&1 || useradd -m -s /bin/bash rocko",
      ].join(" && "),
      { timeoutSeconds: 600, executionTimeoutSeconds: 600 },
    );
    if (install.exitCode !== 0) {
      throw new Error(
        install.stderr.trim() ||
          install.stdout.trim() ||
          "Postgres could not be installed in the Daytona sandbox.",
      );
    }
  }

  await session.sandbox.fs.writeText(marker, new Date().toISOString());
  session.bootstrapped = true;
}

async function ensureSession(
  owner: string,
  sandboxId?: string | null,
  options: { bootstrap?: boolean } = {},
): Promise<Session> {
  const existing = sessionFor(owner, sandboxId);
  if (existing) {
    if (!existing.bootstrapped) {
      if (options.bootstrap === false) {
        existing.bootstrapped = true;
      } else {
        await ensureStarted(existing.sandbox);
        await bootstrap(existing);
      }
    }
    return existing;
  }

  const pending = starting.get(owner);
  if (pending) return pending;

  const promise = (async () => {
    const sandbox = sandboxId
      ? await daytonaV2().get(sandboxId)
      : (await findExisting(owner)) ?? (await createSandbox(owner));
    await ensureStarted(sandbox);
    const session: Session = {
      sandbox,
      startedAt: Date.now(),
      bootstrapped: false,
    };
    if (options.bootstrap === false) session.bootstrapped = true;
    else await bootstrap(session);
    sessions.set(owner, session);
    return session;
  })().finally(() => {
    starting.delete(owner);
  });
  starting.set(owner, promise);
  return promise;
}

async function readySession(
  owner: string,
  sandboxId?: string | null,
): Promise<Session> {
  const session = await ensureSession(owner, sandboxId);
  await ensureStarted(session.sandbox);
  return session;
}

function timeoutSeconds(value?: number): number {
  const ms = Math.min(
    Math.max(value ?? DEFAULT_TIMEOUT_MS, 1_000),
    MAX_TIMEOUT_MS,
  );
  return Math.max(1, Math.ceil(ms / 1000));
}

export interface DaytonaMacosSandboxOptions {
  image: string;
  region?: string;
  reservation?: string;
  resources?: { cpu?: number; memory?: number; disk?: number };
  namePrefix?: string;
  /** Skip the lookup and create a new VM, so nothing from a prior session remains. */
  fresh?: boolean;
}

/**
 * Find or create the persistent macOS VM that hosts the Rocko browser.
 *
 * `reservation` is empty by default: the create only uses a Mac the
 * organization already reserved, so a page visit never quietly buys a Mac.
 * Set `ROCKO_BROWSER_MACOS_RESERVATION=new` (or an id) to opt in.
 */
export async function daytonaMacosSandbox(
  owner: string,
  options: DaytonaMacosSandboxOptions,
): Promise<Sandbox> {
  const v2 = daytonaV2();
  const region = (options.region ?? "").trim();
  const base = daytonaName(options.namePrefix || "rocko-browser-mac", owner);
  const name = options.fresh
    ? `${base}-${Date.now().toString(36)}`.slice(0, 120)
    : base;
  if (!options.fresh) {
    try {
      const matches = await v2.findByName(name, region ? { region } : {});
      const found = matches.find(
        (sandbox) => isUsable(sandbox) && sandbox.sandboxClass === "macos",
      );
      if (found) return found;
    } catch {
      // Name lookup can be unavailable; the create below is idempotent by name.
    }
  }
  return v2.createMacos(options.image, {
    name,
    ...(region ? { region } : {}),
    ...(options.reservation ? { reservation: options.reservation } : {}),
    ...(options.resources ? { resources: options.resources } : {}),
    labels: {
      rocko: "browser",
      rocko_os: "macos",
      rocko_owner: daytonaOwnerLabel(owner),
    },
    persistent: true,
    lifecyclePolicy: {
      idleExpirySeconds: daytonaIdleSeconds(),
      // macOS supports `stop` (with persistence), not `pause`, at create.
      onIdleTimeout: "stop",
    },
    waitSeconds: 240,
  });
}

export interface DaytonaLinuxSandboxOptions {
  region?: string;
  resources?: Resources;
  namePrefix?: string;
  /** Skip the lookup and create a new VM, so nothing from a prior session remains. */
  fresh?: boolean;
}

/**
 * Find or create the persistent Linux VM that hosts the Rocko browser.
 *
 * Linux creates are cheaper and available in more regions than macOS ones, so
 * this is the default browser host. A rejected region falls back to the
 * organization default instead of failing the start.
 */
export async function daytonaLinuxSandbox(
  owner: string,
  options: DaytonaLinuxSandboxOptions = {},
): Promise<Sandbox> {
  const v2 = daytonaV2();
  const region = (options.region ?? "").trim();
  const base = daytonaName(options.namePrefix || "rocko-browser-linux", owner);
  const name = options.fresh
    ? `${base}-${Date.now().toString(36)}`.slice(0, 120)
    : base;
  if (!options.fresh) {
    try {
      const matches = await v2.findByName(name, region ? { region } : {});
      const found = matches.find(
        (sandbox) => isUsable(sandbox) && sandbox.sandboxClass === "linux",
      );
      if (found) return found;
    } catch {
      // Name lookup can be unavailable; the create below is idempotent by name.
    }
  }
  const create = (target: string) =>
    v2.create({
      name,
      ...(target ? { region: target } : {}),
      ...(options.resources ? { resources: options.resources } : {}),
      labels: {
        rocko: "browser",
        rocko_os: "linux",
        rocko_owner: daytonaOwnerLabel(owner),
      },
      persistent: true,
      lifecyclePolicy: {
        idleExpirySeconds: daytonaIdleSeconds(),
        onIdleTimeout: "pause",
      },
      waitSeconds: 180,
    });
  try {
    return await create(region);
  } catch (error) {
    if (region && isRegionUnavailable(error)) {
      console.warn(
        `[daytona] region "${region}" is unavailable for browser creates; retrying with the organization default region.`,
      );
      return create("");
    }
    throw error;
  }
}

export async function resolveDaytonaSandbox(
  owner: string,
  sandboxId?: string | null,
): Promise<{ id: string; startedAt: number }> {
  const session = await ensureSession(owner, sandboxId);
  return { id: session.sandbox.id, startedAt: session.startedAt };
}

export async function daytonaSandboxStatus(
  owner: string,
  sandboxId?: string | null,
): Promise<SandboxSummary> {
  if (!isDaytonaConfigured()) return offlineSummary();
  let session = sessionFor(owner, sandboxId);
  if (!session) {
    try {
      const sandbox = sandboxId
        ? await daytonaV2().get(sandboxId)
        : await findExisting(owner);
      if (!sandbox || isGone(sandbox)) return offlineSummary();
      session = {
        sandbox,
        startedAt: Date.now(),
        bootstrapped: false,
      };
      sessions.set(owner, session);
    } catch {
      return offlineSummary();
    }
  }
  try {
    await session.sandbox.refreshData();
    return summaryOf(session);
  } catch {
    return offlineSummary();
  }
}

export async function startDaytonaSandbox(
  owner: string,
  sandboxId?: string | null,
): Promise<SandboxSummary> {
  const session = await ensureSession(owner, sandboxId);
  return summaryOf(session);
}

/**
 * Pause a sandbox without deleting it. Paused sandboxes keep their disk
 * (repo, node_modules, opencode state) but stop consuming compute, and resume
 * in seconds on the next wake. This is the "sleep" the UI means.
 */
export async function pauseDaytonaSandbox(
  owner: string,
  sandboxId?: string | null,
): Promise<void> {
  const session = sessionFor(owner, sandboxId);
  sessions.delete(owner);
  starting.delete(owner);
  let sandbox = session?.sandbox ?? null;
  if (!sandbox) {
    try {
      sandbox = sandboxId
        ? await daytonaV2().get(sandboxId)
        : await findExisting(owner);
    } catch {
      sandbox = null;
    }
  }
  if (!sandbox) return;
  for (const key of tunnels.keys()) {
    if (key.startsWith(`${sandbox.id}:`)) tunnels.delete(key);
  }
  await daytonaV2()
    .pause(sandbox, { timeoutSeconds: 120 })
    .catch(() => undefined);
}

export async function stopDaytonaSandbox(
  owner: string,
  sandboxId?: string | null,
): Promise<void> {
  const session = sessionFor(owner, sandboxId);
  sessions.delete(owner);
  starting.delete(owner);
  let sandbox = session?.sandbox ?? null;
  if (!sandbox) {
    try {
      sandbox = sandboxId
        ? await daytonaV2().get(sandboxId)
        : await findExisting(owner);
    } catch {
      sandbox = null;
    }
  }
  if (!sandbox) return;
  for (const key of tunnels.keys()) {
    if (key.startsWith(`${sandbox.id}:`)) tunnels.delete(key);
  }
  await daytonaV2()
    .delete(sandbox, { timeoutSeconds: 120 })
    .catch(() => undefined);
}

export async function runDaytonaCommand(
  owner: string,
  input: SandboxRunOptions,
): Promise<SandboxCommandResult> {
  const startedAt = Date.now();
  if (input.signal?.aborted) throw new Error("The command was cancelled.");
  const command = input.command.trim();
  if (!command) throw new Error("A command is required.");
  const session = await readySession(owner, input.sandboxId);
  const seconds = timeoutSeconds(input.timeoutMs);
  const result = await session.sandbox.process.run(command, {
    cwd: input.cwd || WORKSPACE,
    env: input.env,
    timeoutSeconds: seconds,
    executionTimeoutSeconds: seconds,
  });
  if (result.stdout) input.onStdout?.(result.stdout);
  if (result.stderr) input.onStderr?.(result.stderr);
  return {
    sandboxId: session.sandbox.id,
    exitCode: result.exitCode ?? 1,
    stdout: result.stdout,
    stderr: result.stderr,
    durationMs: Date.now() - startedAt,
  };
}

/**
 * Open a real PTY inside the Daytona sandbox and stream it. The terminal is a
 * full interactive shell: it renders ANSI, keeps a cursor, and survives
 * commands that expect a TTY.
 */
export async function openDaytonaTerminal(
  owner: string,
  options: SandboxTerminalOptions = {},
  sandboxId?: string | null,
): Promise<SandboxTerminal> {
  const session = await readySession(owner, sandboxId);
  const sandbox = session.sandbox as unknown as {
    pty?: {
      attach?: (
        command?: string,
        options?: Record<string, unknown>,
      ) => Promise<{
        handle: {
          resize(cols: number, rows: number): Promise<void>;
          kill(options?: { signal?: string }): Promise<void>;
          wait(options?: { timeoutSeconds?: number }): Promise<unknown>;
        };
        connection: {
          readable: AsyncIterable<Uint8Array>;
          write(data: string | Uint8Array): void;
          close(): void;
        };
      }>;
    };
  };
  const pty = sandbox.pty;
  if (!pty?.attach) {
    throw new Error("This sandbox does not support interactive terminals.");
  }
  const cols = clampDimension(options.cols);
  const rows = clampDimension(options.rows);
  const attached = await pty.attach(undefined, {
    cwd: options.cwd || WORKSPACE,
    terminal: { cols, rows },
    env: options.env,
    shell: options.shell,
    stdin: "open",
  });
  const decoder = new TextDecoder();
  let closed = false;
  const dataHandlers: ((chunk: string) => void)[] = [];
  const exitHandlers: ((code: number) => void)[] = [];

  const pump = (async () => {
    try {
      for await (const chunk of attached.connection.readable) {
        const text = decoder.decode(chunk, { stream: true });
        if (!text) continue;
        for (const handler of dataHandlers) handler(text);
      }
    } catch {
      // The stream ends when the sandbox closes the terminal.
    } finally {
      closed = true;
      let code = 0;
      try {
        const result = (await attached.handle.wait({ timeoutSeconds: 2 })) as {
          exitCode?: number;
        };
        code = typeof result?.exitCode === "number" ? result.exitCode : 0;
      } catch {
        code = 0;
      }
      for (const handler of exitHandlers) handler(code);
    }
  })();
  void pump;

  return {
    write(data: string) {
      if (closed) return;
      try {
        attached.connection.write(data);
      } catch {
        // The terminal went away between the check and the write.
      }
    },
    async resize(nextCols: number, nextRows: number) {
      try {
        await attached.handle.resize(
          clampDimension(nextCols),
          clampDimension(nextRows),
        );
      } catch {
        // Resizing a finished terminal is a no-op.
      }
    },
    close() {
      if (closed) return;
      closed = true;
      try {
        attached.connection.close();
      } catch {
        // Ignore double closes.
      }
      void attached.handle.kill({ signal: "TERM" }).catch(() => undefined);
    },
    onData(callback) {
      dataHandlers.push(callback);
    },
    onExit(callback) {
      exitHandlers.push(callback);
    },
  };
}

function clampDimension(value: number | undefined): number {
  const parsed = Math.floor(value ?? 80);
  if (!Number.isFinite(parsed)) return 80;
  return Math.min(Math.max(parsed, 20), 400);
}

export async function writeDaytonaFile(
  owner: string,
  path: string,
  data: string | Uint8Array,
  sandboxId?: string | null,
): Promise<{ sandboxId: string; path: string }> {
  const session = await readySession(owner, sandboxId);
  const target = path.startsWith("/") ? path : `${WORKSPACE}/${path}`;
  const parent = target.includes("/")
    ? target.slice(0, target.lastIndexOf("/")) || WORKSPACE
    : WORKSPACE;
  await session.sandbox.process.run(`mkdir -p ${shellQuote(parent)}`, {
    timeoutSeconds: 30,
  });
  if (typeof data === "string") {
    await session.sandbox.fs.writeText(target, data);
  } else {
    await session.sandbox.fs.writeBytes(target, data);
  }
  return { sandboxId: session.sandbox.id, path: target };
}

export async function readDaytonaBytes(
  owner: string,
  path: string,
  sandboxId?: string | null,
): Promise<{ sandboxId: string; path: string; bytes: Uint8Array }> {
  const session = await readySession(owner, sandboxId);
  const target = path.startsWith("/") ? path : `${WORKSPACE}/${path}`;
  const bytes = await session.sandbox.fs.readBytes(target, {
    maxResponseBytes: 0,
  });
  return { sandboxId: session.sandbox.id, path: target, bytes };
}

export async function readDaytonaFile(
  owner: string,
  path: string,
  sandboxId?: string | null,
): Promise<{ sandboxId: string; path: string; content: string }> {
  const session = await readySession(owner, sandboxId);
  const target = path.startsWith("/") ? path : `${WORKSPACE}/${path}`;
  const content = await session.sandbox.fs.readText(target, {
    maxResponseBytes: 0,
  });
  return { sandboxId: session.sandbox.id, path: target, content };
}

export async function listDaytonaFiles(
  owner: string,
  path = WORKSPACE,
  sandboxId?: string | null,
): Promise<{ sandboxId: string; path: string; entries: SandboxFileEntry[] }> {
  const session = await readySession(owner, sandboxId);
  const result = await session.sandbox.fs.list(path);
  const entries: SandboxFileEntry[] = result.items.map((item) => ({
    name: item.name,
    path: item.path,
    type: item.isDir ? "dir" : "file",
    size: item.size,
  }));
  return { sandboxId: session.sandbox.id, path, entries };
}

export async function downloadDaytonaFile(
  owner: string,
  path: string,
  sandboxId?: string | null,
): Promise<{ sandboxId: string; path: string; url: string }> {
  const session = await ensureSession(owner, sandboxId);
  const query = new URLSearchParams({ path, sandbox: session.sandbox.id });
  return {
    sandboxId: session.sandbox.id,
    path,
    url: `${downloadOrigin()}/api/rocko/files/download?${query.toString()}`,
  };
}

export async function exposeDaytonaPort(
  owner: string,
  port: number,
  sandboxId?: string | null,
  options: { fresh?: boolean } = {},
): Promise<{
  sandboxId: string;
  port: number;
  url: string;
  name: string | null;
}> {
  const session = await readySession(owner, sandboxId);
  const key = `${session.sandbox.id}:${port}`;
  const cached = tunnels.get(key);
  if (!options.fresh && cached && Date.now() - cached.at < TUNNEL_CACHE_MS) {
    return {
      sandboxId: session.sandbox.id,
      port,
      url: cached.url,
      name: null,
    };
  }
  const link = await session.sandbox.ports.signedPreviewLink(port, {
    expiresInSeconds: 7 * 24 * 60 * 60,
  });
  tunnels.set(key, { url: link.url, at: Date.now() });
  return { sandboxId: session.sandbox.id, port, url: link.url, name: null };
}

export function daytonaVncUrl(sandbox: Sandbox): string {
  const proxy = (sandbox as unknown as { toolboxProxyUrl?: string })
    .toolboxProxyUrl;
  if (!proxy) throw new Error("The Daytona sandbox has no toolbox proxy URL.");
  const host = new URL(proxy).host;
  return `wss://${host}/vnc/${encodeURIComponent(sandbox.id)}`;
}

export async function daytonaComputerSandbox(
  owner: string,
): Promise<Sandbox> {
  const session = await ensureSession(owner, null, { bootstrap: false });
  return session.sandbox;
}

export function daytonaWorkspaceRoot(): string {
  return WORKSPACE;
}

