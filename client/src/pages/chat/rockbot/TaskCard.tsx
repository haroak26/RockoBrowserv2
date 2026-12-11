import { memo, useEffect, useRef, useState } from "react";
import { ChevronDown } from "lucide-react";
import { cn } from "@/lib/utils";
import type { PermissionDecision } from "@shared/rockbot/events";
import type {
  RockbotInputView,
  RockbotPermissionView,
  RockbotTaskEntry,
  RockbotTaskView,
} from "./turnMachine";
import { secondsLabel } from "./labels";
import { ThinkingRow } from "./ThinkingRow";
import { ToolRow } from "./ToolRow";
import { CommentaryLine } from "./CommentaryLine";
import { FileCard } from "./FileCard";
import { PermissionCard } from "./PermissionCard";
import { InputRequestCard } from "./InputRequestCard";

function rowTone(entry: RockbotTaskEntry, task: RockbotTaskView): string {
  if (entry.kind === "thinking") {
    return task.thinking[entry.id]?.streaming
      ? "animate-pulse bg-[var(--rocko-accent)]"
      : "bg-[var(--rocko-ghost)]";
  }
  if (entry.kind === "tool") {
    const tool = task.tools[entry.id];
    if (tool?.status === "running" || tool?.status === "preparing") {
      return "animate-pulse bg-[var(--rocko-accent)]";
    }
    if (tool?.status === "error") return "bg-[var(--rocko-danger)]";
  }
  return "bg-[var(--rocko-ghost)]";
}

