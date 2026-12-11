import { Button } from "@/components/button";
import { usePublicAuthConfig } from "@/hooks/use-auth-enabled";
import { isAppHost } from "@/lib/custom-domains-api";
import { SITE_URL } from "@shared/seo";
import { BLOCKED_SIGNUP_MESSAGE } from "@shared/account-safety";
import type { AccountKind } from "@shared/accounts";
import type { AuthFlow } from "@/lib/auth-hosts";

/** Human copy for the `?error=` codes the Google callback redirects with. */
const GOOGLE_ERROR_MESSAGES: Record<string, string> = {
  google_unavailable: "Google sign-in isn't available right now.",
  google_cancelled: "Google sign-in was cancelled.",
  google_state: "That sign-in attempt expired. Please try again.",
  google_failed: "Couldn't sign in with Google. Please try again.",
  google_unverified: "Your Google email isn't verified, so we can't use it to sign in.",
  google_suspended:
    "This account is suspended. Contact support if you believe this is a mistake.",
  google_email_blocked: BLOCKED_SIGNUP_MESSAGE,
};

/** Maps a Google error code in the current URL to a message, else "". */
export function googleAuthErrorFromLocation(): string {
  if (typeof window === "undefined") return "";
  const code = new URLSearchParams(window.location.search).get("error");
  if (!code || !code.startsWith("google_")) return "";
  return GOOGLE_ERROR_MESSAGES[code] ?? GOOGLE_ERROR_MESSAGES.google_failed;
}

function GoogleMark() {
  return (
    <svg width="16" height="16" viewBox="0 0 48 48" aria-hidden="true">
      <path
        fill="#EA4335"
        d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
      />
      <path
        fill="#4285F4"
        d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
      />
      <path
        fill="#FBBC05"
        d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"
      />
      <path
        fill="#34A853"
        d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"
      />
    </svg>
  );
}

/**
 * "Continue with Google" with an optional "or" rule. Hidden until the server
 * confirms Google credentials are configured, and carries the current `next`
 * target through the OAuth round trip.
 */
export function GoogleAuthButton({
  from,
  next,
  community,
  flow,
  accountKind,
  divider = "after",
  onBeforeContinue,
}: {
  from: "login" | "signup";
  next?: string | null;
  /** When set, Google signs into this community's member account. */
  community?: { workspaceSlug: string; slug: string } | null;
  /** WaitBase auth flow; absent for standard Rocko auth and member sign-in. */
  flow?: AuthFlow;
  /** Starting account kind for a WaitBase Google signup. */
  accountKind?: AccountKind;
  /** `before` puts the "or" rule above the Google button, below the form CTA. */
  divider?: "before" | "after" | "none";
  /** Return false to stop the redirect, e.g. until legal documents are read. */
  onBeforeContinue?: () => boolean;
}) {
  const { googleEnabled } = usePublicAuthConfig();
  if (!googleEnabled) return null;

  const params = new URLSearchParams({ from });
  const target = next && next.startsWith("/") && !next.startsWith("//") ? next : null;
  if (target) params.set("next", target);
  if (flow === "devbase") params.set("flow", "devbase");
  if (accountKind) params.set("accountKind", accountKind);
  if (community?.workspaceSlug && community.slug) {
    params.set("workspace", community.workspaceSlug);
    params.set("community", community.slug);
  }
  const onTenantHost =
    typeof window !== "undefined" && !isAppHost(window.location.hostname);
  if (onTenantHost && community?.workspaceSlug && community.slug) {
    params.set("origin", window.location.origin);
  }
  const authEndpoint =
    onTenantHost && community?.workspaceSlug && community.slug
      ? `${SITE_URL}/api/auth/v2/google`
      : "/api/auth/v2/google";

  const rule = (
    <div className="flex items-center gap-3 text-[11.5px] uppercase tracking-[0.08em] text-fg-faint">
      <span className="h-px flex-1 bg-[hsl(var(--border))]" />
      or
      <span className="h-px flex-1 bg-[hsl(var(--border))]" />
    </div>
  );

  return (
    <div className="space-y-5">
      {divider === "before" && rule}
      <Button
        type="button"
        design="outline"
        size="md"
        className="w-full bg-[hsl(var(--border))]"
        onClick={() => {
          if (onBeforeContinue && !onBeforeContinue()) return;
          window.location.href = `${authEndpoint}?${params.toString()}`;
        }}
      >
        <span className="inline-flex items-center justify-center gap-2.5">
          <GoogleMark />
          Continue with Google
        </span>
      </Button>
      {divider === "after" && rule}
    </div>
  );
}
