import { useEffect, useMemo, useState } from "react";
import { Link, useLocation } from "wouter";
import { useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, CircleAlert } from "lucide-react";
import { AuthLayout } from "@/components/auth/AuthLayout";
import { EmailVerificationStep } from "@/components/onboarding/EmailVerificationStep";
import type { OnboardingClientSession } from "@/components/onboarding/types";
import { v2GetVerificationSession } from "@/lib/auth-v2";
import {
  appUrl,
  authFlowFromPath,
  authPagePath,
  devbaseAppUrl,
  isAbsoluteUrl,
  isAuthHost,
  postAuthDestination,
} from "@/lib/auth-hosts";

export default function VerifyEmail() {
  const [, setLocation] = useLocation();
  const flow = authFlowFromPath();
  const queryClient = useQueryClient();
  const [error, setError] = useState("");

  const email = useMemo(() => {
    const queryEmail = new URLSearchParams(window.location.search).get("email");
    return (
      queryEmail ??
      window.localStorage.getItem("waitimo.pendingVerificationEmail") ??
      ""
    ).toLowerCase().trim();
  }, []);

  const emailSent = useMemo(() => {
    return window.localStorage.getItem("waitimo.pendingVerificationEmailSent") !== "0";
  }, []);

  useEffect(() => {
    if (!email) return;
    window.localStorage.setItem("waitimo.pendingVerificationEmail", email);
    if (!new URLSearchParams(window.location.search).get("email")) {
      window.history.replaceState(
        null,
        "",
        `${authPagePath("verify-email", flow)}?email=${encodeURIComponent(email)}`,
      );
    }

    let cancelled = false;
    v2GetVerificationSession(email)
      .then((data) => {
        if (cancelled) return;
        if (data.email) {
          window.localStorage.setItem("waitimo.pendingVerificationEmail", data.email);
        }
        if (data.emailVerificationStatus === "expired") {
          setError("Verification code expired. Please request a new one.");
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : "Verification session unavailable");
        }
      });

    return () => { cancelled = true; };
  }, [email]);

  const handleStartOver = () => {
    window.localStorage.removeItem("waitimo.pendingVerificationEmail");
    window.localStorage.removeItem("waitimo.pendingVerificationEmailSent");
    window.localStorage.removeItem("waitimo.pendingAccountKind");
    window.localStorage.removeItem("waitimo.pendingAuthNext");
    setLocation(authPagePath("signup", flow));
  };

  const handleVerified = async (session: OnboardingClientSession) => {
    queryClient.setQueryData(["/api/onboarding/session"], session);

    const pendingNext = window.localStorage.getItem("waitimo.pendingAuthNext");
    const pendingKind = window.localStorage.getItem("waitimo.pendingAccountKind");
    let me: Record<string, unknown> | null = null;
    const meRes = await fetch("/api/me", { credentials: "include" });
    if (meRes.ok) {
      me = await meRes.json();
      queryClient.setQueryData(["/api/me"], me);
    }

    const target = me
      ? postAuthDestination(me, pendingNext, flow)
      : pendingKind === "devbase"
      ? devbaseAppUrl(pendingNext ?? "/home")
      : "/browser";

    window.localStorage.removeItem("waitimo.pendingVerificationEmail");
    window.localStorage.removeItem("waitimo.pendingVerificationEmailSent");
    window.localStorage.removeItem("waitimo.pendingAccountKind");
    window.localStorage.removeItem("waitimo.pendingAuthNext");

    if (isAbsoluteUrl(target)) {
      window.location.assign(target);
      return;
    }
    if (isAuthHost()) {
      if (target.startsWith("/auth")) setLocation(target);
      else window.location.assign(appUrl(target));
      return;
    }
    setLocation(target);
  };

  if (!email) {
    return (
      <AuthLayout centerOnMobile>
        <div className="space-y-1">
          <h1 className="text-[22px] font-medium tracking-[-0.4px] text-foreground">
            No email provided
          </h1>
          <p className="text-[13px] text-fg-muted">
            Please start the sign up process first.
          </p>
        </div>
        <Link
          href={authPagePath("signup", flow)}
          className="flex h-10 w-full items-center justify-center rounded-[10px] bg-primary text-[14px] font-medium text-primary-foreground transition-colors hover:bg-primary/90"
        >
          Back to sign up
        </Link>
      </AuthLayout>
    );
  }

  return (
    <AuthLayout centerOnMobile>
      <div className="space-y-1">
        <h1 className="text-[22px] font-medium tracking-[-0.4px] text-foreground">
          Verify your email
        </h1>
        <p className="text-[13px] leading-relaxed text-fg-muted">
          We sent a 6-digit code to{" "}
          <strong className="font-medium text-foreground">{email}</strong>.
        </p>
        <p className="text-[12px] leading-relaxed text-fg-muted">
          Wrong email?{" "}
          <button
            type="button"
            onClick={handleStartOver}
            className="font-semibold text-foreground transition-opacity hover:opacity-70"
          >
            Start over
          </button>
        </p>
      </div>

      {error && (
        <div className="flex items-start gap-2.5 rounded-xl border border-[hsl(var(--danger)/0.2)] bg-[hsl(var(--danger)/0.05)] px-3.5 py-3 text-left">
          <CircleAlert
            size={16}
            strokeWidth={1.8}
            className="mt-px shrink-0 text-[hsl(var(--danger))]"
          />
          <p className="text-[12.5px] font-medium leading-relaxed text-[hsl(var(--danger))]">
            {error}
          </p>
        </div>
      )}

      {!emailSent && !error && (
        <div className="flex items-start gap-2.5 rounded-xl border border-amber-500/25 bg-amber-500/[0.06] px-3.5 py-3 text-left">
          <AlertTriangle
            size={16}
            strokeWidth={1.8}
            className="mt-px shrink-0 text-amber-700 dark:text-amber-400"
          />
          <p className="text-[12.5px] font-medium leading-relaxed text-amber-700 dark:text-amber-400">
            We couldn&apos;t send the verification email. Check your spam folder, or request a new code below.
          </p>
        </div>
      )}

      <EmailVerificationStep
        email={email}
        onVerified={(session) => handleVerified(session as Parameters<typeof handleVerified>[0])}
        initialCooldown={emailSent ? 60 : 0}
      />
    </AuthLayout>
  );
}
