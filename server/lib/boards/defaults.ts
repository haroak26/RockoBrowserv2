import { and, asc, eq, isNull, or, sql } from "drizzle-orm";
import { db } from "../../db";
import {
  boards,
  boardJoinRules,
  boardMembers,
  boardStacks,
  communities,
  feedbackItems,
  feedbackTopics,
  projects,
  users,
  waitlists,
  type Board,
  type BoardMemberSource,
  type BoardTemplate,
} from "@shared/schema";
import {
  defaultCommunityConfig,
  normalizeCommunityConfig,
  slugifyCommunityName,
  type CommunityConfig,
} from "@shared/community";
import { ensureProjectCommunity } from "../community/defaults";

const TEMPLATE_STACKS: Record<BoardTemplate, { name: string; color: string }[]> = {
  feedback: [
    { name: "General", color: "#71717a" },
    { name: "Ideas", color: "#2563eb" },
    { name: "Bugs", color: "#dc2626" },
  ],
  beta: [
    { name: "Build notes", color: "#8b5cf6" },
    { name: "Beta bugs", color: "#dc2626" },
    { name: "Feedback", color: "#2563eb" },
  ],
  blank: [{ name: "General", color: "#71717a" }],
};


/**
 * Evaluate the automatic join rules for one workspace member. Called when a
 * waitlist entry is confirmed or a direct account signs in; terminal rows are
 * never re-added by the conflict guard.
 */
export async function applyBoardJoinRules(input: {
  workspaceId: string;
  workspaceMemberId: string;
  source: BoardMemberSource;
  waitlistId?: string | null;
}): Promise<void> {
  const rules = await db
    .select({ boardId: boardJoinRules.boardId, source: boardJoinRules.source })
    .from(boardJoinRules)
    .innerJoin(boards, eq(boards.id, boardJoinRules.boardId))
    .where(
      and(
        eq(boards.projectId, input.workspaceId),
        or(
          eq(boardJoinRules.source, "all_members"),
          input.waitlistId
            ? and(
                eq(boardJoinRules.source, "waitlist"),
                eq(boardJoinRules.waitlistId, input.waitlistId),
              )
            : sql`false`,
        ),
      ),
    );

  for (const rule of rules) {
    await db
      .insert(boardMembers)
      .values({
        boardId: rule.boardId,
        workspaceMemberId: input.workspaceMemberId,
        role: "member",
        status: "active",
        source: rule.source === "waitlist" ? "waitlist" : input.source,
        joinedAt: new Date(),
      })
      .onConflictDoNothing({ target: [boardMembers.boardId, boardMembers.workspaceMemberId] });
  }
}

export async function uniqueBoardSlug(projectId: string, base: string): Promise<string> {
  const root = (slugifyCommunityName(base) || "board").slice(0, 42).replace(/-+$/g, "") || "board";
  for (let attempt = 0; attempt < 50; attempt += 1) {
    const candidate = attempt === 0 ? root : `${root}-${attempt + 1}`.slice(0, 48);
    const [owner] = await db
      .select({ projectId: boards.projectId })
      .from(boards)
      .where(and(eq(boards.projectId, projectId), eq(boards.slug, candidate)))
      .limit(1);
    if (!owner) return candidate;
  }
  return `${root}-${Date.now().toString(36)}`.slice(0, 48);
}

function normalizedStackSlug(name: string): string {
  return slugifyCommunityName(name) || "stack";
}

async function insertStack(
  boardId: string,
  name: string,
  color: string | null,
  position: number,
  isDefault: boolean,
  id?: string,
) {
  return db
    .insert(boardStacks)
    .values({
      ...(id ? { id } : {}),
      boardId,
      name,
      slug: normalizedStackSlug(name),
      color,
      position,
      isDefault,
    })
    .onConflictDoNothing({ target: [boardStacks.boardId, boardStacks.slug] });
}

