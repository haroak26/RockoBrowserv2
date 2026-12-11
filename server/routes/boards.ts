import type { Express, Request, Response } from "express";
import { and, asc, desc, eq, inArray, isNull, lte, ne, or, sql } from "drizzle-orm";
import { z } from "zod";
import { db } from "../db";
import { storage } from "../storage";
import {
  boardJoinRules,
  boardMembers,
  boardStacks,
  boards,
  feedbackItems,
  projects,
  subscriptions,
  users,
  waitlists,
  workspaceMembers,
  BOARD_JOIN_POLICIES,
  BOARD_POSTINGS,
  BOARD_TEMPLATES,
  BOARD_VISIBILITIES,
  PLAN_LIMITS,
  type Board,
  type PlanTier,
  type User,
} from "@shared/schema";
import { normalizeCommunityConfig } from "@shared/community";
import { apiRateLimiter, requireAuth } from "./helpers";
import {
  boardStats,
  boardStacksFor,
  boardsForProject,
  createBoard,
  ensureDefaultBoard,
} from "../lib/boards/defaults";
import { canReadBoard, getBoardMembership, type BoardViewer } from "../lib/boards/access";

const boardInputSchema = z.object({
  projectId: z.string().uuid(),
  name: z.string().trim().min(1).max(80),
  description: z.string().trim().max(240).optional(),
  visibility: z.enum(BOARD_VISIBILITIES),
  posting: z.enum(BOARD_POSTINGS).optional(),
  template: z.enum(BOARD_TEMPLATES).optional(),
  color: z.string().trim().max(32).nullish(),
});

const boardPatchSchema = z.object({
  name: z.string().trim().min(1).max(80).optional(),
  description: z.string().trim().max(240).optional(),
  visibility: z.enum(BOARD_VISIBILITIES).optional(),
  posting: z.enum(BOARD_POSTINGS).optional(),
  joinPolicy: z.enum(BOARD_JOIN_POLICIES).optional(),
  color: z.string().trim().max(32).nullish(),
  icon: z.string().trim().max(60).nullish(),
});

const stackInputSchema = z.object({
  name: z.string().trim().min(1).max(40),
  description: z.string().trim().max(240).optional(),
  color: z.string().trim().max(32).nullish(),
  position: z.number().int().min(0).max(100).optional(),
});

const stackPatchSchema = stackInputSchema.partial().extend({
  isDefault: z.boolean().optional(),
});

function currentUser(req: Request): User {
  return req.user as User;
}

function canWrite(role: string | null | undefined): boolean {
  return role === "owner" || role === "admin" || role === "editor";
}

async function planForProject(projectId: string): Promise<PlanTier> {
  const [row] = await db
    .select({ plan: subscriptions.plan })
    .from(subscriptions)
    .where(eq(subscriptions.projectId, projectId))
    .limit(1);
  return (row?.plan as PlanTier) ?? "free";
}

async function requireProject(
  req: Request,
  res: Response,
  projectId: string | null | undefined,
  write = false,
): Promise<{ projectId: string; userId: string; role: string } | null> {
  const user = req.user as User | undefined;
  if (!user) {
    res.status(401).json({ message: "Sign in to continue" });
    return null;
  }
  const resolved = String(projectId ?? "").trim();
  if (!resolved) {
    res.status(400).json({ message: "Select a workspace first" });
    return null;
  }
  const access = await storage.canAccessProject(user.id, resolved);
  if (!access.allowed) {
    res.status(403).json({ message: "Access denied" });
    return null;
  }
  if (write && !canWrite(access.role)) {
    res.status(403).json({ message: "You have view-only access to this workspace" });
    return null;
  }
  return { projectId: resolved, userId: user.id, role: access.role ?? "viewer" };
}

