import path from "node:path";
import type { CommandResult, Sandbox, SandboxEntry, SandboxRunInput } from "./types";
import { resolveSandboxPath } from "./policy";

/**
 * Remote sandbox backend. Daytona is the primary provider; the facade still
 * supports the Cloudflare bridge fallback.
 * The interface is the same one an in-process or Docker backend would use.
 */
export class RockoSandbox implements Sandbox {
  private ready: Promise<void> | null = null;

  constructor(
    readonly id: string,
    private readonly owner: string,
    readonly root: string,
    private readonly sandboxId?: string | null,
  ) {}

  private async backend() {
    return import("../../server/lib/sandbox");
  }

  private ensureReady(): Promise<void> {
    if (!this.ready) {
      this.ready = (async () => {
        const { runSandboxCommand } = await this.backend();
        await runSandboxCommand(this.owner, {
          command: `mkdir -p ${shellQuote(this.root)} ${shellQuote(`${this.root}/.harness/outputs`)}`,
          sandboxId: this.sandboxId,
          timeoutMs: 20_000,
        });
      })().catch((error) => {
        this.ready = null;
        throw error;
      });
    }
    return this.ready;
  }

  async run(input: SandboxRunInput): Promise<CommandResult> {
    await this.ensureReady();
    const { runSandboxCommand, isSandboxConfigured } = await this.backend();
    if (!isSandboxConfigured()) {
      throw new Error("The sandbox is not configured. Add DAYTONA_API_KEY (or configure the Cloudflare bridge).");
    }
    const cwd = input.cwd
      ? resolveSandboxPath(this.root, input.cwd)
      : this.root;
    const result = await runSandboxCommand(this.owner, {
      command: input.command,
      sandboxId: this.sandboxId,
      cwd,
      timeoutMs: input.timeoutMs,
      signal: input.signal,
      onStdout: input.onStdout,
      onStderr: input.onStderr,
    });
    const output: CommandResult = {
      exitCode: result.exitCode,
      stdout: result.stdout,
      stderr: result.stderr,
      durationMs: result.durationMs,
    };
    return output;
  }

  async readFile(target: string): Promise<string> {
    await this.ensureReady();
    const { readSandboxFile } = await this.backend();
    const absolute = resolveSandboxPath(this.root, target);
    const result = await readSandboxFile(this.owner, absolute, this.sandboxId);
    return result.content;
  }

  async writeFile(target: string, data: string | Uint8Array): Promise<void> {
    await this.ensureReady();
    const { writeSandboxFile } = await this.backend();
    const absolute = resolveSandboxPath(this.root, target);
    await this.run({
      command: `mkdir -p ${shellQuote(path.posix.dirname(absolute))}`,
      timeoutMs: 20_000,
    });
    await writeSandboxFile(this.owner, absolute, data, this.sandboxId);
  }

  async list(target: string, depth = 1): Promise<SandboxEntry[]> {
    await this.ensureReady();
    const { listSandboxFiles } = await this.backend();
    const absolute = resolveSandboxPath(this.root, target);
    const result = await listSandboxFiles(this.owner, absolute, this.sandboxId);
    return result.entries
      .filter((entry) => depth > 0 || entry.type !== "dir")
      .map((entry) => ({
        name: entry.name,
        path: entry.path,
        type: entry.type,
        size: entry.size,
      }));
  }

  async download(target: string): Promise<string> {
    await this.ensureReady();
    const { downloadSandboxFile } = await this.backend();
    const absolute = resolveSandboxPath(this.root, target);
    const result = await downloadSandboxFile(this.owner, absolute, this.sandboxId);
    return result.url;
  }
}

function shellQuote(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`;
}
