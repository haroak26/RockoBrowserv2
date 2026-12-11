import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { useQueryClient } from "@tanstack/react-query";
import { X } from "lucide-react";
import { EmailVerificationStep } from "@/components/onboarding/EmailVerificationStep";
import Login from "@/pages/Login";
import SignUp from "@/pages/SignUp";
import type { AuthV2User } from "@/lib/auth-v2";

type Mode = "login" | "signup" | "verify";

export function AuthModal({
  open,
  onClose,
  onSuccess,
}: {
  open: boolean;
  onClose: () => void;
  onSuccess?: (user: AuthV2User) => void;
}) {
  const queryClient = useQueryClient();
  const [mode, setMode] = useState<Mode>("login");
  const [verifyEmail, setVerifyEmail] = useState("");
  const [emailSent, setEmailSent] = useState(true);

  useEffect(() => {
    if (!open) return;
    setMode("login");
    setVerifyEmail("");
    setEmailSent(true);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [open, onClose]);

  const finish = (user: AuthV2User) => {
    onSuccess?.(user);
    onClose();
  };

  const verify = async () => {
    const meRes = await fetch("/api/me", { credentials: "include" });
    const me = meRes.ok ? ((await meRes.json()) as AuthV2User) : null;
    if (me) {
      window.localStorage.removeItem("waitimo.pendingVerificationEmail");
      window.localStorage.removeItem("waitimo.pendingVerificationEmailSent");
      window.localStorage.removeItem("waitimo.pendingAccountKind");
      window.localStorage.removeItem("waitimo.pendingAuthNext");
      queryClient.setQueryData(["/api/me"], me);
      finish(me);
      return;
    }
    onClose();
  };

  if (!open) return null;

  return createPortal(
    <div
      className="fixed inset-0 z-[100] flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-label={mode === "signup" ? "Create a Rocko account" : "Sign in to Rocko"}
    >
      <button
        type="button"
        aria-label="Close"
        onClick={onClose}
        className="absolute inset-0 cursor-default bg-black/30 backdrop-blur-[1px]"
      />
      <div className="relative z-10 max-h-[calc(100dvh-2rem)] w-full max-w-[360px] animate-rocko-modal-in overflow-hidden rounded-[16px] border border-[var(--rocko-line-strong)] bg-[var(--rocko-surface)] shadow-rocko-modal">
        <button
          type="button"
          onClick={onClose}
          aria-label="Close"
          className="absolute right-2 top-2 z-10 grid size-7 place-items-center rounded-[6px] text-[var(--rocko-muted)] transition-colors hover:bg-[color-mix(in_srgb,var(--rocko-fg)_5%,transparent)] hover:text-[var(--rocko-fg)] max-md:size-10"
        >
          <X className="size-4" strokeWidth={2} />
        </button>
        <div className="max-h-[calc(100dvh-2rem)] overflow-y-auto p-4">
          {mode === "login" ? (
            <Login
              embedded
              onSignUp={() => setMode("signup")}
              onSuccess={(user) => finish(user)}
            />
          ) : mode === "signup" ? (
            <SignUp
              embedded
              onSignIn={() => setMode("login")}
              onSubmitted={(email, sent) => {
                setVerifyEmail(email);
                setEmailSent(sent);
                setMode("verify");
              }}
            />
          ) : (
            <div className="space-y-5">
              <div className="space-y-1 pr-6">
                <h1 className="text-[20px] font-medium tracking-[-0.3px] text-foreground">
                  Verify your email
                </h1>
                <p className="text-[12.5px] leading-relaxed text-fg-muted">
                  We sent a 6-digit code to{" "}
                  <strong className="font-medium text-foreground">{verifyEmail}</strong>.
                </p>
              </div>
              <EmailVerificationStep
                email={verifyEmail}
                onVerified={() => void verify()}
                initialCooldown={emailSent ? 60 : 0}
              />
              <button
                type="button"
                onClick={() => setMode("signup")}
                className="text-[12px] font-medium text-fg-muted underline-offset-2 hover:text-foreground hover:underline"
              >
                Use a different email
              </button>
            </div>
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
}
