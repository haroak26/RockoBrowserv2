import type { WaitlistConfig, WaitlistSignupState } from "@shared/waitlist";
import type { WaitlistAnnouncement, WaitlistFormApi } from "../shared";

export type { WaitlistAnnouncement };

export type TemplateProps = {
  config: WaitlistConfig;
  form: WaitlistFormApi;
  count: number;
  /** Newest confirmed members for the join avatar stack. */
  recentMembers?: { name: string | null; initials: string; avatarUrl: string | null }[];
  preview?: boolean;
  /** Paused or full lists keep the page but disable the signup form. */
  signupState?: WaitlistSignupState;
  /** Project announcements targeted at the waitlist page. */
  announcements?: WaitlistAnnouncement[];
  /** Paid plans remove the "Built with Rocko" attribution. */
  hideBranding?: boolean;
  /** Editor preview: show this flow page first. */
  previewPageId?: string;
};
