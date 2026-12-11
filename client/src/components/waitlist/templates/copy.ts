import {
  fillTextTokens,
  type SubmitResult,
} from "../shared";
import {
  waitlistConfirmationCopy,
  type WaitlistConfig,
  type WaitlistSignupState,
} from "@shared/waitlist";

/**
 * Hero copy shared by the newer templates. A finished signup replaces the
 * pitch with the result, a pending signup asks for the inbox, and community
 * outcomes use the confirmation copy rather than inventing their own.
 */
export function templateHeroCopy(
  config: WaitlistConfig,
  count: number,
  signupState: WaitlistSignupState,
  success: SubmitResult | null,
): { headline: string; subtext: string; communityCopy: ReturnType<typeof waitlistConfirmationCopy> | null } {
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
      : fillTextTokens(config.content.headline, config, count);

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
    : fillTextTokens(config.content.subheadline, config, count);

  return { headline, subtext, communityCopy };
}

/** Hero colour used for glows and tints, falling back to the accent. */
export function templateHeroColour(config: WaitlistConfig): string {
  const background = config.brand.background;
  return background && /^#[0-9a-f]{6}$/i.test(background) ? background : config.brand.accent;
}