async function loadBoard(
  req: Request,
  res: Response,
  write = false,
): Promise<{ board: Board; projectId: string; userId: string } | null> {
  const user = req.user as User | undefined;
  if (!user) {
    res.status(401).json({ message: "Sign in to continue" });
    return null;
  }
  const [row] = await db
    .select({ board: boards })
    .from(boards)
    .where(eq(boards.id, String(req.params.id)))
    .limit(1);
  if (!row) {
    res.status(404).json({ message: "Board not found" });
    return null;
  }
  const access = await storage.canAccessProject(user.id, row.board.projectId);
  if (!access.allowed) {
    res.status(403).json({ message: "Access denied" });
    return null;
  }
  if (write && !canWrite(access.role)) {
    res.status(403).json({ message: "You have view-only access to this workspace" });
    return null;
  }
  return { board: row.board, projectId: row.board.projectId, userId: user.id };
}

async function serializeBoard(board: Board) {
  const stats = await boardStats(board.id);
  return {
    ...board,
    threadCount: stats.threadCount,
    memberCount: stats.memberCount,
    stackCount: stats.stackCount,
    lastActivityAt: stats.lastActivityAt ?? board.lastActivityAt,
  };
}

async function activeBoardCount(projectId: string): Promise<number> {
  const [row] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(boards)
    .where(and(eq(boards.projectId, projectId), eq(boards.status, "active")));
  return Number(row?.count ?? 0);
}

async function activePrivateBoardCount(projectId: string): Promise<number> {
  const [row] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(boards)
    .where(
      and(
        eq(boards.projectId, projectId),
        eq(boards.status, "active"),
        eq(boards.visibility, "private"),
      ),
    );
  return Number(row?.count ?? 0);
}

async function boardAudienceCount(boardId: string): Promise<number> {
  const [rule] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(boardJoinRules)
    .where(eq(boardJoinRules.boardId, boardId));
  const [member] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(boardMembers)
    .where(
      and(
        eq(boardMembers.boardId, boardId),
        inArray(boardMembers.status, ["invited", "requested", "active"]),
      ),
    );
  return Number(rule?.count ?? 0) + Number(member?.count ?? 0);
}

async function publishGate(
  board: Board,
): Promise<{ ok: true } | { ok: false; message: string }> {
  const stats = await boardStats(board.id);
  if (stats.stackCount < 1) {
    return { ok: false, message: "Add at least one tag before publishing." };
  }
  const audience = await boardAudienceCount(board.id);
  if (audience < 1) {
    return { ok: false, message: "Add an audience source: a waitlist, all members or an invite." };
  }
  if (board.visibility === "public" && stats.threadCount < 1) {
    return { ok: false, message: "Seed at least one thread before publishing a public board." };
  }
  const plan = await planForProject(board.projectId);
  const limits = PLAN_LIMITS[plan] ?? PLAN_LIMITS.free;
  if (board.visibility === "private") {
    const privateCount = await activePrivateBoardCount(board.projectId);
    if (
      board.status !== "active" &&
      limits.privateBoards !== "unlimited" &&
      privateCount >= limits.privateBoards
    ) {
      return {
        ok: false,
        message: `Your plan includes ${limits.privateBoards} private board${
          limits.privateBoards === 1 ? "" : "s"
        }.`,
      };
    }
  }
  if (board.status !== "active") {
    const activeCount = await activeBoardCount(board.projectId);
    if (limits.boards !== "unlimited" && activeCount >= limits.boards) {
      return {
        ok: false,
        message: `Your plan includes ${limits.boards} active board${limits.boards === 1 ? "" : "s"}.`,
      };
    }
  }
  return { ok: true };
}

function normalizeJoinPolicy(
  visibility: "public" | "private",
  policy: "open" | "request" | "invite",
): "open" | "request" | "invite" {
  if (visibility === "public" && policy === "invite") return "open";
  if (visibility === "private" && policy === "open") return "invite";
  return policy;
}

function syncConfig(
  board: Board,
  patch: {
    name?: string;
    description?: string;
    visibility?: "public" | "private";
    posting?: "team" | "members";
  },
) {
  const config = normalizeCommunityConfig(board.config ?? {}, patch.name ?? board.name);
  return {
    ...config,
    name: patch.name ?? config.name,
    tagline: patch.description ?? config.tagline,
    visibility: patch.visibility ?? board.visibility,
    membersCanPost:
      patch.posting !== undefined ? patch.posting === "members" : board.posting === "members",
  };
}

