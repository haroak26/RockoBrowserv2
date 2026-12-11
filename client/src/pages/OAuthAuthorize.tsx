import { useCallback, useEffect, useState } from "react";
import { Link } from "wouter";
import { useQuery } from "@tanstack/react-query";
import { Check, Loader2, ShieldCheck, X } from "lucide-react";
import { Button } from "@/components/button";
import { RockoLogoMark } from "@/components/RockoLogo";
import { useUser } from "@/hooks/use-user";
import { apiRequest } from "@/lib/queryClient";

type Grant = { allowed: boolean; client: string; clientId: string };

const SCOPES = [
  "Read your workspaces, waitlists and member statuses",
  "Create workspaces and waitlists",
  "Publish waitlists and pause new signups",
];

export default function OAuthAuthorize() {
  const params = new URLSearchParams(window.location.search);
  const clientId = params.get("client_id") ?? "";
  const redirectUri = params.get("redirect_uri") ?? "";
  const responseType = params.get("response_type") ?? "";
  const scope = params.get("scope") ?? "";
  const state = params.get("state") ?? "";
  const codeChallenge = params.get("code_challenge") ?? "";
  const codeChallengeMethod = params.get("code_challenge_method") ?? "";
  const resource = params.get("resource") ?? "";
  const next = encodeURIComponent(window.location.pathname + window.location.search);

  const { data: user, isLoading: userLoading } = useUser();
  const [working, setWorking] = useState(false);
  const [error, setError] = useState("");
  const [autoTried, setAutoTried] = useState(false);

  const clientIsPublic = /^https:\/\/(www\.)?(chatgpt\.com|chat\.openai\.com)\/oauth\//.test(
    clientId,
  );
  const requestValid =
    responseType === "code" &&
    Boolean(clientId) &&
    Boolean(redirectUri) &&
    (!clientIsPublic ||
      (Boolean(codeChallenge) && codeChallengeMethod.toUpperCase() === "S256"));

  const grantQuery = useQuery<Grant>({
    queryKey: ["/api/oauth/grants", clientId],
    queryFn: async () => {
      const res = await fetch(
        `/api/oauth/grants?clientId=${encodeURIComponent(clientId)}`,
        { credentials: "include" },
      );
      if (!res.ok) throw new Error("Could not load integration settings");
      return (await res.json()) as Grant;
    },
    enabled: Boolean(user) && Boolean(clientId),
    staleTime: 0,
  });

  const authorize = useCallback(async () => {
    setWorking(true);
    setError("");
    try {
      const res = await apiRequest("POST", "/api/oauth/authorize", {
        response_type: responseType,
        client_id: clientId,
        redirect_uri: redirectUri,
        scope,
        state,
        code_challenge: codeChallenge,
        code_challenge_method: codeChallengeMethod,
        resource,
      });
      const data = (await res.json()) as { redirectUrl?: string };
      if (!data.redirectUrl) throw new Error("The authorization server did not return a redirect");
      window.location.assign(data.redirectUrl);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not connect ChatGPT");
      setWorking(false);
    }
  }, [
    clientId,
    codeChallenge,
    codeChallengeMethod,
    redirectUri,
    resource,
    responseType,
    scope,
    state,
  ]);

  const deny = async () => {
    setWorking(true);
    setError("");
    try {
      const res = await apiRequest("POST", "/api/oauth/deny", {
        client_id: clientId,
        redirect_uri: redirectUri,
        state,
      });
      const data = (await res.json()) as { redirectUrl?: string };
      if (data.redirectUrl) window.location.assign(data.redirectUrl);
      else setWorking(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not cancel the connection");
      setWorking(false);
    }
  };

  useEffect(() => {
    if (!user || !grantQuery.data?.allowed || autoTried || !requestValid) return;
    setAutoTried(true);
    void authorize();
  }, [authorize, autoTried, grantQuery.data?.allowed, requestValid, user]);

  const autoConnecting = Boolean(user && grantQuery.data?.allowed && !error);

  return (
    <div className="flex min-h-screen items-center justify-center bg-background px-4 py-10">
      <div className="w-full max-w-[440px]">
        <div className="mb-8 flex items-center justify-center gap-3">
          <RockoLogoMark size={36} />
          <span className="text-[15px] font-medium text-fg-faint">+</span>
          <img src="/buildgptlogo.svg" alt="ChatGPT" className="h-7 w-7" />
        </div>

        <div className="rounded-[20px] border border-border bg-background p-6 shadow-[0_18px_50px_-30px_rgba(15,23,42,0.35)]">
          {!requestValid ? (
            <>
              <h1 className="text-[18px] font-semibold tracking-[-0.01em] text-foreground">
                Invalid connection request
              </h1>
              <p className="mt-2 text-[13px] leading-[1.65] text-fg-muted">
                This authorization link is missing a client or redirect. Start again from ChatGPT.
              </p>
              <Link href="/" className="mt-5 inline-flex">
                <Button design="pill" size="sm">
                  Back to Rocko
                </Button>
              </Link>
            </>
          ) : userLoading ? (
            <div className="flex items-center justify-center py-10 text-fg-muted">
              <Loader2 className="h-5 w-5 animate-spin" />
            </div>
          ) : !user ? (
            <>
              <span className="grid h-11 w-11 place-items-center rounded-full bg-surface-hover text-foreground">
                <ShieldCheck size={20} strokeWidth={1.8} />
              </span>
              <h1 className="mt-4 text-[19px] font-semibold tracking-[-0.01em] text-foreground">
                Sign in to connect ChatGPT
              </h1>
              <p className="mt-2 text-[13px] leading-[1.65] text-fg-muted">
                ChatGPT wants to access your Rocko workspaces and waitlists. Sign in to review
                and approve the request.
              </p>
              <Link href={`/auth/login?next=${next}`} className="mt-5 inline-flex w-full">
                <Button design="pill" size="md" className="w-full">
                  Sign in to Rocko
                </Button>
              </Link>
            </>
          ) : autoConnecting ? (
            <div className="py-8 text-center">
              <Loader2 className="mx-auto h-6 w-6 animate-spin text-fg-muted" />
              <h1 className="mt-4 text-[17px] font-semibold text-foreground">
                Connecting ChatGPT…
              </h1>
              <p className="mt-1.5 text-[12.5px] text-fg-muted">
                Your Connectors setting already allows ChatGPT.
              </p>
            </div>
          ) : (
            <>
              <span className="grid h-11 w-11 place-items-center rounded-full bg-surface-hover text-foreground">
                <ShieldCheck size={20} strokeWidth={1.8} />
              </span>
              <h1 className="mt-4 text-[19px] font-semibold tracking-[-0.01em] text-foreground">
                Connect ChatGPT to Rocko
              </h1>
              <p className="mt-2 text-[13px] leading-[1.65] text-fg-muted">
                ChatGPT is asking for permission to read your Rocko account and manage
                waitlists. It will be able to create and publish waitlists and pause signups. It
                cannot close or delete a waitlist, send email or manage billing.
              </p>

              <div className="mt-4 rounded-[12px] border border-border bg-surface-subtle/40 p-3.5">
                <p className="text-[11px] font-semibold uppercase tracking-[0.08em] text-fg-subtle">
                  This will allow
                </p>
                <ul className="mt-2 space-y-1.5">
                  {SCOPES.map((item) => (
                    <li key={item} className="flex items-start gap-2 text-[12.5px] text-fg-muted">
                      <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-success" strokeWidth={2.2} />
                      {item}
                    </li>
                  ))}
                </ul>
              </div>

              <p className="mt-3 text-[11.5px] text-fg-subtle">
                Signed in as <span className="font-medium text-fg-muted">{user.email}</span>
              </p>

              {error ? (
                <p className="mt-3 rounded-[10px] bg-danger/10 px-3 py-2 text-[12px] text-danger">
                  {error}
                </p>
              ) : null}

              <div className="mt-5 flex flex-col-reverse gap-2 sm:flex-row">
                <Button
                  design="pill-secondary"
                  size="md"
                  className="w-full"
                  disabled={working}
                  onClick={() => void deny()}
                >
                  <X className="h-4 w-4" />
                  Cancel
                </Button>
                <Button
                  design="pill"
                  size="md"
                  className="w-full"
                  isLoading={working}
                  onClick={() => void authorize()}
                >
                  Allow ChatGPT
                </Button>
              </div>

              <p className="mt-4 text-center text-[11px] leading-[1.5] text-fg-subtle">
                You can revoke access at any time in{" "}
                <Link href="/account/connectors" className="underline underline-offset-2">
                  Account → Connectors
                </Link>
                .
              </p>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
