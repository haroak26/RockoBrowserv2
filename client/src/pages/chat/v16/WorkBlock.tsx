import { useState } from "react";
import type { PendingAction, PendingInput } from "@shared/rocko-v16/events";
import { cn } from "@/lib/utils";
import type { TurnV16View } from "./turnMachine";
import { TaskBlock } from "./TaskBlock";
import { CommentaryBlock } from "./CommentaryBlock";
import { ConfirmationCard } from "./ConfirmationCard";
import { InputCard } from "./InputCard";
import { MarkdownText } from "../MarkdownText";

export function WorkBlock({
  view,
  live,
  expandWork = false,
  onConfirm,
  onInput,
}: {
  view: TurnV16View;
  live: boolean;
  expandWork?: boolean;
  onConfirm: (action: PendingAction, approved: boolean) => Promise<void>;
  onInput: (input: PendingInput, values: Record<string, unknown>) => Promise<void>;
}) {
  const [showReasoning, setShowReasoning] = useState(false);
  const hasReasoning =
    view.turnReasoning.length > 0 ||
    Object.values(view.tasks).some((task) => task.reasoning.length > 0);
  return (
    <div className="min-w-0 space-y-1.5">
      {live && view.work.length === 0 && (
        <div className="flex items-baseline gap-1.5 py-1 text-[length:var(--rocko-answer-size)] leading-[1.75] text-[var(--rocko-fg)]">
          <span>
            {view.phase === "planning"
              ? "Let me plan this out"
              : "Working on it"}
          </span>
          <span
            aria-hidden
            className="inline-block h-[1em] w-[2px] animate-pulse translate-y-[2px] bg-[var(--rocko-fg)]"
          />
        </div>
      )}
      {hasReasoning && view.work.length > 0 && (
        <div className="flex items-center justify-end gap-3 pr-0.5">
          <button
            type="button"
            onClick={() => setShowReasoning((value) => !value)}
            className={cn(
              "rounded-[5px] px-1.5 py-1 text-[9.5px] font-medium uppercase leading-none tracking-[0.04em] transition-colors",
              showReasoning
                ? "bg-[var(--rocko-soft)] text-[var(--rocko-mid)]"
                : "text-[var(--rocko-faint)] hover:text-[var(--rocko-mid)]",
            )}
          >
            Show reasoning
          </button>
        </div>
      )}
      {showReasoning && view.turnReasoning.length > 0 && (
        <ul className="m-0 p-0">
          {view.turnReasoning.map((reasoning) => (
            <li key={reasoning.id} className="list-none">
              {reasoning.text.trim() ? (
                <MarkdownText
                  text={reasoning.text}
                  className="break-words text-[var(--rocko-mid)] [overflow-wrap:anywhere] [&_p]:text-[15px] [&_p]:leading-[1.7]"
                />
              ) : null}
            </li>
          ))}
        </ul>
      )}
      {view.work.map((item) => {
        if (item.kind === "commentary") {
          const commentary = view.commentary[item.id];
          return commentary ? (
            <CommentaryBlock key={item.id} commentary={commentary} />
          ) : null;
        }
        const task = view.tasks[item.id];
        return task ? (
          <TaskBlock
            key={item.id}
            task={task}
            live={live}
            showReasoning={showReasoning}
            defaultExpanded={expandWork}
          />
        ) : null;
      })}
      {view.confirmation && (
        <ConfirmationCard
          key={view.confirmation.id}
          action={view.confirmation}
          onApprove={() => onConfirm(view.confirmation as PendingAction, true)}
          onCancel={() => onConfirm(view.confirmation as PendingAction, false)}
        />
      )}
      {view.input && (
        <InputCard
          key={view.input.id}
          input={view.input}
          onSubmit={(values) => onInput(view.input as PendingInput, values)}
        />
      )}
    </div>
  );
}
