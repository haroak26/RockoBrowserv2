import { memo } from "react";
import { MarkdownText } from "../MarkdownText";
import type { RockbotTurnView } from "./turnMachine";
import { usePacedText } from "./usePacedText";
import { cn } from "@/lib/utils";

export const RockbotAnswerBlock = memo(function RockbotAnswerBlock({
  answer,
  className,
}: {
  answer: RockbotTurnView["answer"];
  className?: string;
}) {
  const text = answer.text.trim();
  const visible = usePacedText(answer.text, answer.streaming);
  if (!text) return null;
  return (
    <div className={cn("min-w-0", className)}>
      <div className="relative min-w-0">
        <MarkdownText text={visible} />
        {answer.streaming && (
          <span
            aria-hidden
            className="ml-0.5 inline-block h-[1em] w-[2px] animate-pulse translate-y-[2px] bg-[var(--rocko-fg)]"
          />
        )}
      </div>
      {answer.citations.length > 0 && (
        <div className="mt-3 flex flex-wrap gap-1.5">
          {answer.citations.map((citation, index) => (
            <a
              key={`${citation.url}-${index}`}
              href={citation.url}
              target="_blank"
              rel="noreferrer noopener"
              className="inline-flex max-w-[280px] items-center rounded-[6px] border border-[var(--rocko-line)] bg-[var(--rocko-hover-fill)] px-2 py-1 text-[10.5px] font-medium text-[var(--rocko-mid-soft)] transition-colors hover:text-[var(--rocko-fg)]"
            >
              <span className="truncate">
                [{index + 1}] {citation.title}
              </span>
            </a>
          ))}
        </div>
      )}
    </div>
  );
});
