import path from "node:path";
import type { CommandResult, Sandbox, SandboxEntry, SandboxRunInput } from "./types";
import { resolveSandboxPath } from "./policy";

/** Small in-memory sandbox for tests and deterministic local runs. */
export class MemorySandbox implements Sandbox {
  readonly id = "memory";
  readonly root: string;
  private readonly files = new Map<string, string>();
  readonly commands: string[] = [];

  constructor(root = "/workspace") {
    this.root = root.replace(/\/+$/, "") || "/workspace";
  }

  async run(input: SandboxRunInput): Promise<CommandResult> {
    this.commands.push(input.command);
    return { exitCode: 0, stdout: "", stderr: "", durationMs: 0 };
  }

  async readFile(target: string): Promise<string> {
    const absolute = resolveSandboxPath(this.root, target);
    const value = this.files.get(absolute);
    if (value === undefined) throw new Error(`File not found: ${target}`);
    return value;
  }

  async writeFile(target: string, data: string | Uint8Array): Promise<void> {
    const absolute = resolveSandboxPath(this.root, target);
    this.files.set(
      absolute,
      typeof data === "string" ? data : new TextDecoder().decode(data),
    );
  }

  async list(target: string): Promise<SandboxEntry[]> {
    const absolute = resolveSandboxPath(this.root, target).replace(/\/+$/, "");
    const entries = new Map<string, SandboxEntry>();
    for (const [file, content] of this.files) {
      if (!file.startsWith(`${absolute}/`)) continue;
      const relative = file.slice(absolute.length + 1);
      const first = relative.split("/")[0] ?? "";
      const entryPath = path.posix.join(absolute, first);
      if (relative.includes("/")) {
        entries.set(entryPath, {
          name: first,
          path: entryPath,
          type: "dir",
          size: 0,
        });
      } else {
        entries.set(entryPath, {
          name: first,
          path: entryPath,
          type: "file",
          size: content.length,
        });
      }
    }
    return [...entries.values()];
  }

  async download(target: string): Promise<string> {
    return `memory://${resolveSandboxPath(this.root, target)}`;
  }

  has(target: string): boolean {
    return this.files.has(resolveSandboxPath(this.root, target));
  }
}