export const TaskCard = memo(function TaskCard({
  task,
  commentary,
  live,
  permission,
  inputRequest,
  onPermission,
  onInput,
}: {
  task: RockbotTaskView;
  commentary: Record<string, { text: string; streaming: boolean; kind: string }>;
  live: boolean;
  permission?: RockbotPermissionView;
  inputRequest?: RockbotInputView;
  onPermission: (decision: PermissionDecision) => Promise<void>;
  onInput: (answer: string) => Promise<void>;
}) {
  const running = task.status === "running";
  const failed = task.status === "failed";
  const waiting = Boolean(
    (permission && permission.taskId === task.id) ||
      (inputRequest && inputRequest.taskId === task.id),
  );
  const active = live && (running || waiting);
  const manual = useRef(false);
  const [open, setOpen] = useState(active);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!live) {
      if (!manual.current) setOpen(false);
      return;
    }
    if (active) {
      manual.current = false;
      setOpen(true);
      return;
    }
    if (!manual.current) setOpen(false);
  }, [active, live]);
  useEffect(() => {
    if (!running) return;
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 1_000);
    return () => window.clearInterval(timer);
  }, [running]);

  const rows = task.entries.filter((entry) => {
    if (entry.kind === "thinking") {
      const thinking = task.thinking[entry.id];
      return Boolean(
        thinking && (thinking.text.trim() || (thinking.streaming && live)),
      );
    }
    if (entry.kind === "tool") return Boolean(task.tools[entry.id]);
    if (entry.kind === "file") {
      return task.files.some(
        (file) => `${file.path}:${file.display_name}` === entry.id,
      );
    }
    const note = commentary[entry.id];
    return Boolean(note && note.text.trim());
  });
  const stepCount = task.entries.filter(
    (entry) => entry.kind === "tool" || entry.kind === "file",
  ).length;
  const duration = secondsLabel(
    running ? now - (task.startedAt ?? now) : task.durationMs,
  );
  const meta = [
    stepCount > 0
      ? `${stepCount} ${stepCount === 1 ? "step" : "steps"}`
      : "",
    duration,
  ]
    .filter(Boolean)
    .join(" · ");

  return (
    <div className="marco-step-in min-w-0">
      <button
        type="button"
        onClick={() => {
          manual.current = true;
          setOpen((value) => !value);
        }}
        aria-expanded={open}
        aria-busy={running}
        className="-ml-2 flex min-h-[36px] w-[calc(100%+0.5rem)] min-w-0 items-center gap-2 rounded-[10px] py-1.5 pl-2 pr-0 text-left transition-colors hover:bg-[var(--rocko-hover-fill)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[color-mix(in_srgb,var(--rocko-fg)_10%,transparent)]"
      >
        <span
          className={cn(
            "min-w-0 flex-1 truncate text-[15px] font-[425] leading-[1.7]",
            running && "rocko-task-pulse",
            failed
              ? "text-[var(--rocko-danger-text)]"
              : task.status === "pending" || task.status === "skipped"
                ? "text-[var(--rocko-faint)]"
                : "text-[var(--rocko-mid-soft)]",
          )}
        >
          {task.title}
        </span>
        {waiting && (
          <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-[var(--rocko-fill)] px-2 py-[3px] text-[10.5px] font-medium leading-none text-[var(--rocko-mid-soft)]">
            <span
              aria-hidden
              className="size-1.5 animate-pulse rounded-full bg-[var(--rocko-warning)]"
            />
            Waiting for you
          </span>
        )}
        {meta && (
          <span className="min-w-[64px] shrink-0 text-right text-[10.5px] tabular-nums text-[var(--rocko-faint)]">
            {meta}
          </span>
        )}
        <ChevronDown
          aria-hidden
          className={cn(
            "size-3.5 shrink-0 text-[var(--rocko-faint)] transition-transform duration-300 ease-spring",
            open && "rotate-180",
          )}
          strokeWidth={2}
        />
      </button>
      {permission && permission.taskId === task.id && (
        <PermissionCard permission={permission} onDecide={onPermission} />
      )}
      {inputRequest && inputRequest.taskId === task.id && (
        <InputRequestCard request={inputRequest} onAnswer={onInput} />
      )}
      {open && (
        <div className="marco-trace-open mt-1">
          {rows.length > 0 ? (
            rows.map((entry, index) => {
              const first = index === 0;
              const last = index === rows.length - 1;
              return (
                <div key={`${entry.kind}-${entry.id}`} className="flex min-w-0 gap-2.5">
                  <div aria-hidden className="relative w-2.5 shrink-0">
                    {!first && (
                      <span className="absolute left-1/2 top-0 h-[14px] w-px -translate-x-1/2 bg-[var(--rocko-line-strong)]" />
                    )}
                    {!last && (
                      <span className="absolute bottom-0 left-1/2 top-[14px] w-px -translate-x-1/2 bg-[var(--rocko-line-strong)]" />
                    )}
                    <span className="absolute left-1/2 top-[14px] h-px w-[11px] -translate-y-1/2 bg-[var(--rocko-line-strong)]" />
                    <span
                      className={cn(
                        "absolute left-1/2 top-[10px] size-2 -translate-x-1/2 rounded-full ring-2 ring-[var(--rocko-bg)]",
                        rowTone(entry, task),
                      )}
                    />
                  </div>
                  <div className={cn("min-w-0 flex-1", !last && "pb-3")}>
                    {entry.kind === "thinking" ? (
                      (() => {
                        const thinking = task.thinking[entry.id];
                        return thinking ? <ThinkingRow thinking={thinking} /> : null;
                      })()
                    ) : entry.kind === "tool" ? (
                      (() => {
                        const tool = task.tools[entry.id];
                        return tool ? <ToolRow tool={tool} /> : null;
                      })()
                    ) : entry.kind === "file" ? (
                      (() => {
                        const file = task.files.find(
                          (candidate) =>
                            `${candidate.path}:${candidate.display_name}` === entry.id,
                        );
                        return file ? <FileCard file={file} /> : null;
                      })()
                    ) : (
                      (() => {
                        const note = commentary[entry.id];
                        return note ? (
                          <CommentaryLine
                            note
                            commentary={{
                              id: entry.id,
                              text: note.text,
                              streaming: note.streaming,
                              kind: "note",
                            }}
                          />
                        ) : null;
                      })()
                    )}
                  </div>
                </div>
              );
            })
          ) : (
            <p className="py-1.5 pl-5 text-[12px] leading-[1.5] text-[var(--rocko-faint)]">
              {task.status === "pending" ? "Waiting to start" : "No steps yet"}
            </p>
          )}
          {task.error && (
            <p className="mt-1.5 break-words pl-5 text-[12px] leading-[1.5] text-[var(--rocko-danger-text)] [overflow-wrap:anywhere]">
              {task.error}
            </p>
          )}

        </div>
      )}
    </div>
  );
});
