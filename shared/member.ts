/**
 * Shared types for community member logins.
 *
 * Members are community-scoped: the same email can hold a separate account
 * (with its own password) in each community. There is no cross-community
 * account surface, signing in happens on the community's own auth page.
 */

/** Canonical member sign-in route for a community. */
export function communityAuthPath(slug: string): string {
  return `/c/${encodeURIComponent(slug)}/auth`;
}

export type MemberCommunity = {
  id: string;
  name: string;
  workspaceSlug: string;
  slug: string;
  logoUrl: string | null;
  accent: string;
  hideBranding: boolean;
};

export type MemberAccount = {
  id: string;
  email: string;
  name: string | null;
  avatarUrl: string | null;
  createdAt: string | null;
  /** True while the emailed temporary password has not been replaced. */
  mustChangePassword: boolean;
};

/** Where a membership sits in the waitlist → application → access pipeline. */
export type MemberAccessStage = "waitlist" | "applied" | "member" | "declined" | "left";

export type MemberMembership = {
  subscriberId: string;
  waitlistId: string;
  waitlistName: string;
  waitlistSlug: string;
  subscriberStatus: string;
  position: number;
  referralCode: string;
  confirmedAt: string | null;
  communityStatus: string;
  communityReviewedAt: string | null;
  communityRejectionReason: string | null;
  stage: MemberAccessStage;
};

export type CommunityMemberSession =
  | {
      kind: "member";
      signedIn: true;
      account: MemberAccount;
      community: MemberCommunity;
      /** Approved member of this community. */
      member: boolean;
      membership: MemberMembership | null;
    }
  | {
      kind: "user";
      signedIn: true;
      account: MemberAccount;
      community: MemberCommunity;
      /** The Rocko user has team access to the workspace that owns the board. */
      member: boolean;
    };

export type CommunityBoardAccess = {
  signedIn: boolean;
  member: boolean;
  canView: boolean;
  canWrite: boolean;
  role?: string | null;
  communityId: string;
};
