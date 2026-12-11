import { memo } from "react";
import type { CommentaryView } from "./turnMachine";
import { MarkdownText } from "../MarkdownText";

export const CommentaryBlock = memo(function CommentaryBlock({ commentary }: { commentary: CommentaryView }) {
  if (!commentary.text.trim()) return null;
  return (
    <div className="marco-step-in min-w-0 py-1">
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
