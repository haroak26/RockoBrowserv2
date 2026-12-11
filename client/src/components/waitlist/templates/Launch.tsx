import { cn } from "@/lib/utils";
import { contrastTextFor, waitlistConfirmationCopy } from "@shared/waitlist";
import {
  AvatarStack,
  BuiltWithRocko,
  SignupNotice,
  fillTextTokens,
  formatCount,
  MemberExistsAction,
  ReferralLink,
  WaitlistFields,
  wlCardStyle,
  wlHeadingStyle,
} from "../shared";
import { LaunchSections } from "../Sections";
import { WaitlistFlow } from "../Flow";
import type { TemplateProps } from "./types";
import { WaitlistVerification, WaitlistVerifiedMessage } from "../Verify";

/**
 * Split, a coloured hero card holding the copy on the left and a white
 * signup card on the right, followed by left-aligned section bands. For
 * studios and brands.
 */
export function LaunchTemplate({ config, form, count, recentMembers = [], signupState, announcements, hideBranding, previewPageId }: TemplateProps) {
  const { content, brand } = config;
  const year = new Date().getFullYear();
  const sections = config.sections ?? [];
  const footerSection = sections.find((section) => section.type === "footer");
  const bodySections = sections.filter((section) => section.type !== "footer");
  const showCount = config.form.showCount && count > 0;
  const centered = brand.align === "center";
  const flowActive =
    config.flow.enabled &&
    config.template !== "custom" &&
    config.flow.pages.length > 0 &&
    signupState !== "closed";
  const success = form.result;
  const communityCopy = success?.community
    ? waitlistConfirmationCopy({
        community: success.community,
        alreadyConfirmed: success.alreadyConfirmed,
        brandName: config.brand.name,
      })
    : null;
  const heroBackground =
    brand.background && /^#[0-9a-f]{6}$/i.test(brand.background) ? brand.background : brand.accent;
  // Copy sits on the coloured hero card, so its ink flips with the background
  // luminance the same way the Classic hero does.
  const onHero = contrastTextFor(heroBackground);
  const heroMuted = onHero === "#ffffff" ? "rgba(255,255,255,0.78)" : "rgba(17,17,17,0.66)";
  const headline = success
    ? success.pending
      ? "Check your inbox"
      : communityCopy
        ? communityCopy.title
        : success.memberExists
          ? "Email already in use"
          : success.duplicate
            ? "You're already on the list"
            : fillTextTokens(config.success.headline, config, count) || "You're on the list"
    : signupState === "closed"
      ? "Waitlist Closed"
      : fillTextTokens(content.headline, config, count);
  const subtext = success
    ? success.pending
      ? success.message || "We sent you a code to verify your email."
      : communityCopy
        ? communityCopy.body
        : success.memberExists
          ? success.message || "An account with this email already exists. Sign in to continue."
          : success.duplicate
            ? success.message || "You were already on the list."
            : fillTextTokens(config.success.body, config, count)
    : fillTextTokens(content.subheadline, config, count);

  return (
    <div
      className="flex min-h-full flex-1 flex-col"
      style={{ background: "var(--wl-bg)", color: "var(--wl-fg)" }}
    >
      {/* Equal gutters: the hero card sits the same distance from the top,
          left and right screen edges at every breakpoint. */}
      <main className="mx-auto w-full max-w-6xl flex-1 px-5 pt-5 sm:px-6 sm:pt-6 md:px-10 md:pt-10">
        <section
          className="wl-rise p-6 sm:p-8 md:p-10 lg:p-12"
          style={{ ...wlCardStyle, background: "var(--wl-hero-bg)" }}
        >
          {/* The white card stretches to the content height, so its gap to the
              coloured edge stays equal above, right and below at every width. */}
          <div className="grid gap-x-16 gap-y-6 sm:gap-y-8 md:gap-y-10 lg:grid-cols-2 lg:gap-y-0">
            <div
              className={cn(
                "flex min-w-0 flex-col lg:justify-center",
                centered && "text-center",
              )}
            >
              <h1
                data-wl-color="headline"
                className="text-[30px] leading-[1.16] tracking-[-0.015em] text-balance sm:text-[36px] md:text-[40px]"
                style={{ ...wlHeadingStyle, color: `var(--wl-c-headline, ${onHero})` }}
              >
                {headline}
              </h1>
              <p
                data-wl-color="subheadline"
                className={cn(
                  "mt-4 max-w-[460px] text-[14.5px] leading-[1.7] text-pretty md:text-[15.5px]",
                  centered && "mx-auto",
                )}
                style={{ color: `var(--wl-c-subheadline, ${heroMuted})` }}
              >
                {subtext}
              </p>

              {showCount && !form.result && (
                <div
                  className={cn(
                    "mt-8 flex items-center gap-2.5",
                    centered && "justify-center",
                  )}
                >
                  {/* Ring matches the hero card so avatars tuck behind each
                      other instead of wearing white outlines. */}
                  <AvatarStack
                    count={count}
                    members={recentMembers}
                    ringColor={heroBackground}
                  />
                  <span data-wl-color="count" className="text-[13px]" style={{ color: `var(--wl-c-count, ${heroMuted})` }}>
                    {formatCount(count)} {count === 1 ? "person" : "people"} already joined
                  </span>
                </div>
              )}
            </div>

            <div
              className={cn("wl-rise min-w-0 lg:flex lg:flex-col", centered && "text-center")}
              style={{ animationDelay: "100ms" }}
            >
              <div
                className={cn(
                  "flex w-full flex-col justify-center p-5 sm:p-6 lg:max-w-[400px] lg:flex-1",
                  centered ? "mx-auto text-left" : "lg:ml-auto",
                )}
                style={{
                  ...wlCardStyle,
                  // Inner radius: the card sits inside the coloured edge, so its
                  // corners stay concentric with the hero card.
                  borderRadius: "max(0px, calc(var(--wl-radius-card) - 8px))",
                  background: "var(--wl-surface)",
                }}
              >
                <LaunchSignup config={config} form={form} count={count} signupState={signupState} centered={centered} flowActive={flowActive} previewPageId={previewPageId} />
              </div>
            </div>
          </div>
        </section>

        {bodySections.length > 0 && (
          <div className="flex flex-col gap-20 pb-20 pt-16 md:gap-28 md:pb-28 md:pt-20">
            <LaunchSections sections={bodySections} config={config} count={count} hideBranding={hideBranding} />
          </div>
        )}
      </main>

      {footerSection ? (
        <div className="mx-auto w-full max-w-6xl px-5 sm:px-6 md:px-10">
          <LaunchSections sections={[footerSection]} config={config} count={count} hideBranding={hideBranding} />
        </div>
      ) : (
        <footer className="border-t" style={{ borderColor: "var(--wl-hairline)" }}>
          <div className="mx-auto flex w-full max-w-6xl flex-wrap items-center justify-between gap-2 px-5 py-6 text-[13px] sm:px-6 md:px-10">
            <span style={{ color: "var(--wl-faint)" }}>
              © {year} {brand.name || "Your product"}
            </span>
            {!hideBranding && (
              <BuiltWithRocko tone={brand.theme === "dark" ? "light" : "default"} />
            )}
          </div>
        </footer>
      )}
    </div>
  );
}

