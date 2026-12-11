import React from "react";
import { useLocation } from "wouter";
import { Loader, MailCheck } from "lucide-react";
import { useQueryClient } from "@tanstack/react-query";
import { prefetchAppData, activateEncryptedCache, resetSignedInCache } from "@/lib/queryClient";
import { AuthLayout } from "@/components/auth/AuthLayout";
import { Button } from "@/components/button";
import { v2GetChallengeStatus, v2ResendEmailChallenge } from "@/lib/auth-v2";
import {
  authFlowFromPath,
  isAbsoluteUrl,
  isAuthHost,
  navigateToApp,
  postAuthDestination,
} from "@/lib/auth-hosts";

export default function LoadingVerification() {
  const [, setLocation] = useLocation();
  const flow = authFlowFromPath();
  const queryClient = useQueryClient();
  const params = new URLSearchParams(window.location.search);
  const challenge = params.get("challenge") ?? "";
  const [message, setMessage] = React.useState("Waiting for your login two-factor email confirmation...");
  const [resending, setResending] = React.useState(false);

  React.useEffect(() => {
    if (!challenge) {
      setLocation("/auth/login");
      return;
    }
    const poll = async () => {
      try {
        const data = await v2GetChallengeStatus(challenge);
        if (data.verified && data.user) {
          resetSignedInCache(data.user);
          const target = postAuthDestination(data.user, null, flow);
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
          await prefetchAppData(queryClient);
          setLocation(target);
        }
      } catch {
        // transient errors while polling are ignored
      }
    };
    poll();
    const id = window.setInterval(poll, 2000);
    return () => window.clearInterval(id);
  }, [challenge, queryClient, setLocation]);

  const resend = async () => {
    setResending(true);
    try {
      const data = await v2ResendEmailChallenge(challenge);
      if (data.challengeId) {
        setLocation(`/auth/loading-verification?challenge=${encodeURIComponent(data.challengeId)}`);
      }
      setMessage("Login 2FA email sent. Check your inbox.");
    } catch (err) {
      setMessage(err instanceof Error ? err.message : "Unable to resend the login 2FA email.");
    } finally {
      setResending(false);
    }
  };

  return (
    <AuthLayout>
          <div className="flex flex-col items-center text-center space-y-4">
            <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-surface-hover text-fg-soft">
              <MailCheck className="h-7 w-7" />
            </div>
            <h1 className="text-[22px] text-foreground font-medium tracking-[-0.4px]">Login 2FA verification</h1>
            <p className="text-[13px] text-fg-muted font-medium">{message}</p>
            <div className="flex items-center justify-center gap-2 text-[13px] text-fg-muted font-medium">
              <Loader className="h-4 w-4 animate-spin" />
              Signing you in after login 2FA verification
            </div>
            <Button design="ghost" size="md" className="w-full" onClick={resend} isLoading={resending}>
              Resend login 2FA email
            </Button>
          </div>
    </AuthLayout>
  );
}
