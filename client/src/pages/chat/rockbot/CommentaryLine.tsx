import { memo } from "react";
import type { RockbotCommentaryView } from "./turnMachine";
import { MarkdownText } from "../MarkdownText";

export const CommentaryLine = memo(function CommentaryLine({
  commentary,
  note = false,
}: {
  commentary: RockbotCommentaryView;
  note?: boolean;
}) {
  if (!commentary.text.trim()) return null;
  if (note) {
    return (
      <div className="min-w-0">
        {commentary.text.trim() ? (
          <MarkdownText
            text={commentary.text}
            className="text-[var(--rocko-muted)] [&_p]:text-[12.5px] [&_p]:italic [&_p]:leading-[1.6]"
          />
        ) : null}
      </div>
    );
  }
  return (
    <div className="marco-step-in min-w-0 max-w-full break-words py-1 [overflow-wrap:anywhere]">
      <MarkdownText text={commentary.text} />
      {commentary.streaming && (
        <span
          aria-hidden
          className="ml-0.5 inline-block h-[1em] w-[2px] animate-pulse translate-y-[2px] bg-[var(--rocko-fg)]"
        />
      )}
    </div>
  );
});
