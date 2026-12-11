import React, { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Link, useLocation } from "wouter";
import { Eye, EyeOff } from "lucide-react";
import { Button } from "@/components/button";
import { TextInput } from "@/components/text-input";
import { OtpInput } from "@/components/otp-input";
import { useLogin } from "@/hooks/use-user";
import { prefetchAppData, activateEncryptedCache, resetSignedInCache } from "@/lib/queryClient";
import { AuthLayout } from "@/components/auth/AuthLayout";
import { GoogleAuthButton, googleAuthErrorFromLocation } from "@/components/auth/GoogleAuthButton";
import { LoginLoadingScreen } from "@/components/LoginLoadingScreen";
import {
  v2GetChallengeStatus,
  v2ResendStaffChallenge,
  v2VerifyEmailChallenge,
  v2VerifyStaffChallenge,
  v2VerifyTotp,
  type AuthV2User,
} from "@/lib/auth-v2";
import {
  appUrl,
  authFlowFromPath,
  authPagePath,
  isAbsoluteUrl,
  isAuthHost,
  navigateToApp,
  postAuthDestination,
} from "@/lib/auth-hosts";

type LoginProps = {
  embedded?: boolean;
  onSuccess?: (user: AuthV2User) => void;
  onSignUp?: () => void;
};

