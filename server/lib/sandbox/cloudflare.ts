import { createHash, randomUUID } from "node:crypto";
import type {
  SandboxCommandResult,
  SandboxFileEntry,
  SandboxRunOptions,
  SandboxSummary,
  SandboxTerminal,
  SandboxTerminalOptions,
} from "./types";

/**
 * Cloudflare Sandbox bridge client.
 *
 * Cloudflare Sandboxes run inside a Worker + container, so the hosted Node API
 * talks to the official bridge HTTP API deployed in the dedicated sandbox
 * Cloudflare account (`cloudflare/sandbox-sdk`).
 *
 * Everything is lazy and keyed by a deterministic sandbox id: a worker restart
 * reconnects to the same Cloudflare container instead of cold-starting a new
 * one, and a first command does not pay for an extra create round-trip.
 */

const BASE32 = "abcdefghijklmnopqrstuvwxyz234567";
const DEFAULT_WORKER = "rocko-sandbox";
const DEFAULT_TIMEOUT_MS = 15 * 60_000;
const MAX_TIMEOUT_MS = 60 * 60_000;
const DEFAULT_IDLE_TIMEOUT_MS = 15 * 60_000;
const MAX_FILE_BYTES = 32 * 1024 * 1024;
const UPLOAD_CHUNK_BYTES = 16 * 1024 * 1024;
const TUNNEL_CACHE_MS = 10 * 60_000;
const SUBDOMAIN_CACHE_MS = 10 * 60_000;

interface Session {
  id: string;
  startedAt: number;
  lastUsedAt: number;
  tunnels: Map<number, { url: string; at: number }>;
}

const sessions = new Map<string, Session>();
const subdomainCache = new Map<string, { value: string; at: number }>();
let resolvingSubdomain: Promise<string> | null = null;

function env(...names: string[]): string {
  for (const name of names) {
    const value = (process.env[name] ?? "").trim();
    if (value) return value;
  }
  return "";
}

function isTokenLike(value: string): boolean {
  return /^cf(at|ut)_/i.test(value) || (!value.includes("://") && value.length >= 20);
}

/**
 * The Cloudflare Sandbox runs in its own Cloudflare account. These keys must
 * never fall back to the Rocko Pages/DNS account (`CLOUDFLARE_ACCOUNT_ID` and
 * `CLOUDFLARE_API_TOKEN`); mixing the two provisions sandboxes in the wrong
 * account or authenticates against the wrong bridge.
 */
function legacySandboxCloudflareToken(): string {
  const api = env("ROCKO_CLOUDFLARE_API");
  return (
    (isTokenLike(api) ? api : "") ||
    env("ROCKO_CLOUDFLARE_ACCOUNT_TOKEN") ||
    env("ROCKO_CLOUDFLARE_KEY")
  );
}

/** Cloudflare account token for the sandbox account (subdomain lookup only). */
export function cloudflareApiToken(): string {
  return (
    env("ROCKO_SANDBOX_CLOUDFLARE_API_TOKEN") || legacySandboxCloudflareToken()
  );
}

/**
 * Bearer token for the sandbox bridge Worker. This is the dedicated
 * `SANDBOX_API_KEY` secret generated when the bridge is deployed in the
 * sandbox account; it is not a Cloudflare account API token.
 */
export function cloudflareBridgeKey(): string {
  return (
    env("SANDBOX_API_KEY") ||
    env("ROCKO_SANDBOX_API_KEY") ||
    env("ROCKO_CLOUDFLARE_BRIDGE_KEY") ||
    legacySandboxCloudflareToken()
  );
}

export function cloudflareAccountId(): string {
  return env("ROCKO_SANDBOX_CLOUDFLARE_ACCOUNT_ID", "ROCKO_CLOUDFLARE_ACCOUNT_ID");
}

