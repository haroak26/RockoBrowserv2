import { type WaitlistConfig, type WaitlistRadius, type WaitlistSignupState } from "@shared/waitlist";
import { cn } from "@/lib/utils";
import {
  BrandMark,
  BuiltWithRocko,
  useWaitlistForm,
  WaitlistAnnouncements,
  waitlistThemeVars,
  wlCardStyle,
  wlHeadingStyle,
  type WaitlistAnnouncement,
} from "./shared";
import { ClassicTemplate } from "./templates/Classic";
import { LaunchTemplate } from "./templates/Launch";
import { StudioTemplate } from "./templates/Studio";
import { CustomTemplate } from "./templates/Custom";

/** Templates control their own corners now, so the stored radius is overridden. */
function templateRadius(template: WaitlistConfig["template"]): WaitlistRadius | null {
  if (template === "round" || template === "launch" || template === "studio") {
    return "soft";
  }
  return null;
}

/**
 * Renders a waitlist with its configured template. Used by the public page and
 * by the configurator's live preview (`preview` fakes a successful submit).
 */
export function WaitlistRenderer({
  config,
  slug,
  workspaceSlug = "",
  count,
  recentMembers = [],
  preview = false,
  signupState = "open",
  announcements = [],
  hideBranding = false,
  previewPageId,
}: {
  config: WaitlistConfig;
  slug: string;
  workspaceSlug?: string;
  count: number;
  /** Newest confirmed members shown in the public join stack. */
  recentMembers?: { name: string | null; initials: string; avatarUrl: string | null }[];
  preview?: boolean;
  /** Paused, full or closed lists stay live, with the signup form greyed out. */
  signupState?: WaitlistSignupState;
  /** Announcements targeted at the waitlist page. */
  announcements?: WaitlistAnnouncement[];
  /** Paid plans remove the "Built with Rocko" attribution. */
  hideBranding?: boolean;
  /** Editor preview: show this flow page first. */
  previewPageId?: string;
}) {
  const form = useWaitlistForm(config, slug, workspaceSlug, preview);
  const radius = templateRadius(config.template);
  const studio = config.template === "studio";
  const themed: WaitlistConfig = {
    ...config,
    brand: {
      ...config.brand,
      ...(radius ? { radius } : {}),
      // Studio always renders light on its brand field. The hero colour is the
      // brand accent and is not exposed as an editable background.
      ...(studio ? { theme: "light" as const, background: null } : {}),
    },
  };
  const vars = waitlistThemeVars(themed);
  const roundCorners =
    config.template === "round" || config.template === "launch" || config.template === "studio";

  // Custom templates render user markup we can't disable, so they get the
  // branded closed screen instead.
  if (signupState !== "open" && config.template === "custom") {
    return (
      <div
        className="wl-root flex min-h-full flex-1 flex-col"
        style={{ ...vars, fontFamily: "var(--wl-body-font)" }}
      >
        <WaitlistAnnouncements announcements={announcements} />
        <WaitlistClosed
          config={config}
          state={
            signupState === "full"
              ? "full"
              : signupState === "closed"
                ? "closed"
                : "paused"
          }
          hideBranding={hideBranding}
        />
      </div>
    );
  }

  const props = {
    config: themed,
    form,
    count,
    recentMembers,
    preview,
    signupState,
    announcements,
    hideBranding,
    previewPageId,
  };
  const classicLayout = config.template === "round";

  return (
    <div
      className={cn("wl-root flex min-h-full flex-col", roundCorners && "rounded-surface")}
      style={{ ...vars, fontFamily: "var(--wl-body-font)" }}
    >
      <WaitlistAnnouncements announcements={announcements} />
      {classicLayout && <ClassicTemplate {...props} />}
      {config.template === "launch" && <LaunchTemplate {...props} />}
      {config.template === "studio" && <StudioTemplate {...props} />}
      {config.template === "custom" && <CustomTemplate {...props} />}
    </div>
  );
}

/** Branded paused / full / closed screen, only used by custom templates. */
function WaitlistClosed({
  config,
  state,
  hideBranding,
}: {
  config: WaitlistConfig;
  state: Exclude<WaitlistSignupState, "open" | "draft">;
  hideBranding: boolean;
}) {
  const copy =
    state === "full"
      ? {
          title: "This waitlist is full",
          body: "Every spot has been taken for now. Check back later, spots can open up again.",
        }
      : state === "closed"
        ? {
            title: "Waitlist Closed",
            body: "This waitlist has closed permanently and is not accepting new signups.",
          }
        : {
            title: "Signups are paused",
            body: "We are not accepting new signups right now. Check back soon.",
          };
  const heroBackground =
    config.brand.background && /^#[0-9a-f]{6}$/i.test(config.brand.background)
      ? config.brand.background
      : config.brand.accent;
  return (
    <section
      className="relative flex min-h-[520px] flex-1 items-center justify-center px-6 py-16 md:py-24"
      style={{ background: "var(--wl-hero-bg)" }}
    >
      <div
        className="wl-rise w-full max-w-[440px] border p-6 text-center sm:p-8"
        style={{
          ...wlCardStyle,
          borderColor: "var(--wl-border)",
          background: "var(--wl-surface)",
          boxShadow: "var(--wl-shadow-lift)",
        }}
      >
        <div className="flex flex-col items-center">
          <BrandMark config={config} size={36} />
          <h1
            className="mt-5 text-[24px] leading-[1.2] tracking-[-0.015em] text-balance sm:text-[27px]"
            style={wlHeadingStyle}
          >
            {copy.title}
          </h1>
          <p
            className="mt-3 text-[14px] leading-[1.7] text-pretty"
            style={{ color: "var(--wl-muted)" }}
          >
            {copy.body}
          </p>
        </div>
      </div>
      {!hideBranding && (
        <span className="absolute bottom-5 right-6">
          <BuiltWithRocko background={heroBackground} />
        </span>
      )}
    </section>
  );
}