/** Keep board_stacks aligned with the legacy community tag list. */
export async function ensureBoardStacks(
  board: Pick<Board, "id" | "projectId" | "config" | "isDefault">,
): Promise<void> {
  const existing = await db
    .select({ id: boardStacks.id })
    .from(boardStacks)
    .where(eq(boardStacks.boardId, board.id))
    .limit(1);
  if (existing.length > 0) return;

  if (board.isDefault) {
    const topics = await db
      .select()
      .from(feedbackTopics)
      .where(eq(feedbackTopics.workspaceId, board.projectId))
      .orderBy(asc(feedbackTopics.position), asc(feedbackTopics.createdAt));
    for (const topic of topics) {
      await insertStack(board.id, topic.name, topic.color, topic.position, false, topic.id);
    }
  }

  const tags = Array.isArray(board.config?.tags) ? board.config.tags : [];
  const tagColors = board.config?.tagColors ?? {};
  let position = TEMPLATE_STACKS.blank.length;
  for (const tag of tags) {
    if (typeof tag !== "string" || !tag.trim()) continue;
    await insertStack(board.id, tag.trim(), tagColors[tag] ?? null, position, false);
    position += 1;
  }

  await insertStack(board.id, "General", "#71717a", 0, true);

  const [first] = await db
    .select({ id: boardStacks.id })
    .from(boardStacks)
    .where(eq(boardStacks.boardId, board.id))
    .orderBy(asc(boardStacks.position), asc(boardStacks.createdAt))
    .limit(1);
  if (first) {
    await db
      .update(boardStacks)
      .set({ isDefault: true })
      .where(and(eq(boardStacks.boardId, board.id), eq(boardStacks.id, first.id)));
  }
}

export async function syncBoardThreadStacks(board: Pick<Board, "id">): Promise<void> {
  const [fallback] = await db
    .select({ id: boardStacks.id })
    .from(boardStacks)
    .where(and(eq(boardStacks.boardId, board.id), eq(boardStacks.isDefault, true)))
    .limit(1);
  const fallbackId =
    fallback?.id ??
    (
      await db
        .select({ id: boardStacks.id })
        .from(boardStacks)
        .where(eq(boardStacks.boardId, board.id))
        .orderBy(asc(boardStacks.position))
        .limit(1)
    )[0]?.id;
  if (!fallbackId) return;

  await db
    .update(feedbackItems)
    .set({ stackId: feedbackTopics.id })
    .from(feedbackTopics)
    .where(
      and(
        eq(feedbackItems.boardId, board.id),
        eq(feedbackItems.topicId, feedbackTopics.id),
        isNull(feedbackItems.stackId),
      ),
    );

  await db
    .update(feedbackItems)
    .set({ stackId: fallbackId })
    .where(and(eq(feedbackItems.boardId, board.id), isNull(feedbackItems.stackId)));
}

function boardConfigFor(
  base: CommunityConfig,
  name: string,
  description: string,
  template: BoardTemplate,
): CommunityConfig {
  return {
    ...base,
    name,
    tagline: description || base.tagline,
    tags: TEMPLATE_STACKS[template].map((stack) => stack.name),
    tagColors: Object.fromEntries(TEMPLATE_STACKS[template].map((stack) => [stack.name, stack.color])),
    disabledTags: [],
  };
}

/**
 * Main is part of every workspace. Older projects are healed on first read;
 * new projects get the same defaults as the community-backed board.
 */