export function cloudflareWorkerName(): string {
  return (
    env("ROCKO_SANDBOX_CLOUDFLARE_WORKER", "ROCKO_CLOUDFLARE_WORKER") ||
    DEFAULT_WORKER
  );
}

function configuredBaseUrl(): string {
  const api = env("ROCKO_CLOUDFLARE_API");
  const explicit =
    env("ROCKO_SANDBOX_CLOUDFLARE_API_URL") ||
    env("SANDBOX_API_URL") ||
    env("ROCKO_SANDBOX_API_URL") ||
    env("ROCKO_CLOUDFLARE_API_URL") ||
    (api && !isTokenLike(api) ? api : "");
  if (!explicit) return "";
  return explicit.replace(/\/+$/, "");
}

function workersSubdomainSync(): string {
  return env(
    "ROCKO_SANDBOX_CLOUDFLARE_SUBDOMAIN",
    "ROCKO_SANDBOX_CLOUDFLARE_WORKERS_SUBDOMAIN",
    "ROCKO_CLOUDFLARE_SUBDOMAIN",
    "ROCKO_CLOUDFLARE_WORKERS_SUBDOMAIN",
  );
}

export function isCloudflareSandboxConfigured(): boolean {
  if (!cloudflareBridgeKey()) return false;
  if (configuredBaseUrl() || workersSubdomainSync()) return true;
  return Boolean(cloudflareApiToken() && cloudflareAccountId());
}

async function workersSubdomain(): Promise<string> {
  const fixed = workersSubdomainSync();
  if (fixed) return fixed;
  const accountId = cloudflareAccountId();
  const token = cloudflareApiToken();
  if (!accountId || !token) return "";
  const cached = subdomainCache.get(accountId);
  if (cached && Date.now() - cached.at < SUBDOMAIN_CACHE_MS) return cached.value;
  if (resolvingSubdomain) return resolvingSubdomain;
  resolvingSubdomain = (async () => {
    try {
      const response = await fetch(
        `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(accountId)}/workers/subdomain`,
        {
          headers: { Authorization: `Bearer ${token}` },
          signal: AbortSignal.timeout(5_000),
        },
      );
      if (!response.ok) return "";
      const payload = (await response.json()) as {
        result?: { subdomain?: unknown };
      };
      const value =
        typeof payload.result?.subdomain === "string"
          ? payload.result.subdomain.trim()
          : "";
      if (value) subdomainCache.set(accountId, { value, at: Date.now() });
      return value;
    } catch {
      return "";
    } finally {
      resolvingSubdomain = null;
    }
  })();
  return resolvingSubdomain;
}

export async function cloudflareBaseUrl(): Promise<string> {
  const fixed = configuredBaseUrl();
  if (fixed) return fixed;
  const subdomain = await workersSubdomain();
  if (!subdomain) return "";
  return `https://${cloudflareWorkerName()}.${subdomain}.workers.dev`;
}

function requireBridgeKey(): string {
  const key = cloudflareBridgeKey();
  if (!key) {
    throw new Error(
      "The Cloudflare sandbox is not configured. Set SANDBOX_API_URL and SANDBOX_API_KEY (the sandbox bridge secret), or set ROCKO_SANDBOX_CLOUDFLARE_ACCOUNT_ID and ROCKO_SANDBOX_CLOUDFLARE_API_TOKEN for the sandbox account.",
    );
  }
  return key;
}

export function sandboxTimeoutMs(): number {
  const parsed = Number.parseInt(
    env("ROCKO_SANDBOX_CLOUDFLARE_TIMEOUT_MS", "ROCKO_CLOUDFLARE_TIMEOUT_MS"),
    10,
  );
  return Number.isFinite(parsed) && parsed >= 60_000
    ? Math.min(parsed, MAX_TIMEOUT_MS)
    : DEFAULT_TIMEOUT_MS;
}

