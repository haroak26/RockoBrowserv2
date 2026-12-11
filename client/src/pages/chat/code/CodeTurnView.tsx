import { Fragment, memo, useMemo, useState } from "react";
import { ChevronDown } from "lucide-react";
import type {
  CodeAgentPart,
  CodeCompactionPart,
  CodeFilePart,
  CodePatchPart,
  CodeReasoningPart,
  CodeRetryPart,
  CodeSubtaskPart,
  CodeTodo,
} from "@shared/rocko-code/types";
import { cn } from "@/lib/utils";
import { MarkdownText } from "../MarkdownText";
import { CodePlanCard } from "./CodePlanCard";
import { CodeToolRow } from "./CodeToolRow";
import {
  buildCodeAssistantBlocks,
  codeBlocksHaveRunningPart,
  codeMessageIsLive,
  codeTranscriptHasVisibleContent,
  codeTranscriptItems,
  type CodeAssistantBlock,
  type CodeAssistantTranscriptItem,
  type CodeUserTranscriptItem,
} from "./code-transcript";
import type { CodeView } from "./code-turn-machine";

function durationLabel(start?: number, end?: number): string {
  if (!start) return "";
  const ms = Math.max(0, (end ?? Date.now()) - start);
  if (ms < 1_000) return "";
  return `${Math.max(1, Math.round(ms / 1_000))}s`;
}

export function CodeUserPrompt({ item }: { item: CodeUserTranscriptItem }) {
  return (
    <div className="group/message flex min-w-0 max-w-full flex-col items-end">
      <div className="min-w-0 max-w-[85%] break-words rounded-[calc(var(--rocko-radius)-7px)] rounded-br-[6px] bg-[var(--rocko-soft)] px-3.5 py-2 text-[15px] leading-[1.55] text-[var(--rocko-fg)] sm:max-w-[75%]">
        {item.text ? (
          <p className="whitespace-pre-wrap [overflow-wrap:anywhere]">
            {item.text}
          </p>
        ) : null}
        {item.attachments.length > 0 && (
          <div className={cn("flex flex-wrap gap-1.5", item.text && "mt-2")}>
            {item.attachments.map((attachment) =>
              attachment.mime.startsWith("image/") ? (
                <a
                  key={attachment.id}
                  href={attachment.url}
                  target="_blank"
                  rel="noreferrer"
                  className="block overflow-hidden rounded-[8px] border border-[var(--rocko-border)]"
                >
                  <img
                    src={attachment.url}
                    alt={attachment.filename ?? "Attachment"}
                    className="max-h-[150px] max-w-[220px] object-cover"
                  />
                </a>
              ) : (
                <span
                  key={attachment.id}
                  className="flex max-w-[220px] items-center truncate rounded-[8px] bg-[var(--rocko-surface)] px-2 py-1 text-[11px] text-[var(--rocko-mid)]"
                >
                  {attachment.filename ?? "File"}
                </span>
              ),
            )}
          </div>
        )}
      </div>
    </div>
  );
}

function CodeReasoningRow({ part, live }: { part: CodeReasoningPart; live: boolean }) {
  const [open, setOpen] = useState(false);
  const text = part.text.trim();
  const active = live && !part.time?.end;
  const duration = durationLabel(part.time?.start, part.time?.end);
  if (!text && !active) return null;
  return (
    <div className="min-w-0">
      <button
        type="button"
        onClick={() => {
          if (text) setOpen((value) => !value);
        }}
        aria-expanded={text ? open : undefined}
        className="group flex min-h-[28px] w-full min-w-0 items-center gap-2 rounded-[6px] py-0.5 text-left text-[12px] text-[var(--rocko-muted)] transition-colors hover:bg-[var(--rocko-hover-fill)]"
      >
        <span
          aria-hidden
          className={cn(
            "size-1.5 shrink-0 rounded-full",
            active ? "animate-pulse bg-[var(--rocko-accent)]" : "bg-[var(--rocko-ghost)]",
          )}
        />
        <span className={cn("min-w-0 flex-1 truncate", active && "rocko-task-pulse")}>
          {active ? "Thinking…" : `Thought${duration ? ` for ${duration}` : " it through"}`}
        </span>
        {text && (
          <ChevronDown
            aria-hidden
            className={cn(
              "size-3.5 shrink-0 text-[var(--rocko-ghost)] transition-transform duration-300 ease-spring",
              open && "rotate-180",
            )}
            strokeWidth={2}
          />
        )}
      </button>
      {open && text && (
        <div className="mb-1 ml-[14px] max-h-64 overflow-auto whitespace-pre-wrap break-words rounded-[8px] bg-[var(--rocko-hover-fill)] px-3 py-2 text-[11.5px] leading-[1.6] text-[var(--rocko-muted)] [overflow-wrap:anywhere]">
          {text}
        </div>
      )}
    </div>
  );
}

function CodePatchRow({ part }: { part: CodePatchPart }) {
  return (
    <p className="py-0.5 text-[11.5px] leading-[1.5] text-[var(--rocko-faint)]">
      Changed {part.files.length} {part.files.length === 1 ? "file" : "files"}
    </p>
  );
}

function CodeSubtaskRow({ part }: { part: CodeSubtaskPart }) {
  return (
    <p className="py-0.5 text-[11.5px] leading-[1.5] text-[var(--rocko-muted)]">
      Delegated: {part.description}
    </p>
  );
}

