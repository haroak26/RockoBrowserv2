export interface CommandResult {
  exitCode: number;
  stdout: string;
  stderr: string;
  durationMs: number;
}

export interface SandboxEntry {
  name: string;
  path: string;
  type: string;
  size: number;
}

export interface SandboxRunInput {
  command: string;
  cwd?: string;
  timeoutMs?: number;
  signal?: AbortSignal;
  onStdout?: (data: string) => void;
  onStderr?: (data: string) => void;
}

/** The harness only talks to this interface; Daytona, Docker and tests all fit. */
export interface Sandbox {
  readonly id: string;
  readonly root: string;
  run(input: SandboxRunInput): Promise<CommandResult>;
  readFile(path: string): Promise<string>;
  writeFile(path: string, data: string | Uint8Array): Promise<void>;
  list(path: string, depth?: number): Promise<SandboxEntry[]>;
  download(path: string): Promise<string>;
  close?(): Promise<void>;
}