export default function Login({ embedded = false, onSuccess, onSignUp }: LoginProps = {}) {
  const [, setLocation] = useLocation();
  const flow = authFlowFromPath();
  const next = new URLSearchParams(window.location.search).get("next");
  const queryClient = useQueryClient();
  const login = useLogin();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState(() => googleAuthErrorFromLocation());
  const [challengeId, setChallengeId] = useState("");
  const [isTotpChallenge, setIsTotpChallenge] = useState(false);
  const [otpCode, setOtpCode] = useState("");
  const [verifyingCode, setVerifyingCode] = useState(false);
  const [staffChallengeId, setStaffChallengeId] = useState("");
  const [staffCode, setStaffCode] = useState("");
  const [staffVerifying, setStaffVerifying] = useState(false);
  const [staffNotice, setStaffNotice] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [prefetching, setPrefetching] = useState(false);
  const [prefetchProgress, setPrefetchProgress] = useState<number | undefined>(undefined);

  const runPrefetchAndNavigate = async (user: AuthV2User) => {
    if (onSuccess) {
      onSuccess(user);
      return;
    }

    const target = postAuthDestination(user, next, flow);

    if (isAbsoluteUrl(target)) {
      window.location.assign(target);
      return;
    }

    // The standalone auth host cannot warm this origin's cache for the app:
    // encrypted query storage and the app shell live on different origins.
    if (isAuthHost()) {
      if (target.startsWith("/auth")) setLocation(target);
      else window.location.assign(appUrl(target));
      return;
    }

    await activateEncryptedCache();
    setPrefetching(true);
    try {
      await prefetchAppData(queryClient, (step, total) => {
        setPrefetchProgress(step / total);
      });
    } catch {}
    setLocation(target);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    setSubmitting(true);
    try {
      const result = await login.mutateAsync({ email, password });
      if (result.kind === "totp" || result.kind === "email-verification") {
        setSubmitting(false);
        setChallengeId(result.challengeId);
        setIsTotpChallenge(result.kind === "totp");
        setOtpCode("");
        return;
      }
      if (result.kind === "staff") {
        setSubmitting(false);
        setStaffChallengeId(result.challengeId);
        setStaffCode("");
        setStaffNotice("");
        return;
      }
      await runPrefetchAndNavigate(result.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Login failed");
      setSubmitting(false);
    }
  };

  const verifyCode = async () => {
    if (!challengeId || otpCode.trim().length !== 6) return;
    setVerifyingCode(true);
    setError("");
    try {
      if (isTotpChallenge) await v2VerifyTotp(challengeId, otpCode.trim());
      else await v2VerifyEmailChallenge(challengeId, otpCode.trim());
      const status = await v2GetChallengeStatus(challengeId);
      if (!status.verified || !status.user) throw new Error("Verification is still pending. Please try again.");
      resetSignedInCache(status.user);
      await runPrefetchAndNavigate(status.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Invalid code");
    } finally {
      setVerifyingCode(false);
    }
  };

  const verifyStaffCode = async () => {
    if (!staffChallengeId || staffCode.trim().length !== 10) return;
    setStaffVerifying(true);
    setError("");
    try {
      const data = await v2VerifyStaffChallenge(staffChallengeId, staffCode.trim());
      resetSignedInCache(data.user);
      // Staff sign-in must honour the page that sent us here (e.g. the admin
      // area), not always dump the operator into the browser.
      const target = postAuthDestination(data.user, next, flow);
      if (isAuthHost()) navigateToApp(target);
      else setLocation(target);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Invalid code");
      setStaffVerifying(false);
    }
  };

  const resendStaffCode = async () => {
    if (!staffChallengeId) return;
    setError("");
    setStaffNotice("");
    try {
      const data = await v2ResendStaffChallenge(staffChallengeId);
      setStaffChallengeId(data.challengeId);
      setStaffCode("");
      setStaffNotice("A new code is on its way.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to resend code");
    }
  };

  if (prefetching) {
    return <LoginLoadingScreen progress={prefetchProgress} />;
  }

  const content = (
    <>
      <div className="space-y-1">
        <h1 className="text-[22px] text-foreground font-medium tracking-[-0.4px]">Welcome back</h1>
        <p className="text-[13px] text-fg-muted">
          Don&apos;t have an account?{" "}
          {embedded && onSignUp ? (
            <button
              type="button"
              onClick={onSignUp}
              className="text-foreground font-semibold hover:opacity-70 transition-opacity"
            >
              Sign up
            </button>
          ) : (
            <Link
              href={`${authPagePath("signup", flow)}${next ? `?next=${encodeURIComponent(next)}` : ""}`}
              className="text-foreground font-semibold hover:opacity-70 transition-opacity"
            >
              Sign up
            </Link>
          )}
        </p>
      </div>

      <form onSubmit={handleSubmit} className="space-y-4">
        <div className="space-y-1.5">
          <label htmlFor="login-email" className="text-[13px] font-medium text-foreground">Email</label>
          <TextInput
            id="login-email"
            type="email"
            placeholder="you@example.com"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            required
            autoFocus
            autoComplete="email"
            data-testid="input-email"
          />
        </div>

        <div className="space-y-1.5">
          <div className="flex items-center justify-between">
            <label htmlFor="login-password" className="text-[13px] font-medium text-foreground">Password</label>
            <Link
              href="/auth/forgot-password"
              className="text-[12px] text-fg-muted hover:text-foreground transition-colors"
              data-testid="link-forgot-password"
            >
              Forgot password?
            </Link>
          </div>
          <div className="relative">
            <TextInput
              id="login-password"
              type={showPassword ? "text" : "password"}
              placeholder="••••••••"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
              autoComplete="current-password"
              className="pr-10"
              data-testid="input-password"
            />
            <button
              type="button"
              onClick={() => setShowPassword((v) => !v)}
              className="absolute right-3 top-1/2 -translate-y-1/2 text-fg-faint hover:text-foreground transition-colors"
              tabIndex={-1}
              aria-label={showPassword ? "Hide password" : "Show password"}
              data-testid="button-toggle-password"
            >
              {showPassword ? <EyeOff size={14} /> : <Eye size={14} />}
            </button>
          </div>
        </div>

        {error && (
          <p className="text-[13px] text-danger font-medium" data-testid="text-login-error">{error}</p>
        )}

        {staffChallengeId && (
          <div className="space-y-2 rounded-xl border border-border bg-surface-muted p-3">
            <label className="text-[13px] font-medium text-foreground">Confirmation code</label>
            <p className="text-[11px] text-fg-muted -mt-1">
              Enter the 10-digit code we emailed to the address on this account.
            </p>
            <TextInput
              inputMode="numeric"
              autoFocus
              value={staffCode}
              onChange={(e) => setStaffCode(e.target.value.replace(/\D/g, "").slice(0, 10))}
              placeholder="0000000000"
              className="tracking-[0.25em]"
              data-testid="input-staff-code"
            />
            {staffNotice && <p className="text-[11px] text-fg-muted">{staffNotice}</p>}
            <Button
              design="ghost"
              type="button"
              size="md"
              className="w-full"
              onClick={verifyStaffCode}
              isLoading={staffVerifying}
              disabled={staffCode.trim().length !== 10}
            >
              Confirm sign-in
            </Button>
            <button
              type="button"
              onClick={resendStaffCode}
              className="w-full text-[11px] text-fg-muted transition-colors hover:text-foreground"
            >
              Resend code
            </button>
          </div>
        )}

        {challengeId && (
          <div className="space-y-2 rounded-xl border border-border bg-surface-muted p-3">
            <label className="text-[13px] font-medium text-foreground">
              {isTotpChallenge ? "Authenticator code" : "Email verification code"}
            </label>
            <p className="text-[11px] text-fg-muted -mt-1">
              {isTotpChallenge
                ? "Enter the 6-digit code from your authenticator app."
                : "Enter the 6-digit code we emailed to this account."}
            </p>
            <OtpInput
              value={otpCode}
              onChange={setOtpCode}
              onComplete={verifyCode}
              autoFocus
              data-testid="input-login-otp"
            />
            <Button design="ghost" type="button" size="md" className="w-full" onClick={verifyCode} isLoading={verifyingCode}>
              Verify code
            </Button>
          </div>
        )}

        <Button
          type="submit"
          size="md"
          className="w-full"
          isLoading={submitting || login.isPending}
          disabled={!email || !password}
          data-testid="button-sign-in"
        >
          Sign in
        </Button>

        <GoogleAuthButton
          from="login"
          next={next}
          flow={flow}
          divider="before"
        />

        {!embedded && (
          <p className="text-center text-[12px] text-fg-faint">
            By signing in, you agree to our{" "}
            <a href="/terms" className="text-fg-muted underline underline-offset-2 decoration-fg-faint hover:text-foreground transition-colors">Terms</a>{" "}
            and{" "}
            <a href="/privacy" className="text-fg-muted underline underline-offset-2 decoration-fg-faint hover:text-foreground transition-colors">Privacy Policy</a>.
          </p>
        )}
      </form>
    </>
  );

  if (embedded) {
    return <div className="space-y-6">{content}</div>;
  }

  return <AuthLayout>{content}</AuthLayout>;
}
