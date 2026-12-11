export interface CodeCommandResult {
  exitCode: number;
  stdout: string;
  stderr: string;
}

export interface CodeCommandOptions {
  cwd?: string;
  env?: Record<string, string>;
  timeoutMs?: number;
}

export interface CodeSandboxTools {
  sandboxId: string;
  directory: string;
  run(command: string, options?: CodeCommandOptions): Promise<CodeCommandResult>;
  readFile(path: string): Promise<string>;
  readBytes?(path: string): Promise<Uint8Array>;
  writeFile(path: string, data: string | Uint8Array): Promise<void>;
  publicUrl?: (port: number) => string | Promise<string>;
}

export interface CodeSessionSnapshot {
  info: Record<string, unknown>;
  messages: unknown[];
}

export interface CodeTerminalOptions {
  cwd?: string;
  env?: Record<string, string>;
  cols?: number;
  rows?: number;
}

/**
 * A live shell attached to the workspace sandbox. Keystrokes go in through
 * `write`; rendered output comes back through the `onData` callback.
 */
export interface CodeTerminal {
  write(data: string): void;
  resize(cols: number, rows: number): void;
  close(): void;
  onData(callback: (chunk: string) => void): void;
  onExit(callback: (code: number) => void): void;
}

export interface CodeRuntimeContext {
  workspaceId: string;
  sandboxId: string;
  kind: "daytona" | "cloudflare" | "local";
  directory: string;
  baseUrl: string;
  authHeader: string;
  publicUrl?: (port: number) => string | Promise<string>;
  run(command: string, options?: CodeCommandOptions): Promise<CodeCommandResult>;
  readFile(target: string): Promise<string>;
  readBytes?(target: string): Promise<Uint8Array>;
  writeFile(target: string, data: string | Uint8Array): Promise<void>;
  /** Restore a previously exported opencode session into this sandbox. */
  importSession?(snapshot: CodeSessionSnapshot): Promise<void>;
  /** Open an interactive shell. Absent when the provider cannot host one. */
  openTerminal?(options?: CodeTerminalOptions): Promise<CodeTerminal>;
  sleep(): Promise<void>;
}

export interface CodeRuntime {
  ensure(
    workspace: {
      id: string;
      userId: string;
      repoOwner: string;
      repoName: string;
      repoFullName: string;
      branch: string;
      sandboxId: string | null;
    },
    options: {
      getGitToken: () => Promise<string>;
      onSandbox?: (sandboxId: string) => Promise<void> | void;
      /**
       * Boot only what a shell needs (sandbox + repository + PTY). Skips the
       * opencode agent server and its tunnel so a broken agent install can
       * never take the shell down with it.
       */
      shellOnly?: boolean;
    },
  ): Promise<CodeRuntimeContext>;
  forget(workspaceId: string): void;
  /** Cached runtime context, if this process already has a live sandbox. */
  peek?(workspaceId: string): CodeRuntimeContext | null;
  /** Whether the cached sandbox is still reachable. False when it is gone. */
  alive?(workspaceId: string): Promise<boolean>;
  touch?(workspaceId: string): void;
  destroy?(workspaceId: string, sandboxId?: string | null): Promise<void>;
}
