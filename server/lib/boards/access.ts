import { and, eq } from "drizzle-orm";
import { db } from "../../db";
import {
  boardMembers,
  type Board,
  type BoardMember,
  type BoardMemberRole,
  type BoardMemberStatus,
} from "@shared/schema";

/**
 * One access rule for boards. Every read of a board or thread resolves the
 * board first and calls these helpers, so visibility cannot drift per route.
 * See docs/boards-design.md → Access check.
 */

export type BoardViewer = {
  userId: string | null;
  /** Workspace role: owner, admin, editor, viewer. */
  role: string | null;
  isTeam: boolean;
  /** Workspace-level member identity, when the viewer is a member. */
  workspaceMemberId: string | null;
};

export type BoardMembership = Pick<BoardMember, "role" | "status">;

export const ACTIVE_MEMBER_STATUSES: BoardMemberStatus[] = ["invited", "requested", "active"];

export async function getBoardMembership(
  viewer: BoardViewer,
  boardId: string,
): Promise<BoardMembership | null> {
  if (!viewer.workspaceMemberId) return null;
  const [row] = await db
    .select({ role: boardMembers.role, status: boardMembers.status })
    .from(boardMembers)
    .where(
      and(
        eq(boardMembers.boardId, boardId),
        eq(boardMembers.workspaceMemberId, viewer.workspaceMemberId),
      ),
    )
    .limit(1);
  return row ?? null;
}

export function canReadBoard(
  viewer: BoardViewer,
  board: Pick<Board, "status" | "visibility">,
  membership: BoardMembership | null,
): boolean {
  if (viewer.isTeam) return true;
  if (board.status === "draft") return false;
  if (board.visibility === "public") return true;
  return membership?.status === "active";
}

export function canReadThread(
  viewer: BoardViewer,
  board: Pick<Board, "status" | "visibility">,
  membership: BoardMembership | null,
  thread: { visibility: "public" | "internal" },
): boolean {
  if (!canReadBoard(viewer, board, membership)) return false;
  if (thread.visibility === "internal") return viewer.isTeam;
  return true;
}

export function canParticipate(
  viewer: BoardViewer,
  board: Pick<Board, "status" | "posting">,
  membership: BoardMembership | null,
): boolean {
  if (viewer.isTeam) return true;
  if (board.status === "archived") return false;
  if (board.posting === "team") return false;
  return membership?.status === "active";
}

export function canModerate(
  viewer: BoardViewer,
  membership: BoardMembership | null,
): boolean {
  if (viewer.isTeam) return true;
  return membership?.role === "moderator" && membership.status === "active";
}

export function isBoardRole(value: unknown): value is BoardMemberRole {
  return value === "member" || value === "moderator";
}
