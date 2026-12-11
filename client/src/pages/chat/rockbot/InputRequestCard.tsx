import { useState } from "react";
import { Button } from "@/components/button";
import { TextInput } from "@/components/text-input";
import type { RockbotInputView } from "./turnMachine";

export function InputRequestCard({
  request,
  onAnswer,
}: {
  request: RockbotInputView;
  onAnswer: (answer: string) => Promise<void>;
}) {
  const [value, setValue] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const answer = (next: string) => {
    if (busy || !next.trim()) return;
    setBusy(next);
    void onAnswer(next).finally(() => setBusy(null));
  };
  return (
    <div className="mt-3 rounded-[12px] border border-[var(--rocko-border)] bg-[var(--rocko-surface)] p-3.5 shadow-xs">
      <h3 className="text-[13px] font-medium leading-[1.4] text-[var(--rocko-ink-soft)]">
        {request.question}
      </h3>
      <p className="mt-0.5 text-[12px] leading-[1.5] text-[var(--rocko-muted)]">
        Choose an option or type your own answer.
      </p>
      <div className="mt-2.5 flex flex-wrap gap-1.5">
        {request.options.map((option) => (
          <Button
            key={option}
            design="outline"
            size="xs"
            isLoading={busy === option}
            disabled={busy !== null}
            onClick={() => answer(option)}
          >
            {option}
          </Button>
        ))}
      </div>
      <div className="mt-2.5 flex items-center gap-1.5">
        <TextInput
          size="sm"
          value={value}
          placeholder="Type your own answer"
          onChange={(event) => setValue(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter") answer(value);
          }}
        />
        <Button
          design="primary"
          size="xs"
          isLoading={busy === value && value.length > 0}
          disabled={busy !== null || !value.trim()}
          onClick={() => answer(value)}
        >
          Send
        </Button>
      </div>
    </div>
  );
}
