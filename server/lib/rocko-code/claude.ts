import { randomUUID } from "node:crypto";
import type { CodeWorkspace } from "../../../shared/rocko-code/types";
import { ensureWorkspaceRuntime } from "./opencode";

function shellQuote(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`;
}

export class ClaudeAgentError extends Error {
  readonly status: number;

  constructor(message: string, status = 0) {
    super(message);
    this.name = "ClaudeAgentError";
    this.status = status;
  }
}

export function claudeApiKey(): string {
  return (
    (process.env.ROCKO_CODE_CLAUDE_API_KEY ?? "").trim() ||
    (process.env.ANTHROPIC_API_KEY ?? "").trim()
  );
}

export function claudeModel(): string {
  return (process.env.ROCKO_CODE_CLAUDE_MODEL ?? "").trim();
}

export function claudeConfigured(): boolean {
  return Boolean(claudeApiKey());
}

function claudeCommand(): string {
  return (process.env.ROCKO_CODE_CLAUDE_COMMAND ?? "claude").trim() || "claude";
}

async function ensureCli(
  context: Awaited<ReturnType<typeof ensureWorkspaceRuntime>>,
): Promise<void> {
  const configured = claudeCommand();
  if (configured.includes("/")) return;
  const probe = await context.run(`command -v ${shellQuote(configured)}`, {
    cwd: context.directory,
    timeoutMs: 15_000,
  });
  if (probe.exitCode === 0) return;
  const install = await context.run(
    [
      "npm install -g @anthropic-ai/claude-code >/tmp/rocko-claude-install.log 2>&1",
      "|| sudo -n npm install -g @anthropic-ai/claude-code >>/tmp/rocko-claude-install.log 2>&1",
      `|| (cat /tmp/rocko-claude-install.log >&2; exit 1)`,
    ].join(" "),
    { cwd: context.directory, timeoutMs: 6 * 60_000 },
  );
  if (install.exitCode !== 0) {
    throw new ClaudeAgentError(
      install.stderr.trim() ||
        "Claude Code is not installed in the sandbox and could not be installed.",
      502,
    );
  }
}

function parseClaudeOutput(stdout: string): string {
  const trimmed = stdout.trim();
  if (!trimmed) return "";
  const lines = trimmed.split("\n").filter(Boolean);
  for (let index = lines.length - 1; index >= 0; index -= 1) {
    try {
      const parsed = JSON.parse(lines[index]) as {
        result?: unknown;
        message?: unknown;
        error?: unknown;
      };
      if (typeof parsed.result === "string") return parsed.result;
      if (typeof parsed.error === "string") throw new ClaudeAgentError(parsed.error, 502);
      if (parsed.message && typeof parsed.message === "object") {
        const content = (parsed.message as { content?: unknown }).content;
        if (typeof content === "string") return content;
      }
    } catch (error) {
      if (error instanceof ClaudeAgentError) throw error;
    }
  }
  return trimmed;
}

export async function runClaudeAgent(
  workspace: CodeWorkspace,
  userId: string,
  input: { text: string; sessionId?: string | null },
): Promise<{ sessionId: string; text: string; command: string }> {
  const apiKey = claudeApiKey();
  if (!apiKey) {
    throw new ClaudeAgentError(
      "Claude Code is not configured. Add ANTHROPIC_API_KEY on this deployment.",
      503,
    );
  }
  const context = await ensureWorkspaceRuntime(workspace, userId);
  await ensureCli(context);

  const sessionId = input.sessionId?.trim() || randomUUID();
  const command = claudeCommand();
  const model = claudeModel();
  const parts = [
    command,
    "--print",
    shellQuote(input.text),
    "--output-format",
    "json",
    "--dangerously-skip-permissions",
    ...(input.sessionId ? ["--resume", shellQuote(sessionId)] : ["--session-id", shellQuote(sessionId)]),
    ...(model ? ["--model", shellQuote(model)] : []),
  ];
  const result = await context.run(parts.join(" "), {
    cwd: context.directory,
    timeoutMs: 10 * 60_000,
    env: {
      ANTHROPIC_API_KEY: apiKey,
      ...(model ? { ANTHROPIC_MODEL: model } : {}),
      CI: "1",
      GIT_TERMINAL_PROMPT: "0",
    },
  });
  if (result.exitCode !== 0) {
    const detail = (result.stderr || result.stdout).trim();
    throw new ClaudeAgentError(
      detail.slice(-2000) || "Claude Code could not complete that turn.",
      502,
    );
  }
  const text = parseClaudeOutput(result.stdout) || "Claude Code finished without a response.";
  return { sessionId, text, command: parts.join(" ") };
}
