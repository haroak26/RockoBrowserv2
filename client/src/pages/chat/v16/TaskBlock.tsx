import { memo, useEffect, useRef, useState } from "react";
import { ChevronDown } from "lucide-react";
import type { StepStatus } from "@shared/rocko-v16/events";
import { cn } from "@/lib/utils";
import type { ReasoningView, StepView, TaskView } from "./turnMachine";
import { StepRow } from "./StepRow";
import { MarkdownText } from "../MarkdownText";

function seconds(value?: number): string {
  if (!value || value < 1_000) return "";
  return `${Math.max(1, Math.round(value / 1_000))}s`;
}

function meta(task: TaskView): string {
  const count = task.steps.length;
  const time = seconds(task.durationMs);
  return [
    count > 0 ? `${count} ${count === 1 ? "step" : "steps"}` : "",
    time,
  ]
    .filter(Boolean)
    .join(" · ");
}

type TaskTraceRow =
  | { kind: "step"; id: string; step: StepView }
  | { kind: "reasoning"; id: string; reasoning: ReasoningView };

function traceDotTone(row: TaskTraceRow): string {
  if (row.kind === "reasoning") {
    return row.reasoning.active
      ? "bg-[var(--rocko-accent)]"
      : "bg-[var(--rocko-ghost)]";
  }
  const status: StepStatus = row.step.status;
  if (status === "running") return "bg-[var(--rocko-accent)]";
  if (status === "error") return "bg-[var(--rocko-danger)]";
  if (status === "awaiting_confirmation" || status === "awaiting_input") {
    return "bg-[var(--rocko-warning)]";
  }
  return "bg-[var(--rocko-ghost)]";
}

function TaskReasoning({ reasoning }: { reasoning: ReasoningView }) {
  if (!reasoning.text.trim()) {
    return reasoning.active ? (
      <p className="text-[13px] leading-[1.5] text-[var(--rocko-faint)]">
        Thinking…
      </p>
    ) : null;
  }
  return (
    <MarkdownText
      text={reasoning.text}
      preserveLinkText
      className="break-words text-[var(--rocko-mid)] [overflow-wrap:anywhere] [&_p]:text-[15px] [&_p]:leading-[1.7] [&_p+p]:mt-2 [&_ul]:my-1 [&_ol]:my-1 [&_li]:my-0 [&_pre]:my-2 [&_pre]:whitespace-pre-wrap [&_pre]:break-words"
    />
  );
}

export const TaskBlock = memo(function TaskBlock({
  task,
  live,
  showReasoning,
  defaultExpanded = false,
}: {
  task: TaskView;
  live: boolean;
  showReasoning: boolean;
  defaultExpanded?: boolean;
}) {
  const active =
    live &&
    (task.status === "running" ||
      task.status === "awaiting_confirmation" ||
      task.status === "awaiting_input");
  const [open, setOpen] = useState(active || defaultExpanded);
  const manual = useRef(false);
  useEffect(() => {
    if (active) {
      manual.current = false;
      setOpen(true);
      return;
    }
    if (live) {
      if (!manual.current) setOpen(true);
      return;
    }
    if (!manual.current) setOpen(defaultExpanded);
  }, [active, defaultExpanded, live]);

  const before = task.reasoning.filter((reasoning) => !reasoning.afterStepId);
  const byStep = new Map<string, ReasoningView[]>();
  for (const reasoning of task.reasoning) {
    if (!reasoning.afterStepId) continue;
    const list = byStep.get(reasoning.afterStepId) ?? [];
    list.push(reasoning);
    byStep.set(reasoning.afterStepId, list);
  }
  const orphaned = task.reasoning.filter(
    (reasoning) =>
      reasoning.afterStepId &&
      !task.steps.some((step) => step.id === reasoning.afterStepId),
  );

  const rows: TaskTraceRow[] = [];
  if (showReasoning) {
    for (const reasoning of before) {
      rows.push({ kind: "reasoning", id: reasoning.id, reasoning });
    }
  }
  for (const step of task.steps) {
    rows.push({ kind: "step", id: step.id, step });
    if (showReasoning) {
      for (const reasoning of byStep.get(step.id) ?? []) {
        rows.push({ kind: "reasoning", id: reasoning.id, reasoning });
      }
    }
  }
  if (showReasoning) {
    for (const reasoning of orphaned) {
      rows.push({ kind: "reasoning", id: reasoning.id, reasoning });
    }
  }

  const failed = task.status === "error";

  return (
    <div className="marco-step-in min-w-0">
      <button
        type="button"
        onClick={() => {
          manual.current = true;
          setOpen((value) => !value);
        }}
        aria-expanded={open}
        className="-ml-2 flex min-h-[36px] w-[calc(100%+0.5rem)] min-w-0 items-center gap-2 rounded-[10px] py-1.5 pl-2 pr-0 text-left transition-colors hover:bg-[var(--rocko-hover-fill)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[color-mix(in_srgb,var(--rocko-fg)_10%,transparent)]"
      >
        <span
          className={cn(
            "min-w-0 flex-1 truncate overflow-hidden text-ellipsis whitespace-nowrap text-[15px] font-[425] leading-[1.7]",
            failed ? "text-[var(--rocko-danger-text)]" : "text-[var(--rocko-mid-soft)]",
          )}
        >
          {task.title}
        </span>
        {meta(task) && (
          <span className="min-w-[64px] shrink-0 text-right text-[10.5px] tabular-nums text-[var(--rocko-faint)]">
            {meta(task)}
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
      {open && (
        <div className="marco-trace-open mt-1">
          {rows.length > 0 ? (
            rows.map((row, index) => {
              const first = index === 0;
              const last = index === rows.length - 1;
              return (
                <div key={`${row.kind}-${row.id}`} className="flex min-w-0 gap-2.5">
                  <div aria-hidden className="relative w-2.5 shrink-0">
                    {!first ? (
                      <span className="absolute left-1/2 top-0 h-2.5 w-px -translate-x-1/2 bg-[var(--rocko-line-strong)]" />
                    ) : null}
                    {!last ? (
                      <span className="absolute bottom-0 left-1/2 top-2.5 w-px -translate-x-1/2 bg-[var(--rocko-line-strong)]" />
                    ) : null}
                    <span className="absolute left-1/2 top-2.5 h-px w-[11px] -translate-y-1/2 bg-[var(--rocko-line-strong)]" />
                    <span
                      className={cn(
                        "absolute left-1/2 top-[6px] size-2 -translate-x-1/2 rounded-full ring-2 ring-[var(--rocko-bg)]",
                        traceDotTone(row),
                      )}
                    />
                  </div>
                  <div className={cn("min-w-0 flex-1", !last && "pb-3")}>
                    {row.kind === "step" ? (
                      <StepRow step={row.step} />
                    ) : (
                      <TaskReasoning reasoning={row.reasoning} />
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
            <p className="mt-1.5 break-words text-[12px] leading-[1.5] text-[var(--rocko-danger-text)] [overflow-wrap:anywhere]">
              {task.error}
            </p>
          )}
        </div>
      )}
    </div>
  );
});
