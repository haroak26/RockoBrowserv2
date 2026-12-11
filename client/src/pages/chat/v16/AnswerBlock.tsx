import { memo, useEffect, useState } from "react";
import { Check, Copy, ShieldAlert, ShieldCheck } from "lucide-react";
import { IconButton } from "@/components/button";
import { cn } from "@/lib/utils";
import { MarkdownText } from "../MarkdownText";
import type { TurnV16View } from "./turnMachine";

export const AnswerBlock = memo(function AnswerBlock({
  answer,
  verification,
}: {
  answer: TurnV16View["answer"];
  verification?: "verified" | "partial" | "unverified";
}) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(false), 1_400);
    return () => window.clearTimeout(timer);
  }, [copied]);
  const text = answer.text.trim();
  if (!text && !answer.streaming) return null;
  const badge = verification ?? answer.verification;
  return (
    <div className="mt-5 min-w-0">
      {text ? (
        <div className="relative min-w-0">
          <MarkdownText text={answer.text} />
          {answer.streaming && (
            <span
              aria-hidden
              className="ml-0.5 inline-block h-[1em] w-[2px] animate-pulse translate-y-[2px] bg-[var(--rocko-fg)]"
            />
          )}
        </div>
      ) : (
        <p className="text-[15px] leading-[1.75] text-[var(--rocko-mid-soft)]">
          Answering
          <span className="ml-0.5 inline-block h-[1em] w-[2px] animate-pulse translate-y-[2px] bg-[var(--rocko-mid)]" />
        </p>
      )}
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
      <div className="mt-3 flex items-center gap-1.5">
        {text && (
          <IconButton
            design="ghost"
            size="xs"
            aria-label={copied ? "Copied" : "Copy answer"}
            onClick={() => {
              void navigator.clipboard
                ?.writeText(answer.text)
                .then(() => setCopied(true))
                .catch(() => setCopied(false));
            }}
            className="text-[var(--rocko-faint)] hover:text-[var(--rocko-fg)]"
          >
            {copied ? <Check className="size-3.5" strokeWidth={2} /> : <Copy className="size-3.5" strokeWidth={1.8} />}
          </IconButton>
        )}
        {badge === "partial" && (
          <span className="inline-flex items-center gap-1 text-[10.5px] font-medium text-[var(--rocko-warning-text)]">
            <ShieldAlert className="size-3" strokeWidth={2} />
            Partly verified
          </span>
        )}
        {badge === "unverified" && (
          <span className="inline-flex items-center gap-1 text-[10.5px] font-medium text-[var(--rocko-muted)]">
            <ShieldCheck className="size-3" strokeWidth={2} />
            Unverified
          </span>
        )}
        {badge === "verified" && text && (
          <span className={cn("inline-flex items-center gap-1 text-[10.5px] font-medium text-[var(--rocko-muted)]")}>
            <ShieldCheck className="size-3" strokeWidth={2} />
            Verified
          </span>
        )}
      </div>
    </div>
  );
});
