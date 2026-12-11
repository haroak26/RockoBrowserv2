export type SandboxProvider = "daytona" | "cloudflare";

export interface SandboxSummary {
  configured: boolean;
  provider: SandboxProvider | null;
  sandboxId: string | null;
  template: string | null;
  state: "running" | "paused" | null;
  startedAt: string | null;
  endAt: string | null;
  cpuCount: number | null;
  memoryMB: number | null;
}

export interface SandboxCommandResult {
  sandboxId: string;
  exitCode: number;
  stdout: string;
  stderr: string;
  durationMs: number;
}

export interface SandboxRunOptions {
  command: string;
  sandboxId?: string | null;
  cwd?: string;
  env?: Record<string, string>;
  timeoutMs?: number;
  signal?: AbortSignal;
  onStdout?: (data: string) => void;
  onStderr?: (data: string) => void;
}

export interface SandboxFileEntry {
  name: string;
  path: string;
  type: string;
  size: number;
}

export interface SandboxTerminalOptions {
  /** Working directory for the shell. */
  cwd?: string;
  env?: Record<string, string>;
  /** Terminal width in columns. */
  cols?: number;
  /** Terminal height in rows. */
  rows?: number;
  /** POSIX shell to launch. Defaults to the provider's shell. */
  shell?: string;
}

/**
 * A live terminal attached to a sandbox process. Data flows both ways: the
 * caller writes keystrokes in and receives the rendered output back.
 */
export interface SandboxTerminal {
  write(data: string): void;
  resize(cols: number, rows: number): void;
  close(): void;
  onData(callback: (chunk: string) => void): void;
  onExit(callback: (code: number) => void): void;
}
