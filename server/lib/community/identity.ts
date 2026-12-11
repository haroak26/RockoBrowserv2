import type { Request } from "express";
import type { User } from "@shared/schema";

/**
 * Who is writing into a community. Product users (owners/team) and community
 * members can both post; likes and comments keep the two identities in
 * separate columns so neither can impersonate the other.
 */
export type CommunityMemberIdentity = {
  kind: "user" | "subscriber";
  id: string;
  email: string;
  name: string;
  avatarUrl: string | null;
};

/** Placeholder every read path must show in place of a real author name. */
export const ANONYMOUS_AUTHOR_NAME = "Anonymous";

function normalizeEmail(value: string): string {
  return value.trim().toLowerCase();
}

function userName(user: User): string {
  return user.displayName?.trim() || user.username?.trim() || user.email.split("@")[0];
}

/**
 * Resolves the signed-in community member, or null for a guest.
 *
 * Pass the board's community id so a member login for a *different* community
 * in the same browser is never mistaken for a member of this one. Product
 * users remain valid on every board (private boards still check project
 * access on the write paths).
 */
export function communityMemberIdentity(
  req: Request,
  communityId?: string | null,
): CommunityMemberIdentity | null {
  if (req.subscriber && (!communityId || req.subscriber.communityId === communityId)) {
    const account = req.subscriber;
    return {
      kind: "subscriber",
      id: account.id,
      email: normalizeEmail(account.email),
      name: account.name?.trim() || account.email.split("@")[0],
      avatarUrl: account.avatarUrl ?? null,
    };
  }
  if (req.user) {
    const user = req.user as User;
    return {
      kind: "user",
      id: user.id,
      email: normalizeEmail(user.email),
      name: userName(user),
      avatarUrl: user.avatarUrl ?? null,
    };
  }
  return null;
}
