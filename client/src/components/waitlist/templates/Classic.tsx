import {
  AvatarStack,
  BrandMark,
  BuiltWithRocko,
  MemberExistsAction,
  ReferralLink,
  SignupNotice,
  WaitlistFields,
  fillTextTokens,
  formatCount,
  wlCardStyle,
  wlHeadingStyle,
} from "../shared";
import { contrastTextFor, waitlistConfirmationCopy } from "@shared/waitlist";
import { ClassicSections } from "../Sections";
import { WaitlistFlow } from "../Flow";
import type { TemplateProps } from "./types";
import { WaitlistVerification, WaitlistVerifiedMessage } from "../Verify";

/**
 * Classic, a single centred card on the brand colour: logo, eyebrow, headline
 * and signup, followed by the section bands on the page background. The hero
 * opens with a quiet status rail and closes with a footer rule when it stands
 * alone, so the page feels finished with or without sections.
 */
export function ClassicTemplate({ config, form, count, recentMembers = [], signupState, hideBranding, previewPageId }: TemplateProps) {
  const { content, brand } = config;
  const year = new Date().getFullYear();
  const sections = config.sections ?? [];
  const footerSection = sections.find((section) => section.type === "footer");
  const bodySections = sections.filter((section) => section.type !== "footer");
  const heroOnly = bodySections.length === 0 && !footerSection;
  const showCount = config.form.showCount && count > 0;
  const inlineForm = config.form.fields.length <= 1;
  const flowActive =
    config.flow.enabled &&
    config.template !== "custom" &&
    config.flow.pages.length > 0 &&
    signupState !== "closed";
  const heroBackground =
    brand.background && /^#[0-9a-f]{6}$/i.test(brand.background) ? brand.background : brand.accent;
  const onHero = contrastTextFor(heroBackground);
  const heroMuted = onHero === "#ffffff" ? "rgba(255,255,255,0.72)" : "rgba(17,17,17,0.62)";
  const heroLine = onHero === "#ffffff" ? "rgba(255,255,255,0.2)" : "rgba(17,17,17,0.14)";
  const dark = brand.theme === "dark";
  const surface = dark ? "#141519" : "#ffffff";
  const success = form.result;
  const communityCopy = success?.community
    ? waitlistConfirmationCopy({
        community: success.community,
        alreadyConfirmed: success.alreadyConfirmed,
        brandName: config.brand.name,
      })
    : null;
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
  const showSubtext = success ? subtext.trim().length > 0 : content.subheadline.trim().length > 0;

  return (
    <div
      className="flex min-h-full flex-1 flex-col"
      style={{ background: "var(--wl-bg)", color: "var(--wl-fg)" }}
    >
      <section
        className="relative flex min-h-[600px] flex-1 flex-col overflow-hidden px-6 py-7 md:py-9"
        style={{
          background: heroBackground,
          color: onHero,
        }}
      >
        <div className="relative z-10 flex flex-1 items-center justify-center py-10">
          <div
            className="wl-rise relative w-full max-w-[460px] border p-7 text-center sm:p-8"
            style={{
              ...wlCardStyle,
              borderColor: "var(--wl-border)",
              background: "var(--wl-surface)",
              boxShadow: "var(--wl-shadow-lift)",
              color: "var(--wl-fg)",
            }}
          >
            <div className="flex flex-col items-center">
              <BrandMark config={config} size={32} />
              {!flowActive || success ? (
                <>
                  <h1
                    data-wl-color="headline"
                    className="mt-5 text-[27px] leading-[1.12] tracking-[-0.025em] text-balance sm:text-[30px]"
                    style={{ ...wlHeadingStyle, color: "var(--wl-c-headline, var(--wl-fg))" }}
                  >
                    {headline}
                  </h1>
                  {showSubtext && (
                    <p
                      data-wl-color="subheadline"
                      className="mt-3 max-w-[46ch] text-[13.5px] leading-[1.65] text-pretty md:text-[14px]"
                      style={{ color: "var(--wl-c-subheadline, var(--wl-muted))" }}
                    >
                      {subtext}
                    </p>
                  )}
                </>
              ) : null}
            </div>

            <div className="mt-7 text-left">
              <ClassicSignup
                config={config}
                form={form}
                count={count}
                signupState={signupState}
                inline={inlineForm}
                previewPageId={previewPageId}
              />
            </div>

            <div className="mt-6">
              {showCount && !success && (
                <div className="flex items-center justify-center gap-2.5">
                  <AvatarStack count={count} members={recentMembers} ringColor={surface} />
                  <span
                    data-wl-color="count"
                    className="text-[12.5px]"
                    style={{ color: "var(--wl-c-count, var(--wl-muted))" }}
                  >
                    {formatCount(count)} {count === 1 ? "person" : "people"} already joined
                  </span>
                </div>
              )}
            </div>
          </div>
        </div>

        {heroOnly && (
          <div
            className="relative z-10 mx-auto flex w-full max-w-6xl flex-wrap items-center justify-between gap-3 border-t pt-5 text-[11.5px]"
            style={{ borderColor: heroLine, color: heroMuted }}
          >
            <span>© {year} {brand.name || "Your product"}</span>
            {!hideBranding && <BuiltWithRocko background={heroBackground} />}
          </div>
        )}
      </section>

      {bodySections.length > 0 && (
        <div className="mx-auto w-full max-w-6xl flex-1 px-6 md:px-10">
          <div className="flex flex-col gap-20 py-20 md:gap-28 md:py-28">
            <ClassicSections sections={bodySections} config={config} count={count} hideBranding={hideBranding} />
          </div>
        </div>
      )}

      {footerSection ? (
        <div className="mx-auto w-full max-w-6xl px-6 md:px-10">
          <ClassicSections sections={[footerSection]} config={config} count={count} hideBranding={hideBranding} />
        </div>
      ) : (
        !heroOnly && (
          <footer className="border-t" style={{ borderColor: "var(--wl-hairline)" }}>
            <div className="mx-auto flex w-full max-w-6xl flex-wrap items-center justify-between gap-2 px-6 py-6 text-[12px] md:px-10">
              <span style={{ color: "var(--wl-faint)" }}>
                © {year} {brand.name || "Your product"}
              </span>
              {!hideBranding && (
                <BuiltWithRocko tone={brand.theme === "dark" ? "light" : "default"} />
              )}
            </div>
          </footer>
        )
      )}
    </div>
  );
}