export function registerBoardRoutes(app: Express) {
  app.get("/api/boards", requireAuth, async (req, res) => {
    try {
      const resolved = await requireProject(req, res, String(req.query.projectId ?? ""));
      if (!resolved) return;
      const list = await boardsForProject(resolved.projectId);
      const result = await Promise.all(list.map(serializeBoard));
      return res.json({ boards: result });
    } catch (error) {
      console.error("[boards] list failed:", error);
      return res.status(500).json({ message: "Failed to load boards" });
    }
  });

  app.post("/api/boards", requireAuth, apiRateLimiter, async (req, res) => {
    try {
      const parsed = boardInputSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ message: parsed.error.errors[0]?.message ?? "Invalid board" });
      }
      const resolved = await requireProject(req, res, parsed.data.projectId, true);
      if (!resolved) return;
      await ensureDefaultBoard(resolved.projectId, resolved.userId);
      const created = await createBoard(resolved.projectId, resolved.userId, parsed.data);
      return res.status(201).json({ board: await serializeBoard(created) });
    } catch (error) {
      console.error("[boards] create failed:", error);
      return res.status(500).json({ message: "Failed to create board" });
    }
  });

  /**
   * Everything the board editor needs to boot in one response: the board list
   * (for quick switching), the target board, its stacks, waitlist links and
   * join rules. Without this the editor has to load the list, wait for it, and
   * then fetch the detail — a request waterfall on every cold open.
   */
  app.get("/api/boards/editor", requireAuth, async (req, res) => {
    try {
      const resolved = await requireProject(req, res, String(req.query.projectId ?? ""));
      if (!resolved) return;
      const list = await boardsForProject(resolved.projectId);
      const requestedId = String(req.query.id ?? "").trim();
      const target =
        (requestedId ? list.find((entry) => entry.id === requestedId) : undefined) ??
        list.find((entry) => entry.isDefault) ??
        list[0];
      if (!target) return res.status(404).json({ message: "No board found for this workspace." });
      const [serialized, stacks, waitlistRows, rules] = await Promise.all([
        Promise.all(list.map(serializeBoard)),
        boardStacksFor(target.id),
        db
          .select({ id: waitlists.id, name: waitlists.name, slug: waitlists.slug })
          .from(waitlists)
          .where(eq(waitlists.projectId, resolved.projectId))
          .orderBy(asc(waitlists.createdAt)),
        db.select().from(boardJoinRules).where(eq(boardJoinRules.boardId, target.id)),
      ]);
      return res.json({
        boards: serialized,
        board: serialized.find((entry) => entry.id === target.id) ?? (await serializeBoard(target)),
        stacks,
        waitlists: waitlistRows.map((waitlist) => ({
          ...waitlist,
          linked: rules.some(
            (rule) => rule.source === "waitlist" && rule.waitlistId === waitlist.id,
          ),
        })),
        rules,
      });
    } catch (error) {
      console.error("[boards] editor boot failed:", error);
      return res.status(500).json({ message: "Failed to load the board editor" });
    }
  });

  app.get("/api/boards/:id", requireAuth, async (req, res) => {
    try {
      const loaded = await loadBoard(req, res);
      if (!loaded) return;
      const [stacks, waitlistRows] = await Promise.all([
        boardStacksFor(loaded.board.id),
        db
          .select({ id: waitlists.id, name: waitlists.name, slug: waitlists.slug })
          .from(waitlists)
          .where(eq(waitlists.projectId, loaded.projectId))
          .orderBy(asc(waitlists.createdAt)),
      ]);
      const rules = await db
        .select()
        .from(boardJoinRules)
        .where(eq(boardJoinRules.boardId, loaded.board.id));
      return res.json({
        board: await serializeBoard(loaded.board),
        stacks,
        waitlists: waitlistRows.map((waitlist) => ({
          ...waitlist,
          linked: rules.some(
            (rule) => rule.source === "waitlist" && rule.waitlistId === waitlist.id,
          ),
        })),
        rules,
      });
    } catch (error) {
      console.error("[boards] load failed:", error);
      return res.status(500).json({ message: "Failed to load board" });
    }
  });

  app.patch("/api/boards/:id", requireAuth, apiRateLimiter, async (req, res) => {
    try {
      const loaded = await loadBoard(req, res, true);
      if (!loaded) return;
      const parsed = boardPatchSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ message: parsed.error.errors[0]?.message ?? "Invalid board" });
      }
      const patch = parsed.data;
      if (loaded.board.isDefault && patch.visibility === "private") {
        return res.status(400).json({ message: "The Main board must stay public." });
      }
      const visibility = patch.visibility ?? loaded.board.visibility;
      if (visibility === "private" && loaded.board.visibility !== "private") {
        const plan = await planForProject(loaded.projectId);
        const limits = PLAN_LIMITS[plan] ?? PLAN_LIMITS.free;
        if (limits.privateBoards !== "unlimited") {
          const privateCount = await activePrivateBoardCount(loaded.projectId);
          if (loaded.board.status === "active" && privateCount >= limits.privateBoards) {
            return res.status(403).json({
              message: `Your plan includes ${limits.privateBoards} private board${
                limits.privateBoards === 1 ? "" : "s"
              }.`,
            });
          }
        }
      }
      const joinPolicy = normalizeJoinPolicy(
        visibility,
        patch.joinPolicy ?? loaded.board.joinPolicy,
      );
      const posting = patch.posting ?? loaded.board.posting;
      const name = patch.name ?? loaded.board.name;
      const description = patch.description ?? loaded.board.description;
      const [updated] = await db
        .update(boards)
        .set({
          name,
          description,
          visibility,
          joinPolicy,
          posting,
          color: patch.color !== undefined ? patch.color : loaded.board.color,
          icon: patch.icon !== undefined ? patch.icon : loaded.board.icon,
          config: syncConfig(loaded.board, {
            name,
            description,
            visibility,
            posting,
          }),
          updatedAt: new Date(),
        })
        .where(eq(boards.id, loaded.board.id))
        .returning();
      return res.json({ board: await serializeBoard(updated) });
    } catch (error) {
      console.error("[boards] update failed:", error);
      return res.status(500).json({ message: "Failed to update board" });
    }
  });

  app.post("/api/boards/:id/publish", requireAuth, apiRateLimiter, async (req, res) => {
    try {
      const loaded = await loadBoard(req, res, true);
      if (!loaded) return;
      const gate = await publishGate(loaded.board);
      if (!gate.ok) return res.status(400).json({ message: gate.message });
      const [updated] = await db
        .update(boards)
        .set({
          status: "active",
          joinPolicy: normalizeJoinPolicy(loaded.board.visibility, loaded.board.joinPolicy),
          updatedAt: new Date(),
        })
        .where(eq(boards.id, loaded.board.id))
        .returning();
      return res.json({ board: await serializeBoard(updated) });
    } catch (error) {
      console.error("[boards] publish failed:", error);
      return res.status(500).json({ message: "Failed to publish board" });
    }
  });

  app.get("/api/boards/:id/stacks", requireAuth, async (req, res) => {
    try {
      const loaded = await loadBoard(req, res);
      if (!loaded) return;
      return res.json({ stacks: await boardStacksFor(loaded.board.id) });
    } catch (error) {
      console.error("[boards] stacks failed:", error);
      return res.status(500).json({ message: "Failed to load tags" });
    }
  });

  app.post("/api/boards/:id/stacks", requireAuth, apiRateLimiter, async (req, res) => {
    try {
      const loaded = await loadBoard(req, res, true);
      if (!loaded) return;
      const parsed = stackInputSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ message: parsed.error.errors[0]?.message ?? "Invalid tag" });
      }
      const plan = await planForProject(loaded.projectId);
      const limit = PLAN_LIMITS[plan]?.stacksPerBoard ?? PLAN_LIMITS.free.stacksPerBoard;
      const [countRow] = await db
        .select({ count: sql<number>`count(*)::int` })
        .from(boardStacks)
        .where(and(eq(boardStacks.boardId, loaded.board.id), isNull(boardStacks.archivedAt)));
      if (Number(countRow?.count ?? 0) >= limit) {
        return res.status(403).json({ message: `Your plan includes ${limit} tags per board.` });
      }
      const slug = parsed.data.name
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-+|-+$/g, "")
        .slice(0, 40) || "stack";
      const [existing] = await db
        .select({ id: boardStacks.id })
        .from(boardStacks)
        .where(and(eq(boardStacks.boardId, loaded.board.id), eq(boardStacks.slug, slug)))
        .limit(1);
      if (existing) return res.status(409).json({ message: "That tag already exists" });
      const [last] = await db
        .select({ position: sql<number>`coalesce(max(${boardStacks.position}), -1)::int` })
        .from(boardStacks)
        .where(eq(boardStacks.boardId, loaded.board.id));
      const [created] = await db
        .insert(boardStacks)
        .values({
          boardId: loaded.board.id,
          name: parsed.data.name,
          slug,
          description: parsed.data.description ?? "",
          color: parsed.data.color ?? null,
          position: parsed.data.position ?? Number(last?.position ?? -1) + 1,
        })
        .returning();
      return res.status(201).json({ stack: created });
    } catch (error) {
      console.error("[boards] stack create failed:", error);
      return res.status(500).json({ message: "Failed to create tag" });
    }
  });

  app.patch("/api/boards/:id/stacks/:stackId", requireAuth, apiRateLimiter, async (req, res) => {
    try {
      const loaded = await loadBoard(req, res, true);
      if (!loaded) return;
      const parsed = stackPatchSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ message: parsed.error.errors[0]?.message ?? "Invalid tag" });
      }
      const stackId = String(req.params.stackId);
      const [stack] = await db
        .select()
        .from(boardStacks)
        .where(and(eq(boardStacks.id, stackId), eq(boardStacks.boardId, loaded.board.id)))
        .limit(1);
      if (!stack) return res.status(404).json({ message: "Tag not found" });

      const patch = parsed.data;
      let slug = stack.slug;
      if (patch.name && patch.name !== stack.name) {
        slug = patch.name
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, "-")
          .replace(/^-+|-+$/g, "")
          .slice(0, 40) || stack.slug;
        const [conflict] = await db
          .select({ id: boardStacks.id })
          .from(boardStacks)
          .where(
            and(
              eq(boardStacks.boardId, loaded.board.id),
              eq(boardStacks.slug, slug),
              ne(boardStacks.id, stack.id),
            ),
          )
          .limit(1);
        if (conflict) return res.status(409).json({ message: "That tag already exists" });
      }
      if (patch.isDefault) {
        await db
          .update(boardStacks)
          .set({ isDefault: false })
          .where(eq(boardStacks.boardId, loaded.board.id));
      }
      const [updated] = await db
        .update(boardStacks)
        .set({
          name: patch.name ?? stack.name,
          slug,
          description: patch.description ?? stack.description,
          color: patch.color !== undefined ? patch.color : stack.color,
          position: patch.position ?? stack.position,
          isDefault: patch.isDefault ?? stack.isDefault,
          updatedAt: new Date(),
        })
        .where(eq(boardStacks.id, stack.id))
        .returning();
      return res.json({ stack: updated });
    } catch (error) {
      console.error("[boards] stack update failed:", error);
      return res.status(500).json({ message: "Failed to update tag" });
    }
  });

  app.delete("/api/boards/:id/stacks/:stackId", requireAuth, apiRateLimiter, async (req, res) => {
    try {
      const loaded = await loadBoard(req, res, true);
      if (!loaded) return;
      const stackId = String(req.params.stackId);
      const [stack] = await db
        .select()
        .from(boardStacks)
        .where(and(eq(boardStacks.id, stackId), eq(boardStacks.boardId, loaded.board.id)))
        .limit(1);
      if (!stack) return res.status(404).json({ message: "Tag not found" });
      if (stack.isDefault) {
        return res.status(400).json({ message: "Choose another default tag first." });
      }
      const [fallback] = await db
        .select({ id: boardStacks.id })
        .from(boardStacks)
        .where(and(eq(boardStacks.boardId, loaded.board.id), eq(boardStacks.isDefault, true)))
        .limit(1);
      if (fallback) {
        await db
          .update(feedbackItems)
          .set({ stackId: fallback.id })
          .where(and(eq(feedbackItems.boardId, loaded.board.id), eq(feedbackItems.stackId, stack.id)));
      }
      await db
        .update(boardStacks)
        .set({ archivedAt: new Date(), updatedAt: new Date() })
        .where(eq(boardStacks.id, stack.id));
      return res.json({ ok: true });
    } catch (error) {
      console.error("[boards] stack delete failed:", error);
      return res.status(500).json({ message: "Failed to archive tag" });
    }
  });

  app.get("/api/boards/:id/waitlists", requireAuth, async (req, res) => {
    try {
      const loaded = await loadBoard(req, res);
      if (!loaded) return;
      const rows = await db
        .select({ id: waitlists.id, name: waitlists.name, slug: waitlists.slug })
        .from(waitlists)
        .where(eq(waitlists.projectId, loaded.projectId))
        .orderBy(asc(waitlists.createdAt));
      const rules = await db
        .select()
        .from(boardJoinRules)
        .where(eq(boardJoinRules.boardId, loaded.board.id));
      return res.json({
        waitlists: rows.map((waitlist) => ({
          ...waitlist,
          linked: rules.some(
            (rule) => rule.source === "waitlist" && rule.waitlistId === waitlist.id,
          ),
        })),
      });
    } catch (error) {
      console.error("[boards] waitlists failed:", error);
      return res.status(500).json({ message: "Failed to load waitlists" });
    }
  });

  app.put("/api/boards/:id/waitlists", requireAuth, apiRateLimiter, async (req, res) => {
    try {
      const loaded = await loadBoard(req, res, true);
      if (!loaded) return;
      const parsed = z
        .object({ waitlistIds: z.array(z.string().uuid()).max(200) })
        .safeParse(req.body);
      if (!parsed.success) return res.status(400).json({ message: "Invalid request" });
      const ids = [...new Set(parsed.data.waitlistIds)];
      if (ids.length > 0) {
        const owned = await db
          .select({ id: waitlists.id })
          .from(waitlists)
          .where(and(eq(waitlists.projectId, loaded.projectId), inArray(waitlists.id, ids)));
        if (owned.length !== ids.length) {
          return res.status(400).json({ message: "One or more waitlists do not belong to this workspace" });
        }
      }
      await db
        .delete(boardJoinRules)
        .where(
          and(
            eq(boardJoinRules.boardId, loaded.board.id),
            eq(boardJoinRules.source, "waitlist"),
          ),
        );
      for (const waitlistId of ids) {
        await db
          .insert(boardJoinRules)
          .values({
            boardId: loaded.board.id,
            source: "waitlist",
            waitlistId,
            createdBy: loaded.userId,
          })
          .onConflictDoNothing();
      }
      return res.json({ ok: true, waitlistIds: ids });
    } catch (error) {
      console.error("[boards] waitlists update failed:", error);
      return res.status(500).json({ message: "Failed to update waitlists" });
    }
  });

  app.get("/api/public/workspaces/:workspaceSlug/boards/:slug", async (req, res) => {
    try {
      const [project] = await db
        .select({ id: projects.id, slug: projects.slug })
        .from(projects)
        .where(eq(projects.slug, String(req.params.workspaceSlug)))
        .limit(1);
      if (!project) return res.status(404).json({ message: "Board not found" });

      const [board] = await db
        .select()
        .from(boards)
        .where(
          and(
            eq(boards.projectId, project.id),
            eq(boards.slug, String(req.params.slug)),
          ),
        )
        .limit(1);
      if (!board) return res.status(404).json({ message: "Board not found" });

      const viewer: BoardViewer = {
        userId: null,
        role: null,
        isTeam: false,
        workspaceMemberId: req.subscriber?.workspaceMemberId ?? null,
      };
      if (req.user) {
        const access = await storage.canAccessProject(req.user.id, project.id);
        if (access.allowed) {
          viewer.userId = req.user.id;
          viewer.role = access.role ?? null;
          viewer.isTeam = true;
        }
      }
      const membership = await getBoardMembership(viewer, board.id);
      if (!canReadBoard(viewer, board, membership)) {
        // Private boards never reveal that they exist.
        return res.status(404).json({ message: "Board not found" });
      }

      const stacks = await boardStacksFor(board.id);
      const rows = await db
        .select({
          item: feedbackItems,
          member: workspaceMembers,
          user: users,
        })
        .from(feedbackItems)
        .leftJoin(workspaceMembers, eq(workspaceMembers.id, feedbackItems.authorMemberId))
        .leftJoin(users, eq(users.id, feedbackItems.authorUserId))
        .where(
          and(
            eq(feedbackItems.boardId, board.id),
            eq(feedbackItems.visibility, "public"),
            isNull(feedbackItems.hiddenAt),
            or(isNull(feedbackItems.scheduledAt), lte(feedbackItems.scheduledAt, new Date())),
          ),
        )
        .orderBy(
          desc(feedbackItems.votesCount),
          desc(feedbackItems.createdAt),
        )
        .limit(100);

      const stats = await boardStats(board.id);
      return res.json({
        board: {
          id: board.id,
          name: board.name,
          slug: board.slug,
          description: board.description,
          color: board.color,
          icon: board.icon,
          visibility: board.visibility,
          posting: board.posting,
          status: board.status,
          lastActivityAt: stats.lastActivityAt,
          threadCount: stats.threadCount,
          memberCount: stats.memberCount,
        },
        stacks: stacks.filter((stack) => !stack.archivedAt),
        threads: rows.map((row) => ({
          id: row.item.id,
          kind: row.item.kind,
          title: row.item.title,
          body: row.item.body,
          status: row.item.status,
          pinned: false,
          votesCount: row.item.votesCount,
          commentsCount: row.item.commentsCount,
          createdAt: row.item.createdAt,
          stackId: row.item.stackId,
          authorName: row.item.anonymous
            ? "Anonymous"
            : row.member?.name || row.user?.displayName || row.user?.username || row.item.authorName || "Member",
        })),
      });
    } catch (error) {
      console.error("[boards] public board failed:", error);
      return res.status(500).json({ message: "Failed to load board" });
    }
  });

  app.get("/api/public/workspaces/:workspaceSlug/boards", async (req, res) => {
    try {
      const [project] = await db
        .select({ id: projects.id })
        .from(projects)
        .where(eq(projects.slug, String(req.params.workspaceSlug)))
        .limit(1);
      if (!project) return res.status(404).json({ message: "Workspace not found" });
      const list = await db
        .select()
        .from(boards)
        .where(
          and(
            eq(boards.projectId, project.id),
            eq(boards.visibility, "public"),
            eq(boards.status, "active"),
          ),
        )
        .orderBy(sql`${boards.isDefault} desc`, asc(boards.createdAt));
      const payload = await Promise.all(
        list.map(async (board) => {
          const stats = await boardStats(board.id);
          return {
            id: board.id,
            name: board.name,
            slug: board.slug,
            description: board.description,
            color: board.color,
            icon: board.icon,
            isDefault: board.isDefault,
            threadCount: stats.threadCount,
            memberCount: stats.memberCount,
            lastActivityAt: stats.lastActivityAt,
          };
        }),
      );
      return res.json({ boards: payload });
    } catch (error) {
      console.error("[boards] public directory failed:", error);
      return res.status(500).json({ message: "Failed to load boards" });
    }
  });
}
