import { useEffect, useRef } from "react";
import { motion } from "framer-motion";
import { ArrowUp, Check, Code2 } from "lucide-react";
import { ROCKO_EASE } from "@/components/rocko";
import type { RockbotHandoffView } from "./turnMachine";

export function CodeHandoffOverlay({
  handoff,
  prompt,
  onComplete,
}: {
  handoff: RockbotHandoffView;
  prompt: string;
  onComplete: () => void;
}) {
  const completeRef = useRef(onComplete);
  useEffect(() => {
    completeRef.current = onComplete;
  }, [onComplete]);
  useEffect(() => {
    const timer = window.setTimeout(() => completeRef.current(), 1_250);
    return () => window.clearTimeout(timer);
  }, []);

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.2, ease: ROCKO_EASE }}
      className="fixed inset-0 z-[120] flex flex-col items-center justify-center overflow-hidden bg-[var(--rocko-bg)] px-5"
    >
      <motion.div
        initial={{ opacity: 0, y: 10 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.3, ease: ROCKO_EASE, delay: 0.08 }}
        className="flex w-full max-w-[560px] flex-col items-center"
      >
        <motion.div
          initial={{ opacity: 0, y: 90, scale: 0.97 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          transition={{ duration: 0.5, ease: ROCKO_EASE }}
          className="w-full"
        >
          <div className="flex items-end justify-end">
            <div className="max-w-[85%] rounded-[calc(var(--rocko-radius)-7px)] rounded-br-[6px] bg-[var(--rocko-soft)] px-3.5 py-2.5 text-[15px] leading-[1.55] text-[var(--rocko-fg)]">
              <span className="line-clamp-4 whitespace-pre-wrap break-words [overflow-wrap:anywhere]">
                {prompt || "Send this plan to Rocko Code."}
              </span>
            </div>
          </div>
          <div className="mt-2 flex justify-end">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-[var(--rocko-fill)] px-2.5 py-1 text-[10.5px] font-medium text-[var(--rocko-mid)]">
              <Check className="size-3" strokeWidth={2.6} />
              Sent
            </span>
          </div>
        </motion.div>

        <motion.div
          initial={{ opacity: 0, y: 14 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.4, ease: ROCKO_EASE, delay: 0.32 }}
          className="mt-8 flex w-full max-w-[420px] items-center gap-3 rounded-[12px] border border-[var(--rocko-border)] bg-[var(--rocko-surface)] p-3.5 shadow-xs"
        >
          <span className="grid size-9 shrink-0 place-items-center rounded-[9px] bg-[var(--rocko-fill)] text-[var(--rocko-mid)]">
            <Code2 className="size-4" strokeWidth={1.8} />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block text-[13px] font-medium text-[var(--rocko-ink-soft)]">
              {handoff.appName}
            </span>
            <span className="mt-0.5 block text-[11.5px] text-[var(--rocko-muted)]">
              Opening in Rocko Code
            </span>
          </span>
          <span className="grid size-7 place-items-center rounded-full bg-[var(--rocko-fill)] text-[var(--rocko-mid)]">
            <ArrowUp className="size-3.5" strokeWidth={2.2} />
          </span>
        </motion.div>
      </motion.div>
    </motion.div>
  );
}
