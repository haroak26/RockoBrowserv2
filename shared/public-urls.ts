/**
 * Canonical public page URLs.
 *
 * Each workspace owns a public site at `<workspace-slug>.askrocko.site`, so the
 * path never repeats the workspace: waitlists live at `/w/:slug`, communities
 * at `/c/:slug`. Custom domains use the same paths; their root page is resolved
 * from the connected page itself.
 */

import { STACK_HOST, workspaceSiteHostname } from "./host";

const enc = (value: string) => encodeURIComponent(value);

/** Origin of the standalone WaitBase site (`devbase.askrocko.com`). */
export function stackSiteOrigin(): string {
  return `https://${STACK_HOST}`;
}

/** Public details page for one WaitBase launch. */
export function publicLaunchUrl(launchId: string): string {
  return `${stackSiteOrigin()}/${enc(launchId)}`;
}

/** Origin of a workspace's free public site (`<slug>.askrocko.site`). */
export function workspaceSiteOrigin(workspaceSlug: string): string {
  return `https://${workspaceSiteHostname(workspaceSlug)}`;
}

/** Where a waitlist lives on the workspace's free Rocko site. */
export function workspaceSiteWaitlistPath(waitlistSlug: string): string {
  return `/w/${enc(waitlistSlug)}`;
}

/** Where a community lives on the workspace's free Rocko site. */
export function workspaceSiteCommunityPath(communitySlug: string): string {
  return `/c/${enc(communitySlug)}`;
}

/** Where a board lives on the workspace's free Rocko site. */
export function workspaceSiteBoardPath(boardSlug: string): string {
  return `/b/${enc(boardSlug)}`;
}

export function workspaceSiteBoardUrl(workspaceSlug: string, boardSlug: string): string {
  return `${workspaceSiteOrigin(workspaceSlug)}${workspaceSiteBoardPath(boardSlug)}`;
}

export function publicBoardPath(boardSlug: string): string {
  return workspaceSiteBoardPath(boardSlug);
}

/** 2.0 feedback surfaces on the workspace's public site. */
export function workspaceSiteFeedbackPath(): string {
  return "/feedback";
}

export function workspaceSiteRoadmapPath(): string {
  return "/roadmap";
}

export function workspaceSiteChangelogPath(): string {
  return "/changelog";
}

export function workspaceSiteFeedbackUrl(workspaceSlug: string): string {
  return `${workspaceSiteOrigin(workspaceSlug)}${workspaceSiteFeedbackPath()}`;
}

export function workspaceSiteRoadmapUrl(workspaceSlug: string): string {
  return `${workspaceSiteOrigin(workspaceSlug)}${workspaceSiteRoadmapPath()}`;
}

export function workspaceSiteChangelogUrl(workspaceSlug: string): string {
  return `${workspaceSiteOrigin(workspaceSlug)}${workspaceSiteChangelogPath()}`;
}

export function workspaceSiteWaitlistUrl(workspaceSlug: string, waitlistSlug: string): string {
  return `${workspaceSiteOrigin(workspaceSlug)}${workspaceSiteWaitlistPath(waitlistSlug)}`;
}

export function workspaceSiteWaitlistConfirmedPath(waitlistSlug: string): string {
  return `${workspaceSiteWaitlistPath(waitlistSlug)}/confirmed`;
}

export function workspaceSiteWaitlistConfirmedUrl(
  workspaceSlug: string,
  waitlistSlug: string,
): string {
  return `${workspaceSiteOrigin(workspaceSlug)}${workspaceSiteWaitlistConfirmedPath(waitlistSlug)}`;
}

export function workspaceSiteCommunityUrl(workspaceSlug: string, communitySlug: string): string {
  return `${workspaceSiteOrigin(workspaceSlug)}${workspaceSiteCommunityPath(communitySlug)}`;
}

export function workspaceSiteCommunityAuthPath(communitySlug: string): string {
  return `${workspaceSiteCommunityPath(communitySlug)}/auth`;
}

export function workspaceSiteCommunityAuthUrl(
  workspaceSlug: string,
  communitySlug: string,
): string {
  return `${workspaceSiteOrigin(workspaceSlug)}${workspaceSiteCommunityAuthPath(communitySlug)}`;
}

/** Canonical path on the host that already owns the page. */
export function publicWaitlistPath(waitlistSlug: string): string {
  return workspaceSiteWaitlistPath(waitlistSlug);
}

export function publicWaitlistConfirmedPath(waitlistSlug: string): string {
  return workspaceSiteWaitlistConfirmedPath(waitlistSlug);
}

export function publicCommunityPath(communitySlug: string): string {
  return workspaceSiteCommunityPath(communitySlug);
}

export function publicCommunityAuthPath(communitySlug: string): string {
  return workspaceSiteCommunityAuthPath(communitySlug);
}