function ClassicSignup({
  config,
  form,
  count,
  signupState,
  inline,
  previewPageId,
}: TemplateProps & { inline: boolean }) {
  if (form.result) return <ClassicSuccess config={config} form={form} count={count} />;
  const closed =
    signupState === "paused" || signupState === "full" || signupState === "closed";
  const flowActive =
    config.flow.enabled &&
    config.template !== "custom" &&
    config.flow.pages.length > 0 &&
    signupState !== "closed";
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
          variant="classic"
          align="center"
          disabled={closed}
          previewPageId={previewPageId}
          fallbackCopy={{
            eyebrow: config.content.eyebrow,
            title: config.content.headline,
            body: config.content.subheadline,
          }}
          fallbackNote={config.content.note}
        />
      ) : (
        <>
          <WaitlistFields
            config={config}
            form={form}
            variant="classic"
            layout={inline ? "inline" : "stacked"}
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

function ClassicSuccess({ config, form }: TemplateProps) {
  const result = form.result;
  if (!result) return null;
  const referralUrl = result.referralUrl ?? "";
  if (result.pending) {
    return <WaitlistVerification form={form} variant="classic" />;
  }
  if (result.memberExists) {
    return <MemberExistsAction signInUrl={result.signInUrl} variant="classic" />;
  }
  const showReferral = config.success.showReferral && Boolean(referralUrl);
  if (!result.community && !showReferral) {
    return (
      <p
        className="wl-rise mt-1 max-w-[46ch] text-center text-[13.5px] leading-[1.7]"
        style={{ color: "var(--wl-muted)" }}
      >
        {result.message || "Check your inbox to verify your email."}
      </p>
    );
  }
  return (
    <div className="wl-rise flex flex-col items-center text-center">
      <WaitlistVerifiedMessage form={form} config={config} compact />
      {showReferral && (
        <div className="mt-5 w-full">
          <p className="wl-label">Move up with referrals</p>
          <ReferralLink url={referralUrl} variant="classic" />
        </div>
      )}
    </div>
  );
}