function CodeCompactionRow({ part }: { part: CodeCompactionPart }) {
  return (
    <p className="py-0.5 text-[11.5px] leading-[1.5] text-[var(--rocko-faint)]">
      {part.auto ? "Compacted the conversation" : "Compaction complete"}
    </p>
  );
}

function CodeRetryRow({ part }: { part: CodeRetryPart }) {
  return (
    <p className="py-0.5 text-[11.5px] leading-[1.5] text-[var(--rocko-warning-text)]">
      Retrying ({part.attempt}){part.error?.message ? ` · ${part.error.message}` : ""}
    </p>
  );
}

function CodeFileRow({ part }: { part: CodeFilePart }) {
  return (
    <p className="py-0.5 text-[11.5px] leading-[1.5] text-[var(--rocko-muted)]">
      Attached {part.filename ?? "a file"}
    </p>
  );
}

function CodeAgentRow({ part }: { part: CodeAgentPart }) {
  return (
    <p className="py-0.5 text-[11.5px] leading-[1.5] text-[var(--rocko-faint)]">
      Used {part.name}
    </p>
  );
}

function CodeBlock({ block, live }: { block: CodeAssistantBlock; live: boolean }) {
  switch (block.kind) {
    case "text":
      return <MarkdownText text={block.text} className="min-w-0" />;
    case "reasoning":
      return <CodeReasoningRow part={block.part} live={live} />;
    case "tool":
      return <CodeToolRow tool={block.part} />;
    case "patch":
      return <CodePatchRow part={block.part} />;
    case "subtask":
      return <CodeSubtaskRow part={block.part} />;
    case "compaction":
      return <CodeCompactionRow part={block.part} />;
    case "retry":
      return <CodeRetryRow part={block.part} />;
    case "file":
      return <CodeFileRow part={block.part} />;
    case "agent":
      return <CodeAgentRow part={block.part} />;
    default:
      return null;
  }
}

const CodeAssistantMessage = memo(function CodeAssistantMessage({
  item,
}: {
  item: CodeAssistantTranscriptItem;
}) {
  const live = codeMessageIsLive(item.message);
  const blocks = useMemo(
    () => buildCodeAssistantBlocks(item.message.parts, live),
    [item.message.parts, live],
  );
  const error =
    item.message.info.role === "assistant" ? item.message.info.error : undefined;
  const errorMessage = error?.message || error?.data?.message;
  if (blocks.length === 0 && !errorMessage) return null;
  return (
    <div className="min-w-0 space-y-1.5">
      {blocks.map((block) => (
        <CodeBlock key={`${block.kind}-${block.id}`} block={block} live={live} />
      ))}
      {errorMessage && (
        <p className="rounded-[10px] border border-[var(--rocko-danger-border)] bg-[var(--rocko-danger-tint)] px-3 py-2 text-[12px] leading-[1.5] text-[var(--rocko-danger-text)]">
          {errorMessage}
        </p>
      )}
    </div>
  );
});

export const CodeTurnView = memo(function CodeTurnView({
  view,
  live,
  brief,
  plan,
  hideStagePrompts = false,
}: {
  view: CodeView;
  live: boolean;
  brief?: string;
  plan?: CodeTodo[];
  hideStagePrompts?: boolean;
}) {
  const items = useMemo(
    () => codeTranscriptItems(view, { brief, hideStagePrompts }),
    [brief, hideStagePrompts, view],
  );
  const last = items[items.length - 1];
  const lastBlocks =
    last?.kind === "assistant"
      ? buildCodeAssistantBlocks(last.message.parts, codeMessageIsLive(last.message))
      : [];
  const lastIsActive =
    last?.kind === "assistant" &&
    lastBlocks.length > 0 &&
    (codeMessageIsLive(last.message) || codeBlocksHaveRunningPart(lastBlocks));
  const showWorking = live && !lastIsActive;
  const visible = codeTranscriptHasVisibleContent(items);
  const planNode = plan && plan.length > 0 ? <CodePlanCard todos={plan} /> : null;
  const planIndex = items.findIndex((item) => item.kind === "user");

  return (
    <div className="min-w-0 space-y-2">
      {planIndex === -1 ? planNode : null}
      {items.map((item, index) => {
        if (item.kind === "user") {
          return (
            <Fragment key={item.id}>
              <div className={index === 0 ? "mb-1" : "mt-3"}>
                <CodeUserPrompt item={item} />
              </div>
              {index === planIndex ? planNode : null}
            </Fragment>
          );
        }
        return <CodeAssistantMessage key={item.id} item={item} />;
      })}
      {view.error && (
        <div className="rounded-[10px] border border-[var(--rocko-danger-border)] bg-[var(--rocko-danger-tint)] px-3 py-2 text-[12.5px] leading-[1.5] text-[var(--rocko-danger-text)]">
          {view.error}
        </div>
      )}
      {showWorking && (
        <div className="flex items-center gap-2 py-1 text-[var(--rocko-mid-soft)]" role="status">
          <span aria-hidden className="marco-thinking-grid">
            <span />
            <span />
            <span />
            <span />
          </span>
          <span className="rocko-task-pulse text-[13.5px] leading-[1.7]">
            {view.status === "retry" && view.retryMessage ? view.retryMessage : "Working on it"}
          </span>
        </div>
      )}
      {!visible && !live && !view.error && (
        <p className="py-1 text-[12px] leading-[1.5] text-[var(--rocko-faint)]">
          No conversation yet.
        </p>
      )}
    </div>
  );
});
