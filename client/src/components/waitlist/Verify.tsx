import { useEffect, useRef, useState } from "react";
import { Loader, RefreshCw } from "lucide-react";
import { cn } from "@/lib/utils";
import { workspaceSiteCommunityUrl } from "@shared/public-urls";
import { waitlistConfirmationCopy, type WaitlistConfig } from "@shared/waitlist";
import { useToast } from "@/hooks/use-toast";
import type { WaitlistFormApi } from "./shared";

const RESEND_COOLDOWN_SECONDS = 60;

type FieldVariant = "classic" | "launch" | "focus" | "plain";

/**
 * The waitlist form switches to this panel after signup. The code entry is
 * drawn with the waitlist theme tokens so the confirmation step feels like the
 * same page, not an app shell bolted onto it.
 */
export function WaitlistVerification({
  form,
  variant = "classic",
}: {
  form: WaitlistFormApi;
  variant?: FieldVariant;
}) {
  const email = form.result?.email;
  const { toast } = useToast();
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [verifying, setVerifying] = useState(false);
  const [resending, setResending] = useState(false);
  const [resendSuccess, setResendSuccess] = useState(false);
  const [resendFailed, setResendFailed] = useState(false);
  const [cooldown, setCooldown] = useState(0);
  const verifyingRef = useRef(false);
  const resendingRef = useRef(false);

  useEffect(() => {
    if (cooldown <= 0) return;
    const id = window.setTimeout(() => setCooldown((value) => Math.max(0, value - 1)), 1000);
    return () => window.clearTimeout(id);
  }, [cooldown]);

  if (!email) return null;

  const verify = async (value: string) => {
    const next = value.replace(/\D/g, "").slice(0, 6);
    if (next.length !== 6 || verifyingRef.current) return;
    verifyingRef.current = true;
    setError(null);
    setVerifying(true);
    try {
      await form.verifyCode(next);
    } catch (err) {
      const message =
        err instanceof Error ? err.message : "That code doesn't match. Try again.";
      setError(message);
      toast({
        title: "Email verification failed",
        description: message,
        variant: "destructive",
      });
      setCode("");
      verifyingRef.current = false;
      setVerifying(false);
    }
  };

  const resend = async () => {
    if (cooldown > 0 || resendingRef.current || verifyingRef.current) return;
    resendingRef.current = true;
    setResending(true);
    setResendSuccess(false);
    setResendFailed(false);
    setError(null);
    try {
      const data = await form.resendCode();
      if (data.emailSent === false) {
        setResendFailed(true);
        toast({
          title: "Verification email not sent",
          description:
            data.reason ||
            "The verification email could not be delivered. Check mail delivery and try again.",
          variant: "destructive",
        });
      } else {
        setResendSuccess(true);
        setCooldown(RESEND_COOLDOWN_SECONDS);
        window.setTimeout(() => setResendSuccess(false), 4000);
      }
    } catch (err) {
      const message =
        err instanceof Error ? err.message : "Couldn't send a new code. Try again.";
      setError(message);
      toast({
        title: "Couldn't resend verification email",
        description: message,
        variant: "destructive",
      });
    } finally {
      resendingRef.current = false;
      setResending(false);
    }
  };

  return (
    <div className="wl-rise flex w-full flex-col items-center text-center">
      <p
        className="max-w-[36ch] text-[13px] leading-relaxed"
        style={{ color: "var(--wl-muted)" }}
      >
        Enter the 6-digit code sent to{" "}
        <span className="font-medium" style={{ color: "var(--wl-fg)" }}>
          {email}
        </span>
        .
      </p>

      <div className="mt-4 w-full max-w-[320px]">
        <VerificationCodeInput
          value={code}
          onChange={(next) => {
            setCode(next);
            setError(null);
          }}
          onComplete={verify}
          disabled={verifying}
          invalid={Boolean(error)}
        />
      </div>

      <div className="mt-3 min-h-[18px]" aria-live="polite">
        {error ? (
          <p className="text-[12px] font-medium leading-relaxed" style={{ color: "var(--wl-danger)" }}>
            {error}
          </p>
        ) : null}
      </div>

      <button
        type="button"
        onClick={() => verify(code)}
        className={`wl-btn wl-btn-${variant} mt-1 w-full max-w-[320px] disabled:cursor-not-allowed`}
        disabled={code.length !== 6 || verifying}
      >
        {verifying ? (
          <>
            <Loader className="h-4 w-4 animate-spin" />
            Verifying…
          </>
        ) : (
          "Verify email"
        )}
      </button>

      <div
        className="mt-4 flex flex-wrap items-center justify-center gap-x-1.5 gap-y-1 text-[12px]"
        style={{ color: "var(--wl-muted)" }}
      >
        <span>
          {resendSuccess
            ? "A new code is on its way."
            : resendFailed
              ? "Couldn't send a new code."
              : "Didn't receive the code?"}
        </span>
        <button
          type="button"
          onClick={resend}
          disabled={cooldown > 0 || resending || verifying}
          className="inline-flex items-center gap-1 font-medium transition-opacity hover:opacity-75 disabled:cursor-not-allowed"
          style={{ color: cooldown > 0 ? "var(--wl-faint)" : "var(--wl-accent)" }}
        >
          <RefreshCw size={11} className={resending ? "animate-spin" : undefined} />
          {cooldown > 0 ? <span className="tabular-nums">Resend in {cooldown}s</span> : "Resend code"}
        </button>
      </div>
    </div>
  );
}

