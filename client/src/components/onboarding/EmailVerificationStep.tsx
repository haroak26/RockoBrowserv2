import { useEffect, useRef, useState } from "react";
import { Loader, RefreshCw } from "lucide-react";
import { OtpInput } from "@/components/otp-input";
import { v2ResendVerification, v2VerifyEmail } from "@/lib/auth-v2";

const RESEND_COOLDOWN_SECONDS = 60;

type Props = {
  email: string;
  onVerified: (session: unknown) => void | Promise<void>;
  onError?: (error: string) => void;
  initialCooldown?: number;
  /** Override the product auth verification (used by waitlist members). */
  verify?: (email: string, code: string) => Promise<unknown>;
  /** Override the product auth resend endpoint. */
  resend?: (email: string) => Promise<{ emailSent?: boolean }>;
};

export function EmailVerificationStep({
  email,
  onVerified,
  onError,
  initialCooldown = 0,
  verify = v2VerifyEmail,
  resend = v2ResendVerification,
}: Props) {
  const [code, setCode] = useState("");
  const [error, setError] = useState("");
  const [verifying, setVerifying] = useState(false);
  const [resending, setResending] = useState(false);
  const [resendSuccess, setResendSuccess] = useState(false);
  const [resendFailed, setResendFailed] = useState(false);
  const [cooldown, setCooldown] = useState(initialCooldown);
  const verifyingRef = useRef(false);
  const resendingRef = useRef(false);

  useEffect(() => {
    if (cooldown <= 0) return;
    const id = window.setTimeout(() => setCooldown((value) => Math.max(0, value - 1)), 1000);
    return () => window.clearTimeout(id);
  }, [cooldown]);

  const handleVerify = async (completedCode: string) => {
    if (!email || !completedCode || completedCode.length !== 6 || verifyingRef.current) return;
    verifyingRef.current = true;
    setError("");
    setVerifying(true);
    try {
      const session = await verify(email.toLowerCase().trim(), completedCode);
      await onVerified(session);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Verification failed";
      setError(msg);
      onError?.(msg);
      setCode("");
      verifyingRef.current = false;
    } finally {
      setVerifying(false);
    }
  };

  const handleResend = async () => {
    if (!email || cooldown > 0 || resendingRef.current || verifyingRef.current) return;
    resendingRef.current = true;
    setResending(true);
    setResendSuccess(false);
    setResendFailed(false);
    setError("");
    try {
      const data = await resend(email.toLowerCase().trim());
      if (data.emailSent === false) {
        setResendFailed(true);
      } else {
        setResendSuccess(true);
        setCooldown(RESEND_COOLDOWN_SECONDS);
        setTimeout(() => setResendSuccess(false), 4000);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to resend code");
    } finally {
      resendingRef.current = false;
      setResending(false);
    }
  };

  return (
    <div className="space-y-5">
      <OtpInput
        value={code}
        onChange={setCode}
        onComplete={handleVerify}
        disabled={verifying}
        autoFocus
      />
      <div className="min-h-[18px] space-y-1" aria-live="polite">
        {error ? (
          <p className="text-[12.5px] font-medium leading-relaxed text-[hsl(var(--danger))]">
            {error}
          </p>
        ) : null}
        {verifying ? (
          <p className="inline-flex items-center gap-1.5 text-[12px] font-medium text-fg-muted">
            <Loader className="h-3.5 w-3.5 animate-spin" />
            Verifying code
          </p>
        ) : null}
      </div>

      <div className="flex items-center justify-between gap-3 border-t border-[hsl(var(--border))] pt-3">
        <p className="text-[12px] leading-snug text-fg-muted" aria-live="polite">
          {resendSuccess
            ? "Code sent. Check your inbox."
            : resendFailed
              ? "Couldn't send it. Try again."
              : "Didn't receive the code?"}
        </p>
        <button
          type="button"
          onClick={handleResend}
          disabled={cooldown > 0 || resending || verifying}
          className="inline-flex shrink-0 items-center gap-1.5 text-[12px] font-medium text-foreground transition-colors hover:text-fg-muted disabled:pointer-events-none disabled:text-fg-faint"
        >
          <RefreshCw size={11} className={resending ? "animate-spin" : ""} />
          {cooldown > 0 ? (
            <span className="tabular-nums">Resend in {cooldown}s</span>
          ) : (
            "Resend code"
          )}
        </button>
      </div>
    </div>
  );
}
