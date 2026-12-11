import { useEffect, useRef, useState } from "react";
import { RefreshCw, Square, Trash2, Workflow } from "lucide-react";
import type { CodeRun, CodeRunStatus } from "@shared/rocko-code/types";
import { Button, IconButton } from "@/components/button";
import {
  EmptyState,
  MICRO_LABEL,
  RockoModal,
  StatusPill,
} from "@/components/rocko";
import { cn } from "@/lib/utils";
import { clearCodeRuns, loadCodeRuns, loadCodeRunLogs } from "./code-api";

function stripAnsi(value: string): string {
  return value
    .replace(/\u001b\[[0-?]*[ -/]*[@-~]/g, "")
    .replace(/\r\n/g, "\n")
    .replace(/\r/g, "\n");
}

const RUN_LABEL: Record<CodeRunStatus, string> = {
  stopped: "Stopped",
  starting: "Starting",
  running: "Running",
  error: "Stopped with errors",
};

const ACTIVE_RUN_STATUSES: CodeRunStatus[] = ["starting", "running"];

function isActiveRun(run: CodeRun): boolean {
  return ACTIVE_RUN_STATUSES.includes(run.status);
}

function formatDuration(seconds: number): string {
  const total = Math.max(0, Math.floor(seconds));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  if (hours > 0) return `${hours}h ${minutes}m`;
  if (minutes > 0) return `${minutes}m ${secs}s`;
  return `${secs}s`;
}

function formatClock(date: Date): string {
  return date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

function formatDateTime(date: Date): string {
  return `${date.toLocaleDateString([], {
    month: "short",
    day: "numeric",
  })} · ${formatClock(date)}`;
}

function runTone(status: CodeRunStatus): "success" | "warning" | "danger" | "info" {
  if (status === "running") return "success";
  if (status === "starting") return "warning";
  if (status === "error") return "danger";
  return "info";
}

function RunRow({ run, now }: { run: CodeRun; now: number }) {
  const started = new Date(run.startedAt);
  const ended = run.stoppedAt ? new Date(run.stoppedAt) : null;
  const endMs = ended ? ended.getTime() : now;
  const duration = Math.max(0, Math.floor((endMs - started.getTime()) / 1000));
  const label =
    run.status === "error" ? "Failed" : RUN_LABEL[run.status];

  return (
    <li className="flex items-start gap-3 rounded-[10px] px-2.5 py-2 transition-colors hover:bg-[var(--rocko-hover-fill)]">
      <StatusPill tone={runTone(run.status)}>{label}</StatusPill>
      <div className="min-w-0 flex-1">
        <p className="truncate text-[12.5px] font-medium text-[var(--rocko-ink-soft)]">
          {formatDateTime(started)}
        </p>
        <p className="mt-0.5 text-[11px] tabular-nums text-[var(--rocko-muted)]">
          {ended
            ? `${formatClock(started)} → ${formatClock(ended)}`
            : `Started ${formatClock(started)}`}
          {" · "}
          {run.status === "starting" ? "setup" : formatDuration(duration)}
        </p>
      </div>
    </li>
  );
}

export function CodeConsole({
  workspaceId,
  runStatus,
  active = true,
  onStop,
}: {
  workspaceId: string;
  runStatus: CodeRunStatus;
  active?: boolean;
  onStop?: () => void;
}) {
  const [log, setLog] = useState("");
  const [runs, setRuns] = useState<CodeRun[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [nonce, setNonce] = useState(0);
  const [now, setNow] = useState(() => Date.now());
  const [workflowsOpen, setWorkflowsOpen] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);
  const [clearing, setClearing] = useState(false);
  const logRef = useRef<HTMLPreElement>(null);

  useEffect(() => {
    if (!active) return;
    let cancelled = false;
    let inFlight = false;
    const refresh = async () => {
      if (inFlight) return;
      inFlight = true;
      try {
        const [logPayload, runPayload] = await Promise.all([
          loadCodeRunLogs(workspaceId),
          loadCodeRuns(workspaceId).catch(() => null),
        ]);
        if (!cancelled) {
          setLog(logPayload.log);
          if (runPayload) setRuns(runPayload.runs);
          setError(null);
        }
      } catch (loadError) {
        if (!cancelled) {
          setError(
            loadError instanceof Error
              ? loadError.message
              : "Could not load the app output.",
          );
        }
      } finally {
        inFlight = false;
        if (!cancelled) setLoading(false);
      }
    };
    void refresh();
    const timer = window.setInterval(() => void refresh(), 3_000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [active, nonce, workspaceId]);

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1_000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    if (!confirmClear) return;
    const timer = window.setTimeout(() => setConfirmClear(false), 4_000);
    return () => window.clearTimeout(timer);
  }, [confirmClear]);

  useEffect(() => {
    const element = logRef.current;
    if (element) element.scrollTop = element.scrollHeight;
  }, [log]);

  const running = runStatus === "running" || runStatus === "starting";
  const activeRun =
    runs.find((run) => run.status === "running") ??
    runs.find((run) => run.status === "starting") ??
    null;
  const activeSince = activeRun?.readyAt
    ? Date.parse(activeRun.readyAt)
    : activeRun
      ? Date.parse(activeRun.startedAt)
      : null;
  const uptime =
    runStatus === "running" && activeSince
      ? Math.max(0, Math.floor((now - activeSince) / 1000))
      : 0;
  const pastRuns = runs.filter((run) => !isActiveRun(run));
  const body = stripAnsi(log);

  const handleClear = async () => {
    if (!confirmClear) {
      setConfirmClear(true);
      return;
    }
    setConfirmClear(false);
    setClearing(true);
    try {
      await clearCodeRuns(workspaceId);
      setRuns((current) => current.filter(isActiveRun));
      setNonce((value) => value + 1);
    } catch (clearError) {
      setError(
        clearError instanceof Error
          ? clearError.message
          : "Could not clear past runs.",
      );
    } finally {
      setClearing(false);
    }
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col bg-[var(--rocko-bg)]">
      <div className="flex h-9 shrink-0 items-center gap-1.5 border-b border-[var(--rocko-hairline)] pl-3 pr-2">
        <span className="flex min-w-0 items-center gap-2 text-[11px] text-[var(--rocko-muted)]">
          <span
            aria-hidden
            className={cn(
              "inline-flex size-1.5 shrink-0 rounded-full",
              runStatus === "running"
                ? "bg-[var(--rocko-success)]"
                : runStatus === "starting"
                  ? "bg-[var(--rocko-warning)]"
                  : runStatus === "error"
                    ? "bg-[var(--rocko-danger)]"
                    : "bg-[var(--rocko-ghost)]",
            )}
          />
          <span className="truncate">{RUN_LABEL[runStatus]}</span>
          {runStatus === "running" && uptime > 0 ? (
            <span className="shrink-0 tabular-nums text-[var(--rocko-faint)]">
              {formatDuration(uptime)}
            </span>
          ) : null}
        </span>
        <span className="min-w-0 flex-1" />
        <Button
          type="button"
          design="ghost"
          size="xs"
          icon={Workflow}
          className="h-7 gap-1 px-2 text-[11px] text-[var(--rocko-mid)]"
          onClick={() => setWorkflowsOpen(true)}
        >
          Workflows
        </Button>
        <Button
          type="button"
          design="ghost"
          size="xs"
          icon={Trash2}
          className={cn(
            "h-7 gap-1 px-2 text-[11px]",
            confirmClear
              ? "text-[var(--rocko-danger-text)]"
              : "text-[var(--rocko-mid)]",
          )}
          disabled={pastRuns.length === 0 || clearing}
          title="Clear completed runs and their output"
          onClick={() => void handleClear()}
        >
          {clearing
            ? "Clearing…"
            : confirmClear
              ? "Confirm clear"
              : "Clear past runs"}
        </Button>
        {running && onStop ? (
          <IconButton
            design="ghost"
            size="xs"
            aria-label="Stop the app"
            title="Stop"
            onClick={onStop}
          >
            <Square className="size-3" strokeWidth={2} />
          </IconButton>
        ) : null}
        <IconButton
          design="ghost"
          size="xs"
          aria-label="Refresh output"
          title="Refresh output"
          onClick={() => setNonce((value) => value + 1)}
        >
          <RefreshCw className="size-3.5" strokeWidth={2} />
        </IconButton>
      </div>
      {error ? (
        <p className="border-b border-[var(--rocko-danger-border)] bg-[var(--rocko-danger-tint)] px-3.5 py-2 text-[11.5px] text-[var(--rocko-danger-text)]">
          {error}
        </p>
      ) : null}
      <pre
        ref={logRef}
        className="min-h-0 flex-1 overflow-auto overscroll-contain whitespace-pre-wrap break-words bg-[var(--rocko-bg)] px-3.5 py-3 font-mono text-[11px] leading-[1.65] text-[var(--rocko-fg)]"
      >
        {body ||
          (loading
            ? "Loading app output…"
            : runStatus === "stopped"
              ? "The app is stopped. Start it to stream its output here."
              : "No console output yet.")}
      </pre>

      <RockoModal
        open={workflowsOpen}
        onClose={() => setWorkflowsOpen(false)}
        labelledBy="code-workflows-title"
        className="max-w-[520px] p-5"
      >
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h2
              id="code-workflows-title"
              className="text-[14px] font-medium leading-none text-[var(--rocko-fg)]"
            >
              Workflows
            </h2>
            <p className="mt-1.5 text-[12px] leading-snug text-[var(--rocko-muted)]">
              Each start to stop is one run.
            </p>
          </div>
          <span className={cn(MICRO_LABEL, "shrink-0 pt-0.5")}>
            {runs.length} {runs.length === 1 ? "run" : "runs"}
          </span>
        </div>
        <div className="mt-3 max-h-[45vh] overflow-auto">
          {runs.length === 0 ? (
            <EmptyState
              compact
              icon={Workflow}
              title="No runs yet. Start the app to record one."
            />
          ) : (
            <ul className="space-y-0.5">
              {runs.map((run) => (
                <RunRow key={run.id} run={run} now={now} />
              ))}
            </ul>
          )}
        </div>
      </RockoModal>
    </div>
  );
}