function VerificationCodeInput({
  value,
  onChange,
  onComplete,
  disabled,
  invalid,
}: {
  value: string;
  onChange: (value: string) => void;
  onComplete: (value: string) => void;
  disabled?: boolean;
  invalid?: boolean;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [focused, setFocused] = useState(false);
  const digits = value.split("");
  const activeIndex = value.length < 6 ? value.length : -1;

  // A failed attempt disables the field while verifying; bring focus back so
  // the next code can be typed without an extra tap.
  useEffect(() => {
    if (!disabled) inputRef.current?.focus();
  }, [disabled]);

  const handleChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    const next = event.target.value.replace(/\D/g, "").slice(0, 6);
    onChange(next);
    if (next.length === 6) onComplete(next);
  };

  return (
    <div
      className={cn("relative w-full select-none", disabled ? "cursor-not-allowed" : "cursor-text")}
      onClick={() => inputRef.current?.focus()}
    >
      <div className="grid grid-cols-6 gap-2" aria-hidden="true">
        {Array.from({ length: 6 }).map((_, index) => {
          const active = focused && !disabled && index === activeIndex;
          const filled = Boolean(digits[index]);
          return (
            <span
              key={index}
              className="flex h-12 min-w-0 items-center justify-center text-[20px] font-semibold leading-none tabular-nums transition-[border-color,box-shadow,color] duration-150"
              style={{
                borderRadius: "var(--wl-radius-control)",
                border: `1px solid ${
                  invalid ? "var(--wl-danger)" : active || filled ? "var(--wl-accent)" : "var(--wl-border)"
                }`,
                background: "var(--wl-field)",
                color: filled ? "var(--wl-fg)" : "transparent",
                boxShadow: active ? "0 0 0 3px var(--wl-accent-soft)" : undefined,
                opacity: disabled ? 0.6 : 1,
              }}
            >
              {active ? (
                <span
                  className="h-5 w-px animate-pulse rounded-full"
                  style={{ background: "var(--wl-fg)" }}
                />
              ) : (
                digits[index] ?? ""
              )}
            </span>
          );
        })}
      </div>
      <input
        ref={inputRef}
        type="text"
        inputMode="numeric"
        autoComplete="one-time-code"
        enterKeyHint="done"
        maxLength={6}
        value={value}
        onChange={handleChange}
        onKeyDown={(event) => {
          if (event.key === "Enter" && value.length === 6) onComplete(value);
        }}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        disabled={disabled}
        autoFocus
        placeholder="000000"
        aria-label="6-digit verification code"
        aria-invalid={invalid ? true : undefined}
        className={cn(
          "absolute inset-0 z-10 h-full w-full rounded-[12px] opacity-0 outline-none",
          disabled ? "cursor-not-allowed" : "cursor-text",
        )}
      />
    </div>
  );
}

/**
 * The post-verification state: "on the list", "application submitted" or
 * "you're in", with a direct link to the board or application tracker.
 */
export function WaitlistVerifiedMessage({
  form,
  config,
  compact = false,
}: {
  form: WaitlistFormApi;
  config: WaitlistConfig;
  /** Only render the action link; the template already shows the copy. */
  compact?: boolean;
}) {
  const result = form.result;
  if (!result || result.pending) return null;
  const community = result.community;
  const copy = waitlistConfirmationCopy({
    community,
    alreadyConfirmed: result.alreadyConfirmed,
    brandName: config.brand.name,
  });
  const approved = community?.status === "approved";
  const href = community
    ? workspaceSiteCommunityUrl(community.workspaceSlug, community.slug)
    : null;

  return (
    <div className="wl-rise mt-3 text-center">
      {compact ? null : (
        <>
          <p className="text-[15px] font-medium leading-snug" style={{ color: "var(--wl-fg)" }}>
            {copy.title}
          </p>
          <p
            className="mx-auto mt-1 max-w-[44ch] text-[12.5px] leading-relaxed"
            style={{ color: "var(--wl-muted)" }}
          >
            {copy.body}
          </p>
        </>
      )}
      {href ? (
        <a
          href={href}
          className="mt-3 inline-flex h-8 items-center rounded-full px-3.5 text-[12px] font-medium no-underline"
          style={{
            background: approved ? "var(--wl-accent)" : "transparent",
            color: approved ? "var(--wl-accent-fg)" : "var(--wl-fg)",
            border: approved ? "1px solid transparent" : "1px solid var(--wl-border)",
          }}
        >
          {approved ? "Open community" : "View your application"}
        </a>
      ) : null}
    </div>
  );
}
