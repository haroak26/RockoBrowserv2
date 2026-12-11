import { useEffect, useState } from "react";
import { useLocation } from "wouter";
import { useQueryClient } from "@tanstack/react-query";
import { AuthLayout } from "@/components/auth/AuthLayout";
import { Button } from "@/components/button";
import { OtpInput } from "@/components/otp-input";
import { prefetchAppData, activateEncryptedCache, resetSignedInCache } from "@/lib/queryClient";
import { LoginLoadingScreen } from "@/components/LoginLoadingScreen";
import { v2GetChallengeStatus, v2VerifyTotp } from "@/lib/auth-v2";
import {
  authFlowFromPath,
  isAbsoluteUrl,
  isAuthHost,
  navigateToApp,
  postAuthDestination,
} from "@/lib/auth-hosts";

/** TOTP step for accounts with product-owned two-factor enabled. */
export default function TwoFactor() {
  const [, setLocation] = useLocation();
  const flow = authFlowFromPath();
  const queryClient = useQueryClient();
  const params = new URLSearchParams(window.location.search);
  const challenge = params.get("challenge") ?? "";
  const next = params.get("next");

  const [code, setCode] = useState("");
  const [error, setError] = useState("");
  const [verifying, setVerifying] = useState(false);
  const [prefetching, setPrefetching] = useState(false);
  const [prefetchProgress, setPrefetchProgress] = useState<number | undefined>(undefined);

  useEffect(() => {
    if (!challenge) setLocation("/auth/login");
  }, [challenge, setLocation]);

  const verify = async (value?: string) => {
    const otp = (value ?? code).trim();
    if (otp.length !== 6 || verifying) return;
    setVerifying(true);
    setError("");
    try {
      await v2VerifyTotp(challenge, otp);
      const status = await v2GetChallengeStatus(challenge);
      if (!status.verified || !status.user) throw new Error("Verification is still pending. Please try again.");
      resetSignedInCache(status.user);
      const target = postAuthDestination(status.user, next, flow);
      if (isAbsoluteUrl(target)) {
        window.location.assign(target);
        return;
      }
      if (isAuthHost()) {
        if (target.startsWith("/auth")) setLocation(target);
        else navigateToApp(target);
        return;
      }
      await activateEncryptedCache();
      setPrefetching(true);
      try {
        await prefetchAppData(queryClient, (step, total) => setPrefetchProgress(step / total));
      } catch {}
      setLocation(target);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Invalid code");
      setCode("");
      setVerifying(false);
    }
  };

  if (prefetching) return <LoginLoadingScreen progress={prefetchProgress} />;

  return (
    <AuthLayout>
          <div className="space-y-1">
            <h1 className="text-[22px] text-foreground font-medium tracking-[-0.4px]">Two-factor verification</h1>
            <p className="text-[13px] text-fg-muted">Enter the 6-digit code from your authenticator app.</p>
          </div>

          <div className="space-y-3">
            <OtpInput value={code} onChange={setCode} onComplete={verify} autoFocus disabled={verifying} />
            {error && <p className="text-[13px] text-danger font-medium">{error}</p>}
            <Button
              design="ghost"
              type="button"
              size="md"
              className="w-full"
              onClick={() => verify()}
              isLoading={verifying}
            >
              Verify code
            </Button>
          </div>
    </AuthLayout>
  );
}
