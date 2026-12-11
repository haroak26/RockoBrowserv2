import type { AuthBranding } from "./AuthBrandPanel";
import { appUrl, authFlowFromPath, devbaseAppUrl, isAbsoluteUrl } from "@/lib/auth-hosts";
import { MarcoMark } from "@/components/MarcoLogo";

/**
 * Centred auth layout. The form panel owns the whole page: the mark sits above
 * the form heading, and the document scrolls so tall forms stay reachable on a
 * phone.
 */
export function AuthLayout({
  children,
  branding,
  showBrandMark = true,
  centerOnMobile = false,
}: {
  children: React.ReactNode;
  branding?: AuthBranding;
  /** Kept for callers that used the retired split layout. */
  showBrandPanel?: boolean;
  /** Hide the mark above the form, e.g. while member branding is loading. */
  showBrandMark?: boolean;
  /** Center short auth forms vertically on phones. */
  centerOnMobile?: boolean;
}) {
  const flow = authFlowFromPath();
  const resolvedBranding: AuthBranding | undefined =
    branding ??
    (flow === "devbase"
      ? {
          name: "WaitBase",
          tagline: "Discover what's launching next.",
          about:
            "Upvote and comment on early-access launches, or upgrade to a Rocko account to submit your own.",
          accent: "#2E933C",
          href: devbaseAppUrl("/home"),
        }
      : undefined);
  const brandHref = resolvedBranding?.href
    ? isAbsoluteUrl(resolvedBranding.href)
      ? resolvedBranding.href
      : appUrl(resolvedBranding.href)
    : appUrl("/");

  return (
    <div className="flex min-h-[100dvh] flex-col bg-background lds-auth-page">
      <main
        className={`flex flex-1 justify-center px-6 pb-12 lg:items-center lg:py-12 ${
          centerOnMobile ? "items-center py-12" : "items-start pt-8"
        }`}
      >
        <div className="w-full max-w-[360px]">
          {showBrandMark && (
            <a
              href={brandHref}
              className="inline-flex items-center"
              aria-label={resolvedBranding ? resolvedBranding.name : "Rocko home"}
            >
              {resolvedBranding ? (
                resolvedBranding.logoUrl ? (
                  <img
                    src={resolvedBranding.logoUrl}
                    alt={resolvedBranding.name}
                    className="h-8 w-auto max-w-[200px] object-contain"
                  />
                ) : (
                  <span className="text-[22px] font-medium leading-none tracking-[-0.02em]">
                    {resolvedBranding.name}
                  </span>
                )
              ) : (
                <span className="inline-flex items-center gap-2 text-[22px] font-semibold tracking-[-0.02em]">
                  <MarcoMark size={34} decorative />
                  Rocko
                </span>
              )}
            </a>
          )}
          <div className="mt-6 space-y-7">{children}</div>
        </div>
      </main>
    </div>
  );
}
