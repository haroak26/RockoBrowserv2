import type { PendingAction, PendingInput } from "@shared/rocko-v16/events";
import { ArrowUpRight, Box } from "lucide-react";
import type { TurnV16View } from "./turnMachine";
import { WorkBlock } from "./WorkBlock";
import { AnswerBlock } from "./AnswerBlock";
import { NoticeBar } from "./NoticeBar";
import { ReasoningRow } from "./ReasoningRow";

export function TurnView({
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
  return (
    <div className="min-w-0">
      {view.lane === "direct" && view.turnReasoning.length > 0 && (
        <ul className="m-0 mb-2 p-0">
          {view.turnReasoning.map((reasoning) => (
            <ReasoningRow key={reasoning.id} reasoning={reasoning} />
          ))}
        </ul>
      )}
      {view.lane === "work" && (
        <WorkBlock
          view={view}
          live={live}
          expandWork={expandWork}
          onConfirm={onConfirm}
          onInput={onInput}
        />
      )}
      {view.notices.length > 0 && (
        <div className="mt-2 space-y-1.5">
          {view.notices.map((notice, index) => (
            <NoticeBar key={`${notice.code ?? "notice"}-${index}`} level={notice.level} text={notice.text} />
          ))}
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
              <ArrowUpRight className="size-3.5 shrink-0 text-[var(--rocko-faint)]" strokeWidth={2} />
            </a>
          ))}
        </div>
      )}
      {view.artifacts.length > 0 && (
        <div className="mt-2 space-y-1.5">
          {view.artifacts.map((artifact) => (
            <a
              key={artifact.id}
              href={artifact.editorUrl ?? artifact.nativeUrl ?? artifact.downloadUrl ?? artifact.previewUrl ?? "#"}
              target="_blank"
              rel="noreferrer noopener"
              className="flex items-center gap-2.5 rounded-[10px] border border-[var(--rocko-border)] bg-[var(--rocko-surface)] px-3 py-2 text-[12.5px] text-[var(--rocko-ink-soft)] shadow-xs transition-colors hover:bg-[var(--rocko-hover-fill)]"
            >
              <Box className="size-3.5 shrink-0 text-[var(--rocko-mid)]" strokeWidth={1.8} />
              <span className="min-w-0 flex-1 truncate font-medium">{artifact.title}</span>
              <span className="shrink-0 text-[10.5px] uppercase tracking-[0.04em] text-[var(--rocko-faint)]">
                {artifact.status}
              </span>
            </a>
          ))}
        </div>
      )}
      {view.error && (
        <div className="mt-3">
          <NoticeBar level="error" text={view.error.message} />
        </div>
      )}
      <AnswerBlock answer={view.answer} />
    </div>
  );
}