export async function ensureDefaultBoard(
  projectId: string,
  createdBy?: string | null,
): Promise<Board | null> {
  const [project] = await db
    .select({ name: projects.name, brandColor: projects.brandColor })
    .from(projects)
    .where(eq(projects.id, projectId))
    .limit(1);
  if (!project) return null;

  const [existing] = await db
    .select()
    .from(boards)
    .where(and(eq(boards.projectId, projectId), eq(boards.isDefault, true)))
    .limit(1);
  if (existing) {
    const generatedNames = new Set([
      `${project.name} Board`,
      `${project.name} Community`,
      `${project.name}'s Board`,
    ]);
    const nextName = `${project.name}'s Board`;
    if (generatedNames.has(existing.name.trim()) && existing.name !== nextName) {
      const [renamed] = await db
        .update(boards)
        .set({
          name: nextName,
          config: { ...existing.config, name: nextName },
          updatedAt: new Date(),
        })
        .where(eq(boards.id, existing.id))
        .returning();
      await ensureBoardStacks(renamed ?? existing);
      return renamed ?? existing;
    }
    await ensureBoardStacks(existing);
    return existing;
  }

  const community = await ensureProjectCommunity(projectId, createdBy).catch(() => null);
  const name = project.name ? `${project.name}'s Board` : community?.name || "Main board";
  const baseConfig = normalizeCommunityConfig(
    community?.config ?? defaultCommunityConfig(project.name),
    name,
  );
  const slug = community?.slug || (await uniqueBoardSlug(projectId, name));
  const config = {
    ...baseConfig,
    name,
  };
  const visibility = baseConfig.visibility === "private" ? "private" : "public";

  const [created] = await db
    .insert(boards)
    .values({
      projectId,
      createdBy: createdBy ?? community?.createdBy ?? null,
      name,
      slug,
      description: baseConfig.tagline ?? "",
      color: project.brandColor ?? null,
      visibility,
      posting: baseConfig.membersCanPost ? "members" : "team",
      joinPolicy: visibility === "private" ? "invite" : "open",
      status: community?.launchedAt ? "active" : "draft",
      isDefault: true,
      config,
    })
    .onConflictDoNothing()
    .returning();

  const board =
    created ??
    (
      await db
        .select()
        .from(boards)
        .where(and(eq(boards.projectId, projectId), eq(boards.isDefault, true)))
        .limit(1)
    )[0] ??
    null;
  if (!board) return null;

  await ensureBoardStacks(board);
  await db
    .update(feedbackItems)
    .set({ boardId: board.id })
    .where(and(eq(feedbackItems.workspaceId, projectId), isNull(feedbackItems.boardId)));
  await syncBoardThreadStacks(board);
  await db
    .insert(boardJoinRules)
    .values({ boardId: board.id, source: "all_members", createdBy: board.createdBy })
    .onConflictDoNothing();

  const linkedWaitlists = await db
    .select({ id: waitlists.id })
    .from(waitlists)
    .where(and(eq(waitlists.projectId, projectId), sql`${waitlists.communityId} is not null`));
  for (const waitlist of linkedWaitlists) {
    await db
      .insert(boardJoinRules)
      .values({
        boardId: board.id,
        source: "waitlist",
        waitlistId: waitlist.id,
        createdBy: board.createdBy,
      })
      .onConflictDoNothing();
  }

  return board;
}

export type CreateBoardInput = {
  name: string;
  description?: string;
  visibility: "public" | "private";
  posting?: "team" | "members";
  template?: BoardTemplate;
  color?: string | null;
};

