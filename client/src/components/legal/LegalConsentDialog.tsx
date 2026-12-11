import { useCallback, useEffect, useRef, useState } from "react";
import { Button } from "@/components/button";
import { ModalCard } from "@/components/ds/layout";
import { TermsBody } from "./TermsBody";
import { PrivacyBody } from "./PrivacyBody";

const BOTTOM_THRESHOLD_PX = 8;
const FAST_SCROLL_WINDOW_MS = 550;
const FAST_SCROLL_DISTANCE_PX = 800;
const FAST_SCROLL_SINGLE_JUMP_PX = 400;
const TOO_FAST_MESSAGE =
  "You're scrolling too fast. Please slow down and read the document from the start.";

export function LegalConsentDialog({
  open,
  onClose,
  onComplete,
}: {
  open: boolean;
  onClose: () => void;
  onComplete: () => void;
}) {
  const [step, setStep] = useState<"terms" | "privacy">("terms");
  const [termsRead, setTermsRead] = useState(false);
  const [privacyRead, setPrivacyRead] = useState(false);
  const [warning, setWarning] = useState<string | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const samplesRef = useRef<{ time: number; top: number }[]>([]);

  const resetScroll = useCallback(() => {
    samplesRef.current = [];
    const el = scrollRef.current;
    if (el) el.scrollTop = 0;
  }, []);

  useEffect(() => {
    if (!open) return;
    setStep("terms");
    setTermsRead(false);
    setPrivacyRead(false);
    setWarning(null);
    resetScroll();
  }, [open, resetScroll]);

  const handleScroll = () => {
    const el = scrollRef.current;
    if (!el) return;

    const now = performance.now();
    const top = el.scrollTop;
    const samples = samplesRef.current;
    samples.push({ time: now, top });
    while (samples.length > 0 && samples[0].time < now - FAST_SCROLL_WINDOW_MS) {
      samples.shift();
    }

    const previous = samples[samples.length - 2];
    const jumped =
      previous !== undefined && top - previous.top > FAST_SCROLL_SINGLE_JUMP_PX;
    const first = samples[0];
    const rushed =
      first !== undefined &&
      top - first.top > FAST_SCROLL_DISTANCE_PX &&
      now - first.time < FAST_SCROLL_WINDOW_MS;

    if (jumped || rushed) {
      setWarning(TOO_FAST_MESSAGE);
      if (step === "terms") setTermsRead(false);
      else setPrivacyRead(false);
      samplesRef.current = [];
      el.scrollTop = 0;
      return;
    }

    if (top + el.clientHeight >= el.scrollHeight - BOTTOM_THRESHOLD_PX) {
      setWarning(null);
      if (step === "terms") setTermsRead(true);
      else setPrivacyRead(true);
    }
  };

  const goToPrivacy = () => {
    setStep("privacy");
    setWarning(null);
    resetScroll();
  };

  const goToTerms = () => {
    setStep("terms");
    setWarning(null);
    resetScroll();
  };

  const isTerms = step === "terms";
  const read = isTerms ? termsRead : privacyRead;

  return (
    <ModalCard
      open={open}
      onClose={onClose}
      size="lg"
      className="max-w-[640px]"
      title={isTerms ? "Terms of Service" : "Privacy Policy"}
      description={
        isTerms
          ? "Step 1 of 2. Read to the bottom to continue."
          : "Step 2 of 2. Read to the bottom to continue."
      }
    >
      <div className="flex flex-col gap-3">
        {warning && (
          <div
            role="alert"
            className="rounded-[8px] border border-danger/30 bg-danger/5 px-3 py-2 text-[12px] font-medium leading-snug text-danger"
          >
            {warning}
          </div>
        )}

        <div className="flex items-center justify-between gap-3 text-[11.5px] font-medium text-fg-faint">
          <span>{isTerms ? "Terms of Service" : "Privacy Policy"}</span>
          <span>{read ? "Read" : "Scroll to the bottom"}</span>
        </div>

        <div
          ref={scrollRef}
          onScroll={handleScroll}
          tabIndex={0}
          aria-label={isTerms ? "Terms of Service" : "Privacy Policy"}
          className="h-[min(52vh,420px)] overflow-y-auto rounded-[10px] border border-border bg-background px-4 py-3 focus:outline-none focus-visible:ring-2 focus-visible:ring-foreground/20"
        >
          {isTerms ? <TermsBody /> : <PrivacyBody />}
        </div>

        <div className="flex items-center justify-end gap-2 pt-1">
          {isTerms ? (
            <>
              <Button design="pill-ghost" size="sm" type="button" onClick={onClose}>
                Cancel
              </Button>
              <Button design="pill" size="sm" type="button" disabled={!termsRead} onClick={goToPrivacy}>
                Continue to Privacy Policy
              </Button>
            </>
          ) : (
            <>
              <Button design="pill-ghost" size="sm" type="button" onClick={goToTerms}>
                Back to Terms
              </Button>
              <Button design="pill" size="sm" type="button" disabled={!privacyRead} onClick={onComplete}>
                I agree
              </Button>
            </>
          )}
        </div>
      </div>
    </ModalCard>
  );
}
