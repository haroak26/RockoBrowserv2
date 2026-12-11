import { useEffect, useMemo, useState, type FormEvent, type ReactNode } from "react";
import { useLocation, useParams } from "wouter";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertCircle, ArrowLeft, CheckCircle2, Eye, EyeOff, KeyRound, Loader2, Mail } from "lucide-react";
import { AuthLayout } from "@/components/auth/AuthLayout";
import {
  GoogleAuthButton,
  googleAuthErrorFromLocation,
} from "@/components/auth/GoogleAuthButton";
import { Button } from "@/components/button";
import { TextInput } from "@/components/text-input";
import { PoweredByRocko } from "@/components/PoweredByRocko";
import {
  publicCommunityPath,
  workspaceSiteCommunityAuthUrl,
} from "@shared/public-urls";
import { isAppHost } from "@/lib/custom-domains-api";
import { isLocalhost } from "@shared/host";
import type { CommunityMemberSession } from "@shared/member";

type CommunityBranding = {
  workspaceSlug: string;
  slug: string;
  name: string;
  tagline: string;
  about: string;
  logoUrl: string | null;
  accent: string;
  theme: "light" | "dark";
  visibility: "public" | "private";
  audience?: "closed" | "private" | "waitlist" | "public";
  directSignupOpen?: boolean;
  launchedAt: string | null;
  hideBranding: boolean;
};

type AuthStep = "sign-in" | "forgot" | "reset" | "set-password";

function safeNext(value: string | null): string | null {
  if (!value || !value.startsWith("/") || value.startsWith("//")) return null;
  return value;
}

const MIN_PASSWORD = 8;

function AuthAlert({
  tone,
  children,
}: {
  tone: "error" | "success";
  children: ReactNode;
}) {
  const error = tone === "error";
  const Icon = error ? AlertCircle : CheckCircle2;
  return (
    <div
      role={error ? "alert" : "status"}
      aria-live="polite"
      className={
        error
          ? "flex items-start gap-2 rounded-[10px] border border-[hsl(var(--danger)/0.28)] bg-[hsl(var(--danger)/0.06)] px-3 py-2.5 text-[12px] leading-relaxed text-[hsl(var(--danger))]"
          : "flex items-start gap-2 rounded-[10px] border border-[hsl(var(--border))] bg-[hsl(var(--surface-hover))] px-3 py-2.5 text-[12px] leading-relaxed text-fg-soft"
      }
    >
      <Icon size={14} strokeWidth={2} className="mt-[1px] shrink-0" aria-hidden />
      <span>{children}</span>
    </div>
  );
}

/**
 * Member sign-in for a workspace. Same form chrome as the Rocko auth pages,
 * with no split brand panel: email + password, Google, and a magic-link
 * option. The member account powers both the community and the application
 * page, so this is the single sign-in surface for all member states.
 */
