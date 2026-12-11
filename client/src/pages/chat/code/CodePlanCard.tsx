import { useMemo, useState } from "react";
import { Check, ChevronDown, Circle, X } from "lucide-react";
import type { CodeTodo } from "@shared/rocko-code/types";
import { CountPill, MICRO_LABEL } from "@/components/rocko";
import { cn } from "@/lib/utils";

function StatusIcon({ status }: { status: string }) {
  if (status === "completed") {
    return <Check className="size-3.5 text-[var(--rocko-success-text)]" strokeWidth={2.4} />;
  }
  if (status === "in_progress") {
    return (
      <span
        aria-hidden
        className="size-1.5 animate-pulse rounded-full bg-[var(--rocko-accent)]"
      />
    );
  }
  if (status === "cancelled") {
    return <X className="size-3.5 text-[var(--rocko-faint)]" strokeWidth={2} />;
  }
  return <Circle className="size-3.5 text-[var(--rocko-ghost)]" strokeWidth={1.8} />;
}

export function CodePlanCard({ todos }: { todos: CodeTodo[] }) {
  const [open, setOpen] = useState(true);
  const counts = useMemo(() => {
    const completed = todos.filter((todo) => todo.status === "completed").length;
    return { completed, total: todos.length };
  }, [todos]);

  if (todos.length === 0) return null;

  return (
    <section className="min-w-0">
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        aria-expanded={open}
        className="flex min-h-[28px] w-full items-center gap-2 rounded-[6px] py-0.5 text-left transition-colors hover:bg-[var(--rocko-hover-fill)]"
      >
        <span className={cn(MICRO_LABEL, "flex-1")}>Plan</span>
        <CountPill>
          {counts.completed}/{counts.total}
        </CountPill>
        <ChevronDown
          aria-hidden
          className={cn(
            "size-3.5 text-[var(--rocko-ghost)] transition-transform duration-300 ease-spring",
            open && "rotate-180",
          )}
          strokeWidth={2}
        />
      </button>
      {open && (
        <ol className="mt-1 border-l border-[var(--rocko-line-strong)] pl-3">
          {todos.map((todo) => (
            <li key={todo.id} className="flex min-w-0 items-start gap-2 py-[3px]">
              <span className="-ml-[21px] mt-[2px] grid size-4 shrink-0 place-items-center rounded-full bg-[var(--rocko-bg)]">
                <StatusIcon status={todo.status} />
              </span>
              <span
                className={cn(
                  "min-w-0 flex-1 text-[12.5px] leading-[1.45]",
                  todo.status === "completed"
                    ? "text-[var(--rocko-faint)] line-through decoration-[var(--rocko-ghost)]"
                    : todo.status === "in_progress"
                      ? "text-[var(--rocko-ink-soft)]"
                      : "text-[var(--rocko-muted)]",
                )}
              >
                {todo.content}
              </span>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
