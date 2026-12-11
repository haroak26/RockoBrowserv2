import { memo, useCallback } from "react";
import { cn } from "@/lib/utils";
import { ArrowUpRight, Code2, RotateCcw } from "lucide-react";
import type { PermissionDecision } from "@shared/rockbot/events";
import type { RockbotTurnView as RockbotTurnState } from "./turnMachine";
import { TaskCard } from "./TaskCard";
import { CommentaryLine } from "./CommentaryLine";
import { PermissionsStandalone } from "./PermissionsStandalone";
import { RockbotAnswerBlock } from "./AnswerBlock";
import { ComputerPanel } from "./ComputerPanel";
import { Deliverables } from "./Deliverables";

export const RockbotTurnView = memo(function RockbotTurnViewComponent({
  view,
  live,
  onPermission,
  onInput,
  onRetry,
}: {
  view: RockbotTurnState;
  live: boolean;
  onPermission: (permissionId: string, decision: PermissionDecision) => Promise<void>;
  onInput: (requestId: string, answer: string) => Promise<void>;
  onRetry?: () => void;
}) {
  const permissionHandledByTask = Boolean(
    view.permission?.taskId && view.tasks[view.permission.taskId],
  );
  const inputHandledByTask = Boolean(
    view.inputRequest?.taskId && view.tasks[view.inputRequest.taskId],
  );
  const visibleTimeline = view.timeline.filter((item) => {
    if (item.kind === "task") {
      const task = view.tasks[item.id];
      if (!task) return false;
      if (task.status === "skipped" || task.status === "pending") return false;
      return true;
    }
    const commentary = view.commentary[item.id];
    return Boolean(commentary && (commentary.text.trim() || !commentary.streaming));
  });
  const empty =
    visibleTimeline.length === 0 && !view.answer.text && !view.error;
  const computerActive = Boolean(
    view.computer &&
      live &&
      (view.computer.status === "live" || view.computer.status === "starting"),
  );
  const confirmPermission = useCallback(
    (decision: PermissionDecision) =>
      view.permission
        ? onPermission(view.permission.id, decision)
        : Promise.resolve(),
    [onPermission, view.permission],
  );
  const answerInput = useCallback(
    (answer: string) =>
      view.inputRequest
        ? onInput(view.inputRequest.id, answer)
        : Promise.resolve(),
    [onInput, view.inputRequest],
  );

  return (
    <div
      className={cn(
        "min-w-0",
        computerActive &&
          "lg:grid lg:grid-cols-[minmax(0,360px)_minmax(0,1fr)] lg:items-start lg:gap-4",
      )}
    >
      <div className="min-w-0">
      {empty && live && (
        <div
          className="flex items-center gap-2 py-2 text-[var(--rocko-mid-soft)]"
          role="status"
          aria-label="Working through it"
        >
          <span aria-hidden className="marco-thinking-grid">
            <span />
            <span />
            <span />
            <span />
          </span>
          <span className="rocko-task-pulse text-[15px] leading-[1.7]">Working through it</span>
        </div>
      )}

      <div className={visibleTimeline.length > 1 ? "space-y-1" : undefined}>
        {visibleTimeline.map((item) => {
          if (item.kind === "commentary") {
            const commentary = view.commentary[item.id];
            return commentary ? (
              <CommentaryLine key={item.id} commentary={commentary} />
            ) : null;
          }
          const task = view.tasks[item.id];
          return task ? (
            <TaskCard
              key={task.id}
              task={task}
              commentary={view.commentary}
              live={live}
              permission={view.permission}
              inputRequest={view.inputRequest}
              onPermission={confirmPermission}
              onInput={answerInput}
            />
          ) : null;
        })}
      </div>

      {view.permission && !permissionHandledByTask && (
        <PermissionsStandalone
          permission={view.permission}
          onDecide={(decision) => onPermission(view.permission!.id, decision)}
        />
      )}
      {view.inputRequest && !inputHandledByTask && (
        <div className="mt-3 rounded-[12px] border border-[var(--rocko-border)] bg-[var(--rocko-surface)] p-3.5 shadow-xs">
          <p className="text-[13px] leading-[1.4] text-[var(--rocko-ink-soft)]">
            {view.inputRequest.question}
          </p>
          <div className="mt-2.5 flex flex-wrap gap-1.5">
            {view.inputRequest.options.map((option) => (
              <button
                key={option}
                type="button"
                onClick={() => onInput(view.inputRequest!.id, option)}
                className="rounded-[8px] border border-[var(--rocko-border)] bg-[var(--rocko-hover-fill)] px-2.5 py-1.5 text-[12px] text-[var(--rocko-ink-soft)] transition-colors hover:bg-[var(--rocko-soft)]"
              >
                {option}
              </button>
            ))}
          </div>
        </div>
      )}

      {view.connectors.length > 0 && (
        <div className="mt-2 space-y-1.5">
          {view.connectors.map((connector) => (
            <a
              key={connector.toolkit}
              href={connector.url ?? "/build/connectors"}
              className="flex items-center gap-2.5 rounded-[10px] border border-[var(--rocko-border)] bg-[var(--rocko-surface)] px-3 py-2 text-[12.5px] text-[var(--rocko-ink-soft)] shadow-xs transition-colors hover:bg-[var(--rocko-hover-fill)]"
            >
              <span className="min-w-0 flex-1">
                <span className="block font-medium">Connect {connector.name}</span>
                <span className="mt-0.5 block truncate text-[11.5px] text-[var(--rocko-muted)]">
                  {connector.reason}
                </span>
              </span>
              <ArrowUpRight
                className="size-3.5 shrink-0 text-[var(--rocko-faint)]"
                strokeWidth={2}
              />
            </a>
          ))}
        </div>
      )}

      {view.handoff && (
        <a
          href={`${view.handoff.href}${view.handoff.chatId ? `?fromChat=${encodeURIComponent(view.handoff.chatId)}` : ""}`}
          className="mt-2 flex items-center gap-2.5 rounded-[10px] border border-[var(--rocko-border)] bg-[var(--rocko-surface)] px-3 py-2 text-[12.5px] text-[var(--rocko-ink-soft)] shadow-xs transition-colors hover:bg-[var(--rocko-hover-fill)]"
        >
          <span className="grid size-7 shrink-0 place-items-center rounded-[8px] bg-[var(--rocko-fill)] text-[var(--rocko-mid)]">
            <Code2 className="size-3.5" strokeWidth={1.8} />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block font-medium">Sent to Rocko Code</span>
            <span className="mt-0.5 block truncate text-[11.5px] text-[var(--rocko-muted)]">
              {view.handoff.appName}
              {view.handoff.summary ? ` · ${view.handoff.summary}` : ""}
            </span>
          </span>
          <ArrowUpRight
            className="size-3.5 shrink-0 text-[var(--rocko-faint)]"
            strokeWidth={2}
          />
        </a>
      )}

      {view.error && (
        <div className="mt-2 flex min-w-0 items-start gap-2 rounded-[10px] border border-[var(--rocko-danger-border)] bg-[var(--rocko-danger-tint)] px-3 py-2">
          <p className="min-w-0 flex-1 break-words text-[12.5px] leading-[1.5] text-[var(--rocko-danger-text)] [overflow-wrap:anywhere]">
            {view.error.message}
          </p>
          {view.error.recoverable && onRetry && (
            <button
              type="button"
              onClick={onRetry}
              className="inline-flex shrink-0 items-center gap-1 rounded-[6px] px-1.5 py-1 text-[10.5px] font-medium text-[var(--rocko-danger-text)] transition-colors hover:bg-[var(--rocko-danger-tint)]"
            >
              <RotateCcw className="size-3" strokeWidth={2} />
              Retry
            </button>
          )}
        </div>
      )}

      <RockbotAnswerBlock
        answer={view.answer}
        className={visibleTimeline.length > 0 ? "mt-1" : undefined}
      />
      {!live && !view.answer.streaming && view.files.length > 0 ? (
        <Deliverables files={view.files} />
      ) : null}
      </div>

      {view.computer ? (
        <div className={cn("min-w-0", computerActive && "mt-3 lg:mt-0 lg:sticky lg:top-4")}>
          <ComputerPanel computer={view.computer} live={live} />
        </div>
      ) : null}
    </div>
  );
});