export async function createBoard(
  projectId: string,
  userId: string,
  input: CreateBoardInput,
): Promise<Board> {
  const [project] = await db
    .select({ name: projects.name, brandColor: projects.brandColor })
    .from(projects)
    .where(eq(projects.id, projectId))
    .limit(1);
  if (!project) throw new Error("Workspace not found");

  const main = await ensureDefaultBoard(projectId, userId);
  const baseConfig = main?.config ?? defaultCommunityConfig(project.name);
  const template = input.template ?? "feedback";
  const name = input.name.trim().slice(0, 80) || `${project.name}'s Board`;
  const description = (input.description ?? "").trim().slice(0, 240);
  const slug = await uniqueBoardSlug(projectId, name);
  const config = boardConfigFor(baseConfig, name, description, template);
  const visibility = input.visibility;

  const [created] = await db
    .insert(boards)
    .values({
      projectId,
      createdBy: userId,
      name,
      slug,
      description,
      color: input.color ?? project.brandColor ?? null,
      visibility,
      posting: input.posting ?? "members",
      joinPolicy: visibility === "private" ? "invite" : "open",
      status: "draft",
      isDefault: false,
      config,
    })
    .returning();
  if (!created) throw new Error("Could not create board");

  let position = 0;
  for (const stack of TEMPLATE_STACKS[template]) {
    await insertStack(created.id, stack.name, stack.color, position, position === 0);
    position += 1;
  }
  const [general] = await db
    .select({ id: boardStacks.id })
    .from(boardStacks)
    .where(eq(boardStacks.boardId, created.id))
    .orderBy(asc(boardStacks.position))
    .limit(1);

  const [user] = await db
    .select({ displayName: users.displayName, username: users.username })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);
  await db.insert(feedbackItems).values({
    workspaceId: projectId,
    boardId: created.id,
    stackId: general?.id ?? null,
    authorUserId: userId,
    authorName: user?.displayName || user?.username || "Team",
    kind: "idea",
    title: `Welcome to ${name}`,
    body: "This is the first thread. Tell us what belongs here and who it is for.",
    status: "under_review",
    visibility: "public",
    pinned: false,
    source: "owner",
  });

  if (visibility === "public") {
    await db
      .insert(boardJoinRules)
      .values({ boardId: created.id, source: "all_members", createdBy: userId })
      .onConflictDoNothing();
    await db.execute(sql`
      INSERT INTO board_members (board_id, workspace_member_id, role, status, source, joined_at)
      SELECT ${created.id}, id, 'member', 'active', 'import', now()
      FROM workspace_members
      WHERE workspace_id = ${projectId}
      ON CONFLICT (board_id, workspace_member_id) DO NOTHING
    `);
  }

  await db
    .update(boards)
    .set({ lastActivityAt: new Date() })
    .where(eq(boards.id, created.id));

  return { ...created, lastActivityAt: new Date() };
}

export async function boardsForProject(projectId: string): Promise<Board[]> {
  await ensureDefaultBoard(projectId);
  return db
    .select()
    .from(boards)
    .where(eq(boards.projectId, projectId))
    .orderBy(sql`${boards.isDefault} desc`, asc(boards.createdAt));
}

export async function activePublicBoards(projectId: string): Promise<Board[]> {
  return db
    .select()
    .from(boards)
    .where(
      and(
        eq(boards.projectId, projectId),
        eq(boards.visibility, "public"),
        eq(boards.status, "active"),
      ),
    )
    .orderBy(sql`${boards.isDefault} desc`, asc(boards.createdAt));
}

export async function boardStacksFor(boardId: string) {
  return db
    .select()
    .from(boardStacks)
    .where(eq(boardStacks.boardId, boardId))
    .orderBy(asc(boardStacks.position), asc(boardStacks.createdAt));
}

export async function boardThreadCount(boardId: string): Promise<number> {
  const [row] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(feedbackItems)
    .where(and(eq(feedbackItems.boardId, boardId), isNull(feedbackItems.hiddenAt)));
  return Number(row?.count ?? 0);
}

export async function boardStats(boardId: string): Promise<{
  threadCount: number;
  memberCount: number;
  stackCount: number;
  lastActivityAt: Date | null;
}> {
  const [stackRow] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(boardStacks)
    .where(and(eq(boardStacks.boardId, boardId), isNull(boardStacks.archivedAt)));
  const [threadRow] = await db
    .select({
      count: sql<number>`count(*)::int`,
      lastActivityAt: sql<Date | null>`max(${feedbackItems.createdAt})`,
    })
    .from(feedbackItems)
    .where(and(eq(feedbackItems.boardId, boardId), isNull(feedbackItems.hiddenAt)));
  const [memberRow] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(boardMembers)
    .where(and(eq(boardMembers.boardId, boardId), eq(boardMembers.status, "active")));
  return {
    threadCount: Number(threadRow?.count ?? 0),
    memberCount: Number(memberRow?.count ?? 0),
    stackCount: Number(stackRow?.count ?? 0),
    lastActivityAt: threadRow?.lastActivityAt ? new Date(threadRow.lastActivityAt) : null,
  };
}