export function sandboxIdleTimeoutMs(): number {
  const parsed = Number.parseInt(
    env("ROCKO_SANDBOX_CLOUDFLARE_IDLE_TIMEOUT_MS", "ROCKO_CLOUDFLARE_IDLE_TIMEOUT_MS"),
    10,
  );
  return Number.isFinite(parsed) && parsed >= 30_000
    ? Math.min(parsed, 30 * 60_000)
    : DEFAULT_IDLE_TIMEOUT_MS;
}

function hashId(prefix: string, value: string): string {
  const digest = createHash("sha256").update(value).digest();
  let id = prefix.replace(/[^a-z2-7]/g, "") || "rocko";
  for (let index = 0; index < 20; index += 1) {
    id += BASE32[digest[index]! % 32];
  }
  return id;
}

/** Stable per-owner id so every API process reuses the same container. */
export function cloudflareSandboxId(owner: string): string {
  return hashId("rocko", owner);
}

function sessionFor(owner: string, sandboxId?: string | null): Session {
  const id = sandboxId?.trim() || cloudflareSandboxId(owner);
  const existing = sessions.get(owner);
  if (existing && existing.id === id) {
    existing.lastUsedAt = Date.now();
    return existing;
  }
  const session: Session = {
    id,
    startedAt: existing?.startedAt ?? Date.now(),
    lastUsedAt: Date.now(),
    tunnels: existing?.tunnels ?? new Map(),
  };
  sessions.set(owner, session);
  return session;
}

