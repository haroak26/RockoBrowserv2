import { cn } from "@/lib/utils";
import { waitlistConfirmationCopy } from "@shared/waitlist";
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
  wlHeadingStyle,
} from "../shared";
import { ClassicSections } from "../Sections";
import { WaitlistFlow } from "../Flow";
import type { TemplateProps } from "./types";
import { WaitlistVerification, WaitlistVerifiedMessage } from "../Verify";

/**
 * Studio, a calm white page with quiet line inputs. A cleaner take on the old
 * Focus layout: one aligned column, smaller type and no all-caps labels.
 */
export function StudioTemplate({
  config,
  form,
  count,
  recentMembers = [],
  signupState,
  hideBranding,
  previewPageId,
}: TemplateProps) {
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
  const heroBackground = "#ffffff";
  const onHero = "#16181d";
  const heroMuted = "#74767f";
  const heroLine = "rgba(17,17,17,0.14)";
  const heroError = "#a61b1b";
  const focusVars = {
    "--wl-focus-fg": onHero,
    "--wl-focus-muted": heroMuted,
    "--wl-focus-line": heroLine,
    "--wl-focus-error": heroError,
  } as React.CSSProperties;
  const status =
    signupState === "draft"
      ? "Preview"
      : signupState === "closed"
        ? "Waitlist closed"
        : signupState === "full"
          ? "Waitlist full"
          : signupState === "paused"
            ? "Signups paused"
            : null;
  const headerMeta = status;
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
      ? "Waitlist closed"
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
        className="relative flex min-h-[460px] flex-1 flex-col"
        style={{ background: heroBackground, color: onHero }}
      >
        <main className="mx-auto flex w-full max-w-6xl flex-1 items-center px-6 py-12 md:px-10 md:py-16">
          <div className={cn("w-full max-w-[520px]", centered && "mx-auto text-center")}>
            <div className={cn("mb-7 flex items-center gap-3", centered && "justify-center")}>
              <BrandMark config={config} size={24} />
              {headerMeta ? (
                <span className="text-[12px]" style={{ color: heroMuted }}>
                  {headerMeta}
                </span>
              ) : null}
            </div>

            {!flowActive || success ? (
              <>
                <h1
                  data-wl-color="headline"
                  className="text-[27px] leading-[1.12] tracking-[-0.03em] text-balance sm:text-[32px] md:text-[36px]"
                  style={{ ...wlHeadingStyle, color: `var(--wl-c-headline, ${onHero})` }}
                >
                  {headline}
                </h1>
                {showSubtext && (
                  <p
                    data-wl-color="subheadline"
                    className={cn(
                      "mt-3 max-w-[500px] text-[14px] leading-[1.65] text-pretty md:text-[15px]",
                      centered && "mx-auto",
                    )}
                    style={{ color: `var(--wl-c-subheadline, ${heroMuted})` }}
                  >
                    {subtext}
                  </p>
                )}
              </>
            ) : (
              <h1 className="sr-only">{fillTextTokens(content.headline, config, count)}</h1>
            )}

            <>
              {(signupState === "paused" || signupState === "full") && (
                <div className={cn("mt-6", centered && "flex justify-center")}>
                  <SignupNotice state={signupState} />
                </div>
              )}
              {success ? (
                <div className={cn("mt-7", centered && "flex justify-center")}>
                  <StudioSuccess config={config} form={form} />
                </div>
              ) : (
                <div
                  className={cn("wl-studio-line mt-7", centered && "text-left")}
                  style={focusVars}
                >
                  {flowActive ? (
                    <WaitlistFlow
                      config={config}
                      form={form}
                      count={count}
                      variant="focus"
                      align={centered ? "center" : "left"}
                      disabled={signupState === "paused" || signupState === "full"}
                      previewPageId={previewPageId}
                      fallbackCopy={{
                        eyebrow: content.eyebrow,
                        title: content.headline,
                        body: content.subheadline,
                      }}
                      fallbackNote={content.note}
                    />
                  ) : (
                    <>
                      <StudioSignup config={config} form={form} signupState={signupState} />
                      {content.note && (
                        <p
                          data-wl-color="note"
                          className="mt-4 text-[12.5px] leading-relaxed"
                          style={{ color: `var(--wl-c-note, ${heroMuted})` }}
                        >
                          {fillTextTokens(content.note, config, count)}
                        </p>
                      )}
                    </>
                  )}
                </div>
              )}
            </>

            {showCount && !success && (
              <div
                className={cn(
                  "mt-7 flex flex-wrap items-center gap-2.5",
                  centered && "justify-center",
                )}
              >
                <AvatarStack count={count} members={recentMembers} ringColor={heroBackground} />
                <span
                  data-wl-color="count"
                  className="text-[12.5px]"
                  style={{ color: `var(--wl-c-count, ${heroMuted})` }}
                >
                  {formatCount(count)} {count === 1 ? "person" : "people"} already joined
                </span>
              </div>
            )}
          </div>
        </main>
      </section>

      {bodySections.length > 0 && (
        <div className="border-t" style={{ borderColor: "var(--wl-hairline)" }}>
          <div className="mx-auto flex w-full max-w-4xl flex-col gap-20 px-6 py-20 md:gap-28 md:py-28">
            <ClassicSections
              sections={bodySections}
              config={config}
              count={count}
              hideBranding={hideBranding}
            />
          </div>
        </div>
      )}

      {footerSection ? (
        <div className="mx-auto w-full max-w-6xl px-6 md:px-10">
          <ClassicSections
            sections={[footerSection]}
            config={config}
            count={count}
            hideBranding={hideBranding}
          />
        </div>
      ) : (
        <footer className="border-t" style={{ borderColor: "var(--wl-hairline)" }}>
          <div className="mx-auto flex w-full max-w-6xl flex-wrap items-center justify-between gap-3 px-6 py-6 text-[12px] md:px-10">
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

function StudioSignup({
  config,
  form,
  signupState,
}: Pick<TemplateProps, "config" | "form" | "signupState">) {
  const closed = signupState === "paused" || signupState === "full" || signupState === "closed";
  return (
    <WaitlistFields
      config={config}
      form={form}
      variant="focus"
      layout="stacked"
      disabled={closed}
    />
  );
}

function StudioSuccess({ config, form }: Pick<TemplateProps, "config" | "form">) {
  const result = form.result;
  if (!result) return null;
  const referralUrl = result.referralUrl ?? "";
  if (result.pending) {
    return (
      <div
        className="wl-rise max-w-[440px] rounded-[12px] border p-5"
        style={{
          borderColor: "var(--wl-border)",
          background: "var(--wl-surface)",
          color: "var(--wl-fg)",
        }}
      >
        <WaitlistVerification form={form} variant="focus" />
      </div>
    );
  }
  if (result.memberExists) {
    return <MemberExistsAction signInUrl={result.signInUrl} variant="focus" />;
  }
  const showReferral = config.success.showReferral && Boolean(referralUrl);
  if (!result.community && !showReferral) {
    return (
      <p
        className="wl-rise max-w-[46ch] text-[13.5px] leading-[1.7]"
        style={{ color: "var(--wl-muted)" }}
      >
        {result.message || "Check your inbox to verify your email."}
      </p>
    );
  }
  return (
    <div
      className="wl-rise max-w-[440px] rounded-[12px] border p-5"
      style={{
        borderColor: "var(--wl-border)",
        background: "var(--wl-surface)",
        color: "var(--wl-fg)",
      }}
    >
      <WaitlistVerifiedMessage form={form} config={config} compact />
      {showReferral && (
        <div className="mt-5">
          <p className="wl-label">Move up with referrals</p>
          <ReferralLink url={referralUrl} variant="focus" />
        </div>
      )}
    </div>
  );
}
