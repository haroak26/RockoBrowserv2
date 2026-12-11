/** A public maker credit shown on a launch. */
export type FeaturedLaunchMaker = {
  name: string;
  username: string;
  avatarUrl: string | null;
};

/** Public launch listing shown on WaitBase. */
export type FeaturedLaunch = {
  id: string;
  waitlistId: string;
  waitlistName: string;
  waitlistSlug: string;
  workspaceName: string;
  workspaceSlug: string;
  workspaceLogoUrl: string | null;
  /** Public makers credited on this launch. */
  makers?: FeaturedLaunchMaker[];
  /** Topic labels shown on the launch details page. */
  topics?: string[];
  /** Product shots chosen for this launch, or the waitlist's own images. */
  imageUrls: string[];
  title: string;
  description: string;
  /** Target audience size. 0 means the launch has no goal and stays open. */
  usersNeeded: number;
  /** Confirmed members on the waitlist. */
  joined: number;
  /** Community-style engagement counts shown in the launch row. */
  votes: number;
  comments: number;
  createdAt: string;
};

/** One comment on a WaitBase launch. */
export type FeaturedLaunchComment = {
  id: string;
  body: string;
  authorName: string;
  authorAvatarUrl: string | null;
  createdAt: string;
  isMine: boolean;
};

/** A workspace + waitlist the signed-in owner can launch on the board. */
export type FeaturedLaunchChoice = {
  id: string;
  name: string;
  slug: string;
  status: string;
  subscriberCount: number;
  /** Hard signup cap shared with the publish page. Null means no cap. */
  maxSignups: number | null;
  launch: {
    id: string;
    title: string;
    description: string;
    usersNeeded: number;
    imageUrls: string[];
    createdAt: string;
  } | null;
};

export type FeaturedLaunchWorkspace = {
  id: string;
  name: string;
  slug: string;
  logoUrl: string | null;
  role: string;
  plan: string;
  limit: number | "unlimited";
  launchCount: number;
  waitlists: FeaturedLaunchChoice[];
};

/** The signed-in owner's WaitBase settings and waitlist choices. */
export type FeaturedSettings = {
  enabled: boolean;
  /** How many waitlists this plan can feature. */
  limit: number | "unlimited";
  waitlists: {
    id: string;
    name: string;
    slug: string;
    status: string;
    subscriberCount: number;
    /** Hard signup cap shared with the publish page. Null means no cap. */
    maxSignups: number | null;
    launch: {
      id: string;
      title: string;
      description: string;
      usersNeeded: number;
      imageUrls: string[];
      createdAt: string;
    } | null;
  }[];
};

export type FeaturedLaunchInput = {
  title: string;
  description: string;
  usersNeeded: number;
  imageUrls?: string[];
};

export const FEATURED_TITLE_MAX = 80;
export const FEATURED_DESCRIPTION_MAX = 400;
export const FEATURED_IMAGES_MAX = 4;
/** 0 is the sentinel for a launch without a fixed audience goal. */
export const FEATURED_USERS_NEEDED_UNLIMITED = 0;
export const FEATURED_USERS_NEEDED_MIN = 0;
export const FEATURED_USERS_NEEDED_MAX = 1_000_000;

/** True when a launch has no fixed audience goal. */
export function isUnlimitedGoal(usersNeeded: number): boolean {
  return usersNeeded <= 0;
}

/** Progress towards the audience goal, or null when the launch is unlimited. */
export function launchProgress(
  joined: number,
  usersNeeded: number,
): { percent: number; label: string } | null {
  if (isUnlimitedGoal(usersNeeded)) return null;
  return {
    percent: Math.min(100, Math.round((joined / usersNeeded) * 100)),
    label: `${joined.toLocaleString()} of ${usersNeeded.toLocaleString()} joined`,
  };
}

/** Free workspaces feature one waitlist; paid plans feature all of them. */
export function featuredShareLimit(plan: string | null | undefined): number | "unlimited" {
  return plan === "pro" || plan === "team" ? "unlimited" : 1;
}