function offlineSummary(): SandboxSummary {
  return {
    configured: isCloudflareSandboxConfigured(),
    provider: "cloudflare",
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
  return {
    configured: true,
    provider: "cloudflare",
    sandboxId: session.id,
    template: cloudflareWorkerName(),
    state: "running",
    startedAt: new Date(session.startedAt).toISOString(),
    endAt: null,
    cpuCount: null,
    memoryMB: null,
  };
}

interface BridgeErrorPayload {
  error?: unknown;
  code?: unknown;
  message?: unknown;
}

/**
 * The bridge answers with HTML when the Worker itself fails (a crash, a
 * routing error, a login page). That markup must never reach a user-facing
 * message, so it is reduced to a short readable summary.
 */
function summarizeDetail(text: string): string {
  const trimmed = text.trim();
  if (!trimmed) return "";
  if (!/^\s*</.test(trimmed)) return trimmed.slice(0, 240);
  const title = /<title[^>]*>([^<]*)<\/title>/i.exec(trimmed)?.[1]?.trim();
  if (title) return title.slice(0, 160);
  return "The sandbox bridge returned an unexpected response.";
}

async function bridgeError(response: Response, action: string): Promise<Error> {
  const text = await response.text().catch(() => "");
  let detail = summarizeDetail(text);
  try {
    const payload = JSON.parse(text) as BridgeErrorPayload;
    if (typeof payload.error === "string" && payload.error.trim()) detail = payload.error.trim();
    else if (typeof payload.message === "string" && payload.message.trim()) {
      detail = payload.message.trim();
    }
  } catch {
    // Plain-text error body.
  }
  if (response.status === 401 || response.status === 403) {
    return new Error(
      "The Cloudflare sandbox rejected the bridge token. Check SANDBOX_API_KEY; it must match the secret on the sandbox bridge Worker.",
    );
  }
  if (response.status === 503) {
    return new Error(
      detail ||
        "The Cloudflare sandbox is at capacity. Retry in a moment or raise the bridge max_instances.",
    );
  }
  return new Error(
    detail
      ? `Cloudflare sandbox ${action} failed: ${detail.slice(0, 240)}`
      : `Cloudflare sandbox ${action} failed (${response.status}).`,
  );
}

async function bridgeFetch(
  path: string,
  init: RequestInit & { signal?: AbortSignal } = {},
  action = "request",
): Promise<Response> {
  const base = await cloudflareBaseUrl();
  if (!base) {
    throw new Error(
      "The Cloudflare sandbox bridge URL is unknown. Set SANDBOX_API_URL to the sandbox bridge Worker URL, or set ROCKO_SANDBOX_CLOUDFLARE_ACCOUNT_ID and ROCKO_SANDBOX_CLOUDFLARE_API_TOKEN.",
    );
  }
  const headers = new Headers(init.headers);
  headers.set("Authorization", `Bearer ${requireBridgeKey()}`);
  if (init.body !== undefined && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }
  const response = await fetch(`${base}${path}`, {
    ...init,
    headers,
    cache: "no-store",
  });
  if (!response.ok) throw await bridgeError(response, action);
  return response;
}

function sandboxPath(session: Session, suffix: string): string {
  return `/v1/sandbox/${encodeURIComponent(session.id)}${suffix}`;
}

function isMissingSandbox(error: unknown): boolean {
  return (
    error instanceof Error &&
    /not found|not running|does not exist|sandbox.*(?:killed|paused|expired|missing)/i.test(
      error.message,
    )
  );
}

function shellQuote(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`;
}

function envPrefix(values: Record<string, string> | undefined): string {
  if (!values) return "";
  const parts: string[] = [];
  for (const [key, value] of Object.entries(values)) {
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) continue;
    parts.push(`export ${key}=${shellQuote(value)};`);
  }
  return parts.length ? `${parts.join(" ")} ` : "";
}

function encodeFilePath(path: string): string {
  return path
    .split("/")
    .map((segment) => encodeURIComponent(segment))
    .join("/");
}

interface SseChunk {
  event: string;
  data: string;
}

async function readSse(
  response: Response,
  onEvent: (chunk: SseChunk) => void,
): Promise<void> {
  if (!response.body) {
    throw new Error("The Cloudflare sandbox returned an empty command stream.");
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let event = "";
  let data: string[] = [];

  const flush = (): void => {
    if (!event) {
      data = [];
      return;
    }
    const payload = data.join("\n");
    const current = { event, data: payload };
    event = "";
    data = [];
    onEvent(current);
  };

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let newline = buffer.indexOf("\n");
    while (newline >= 0) {
      const line = buffer.slice(0, newline).replace(/\r$/, "");
      buffer = buffer.slice(newline + 1);
      if (line === "") {
        flush();
      } else if (line.startsWith("event:")) {
        event = line.slice(6).trim();
      } else if (line.startsWith("data:")) {
        data.push(line.slice(5).replace(/^ /, ""));
      }
      newline = buffer.indexOf("\n");
    }
  }
  buffer += decoder.decode();
  if (buffer.trim()) {
    if (buffer.startsWith("event:")) event = buffer.slice(6).trim();
    else if (buffer.startsWith("data:")) data.push(buffer.slice(5).replace(/^ /, ""));
  }
  flush();
}

interface ExecOutcome {
  exitCode: number;
  stdout: string;
  stderr: string;
}

async function execOnce(
  session: Session,
  options: {
    command: string;
    cwd?: string;
    env?: Record<string, string>;
    timeoutMs: number;
    signal?: AbortSignal;
    onStdout?: (data: string) => void;
    onStderr?: (data: string) => void;
  },
): Promise<ExecOutcome> {
  const script = `${envPrefix(options.env)}${options.command}`;
  const body: Record<string, unknown> = {
    argv: ["sh", "-lc", script],
    timeout_ms: options.timeoutMs,
  };
  if (options.cwd) body.cwd = options.cwd;

  const response = await bridgeFetch(
    sandboxPath(session, "/exec"),
    {
      method: "POST",
      body: JSON.stringify(body),
      signal: options.signal,
      headers: { Accept: "text/event-stream" },
    },
    "exec",
  );

  let stdout = "";
  let stderr = "";
  let exitCode: number | null = null;
  const failureRef: { current: Error | null } = { current: null };

  await readSse(response, (chunk) => {
    if (chunk.event === "stdout" || chunk.event === "stderr") {
      if (!chunk.data) return;
      let text = "";
      try {
        text = Buffer.from(chunk.data, "base64").toString("utf8");
      } catch {
        return;
      }
      if (chunk.event === "stdout") {
        stdout += text;
        options.onStdout?.(text);
      } else {
        stderr += text;
        options.onStderr?.(text);
      }
      return;
    }
    if (chunk.event === "exit") {
      try {
        const payload = JSON.parse(chunk.data) as { exit_code?: unknown };
        if (typeof payload.exit_code === "number") exitCode = payload.exit_code;
      } catch {
        exitCode = exitCode ?? 0;
      }
      return;
    }
    if (chunk.event === "error") {
      let message = "The sandbox command failed.";
      let code = "";
      try {
        const payload = JSON.parse(chunk.data) as {
          error?: unknown;
          code?: unknown;
        };
        if (typeof payload.error === "string") message = payload.error;
        if (typeof payload.code === "string") code = payload.code;
      } catch {
        message = chunk.data || message;
      }
      if (/timeout|timed out/i.test(message)) exitCode = 124;
      const failure = new Error(
        exitCode === 124
          ? `The sandbox command timed out after ${options.timeoutMs}ms.`
          : message,
      );
      if (code) (failure as Error & { code?: string }).code = code;
      failureRef.current = failure;
    }
  });

  if (exitCode === null) {
    if (failureRef.current) throw failureRef.current;
    throw new Error("The cloud sandbox stream ended before the command finished.");
  }
  return { exitCode, stdout, stderr: stderr || (failureRef.current?.message ?? "") };
}

/**
 * Cloudflare Sandboxes expose an exec API, not a PTY. The terminal is
 * therefore line oriented: keystrokes are echoed locally, and each submitted
 * line runs as its own command with the working directory carried across.
 */
export async function openCloudflareTerminal(
  owner: string,
  options: SandboxTerminalOptions = {},
  sandboxId?: string | null,
): Promise<SandboxTerminal> {
  const session = sessionFor(owner, sandboxId);
  let cwd = options.cwd || "/workspace";
  let line = "";
  let closed = false;
  const dataHandlers: ((chunk: string) => void)[] = [];
  const exitHandlers: ((code: number) => void)[] = [];

  const emit = (text: string) => {
    if (closed) return;
    for (const handler of dataHandlers) handler(text);
  };

  const resolveCwd = (target: string): string => {
    const value = target.trim().replace(/^['"]|['"]$/g, "");
    if (!value) return cwd;
    if (value === "-") return cwd;
    if (value === "~") return "/workspace";
    if (value.startsWith("~/")) return `/workspace/${value.slice(2)}`;
    if (value.startsWith("/")) return value;
    return `${cwd.replace(/\/+$/, "")}/${value}`;
  };

  const submit = async (raw: string) => {
    const trimmed = raw.trim();
    if (!trimmed) {
      emit("\r\n");
      return;
    }
    const cd = /^cd\s+(.+?)\s*$/.exec(trimmed);
    if (cd && !trimmed.includes("&&") && !trimmed.includes(";")) {
      cwd = resolveCwd(cd[1]);
      emit(`${cwd}\r\n`);
      return;
    }
    try {
      await execOnce(session, {
        command: trimmed,
        cwd,
        env: options.env,
        timeoutMs: 120_000,
        onStdout: (data) => emit(data),
        onStderr: (data) => emit(data),
      });
      emit("\r\n");
    } catch (error) {
      emit(
        `\r\n${error instanceof Error ? error.message : String(error)}\r\n`,
      );
    }
  };

  return {
    write(data: string) {
      if (closed) return;
      for (const char of data) {
        if (char === "\r" || char === "\n") {
          if (line.endsWith("\r")) line = line.slice(0, -1);
          emit("\r\n");
          const submitted = line;
          line = "";
          void submit(submitted);
          continue;
        }
        if (char === "\u007f" || char === "\b") {
          if (!line) continue;
          line = line.slice(0, -1);
          emit("\b \b");
          continue;
        }
        if (char === "\u0003") {
          line = "";
          emit("^C\r\n");
          continue;
        }
        if (char < " ") continue;
        line += char;
        emit(char);
      }
    },
    resize() {
      // The exec API has no terminal size to report.
    },
    close() {
      if (closed) return;
      closed = true;
      for (const handler of exitHandlers) handler(0);
    },
    onData(callback) {
      dataHandlers.push(callback);
    },
    onExit(callback) {
      exitHandlers.push(callback);
    },
  };
}

export async function resolveCloudflareSandbox(
  owner: string,
  sandboxId?: string | null,
): Promise<{ id: string; startedAt: number }> {
  const session = sessionFor(owner, sandboxId);
  return { id: session.id, startedAt: session.startedAt };
}

export async function cloudflareSandboxStatus(
  owner: string,
  sandboxId?: string | null,
): Promise<SandboxSummary> {
  if (!isCloudflareSandboxConfigured()) return offlineSummary();
  const session = sessions.get(owner);
  const id = sandboxId?.trim() || session?.id;
  if (!id) return offlineSummary();
  try {
    const response = await bridgeFetch(
      `/v1/sandbox/${encodeURIComponent(id)}/running`,
      { signal: AbortSignal.timeout(10_000) },
      "status",
    );
    const payload = (await response.json()) as { running?: unknown };
    if (payload.running === false) return offlineSummary();
    const active = sessionFor(owner, id);
    active.startedAt = active.startedAt || Date.now();
    return summaryOf(active);
  } catch (error) {
    if (isMissingSandbox(error)) return offlineSummary();
    throw error;
  }
}

export async function startCloudflareSandbox(
  owner: string,
  sandboxId?: string | null,
): Promise<SandboxSummary> {
  await runCloudflareCommand(owner, {
    command: "true",
    sandboxId,
    timeoutMs: 20_000,
  });
  return summaryOf(sessionFor(owner, sandboxId));
}

export async function stopCloudflareSandbox(
  owner: string,
  sandboxId?: string | null,
): Promise<void> {
  const session = sessions.get(owner);
  const id = sandboxId?.trim() || session?.id;
  sessions.delete(owner);
  if (!id) return;
  await bridgeFetch(
    `/v1/sandbox/${encodeURIComponent(id)}`,
    { method: "DELETE" },
    "destroy",
  ).catch((error) => {
    if (!isMissingSandbox(error)) throw error;
  });
}

export async function runCloudflareCommand(
  owner: string,
  input: SandboxRunOptions,
): Promise<SandboxCommandResult> {
  const startedAt = Date.now();
  const timeoutMs = Math.min(
    Math.max(input.timeoutMs ?? 60_000, 1_000),
    120_000,
  );
  const command = input.command.trim();
  if (!command) throw new Error("A command is required.");
  const session = sessionFor(owner, input.sandboxId);

  const run = () =>
    execOnce(session, {
      command,
      cwd: input.cwd,
      env: input.env,
      timeoutMs,
      signal: input.signal,
      onStdout: input.onStdout,
      onStderr: input.onStderr,
    });

  let outcome: ExecOutcome;
  try {
    outcome = await run();
  } catch (error) {
    if (input.signal?.aborted || !isMissingSandbox(error)) throw error;
    sessions.delete(owner);
    outcome = await run();
  }
  sessions.get(owner)!.lastUsedAt = Date.now();
  return {
    sandboxId: session.id,
    exitCode: outcome.exitCode,
    stdout: outcome.stdout,
    stderr: outcome.stderr,
    durationMs: Date.now() - startedAt,
  };
}

export async function writeCloudflareFile(
  owner: string,
  path: string,
  data: string | Uint8Array,
  sandboxId?: string | null,
): Promise<{ sandboxId: string; path: string }> {
  const session = sessionFor(owner, sandboxId);
  const bytes = typeof data === "string" ? Buffer.from(data, "utf8") : Buffer.from(data);
  const parent = path.includes("/")
    ? path.slice(0, path.lastIndexOf("/")) || "/workspace"
    : "/workspace";
  await runCloudflareCommand(owner, {
    command: `mkdir -p ${shellQuote(parent)}`,
    sandboxId: session.id,
    timeoutMs: 20_000,
  });

  if (bytes.byteLength <= MAX_FILE_BYTES) {
    const response = await bridgeFetch(
      sandboxPath(session, `/file/${encodeFilePath(path).replace(/^\/+/, "")}`),
      {
        method: "PUT",
        body: bytes,
        headers: { "Content-Type": "application/octet-stream" },
      },
      "write",
    );
    await response.arrayBuffer().catch(() => new ArrayBuffer(0));
    return { sandboxId: session.id, path };
  }

  const token = randomUUID().replace(/[^a-zA-Z0-9]/g, "");
  const parts: string[] = [];
  for (let offset = 0; offset < bytes.byteLength; offset += UPLOAD_CHUNK_BYTES) {
    const part = `${path}.__rocko_${token}_${parts.length}`;
    const chunk = bytes.subarray(offset, offset + UPLOAD_CHUNK_BYTES);
    const response = await bridgeFetch(
      sandboxPath(session, `/file/${encodeFilePath(part).replace(/^\/+/, "")}`),
      {
        method: "PUT",
        body: chunk,
        headers: { "Content-Type": "application/octet-stream" },
      },
      "write",
    );
    await response.arrayBuffer().catch(() => new ArrayBuffer(0));
    parts.push(part);
  }
  const merged = await runCloudflareCommand(owner, {
    command: `cat ${parts.map(shellQuote).join(" ")} > ${shellQuote(path)} && rm -f ${parts
      .map(shellQuote)
      .join(" ")}`,
    sandboxId: session.id,
    timeoutMs: 120_000,
  });
  if (merged.exitCode !== 0) {
    throw new Error(merged.stderr.trim() || "The file could not be written.");
  }
  return { sandboxId: session.id, path };
}

export async function readCloudflareBytes(
  owner: string,
  path: string,
  sandboxId?: string | null,
): Promise<{ sandboxId: string; path: string; bytes: Uint8Array }> {
  const session = sessionFor(owner, sandboxId);
  const response = await bridgeFetch(
    sandboxPath(session, `/file/${encodeFilePath(path).replace(/^\/+/, "")}`),
    { headers: { Accept: "application/octet-stream" } },
    "read",
  );
  const bytes = new Uint8Array(await response.arrayBuffer());
  return { sandboxId: session.id, path, bytes };
}

export async function readCloudflareFile(
  owner: string,
  path: string,
  sandboxId?: string | null,
): Promise<{ sandboxId: string; path: string; content: string }> {
  const result = await readCloudflareBytes(owner, path, sandboxId);
  return {
    sandboxId: result.sandboxId,
    path,
    content: Buffer.from(result.bytes).toString("utf8"),
  };
}

function downloadOrigin(): string {
  const explicit =
    env("PUBLIC_URL") ||
    env("ROCKO_PUBLIC_URL") ||
    env("ROCKO_CODE_API_ORIGIN");
  if (explicit) return explicit.replace(/\/+$/, "");
  return `http://localhost:${env("PORT") || "5000"}`;
}

/**
 * Cloudflare's bridge has no signed file URLs. Serve downloads through the
 * authenticated Rocko API instead of exposing the bridge bearer token.
 */
export async function downloadCloudflareFile(
  owner: string,
  path: string,
  sandboxId?: string | null,
): Promise<{ sandboxId: string; path: string; url: string }> {
  const session = sessionFor(owner, sandboxId);
  const query = new URLSearchParams({ path });
  if (session.id) query.set("sandbox", session.id);
  return {
    sandboxId: session.id,
    path,
    url: `${downloadOrigin()}/api/rocko/files/download?${query.toString()}`,
  };
}

export async function listCloudflareFiles(
  owner: string,
  path = "/workspace",
  sandboxId?: string | null,
): Promise<{ sandboxId: string; path: string; entries: SandboxFileEntry[] }> {
  const session = sessionFor(owner, sandboxId);
  const depth = 1;
  const result = await runCloudflareCommand(owner, {
    command: `find ${shellQuote(path)} -mindepth 1 -maxdepth ${depth} -printf '%y\\t%s\\t%p\\n' 2>/dev/null | LC_ALL=C sort`,
    sandboxId: session.id,
    timeoutMs: 20_000,
  });
  if (result.exitCode !== 0 && !result.stdout.trim()) {
    throw new Error(result.stderr.trim() || "The sandbox directory could not be listed.");
  }
  const entries: SandboxFileEntry[] = [];
  for (const line of result.stdout.split("\n")) {
    if (!line) continue;
    const [kind, sizeText, ...rest] = line.split("\t");
    const fullPath = rest.join("\t");
    if (!fullPath) continue;
    entries.push({
      name: fullPath.split("/").pop() || fullPath,
      path: fullPath,
      type: kind === "d" ? "dir" : kind === "f" ? "file" : kind === "l" ? "symlink" : "other",
      size: Number.parseInt(sizeText ?? "0", 10) || 0,
    });
  }
  return { sandboxId: session.id, path, entries };
}

export function tunnelNameFor(sandboxId: string, port: number): string {
  const label = `${sandboxId}-${port}`
    .toLowerCase()
    .replace(/[^a-z0-9-]/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 63);
  return label || `rocko-${port}`;
}

export async function exposeCloudflarePort(
  owner: string,
  port: number,
  sandboxId?: string | null,
  options: { name?: string; quick?: boolean; fresh?: boolean } = {},
): Promise<{ sandboxId: string; port: number; url: string; name: string | null }> {
  const session = sessionFor(owner, sandboxId);
  const cached = session.tunnels.get(port);
  if (!options.fresh && cached && Date.now() - cached.at < TUNNEL_CACHE_MS) {
    return { sandboxId: session.id, port, url: cached.url, name: options.name ?? null };
  }

  const mode = env(
    "ROCKO_SANDBOX_CLOUDFLARE_TUNNEL",
    "ROCKO_CLOUDFLARE_TUNNEL",
  ).toLowerCase();
  const named = !options.quick && mode !== "quick";
  const name = named ? options.name || tunnelNameFor(session.id, port) : undefined;

  const create = async (tunnelName?: string): Promise<string> => {
    const response = await bridgeFetch(
      sandboxPath(session, `/tunnel/${port}`),
      {
        method: "POST",
        body: JSON.stringify(tunnelName ? { name: tunnelName } : {}),
        signal: AbortSignal.timeout(60_000),
      },
      "tunnel",
    );
    const payload = (await response.json()) as { url?: unknown };
    if (typeof payload.url !== "string" || !payload.url) {
      throw new Error("The Cloudflare sandbox did not return a tunnel URL.");
    }
    return payload.url;
  };

  let url: string;
  try {
    url = await create(name);
  } catch (error) {
    if (!name) throw error;
    console.warn(
      `[cloudflare-sandbox] named tunnel failed; falling back to a quick tunnel: ${
        error instanceof Error ? error.message.slice(0, 160) : "unknown error"
      }`,
    );
    url = await create(undefined);
  }
  session.tunnels.set(port, { url, at: Date.now() });
  return { sandboxId: session.id, port, url, name: name ?? null };
}
