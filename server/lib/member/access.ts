import type { Request } from "express";
import { memberCanViewCommunity } from "./accounts";

/**
 * Effective sign-in for one community board.
 *
 * A member session belongs to exactly one community, so it only counts as
 * signed in on that board. There is no cross-community auto sign-in any more:
 * another board needs its own login.
 */
export type CommunityAccess = {
  /** A member account for this community is signed in. */
  signedIn: boolean;
  /** Confirmed waitlist membership with an approved community application. */
  member: boolean;
  /** Signed in *and* an approved member — the gate for private boards. */
  canView: boolean;
};

const ANONYMOUS: CommunityAccess = {
  signedIn: false,
  member: false,
  canView: false,
};

export async function resolveCommunityAccess(
  req: Request,
  communityId: string,
): Promise<CommunityAccess> {
  const account = req.subscriber;
  if (!account || !communityId || account.communityId !== communityId) return ANONYMOUS;

  const member = await memberCanViewCommunity(account, communityId);
  return { signedIn: true, member, canView: member };
}

/** Convenience for read paths: can this request see the private board? */
export async function canAccessCommunity(req: Request, communityId: string): Promise<boolean> {
  return (await resolveCommunityAccess(req, communityId)).canView;
}
