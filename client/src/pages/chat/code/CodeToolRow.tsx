import { memo, useMemo, useState } from "react";
import {
  ChevronDown,
  FileCode2,
  FilePlus2,
  Files,
  FolderSearch,
  ListChecks,
  ListTree,
  PencilLine,
  Search,
  Terminal,
  Wrench,
} from "lucide-react";
import type { CodeToolPart } from "@shared/rocko-code/types";
import { cn } from "@/lib/utils";
import { CodeDiffView } from "./CodeDiff";

function firstString(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function firstNumber(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

function toolIcon(tool: string) {
  switch (tool) {
    case "read":
      return FileCode2;
    case "edit":
      return PencilLine;
    case "write":
      return FilePlus2;
    case "bash":
    case "shell":
      return Terminal;
    case "grep":
      return Search;
    case "glob":
    case "list":
      return FolderSearch;
    case "todowrite":
      return ListChecks;
    case "patch":
    case "apply_patch":
      return Files;
    case "task":
      return ListTree;
    default:
      return Wrench;
  }
}

function toolPath(state: CodeToolPart["state"]): string {
  const input = state.input ?? {};
  return cleanPath(
    firstString(input.filePath) ||
      firstString(input.path) ||
      firstString(input.file_path) ||
      firstString(input.pattern) ||
      firstString(input.url),
  );
}

function clip(value: string, max = 120): string {
  const clean = value.replace(/\s+/g, " ").trim();
  return clean.length > max ? `${clean.slice(0, max - 1)}…` : clean;
}

function cleanPath(value: string): string {
  return value
    .replace(/^\/home\/user\/rocko-code\/[^/]+\//, "")
    .replace(/^\.\//, "");
}

function commandSegments(command: string): string[] {
  return command
    .split(/&&|\|\||;/)
    .map((segment) => segment.trim())
    .filter(Boolean);
}

function meaningfulCommand(command: string): string {
  const segments = commandSegments(command);
  return (
    segments.find(
      (segment) =>
        !/^cd\s/.test(segment) &&
        !/^export\s/.test(segment) &&
        !/^set\s/.test(segment),
    ) ??
    segments[segments.length - 1] ??
    command.trim()
  );
}

function shellHeadline(command: string): string {
  const first = meaningfulCommand(command);
  const lower = first.toLowerCase();
  const has = (pattern: RegExp) => pattern.test(lower);

  if (has(/\b(?:pnpm|npm|yarn|bun)\b.*\binstall\b/) || has(/^pnpm install\b/)) {
    return "Installed dependencies";
  }
  if (has(/\b(?:pnpm|npm|yarn|bun)\b.*\b(?:dev|start)\b/) || has(/\bvite\b.*--host/)) {
    return "Started the app servers";
  }
  if (has(/\b(?:pnpm|npm|yarn|bun)\b.*\bbuild\b/)) {
    return "Built the app for production";
  }
  if (has(/\b(?:pnpm|npm|yarn|bun)\b.*\b(?:typecheck|tsc)\b/)) {
    return "Typechecked the project";
  }
  if (has(/\b(?:pnpm|npm|yarn|bun)\b.*\b(?:lint|eslint|prettier)\b/)) {
    return "Linted the project";
  }
  if (has(/\b(?:pnpm|npm|yarn|bun)\b.*\b(?:test|vitest|jest)\b/)) {
    return "Ran the test suite";
  }
  if (has(/\b(?:pnpm|npm|yarn|bun)\b.*\b(?:drizzle|migrate|seed|db:)/) || has(/\bpsql\b/)) {
    return "Updated the database";
  }
  if (has(/\b(?:pnpm|npm|yarn|bun)\b.*\b(?:add|remove)\b/)) {
    return "Changed a dependency";
  }
  if (has(/\bcurl\b/) || has(/\bwget\b/)) {
    return "Checked the running app";
  }
  if (has(/\bgit\b.*\b(?:add|commit)\b/)) {
    return "Saved a checkpoint";
  }
  if (has(/\bgit\b.*\b(?:checkout|switch|branch)\b/)) {
    return "Managed the git branch";
  }
  if (has(/\bgit\b.*\b(?:status|diff|log|show|rev-parse)\b/)) {
    return "Inspected the repository";
  }
  if (has(/\b(?:grep|rg)\b/)) {
    return "Searched the code";
  }
  if (has(/\b(?:find|ls|tree)\b/)) {
    return "Explored the workspace";
  }
  if (has(/\b(?:cat|sed|head|tail|less|more)\b/)) {
    return "Read project files";
  }
  if (has(/\b(?:mkdir|mv|cp|rm|touch|chmod|ln)\b/)) {
    return "Prepared project files";
  }
  if (has(/\b(?:node|python|python3|bun|tsx|npx)\b/)) {
    return "Ran a quick script";
  }
  if (has(/\b(?:pkill|kill|killall)\b/)) {
    return "Restarted a background process";
  }
  if (has(/^pwd\b/) || has(/^whoami\b/)) {
    return "Checked the workspace";
  }
  return `Ran ${clip(first, 72)}`;
}

export function toolHeadline(tool: CodeToolPart): string {
  const state = tool.state;
  const input = state.input ?? {};
  const path = toolPath(state);
  const pattern = firstString(input.pattern);
  const command = firstString(input.command);
  switch (tool.tool) {
    case "read":
      return path ? `Read ${clip(path)}` : "Read a file";
    case "edit":
      return path ? `Edited ${clip(path)}` : "Edited a file";
    case "write":
      return path ? `Wrote ${clip(path)}` : "Wrote a file";
    case "bash":
    case "shell":
      return command ? shellHeadline(command) : "Ran a command";
    case "grep":
      return pattern ? `Searched for ${clip(pattern)}` : "Searched the repository";
    case "glob":
      return pattern ? `Found files matching ${clip(pattern)}` : "Found files";
    case "list":
      return path ? `Listed ${clip(path)}` : "Listed files";
    case "webfetch":
      return path ? `Fetched ${clip(path)}` : "Fetched a page";
    case "websearch": {
      const query = firstString(input.query);
      return query ? `Searched the web for ${clip(query)}` : "Searched the web";
    }
    case "task":
      return firstString(input.description)
        ? `Delegated ${clip(firstString(input.description))}`
        : "Delegated a task";
    case "todowrite":
      return "Updated the plan";
    case "patch":
    case "apply_patch":
      return "Applied a patch";
    default:
      return state.title?.trim() || (tool.tool ? `${tool.tool} step` : "Worked on the repository");
  }
}

function toolDetail(tool: CodeToolPart): string {
  const state = tool.state;
  if (state.status === "error") return "Failed";
  if (state.status === "pending") return "Waiting";
  if (state.status === "running") return "";
  const input = state.input ?? {};
  if (tool.tool === "grep" || tool.tool === "glob") {
    return firstString(input.path) && firstString(input.path) !== "."
      ? firstString(input.path)
      : "";
  }
  return "";
}

function diffStats(tool: CodeToolPart): { additions: number; deletions: number } | null {
  const metadata = tool.state.metadata;
  if (!metadata || typeof metadata !== "object") return null;
  const filediff = metadata.filediff;
  if (filediff && typeof filediff === "object") {
    const row = filediff as Record<string, unknown>;
    const additions = firstNumber(row.additions);
    const deletions = firstNumber(row.deletions);
    if (additions || deletions) return { additions, deletions };
  }
  const files = metadata.files;
  if (Array.isArray(files)) {
    let additions = 0;
    let deletions = 0;
    for (const file of files) {
      if (!file || typeof file !== "object") continue;
      const row = file as Record<string, unknown>;
      additions += firstNumber(row.additions);
      deletions += firstNumber(row.deletions);
    }
    if (additions || deletions) return { additions, deletions };
  }
  return null;
}

function durationLabel(tool: CodeToolPart): string {
  const start = tool.state.time?.start;
  const end = tool.state.time?.end;
  if (!start) return "";
  const ms = Math.max(0, (end ?? Date.now()) - start);
  if (ms < 1_000) return `${Math.max(1, Math.round(ms))}ms`;
  return `${(ms / 1_000).toFixed(ms < 10_000 ? 1 : 0)}s`;
}

export const CodeToolRow = memo(function CodeToolRow({ tool }: { tool: CodeToolPart }) {
  const [open, setOpen] = useState(tool.state.status === "error");
  const Icon = useMemo(() => toolIcon(tool.tool), [tool.tool]);
  const output = tool.state.output?.trim() || tool.state.error?.trim() || "";
  const command =
    tool.tool === "bash" || tool.tool === "shell"
      ? firstString(tool.state.input?.command)
      : "";
  const detail = toolDetail(tool);
  const duration = durationLabel(tool);
  const stats = useMemo(() => diffStats(tool), [tool]);
  const running = tool.state.status === "running" || tool.state.status === "pending";
  const error = tool.state.status === "error";
  const metadata =
    tool.state.metadata && typeof tool.state.metadata === "object"
      ? (tool.state.metadata as Record<string, unknown>)
      : null;
  const filediff =
    metadata?.filediff && typeof metadata.filediff === "object"
      ? (metadata.filediff as Record<string, unknown>)
      : null;
  const diff = firstString(metadata?.diff) || firstString(filediff?.patch);
  const hasBody = Boolean(output || diff);

  return (
    <div className="marco-step-in min-w-0">
      <button
        type="button"
        onClick={() => {
          if (hasBody) setOpen((value) => !value);
        }}
        aria-expanded={hasBody ? open : undefined}
        aria-busy={running}
        className="group flex min-h-[30px] w-full min-w-0 items-start gap-2 rounded-[6px] py-1 text-left transition-colors hover:bg-[var(--rocko-hover-fill)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[color-mix(in_srgb,var(--rocko-fg)_10%,transparent)]"
      >
        <span className="mt-[2px] grid size-4 shrink-0 place-items-center text-[var(--rocko-faint)]">
          <Icon className="size-[13px]" strokeWidth={1.8} />
        </span>
        <span className="min-w-0 flex-1">
          <span
            className={cn(
              "block truncate text-[13px] leading-[1.5]",
              error ? "text-[var(--rocko-danger-text)]" : "text-[var(--rocko-mid)]",
              running && "rocko-task-pulse",
            )}
          >
            {toolHeadline(tool)}
          </span>
          {detail && (
            <span className="mt-0.5 block truncate text-[11.5px] leading-[1.4] text-[var(--rocko-faint)]">
              {detail}
            </span>
          )}
        </span>
        {running && (
          <span
            aria-hidden
            className="mt-[7px] size-1.5 shrink-0 animate-pulse rounded-full bg-[var(--rocko-accent)]"
          />
        )}
        {stats && (
          <span className="mt-[3px] shrink-0 text-[10.5px] tabular-nums leading-[1.4]">
            <span className="text-[var(--rocko-success-text)]">+{stats.additions}</span>{" "}
            <span className="text-[var(--rocko-danger-text)]">−{stats.deletions}</span>
          </span>
        )}
        {duration && (
          <span className="mt-[3px] shrink-0 text-[10.5px] tabular-nums text-[var(--rocko-faint)]">
            {duration}
          </span>
        )}
        {hasBody && (
          <ChevronDown
            aria-hidden
            className={cn(
              "mt-[3px] size-3.5 shrink-0 text-[var(--rocko-ghost)] transition-transform duration-300 ease-spring",
              open && "rotate-180",
            )}
            strokeWidth={2}
          />
        )}
      </button>
      {open && hasBody && (
        <div className="mt-1 min-w-0 space-y-1.5 pl-6">
          {command && (
            <pre className="max-h-40 overflow-auto whitespace-pre-wrap break-words rounded-[8px] bg-[var(--rocko-hover-fill)] px-3 py-2 text-[11.5px] leading-[1.55] text-[var(--rocko-mid)] [overflow-wrap:anywhere]">
              {command}
            </pre>
          )}
          {output && (
            <pre
              className={cn(
                "max-h-64 overflow-auto whitespace-pre-wrap break-words rounded-[8px] bg-[var(--rocko-hover-fill)] px-3 py-2 text-[11.5px] leading-[1.55] [overflow-wrap:anywhere]",
                error ? "text-[var(--rocko-danger-text)]" : "text-[var(--rocko-mid)]",
              )}
            >
              {output}
            </pre>
          )}
          {diff && (
            <div className="max-h-64 overflow-auto rounded-[8px] border border-[var(--rocko-border)] bg-[var(--rocko-surface)] py-2">
              <CodeDiffView diff={diff} />
            </div>
          )}
        </div>
      )}
    </div>
  );
});