export default function MemberAuthPage({
  slug: slugProp,
  workspaceSlug: workspaceSlugProp,
}: {
  slug?: string;
  workspaceSlug?: string;
} = {}) {
  const [, setLocation] = useLocation();
  const params = useParams<{ workspaceSlug?: string; slug?: string }>();
  const queryClient = useQueryClient();
  const search = useMemo(() => new URLSearchParams(window.location.search), []);
  const slug = (slugProp ?? params.slug ?? search.get("community") ?? "").trim();
  const workspaceSlug = (
    workspaceSlugProp ??
    params.workspaceSlug ??
    search.get("workspace") ??
    ""
  ).trim();
  const linkError = search.get("error");
  const next = safeNext(search.get("next"));
  const resetToken = (search.get("reset") ?? "").trim();
  const wantsSetPassword = search.get("set-password") === "1";

  const boardPath = slug ? publicCommunityPath(slug) : "/";

  const [step, setStep] = useState<AuthStep>(() =>
    resetToken ? "reset" : wantsSetPassword ? "set-password" : "sign-in",
  );
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [showNewPassword, setShowNewPassword] = useState(false);
  const [usePassword, setUsePassword] = useState(true);
  const [busy, setBusy] = useState(false);
  const [magicBusy, setMagicBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [legacyResolving, setLegacyResolving] = useState(false);

  // Member sign-in belongs on the workspace site, not the app host.
  useEffect(() => {
    if (!workspaceSlug || !slug) return;
    const host = window.location.hostname.toLowerCase();
    if (!isAppHost(host) || isLocalhost(host)) return;
    window.location.replace(
      `${workspaceSiteCommunityAuthUrl(workspaceSlug, slug)}${window.location.search}`,
    );
  }, [workspaceSlug, slug]);

  // Old /c/:slug/auth links predate workspace-scoped URLs. Resolve the
  // workspace from the community, then replace the URL with the canonical one.
  useEffect(() => {
    if (!slug || workspaceSlug) return;
    let cancelled = false;
    setLegacyResolving(true);
    fetch(`/api/communities/${encodeURIComponent(slug)}/branding`)
      .then(async (res) => (res.ok ? ((await res.json()) as { branding?: { workspaceSlug?: string } }) : null))
      .then((body) => {
        const resolved = body?.branding?.workspaceSlug;
        if (cancelled || !resolved) return;
        const query = window.location.search;
        window.location.replace(
          `${workspaceSiteCommunityAuthUrl(resolved, slug)}${query}`,
        );
      })
      .catch(() => {});
    return () => {
      cancelled = true;
      setLegacyResolving(false);
    };
  }, [slug, workspaceSlug]);

  const brandingQuery = useQuery<CommunityBranding>({
    queryKey: ["/api/public/workspaces", workspaceSlug, "communities", slug, "branding"],
    queryFn: async () => {
      const res = await fetch(
        `/api/public/workspaces/${encodeURIComponent(workspaceSlug)}/communities/${encodeURIComponent(slug)}/branding`,
      );
      if (!res.ok) throw new Error("Community not found");
      const body = (await res.json()) as { branding: CommunityBranding };
      return body.branding;
    },
    enabled: Boolean(workspaceSlug && slug),
    retry: false,
  });
  const branding = brandingQuery.data;
  /** Only a Live-stage public community accepts a new email as a signup. */
  const openSignup = Boolean(branding?.directSignupOpen);

  useEffect(() => {
    document.title = branding ? `${branding.name} | Member sign in` : "Member sign in";
    return () => {
      document.title = "Rocko | Waitlists that grow";
    };
  }, [branding]);

  useEffect(() => {
    if (linkError === "expired") setError("That sign-in link has expired. Request a new one below.");
    else if (linkError === "invalid" || linkError === "failed") {
      setError("That sign-in link is not valid. Request a new one below.");
    } else if (linkError === "google_no_account") {
      setError("No member account uses that Google address for this workspace.");
    } else if (linkError?.startsWith("google_")) {
      setError(googleAuthErrorFromLocation());
    }
  }, [linkError]);

  const landingFor = () => boardPath;

  const goTo = (target: string | null) => setLocation(target ?? landingFor());

  /**
   * Any signed-in member lands on the community route; the page itself shows
   * the application tracker until the owner approves them. A private board
   * still excludes Rocko users without workspace access, and a Collect-stage
   * public board only recognises member accounts for that workspace.
   */
  const canOpenBoard = (session: CommunityMemberSession) => {
    if (!branding) return session.member;
    if (branding.directSignupOpen) return true;
    return session.kind === "member" || session.member;
  };

  const privateBoardNotice = () =>
    branding?.audience === "waitlist"
      ? "You're signed in. This board is open to waitlist subscribers; use the email you joined the waitlist with."
      : "You're signed in, but this board is private. Your membership is still awaiting approval.";

  /**
   * Already signed in? Skip the form when this identity can actually open the
   * board. The endpoint only returns a member account for this community, or a
   * Rocko user session that may enter this board.
   */
  useEffect(() => {
    if (!slug || step !== "sign-in" || !branding) return;
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(`/api/communities/${encodeURIComponent(slug)}/member`, {
          credentials: "include",
        });
        if (cancelled || !res.ok) return;
        const session = (await res.json()) as CommunityMemberSession;
        if (cancelled) return;
        queryClient.setQueryData(["community-member", slug], session);
        if (!canOpenBoard(session)) {
          setNotice(privateBoardNotice());
          return;
        }
        setLocation(next ?? landingFor());
      } catch {
        // Not signed in, the form below handles it.
      }
    })();
    return () => {
      cancelled = true;
    };
    // `branding` decides whether a signed-in identity may skip the form.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [branding, next, queryClient, setLocation, slug, step]);

  const applySignedIn = (session: CommunityMemberSession): "changed" | "done" => {
    queryClient.setQueryData(["community-member", slug], session);
    void queryClient.invalidateQueries({ queryKey: ["community-access", slug] });
    if (!canOpenBoard(session)) {
      setNotice(privateBoardNotice());
      return "done";
    }
    goTo(next);
    return "done";
  };

  const signIn = async (event: FormEvent) => {
    event.preventDefault();
    if (busy || !slug) return;
    setError("");
    setNotice("");
    setBusy(true);
    try {
      const res = await fetch(`/api/communities/${encodeURIComponent(slug)}/member/login`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ email, password }),
      });
      const body = (await res.json().catch(() => ({}))) as Partial<CommunityMemberSession> & {
        message?: string;
      };
      if (!res.ok || !body.account) throw new Error(body?.message || "Could not sign in");
      if (applySignedIn(body as CommunityMemberSession) === "changed") return;
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not sign in");
    } finally {
      setBusy(false);
    }
  };

  const requestMagicLink = async () => {
    if (magicBusy || !slug) return;
    setError("");
    setNotice("");
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
      setError("Enter your email address above and we'll send a one-time sign-in link.");
      return;
    }
    setMagicBusy(true);
    try {
      const res = await fetch(`/api/communities/${encodeURIComponent(slug)}/member/magic`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ email: email.trim() }),
      });
      if (!res.ok) throw new Error("Could not send the link");
      setNotice("Check your inbox, we sent you a magic sign-in link.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not send the link");
    } finally {
      setMagicBusy(false);
    }
  };

  const requestReset = async (event: FormEvent) => {
    event.preventDefault();
    if (busy || !slug) return;
    setError("");
    setNotice("");
    setBusy(true);
    try {
      const res = await fetch(
        `/api/communities/${encodeURIComponent(slug)}/member/forgot-password`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          credentials: "include",
          body: JSON.stringify({ email: email.trim() }),
        },
      );
      if (!res.ok) throw new Error("Could not send the reset link");
      setNotice("If that email has an account here, a reset link is on its way.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not send the reset link");
    } finally {
      setBusy(false);
    }
  };

  const submitNewPassword = async (event: FormEvent, mode: "reset" | "set-password") => {
    event.preventDefault();
    if (busy || !slug) return;
    setError("");
    setNotice("");
    if (newPassword.length < MIN_PASSWORD) {
      setError(`Passwords need at least ${MIN_PASSWORD} characters.`);
      return;
    }
    if (newPassword !== confirmPassword) {
      setError("Those passwords don't match.");
      return;
    }
    setBusy(true);
    try {
      const res = await fetch(
        mode === "reset"
          ? `/api/communities/${encodeURIComponent(slug)}/member/reset-password`
          : `/api/communities/${encodeURIComponent(slug)}/member/password/first`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          credentials: "include",
          body: JSON.stringify(
            mode === "reset" ? { token: resetToken, newPassword } : { newPassword },
          ),
        },
      );
      const body = (await res.json().catch(() => ({}))) as Partial<CommunityMemberSession> & {
        message?: string;
        code?: string;
      };
      if (!res.ok || !body.account) {
        if (body.code === "community-auth") {
          setStep("sign-in");
          throw new Error("Sign in first, then choose your new password.");
        }
        throw new Error(body?.message || "Could not update your password");
      }
      queryClient.setQueryData(["community-member", slug], body as CommunityMemberSession);
      void queryClient.invalidateQueries({ queryKey: ["community-access", slug] });
      goTo(next);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not update your password");
    } finally {
      setBusy(false);
    }
  };

  const signOutAndStartOver = async () => {
    try {
      await fetch(`/api/communities/${encodeURIComponent(slug)}/member/logout`, {
        method: "POST",
        credentials: "include",
      });
    } catch {
      // Clearing local state below is enough to show the form again.
    }
    queryClient.setQueryData(["community-member", slug], null);
    setPassword("");
    setNewPassword("");
    setConfirmPassword("");
    setError("");
    setNotice("");
    setStep("sign-in");
  };

  const backToSignIn = () => {
    setError("");
    setNotice("");
    setNewPassword("");
    setConfirmPassword("");
    setStep("sign-in");
  };

  const heading =
    step === "forgot"
      ? "Reset your password"
      : step === "reset"
        ? "Choose a new password"
        : step === "set-password"
          ? "Choose your password"
          : `Continue to ${branding?.name ?? "this workspace"}`;

  const subheading =
    step === "forgot"
      ? `Enter the email you use for ${branding?.name ?? "this workspace"} and we'll send a link to choose a new one.`
      : step === "reset"
        ? `Set a password for ${branding?.name ?? "this workspace"}. You'll be signed in right away.`
        : step === "set-password"
          ? `Replace the temporary password from your sign-in email. This is the one you'll use for ${branding?.name ?? "this workspace"}.`
          : branding
            ? branding.tagline.trim() ||
              "Use your email and password, or a magic link."
            : "Open the sign-in link from your member email.";

  if (!slug || !workspaceSlug) {
    if (legacyResolving) {
      return (
        <AuthLayout showBrandPanel={false} showBrandMark={false}>
          <div className="flex justify-center py-8">
            <span className="h-4 w-4 animate-spin rounded-full border-2 border-[hsl(var(--border))] border-t-foreground/50" />
          </div>
        </AuthLayout>
      );
    }
    return (
      <AuthLayout showBrandPanel={false} showBrandMark={false}>
        <div className="space-y-1">
          <h1 className="text-[22px] text-foreground font-medium tracking-[-0.4px]">
            Member sign-in
          </h1>
          <p className="text-[13px] text-fg-muted">
            Open the sign-in link from your member email.
          </p>
        </div>
        <Button
          type="button"
          design="outline"
          size="md"
          className="w-full"
          onClick={() => setLocation("/")}
        >
          Go back
        </Button>
      </AuthLayout>
    );
  }

  if (brandingQuery.isLoading) {
    return (
      <AuthLayout showBrandPanel={false} showBrandMark={false}>
        <div className="flex justify-center py-8" aria-busy="true" aria-label="Loading sign-in">
          <Loader2 className="h-5 w-5 animate-spin text-fg-muted" aria-hidden="true" />
        </div>
      </AuthLayout>
    );
  }

  if (brandingQuery.isError || !branding) {
    return (
      <AuthLayout showBrandPanel={false} showBrandMark={false}>
        <div className="py-2 text-center">
          <span className="mx-auto grid h-11 w-11 place-items-center rounded-[13px] border border-[hsl(var(--border))] bg-[hsl(var(--surface-hover))] text-fg-muted">
            <AlertCircle size={19} strokeWidth={1.8} aria-hidden />
          </span>
          <h1 className="mt-4 text-[20px] font-semibold tracking-[-0.02em] text-foreground">
            Member account not found
          </h1>
          <p className="mx-auto mt-2 max-w-[32ch] text-[12.5px] leading-relaxed text-fg-muted">
            This sign-in link is no longer available. Check your member email again or ask the
            workspace owner for a new link.
          </p>
          <div className="mt-6 space-y-2">
            <Button
              type="button"
              design="outline"
              size="md"
              className="w-full"
              onClick={() => void brandingQuery.refetch()}
            >
              Try again
            </Button>
            <Button
              type="button"
              design="ghost"
              size="md"
              className="w-full"
              onClick={() => setLocation("/")}
            >
              Go back
            </Button>
          </div>
        </div>
      </AuthLayout>
    );
  }

  return (
    <AuthLayout
      showBrandPanel={false}
      branding={{ ...branding, href: boardPath }}
      showBrandMark
    >
      <div className="space-y-1">
        <h1 className="text-[22px] text-foreground font-medium tracking-[-0.4px]">
          {heading}
        </h1>
        <p className="text-[13px] text-fg-muted">{subheading}</p>
        {step === "sign-in" && openSignup && (
          <p className="pt-1 text-[12px] text-fg-muted">
            Don&apos;t have an account?{" "}
            <button
              type="button"
              onClick={() => {
                setUsePassword(false);
                setError("");
                setNotice("Enter your email and we'll create your account.");
              }}
              className="font-semibold text-foreground transition-opacity hover:opacity-70"
            >
              Sign up
            </button>
          </p>
        )}
      </div>

      {(step === "forgot" || step === "reset") && (
        <button
          type="button"
          onClick={backToSignIn}
          className="inline-flex items-center gap-1.5 text-[12px] font-medium text-fg-muted transition-colors hover:text-foreground"
        >
          <ArrowLeft size={13} strokeWidth={2} aria-hidden />
          Back to sign in
        </button>
      )}

      {step === "sign-in" && (
        <>
          <form
            onSubmit={(event) => {
              if (usePassword) {
                void signIn(event);
              } else {
                event.preventDefault();
                void requestMagicLink();
              }
            }}
            className="space-y-4"
          >
            <div className="space-y-1.5">
              <label htmlFor="member-email" className="text-[13px] font-medium text-foreground">
                Email
              </label>
              <TextInput
                id="member-email"
                type="email"
                autoComplete="email"
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                placeholder="you@example.com"
                autoFocus
                required
              />
            </div>

            {usePassword && (
              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <label
                    htmlFor="member-password"
                    className="text-[13px] font-medium text-foreground"
                  >
                    Password
                  </label>
                  <button
                    type="button"
                    onClick={() => {
                      setError("");
                      setNotice("");
                      setStep("forgot");
                    }}
                    className="text-[12px] text-fg-muted hover:text-foreground transition-colors"
                  >
                    Forgot password?
                  </button>
                </div>
                <div className="relative">
                  <TextInput
                    id="member-password"
                    type={showPassword ? "text" : "password"}
                    autoComplete="current-password"
                    value={password}
                    onChange={(event) => setPassword(event.target.value)}
                    placeholder="••••••••"
                    className="pr-10"
                    required
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((value) => !value)}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-fg-faint hover:text-foreground transition-colors"
                    tabIndex={-1}
                    aria-label={showPassword ? "Hide password" : "Show password"}
                  >
                    {showPassword ? <EyeOff size={14} /> : <Eye size={14} />}
                  </button>
                </div>
              </div>
            )}

            {error && <AuthAlert tone="error">{error}</AuthAlert>}
            {notice && <AuthAlert tone="success">{notice}</AuthAlert>}

            <Button
              type="submit"
              design={usePassword ? undefined : "outline"}
              size="md"
              className="w-full"
              icon={usePassword ? undefined : Mail}
              isLoading={usePassword ? busy : magicBusy}
              disabled={!email.trim() || (usePassword && !password)}
            >
              {usePassword ? "Sign in" : "Email me a Magic Link"}
            </Button>
          </form>

          <div className="space-y-2">
            <GoogleAuthButton
              from="login"
              next={next ?? boardPath}
              community={{ workspaceSlug, slug }}
              divider="before"
            />
            <Button
              type="button"
              design="outline"
              size="md"
              className="w-full"
              icon={usePassword ? Mail : KeyRound}
              onClick={() => {
                setUsePassword((value) => !value);
                setError("");
                setNotice("");
              }}
            >
              {usePassword ? "Continue with Magic Link" : "Use your password instead"}
            </Button>
          </div>
          {!usePassword && (
            <p className="text-center text-[11px] leading-relaxed text-fg-faint">
              {openSignup
                ? "No password needed. New emails join the community; the link works once and expires in 30 minutes."
                : "No password needed. The link works once and expires in 30 minutes."}
            </p>
          )}

          <p className="text-center text-[12px] text-fg-faint">
            By signing in, you agree to our{" "}
            <a
              href="/terms"
              className="text-fg-muted underline underline-offset-2 decoration-fg-faint hover:text-foreground transition-colors"
            >
              Terms
            </a>{" "}
            and{" "}
            <a
              href="/privacy"
              className="text-fg-muted underline underline-offset-2 decoration-fg-faint hover:text-foreground transition-colors"
            >
              Privacy Policy
            </a>
            .
          </p>
        </>
      )}

      {step === "forgot" && (
        <form onSubmit={requestReset} className="space-y-4">
          <div className="space-y-1.5">
            <label htmlFor="reset-email" className="text-[13px] font-medium text-foreground">
              Email
            </label>
            <TextInput
              id="reset-email"
              type="email"
              autoComplete="email"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              placeholder="you@example.com"
              autoFocus
              required
            />
          </div>

          {error && <AuthAlert tone="error">{error}</AuthAlert>}
          {notice && <AuthAlert tone="success">{notice}</AuthAlert>}

          <Button
            type="submit"
            size="md"
            className="w-full"
            isLoading={busy}
            disabled={!email.trim()}
          >
            Email me a reset link
          </Button>
          <p className="text-center text-[11px] leading-relaxed text-fg-faint">
            This only changes your password for {branding.name}.
          </p>
        </form>
      )}

      {(step === "reset" || step === "set-password") && (
        <form onSubmit={(event) => void submitNewPassword(event, step)} className="space-y-4">
          <div className="space-y-1.5">
            <label htmlFor="new-password" className="text-[13px] font-medium text-foreground">
              New password
            </label>
            <div className="relative">
              <TextInput
                id="new-password"
                type={showNewPassword ? "text" : "password"}
                autoComplete="new-password"
                value={newPassword}
                onChange={(event) => setNewPassword(event.target.value)}
                placeholder={`At least ${MIN_PASSWORD} characters`}
                className="pr-10"
                autoFocus
                required
              />
              <button
                type="button"
                onClick={() => setShowNewPassword((value) => !value)}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-fg-faint hover:text-foreground transition-colors"
                tabIndex={-1}
                aria-label={showNewPassword ? "Hide passwords" : "Show passwords"}
              >
                {showNewPassword ? <EyeOff size={14} /> : <Eye size={14} />}
              </button>
            </div>
            <p className="text-[11px] text-fg-faint">Use at least {MIN_PASSWORD} characters.</p>
          </div>

          <div className="space-y-1.5">
            <label htmlFor="confirm-password" className="text-[13px] font-medium text-foreground">
              Confirm password
            </label>
            <TextInput
              id="confirm-password"
              type={showNewPassword ? "text" : "password"}
              autoComplete="new-password"
              value={confirmPassword}
              onChange={(event) => setConfirmPassword(event.target.value)}
              placeholder="Type it again"
              required
            />
          </div>

          {error && <AuthAlert tone="error">{error}</AuthAlert>}
          {notice && <AuthAlert tone="success">{notice}</AuthAlert>}

          <Button
            type="submit"
            size="md"
            className="w-full"
            isLoading={busy}
            disabled={!newPassword || !confirmPassword}
          >
            {step === "reset" ? "Set password and sign in" : "Save password"}
          </Button>

          {step === "set-password" ? (
            <Button
              type="button"
              design="ghost"
              size="md"
              className="w-full"
              onClick={() => void signOutAndStartOver()}
            >
              Use a different account
            </Button>
          ) : null}
        </form>
      )}

      {!branding.hideBranding && (
        <div className="flex justify-center pt-1">
          <PoweredByRocko className="text-fg-faint" />
        </div>
      )}
    </AuthLayout>
  );
}
