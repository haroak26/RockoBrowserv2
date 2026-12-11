import {
  failure,
  numberArg,
  stringArg,
  success,
  type Tool,
  type ToolResult,
} from "../base";

function quote(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`;
}

export function bashTool(): Tool {
  return {
    spec: {
      name: "bash",
      description:
        "Run a shell command in the isolated sandbox. The working directory is the workspace. Each call is a fresh shell. Never use it to reach the host or the internet; network is restricted. Use it to run tests, build, inspect files and compute.",
      parameters: {
        type: "object",
        additionalProperties: false,
        required: ["command"],
        properties: {
          command: { type: "string" },
          timeout_s: { type: "number", description: "Timeout in seconds." },
        },
      },
      parallelSafe: false,
      risk: "exec",
      defaultTimeoutS: 60,
      maxOutputChars: 30_000,
    },
    async run(args, ctx): Promise<ToolResult> {
      const command = stringArg(args, "command");
      if (!command?.trim()) return failure("A command is required.");
      const timeout = numberArg(args, "timeout_s", 60);
      try {
        const result = await ctx.sandbox.run({
          command,
          cwd: ctx.workspaceRoot,
          timeoutMs: Math.min(Math.max(timeout, 1), 300) * 1_000,
          signal: ctx.signal,
        });
        const output = [
          `$ ${command}`,
          result.stdout.trimEnd(),
          result.stderr.trimEnd() ? `[stderr]\n${result.stderr.trimEnd()}` : "",
          `[exit ${result.exitCode} · ${result.durationMs}ms]`,
        ]
          .filter(Boolean)
          .join("\n");
        return { ok: result.exitCode === 0, output };
      } catch (error) {
        return failure(
          `Command failed: ${
            error instanceof Error ? error.message.slice(0, 4_000) : "sandbox error"
          }`,
        );
      }
    },
  };
}

export function globFindArgs(pattern: string): string {
  const clean = pattern.trim().replace(/^\.\/+/, "");
  if (!clean || clean === "**") return "-name '*'";
  if (clean.startsWith("**/")) {
    return `-name ${quote(clean.slice(3))}`;
  }
  if (clean.includes("/")) {
    return `-path ${quote(`*/${clean.replace(/\*\*\//g, "*/")}`)}`;
  }
  return `-name ${quote(clean)}`;
}

export function globTool(): Tool {
  return {
    spec: {
      name: "glob",
      description:
        "Find workspace files by glob pattern, for example **/*.ts. Returns paths sorted by recency when possible.",
      parameters: {
        type: "object",
        additionalProperties: false,
        required: ["pattern"],
        properties: {
          pattern: { type: "string" },
          path: { type: "string", description: "Directory to search." },
        },
      },
      parallelSafe: true,
      risk: "read",
      defaultTimeoutS: 30,
      maxOutputChars: 20_000,
    },
    async run(args, ctx): Promise<ToolResult> {
      const pattern = stringArg(args, "pattern");
      if (!pattern) return failure("A glob pattern is required.");
      const dir = stringArg(args, "path") || ".";
      const command = [
        "if command -v rg >/dev/null 2>&1; then",
        `  rg --files -g ${quote(pattern)} ${quote(dir)} | head -1000`,
        "else",
        `  find ${quote(dir)} -type f ${globFindArgs(pattern)} -print | head -1000`,
        "fi",
      ].join("\n");
      try {
        const result = await ctx.sandbox.run({
          command,
          cwd: ctx.workspaceRoot,
          timeoutMs: 30_000,
          signal: ctx.signal,
        });
        if (result.exitCode !== 0) {
          return failure(
            `glob failed: ${result.stderr.trim() || `exit ${result.exitCode}`}`,
          );
        }
        const output = result.stdout.trim();
        return success(output || "No files matched.");
      } catch (error) {
        return failure(
          error instanceof Error ? error.message.slice(0, 1_000) : "glob failed",
        );
      }
    },
  };
}

export function grepTool(): Tool {
  return {
    spec: {
      name: "grep",
      description:
        "Search workspace file contents with a regular expression. Returns matching lines with file names and line numbers.",
      parameters: {
        type: "object",
        additionalProperties: false,
        required: ["pattern"],
        properties: {
          pattern: { type: "string" },
          path: { type: "string", description: "File or directory." },
          glob: { type: "string", description: "Restrict files, e.g. *.ts." },
          max_results: { type: "number" },
        },
      },
      parallelSafe: true,
      risk: "read",
      defaultTimeoutS: 30,
      maxOutputChars: 20_000,
    },
    async run(args, ctx): Promise<ToolResult> {
      const pattern = stringArg(args, "pattern");
      if (!pattern) return failure("A search pattern is required.");
      const target = stringArg(args, "path") || ".";
      const glob = stringArg(args, "glob");
      const max = numberArg(args, "max_results", 200);
      const command = [
        "if command -v rg >/dev/null 2>&1; then",
        `  rg -n --no-heading --color never -m ${Math.max(1, Math.round(max))} ${
          glob ? `--glob ${quote(glob)}` : ""
        } ${quote(pattern)} ${quote(target)}`,
        "else",
        `  grep -rn --exclude-dir=.git ${glob ? `--include=${quote(glob)}` : ""} -m ${Math.max(
          1,
          Math.round(max),
        )} ${quote(pattern)} ${quote(target)}`,
        "fi",
      ].join("\n");
      try {
        const result = await ctx.sandbox.run({
          command,
          cwd: ctx.workspaceRoot,
          timeoutMs: 30_000,
          signal: ctx.signal,
        });
        const output = result.stdout.trim();
        return success(output || "No matches.");
      } catch (error) {
        return failure(
          error instanceof Error ? error.message.slice(0, 1_000) : "grep failed",
        );
      }
    },
  };
}
