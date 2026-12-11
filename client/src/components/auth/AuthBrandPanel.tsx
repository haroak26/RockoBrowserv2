import { cn } from "@/lib/utils";
import { contrastTextFor } from "@shared/color";
import { appUrl } from "@/lib/auth-hosts";
import { MarcoMark } from "@/components/MarcoLogo";

export type AuthBranding = {
  name: string;
  tagline?: string;
  about?: string;
  logoUrl?: string | null;
  accent?: string | null;
  /** Where the logo/name links to. */
  href?: string;
};

const clamp = (value: string, max: number) =>
  value.length > max ? `${value.slice(0, max).trimEnd()}…` : value;

/**
 * Split-auth brand panel, the inset half of the auth screens. Rendered on
 * the right by AuthLayout, and used by the onboarding shell and boot screen.
 * The default fill sits a subtle step darker than the app sidebar so the
 * inset panel reads against the page without becoming a dark block. Passing
 * `branding` swaps the Rocko identity for a community's: its accent becomes
 * the panel colour, with the logo, tagline and about text on top.
 *
 * The static boot splash in client/index.html replicates the default markup in
 * inline CSS, so keep the two in sync when changing anything here.
 */
export function AuthBrandPanel({
  className,
  branding,
  showLogo = true,
}: {
  className?: string;
  branding?: AuthBranding;
  /** Set false when the shell renders its own mark above the form. */
  showLogo?: boolean;
}) {
  const accent = branding?.accent || null;
  const onAccent = accent ? contrastTextFor(accent) : "#ffffff";
  const href = branding ? branding.href ?? "/" : appUrl("/");

  return (
    <aside
      className={cn(
        "relative overflow-hidden shrink-0 flex flex-col gap-6 rounded-[18px] px-6 py-7 lg:m-4 lg:w-1/2 lg:px-14 lg:py-12",
        !accent && "bg-auth-panel text-foreground",
        className,
      )}
      style={accent ? { backgroundColor: accent, color: onAccent } : undefined}
    >
      {showLogo ? (
        <a
          href={href}
          className="relative z-10 inline-flex w-fit items-center gap-2.5 lg:absolute lg:left-14 lg:top-12"
          aria-label={branding ? branding.name : "Rocko home"}
        >
          {branding ? (
            branding.logoUrl ? (
              <img
                src={branding.logoUrl}
                alt={branding.name}
                className="h-8 w-auto max-w-[200px] object-contain"
              />
            ) : (
              <span className="text-[21px] font-medium leading-none">{branding.name}</span>
            )
          ) : (
            <span className="inline-flex items-center gap-2 text-[21px] font-semibold leading-none tracking-[-0.02em]">
              <MarcoMark size={30} decorative />
              Rocko
            </span>
          )}
        </a>
      ) : null}

      <div className="relative flex flex-1 items-center">
      <div className="relative max-w-[520px]">
        {branding ? (
          <>
            <h2 className="text-balance font-sans text-[23px] font-medium leading-[1.14] tracking-[-0.02em] lg:text-[29px]">
              {branding.tagline?.trim() || branding.name}
            </h2>
            {branding.about?.trim() ? (
              <p className="mt-3 hidden max-w-[440px] text-[13.5px] sm:block lg:text-[14.5px] leading-[1.7] opacity-70">
                {clamp(branding.about.trim(), 220)}
              </p>
            ) : null}
          </>
        ) : (
          <>
            <span
              aria-hidden
              className="mb-5 block h-[2px] w-10 rounded-full bg-[hsl(var(--brand))]"
            />
            <h2 className="text-balance font-sans text-[23px] font-medium leading-[1.14] tracking-[-0.02em] text-foreground lg:text-[29px]">
              Ask anything.
              <br />
              Think it through with Rocko.
            </h2>
          </>
        )}
      </div>
      </div>

      <p className="relative z-10 hidden text-[12px] opacity-45 lg:absolute lg:bottom-12 lg:left-14 lg:block">
        © {new Date().getFullYear()} {branding ? branding.name : "Rocko"}. All rights reserved.
      </p>
    </aside>
  );
}