function LaunchSignup({
  config,
  form,
  count,
  signupState,
  centered,
  flowActive,
  previewPageId,
}: TemplateProps & { centered: boolean; flowActive: boolean }) {
  if (form.result) return <LaunchSuccess config={config} form={form} count={count} />;
  const closed =
    signupState === "paused" || signupState === "full" || signupState === "closed";
  return (
    <>
      {(signupState === "paused" || signupState === "full") && (
        <SignupNotice state={signupState} />
      )}
      {flowActive ? (
        <WaitlistFlow
          config={config}
          form={form}
          count={count}
          variant="launch"
          align={centered ? "center" : "left"}
          disabled={closed}
          previewPageId={previewPageId}
          fallbackNote={config.content.note}
        />
      ) : (
        <>
          <WaitlistFields
            config={config}
            form={form}
            variant="launch"
            layout="stacked"
            disabled={closed}
          />
          {config.content.note && (
            <p data-wl-color="note" className="mt-3 text-center text-[12.5px] leading-relaxed" style={{ color: "var(--wl-c-note, var(--wl-faint))" }}>
              {fillTextTokens(config.content.note, config, count)}
            </p>
          )}
        </>
      )}
    </>
  );
}

function LaunchSuccess({ config, form }: TemplateProps) {
  const result = form.result;
  if (!result) return null;
  const referralUrl = result.referralUrl ?? "";
  if (result.pending) {
    return <WaitlistVerification form={form} variant="launch" />;
  }
  if (result.memberExists) {
    return <MemberExistsAction signInUrl={result.signInUrl} variant="launch" />;
  }
  const showReferral = config.success.showReferral && Boolean(referralUrl);
  if (!result.community && !showReferral) {
    return (
      <p className="wl-rise mt-1 max-w-[46ch] text-[13.5px] leading-[1.7]" style={{ color: "var(--wl-muted)" }}>
        {result.message || "Check your inbox to verify your email."}
      </p>
    );
  }
  return (
    <div className="wl-rise">
      <WaitlistVerifiedMessage form={form} config={config} compact />
      {showReferral && (
        <div className="mt-5">
          <p className="wl-label">Move up with referrals</p>
          <ReferralLink url={referralUrl} variant="launch" />
        </div>
      )}
    </div>
  );
}
