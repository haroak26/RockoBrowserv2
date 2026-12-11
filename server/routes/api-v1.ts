import type { Express, NextFunction, Request, Response } from "express";
import { rateLimit } from "express-rate-limit";
import { and, asc, desc, eq, ilike, inArray, isNull, or, sql } from "drizzle-orm";
import { z } from "zod";
import { db } from "../db";
import {
  FEEDBACK_KINDS,
  FEEDBACK_STATUSES,
  WORKSPACE_MEMBER_SOURCES,
  feedbackComments,
  feedbackItems,
  feedbackTopics,
  projects,
  releaseFeedback,
  releases,
  waitlistEntries,
  waitlists,
  workspaceMembers,
  type FeedbackItem,
  type FeedbackKind,
  type FeedbackStatus,
  type FeedbackVisibility,
  type Project,
  type Release,
  type Waitlist,
  type WaitlistStatus,
  type WorkspaceMember,
  type WorkspaceMemberSource,
} from "@shared/schema";
import {
  getWorkspacePlan,
  lookupApiKey,
  planAllowsApiAccess,
  touchApiKey,
} from "../lib/api-keys";
import { ensureWorkspaceMembersBackfilled } from "../lib/workspace-members";
import {
  invalidatePublicBoardCache,
  notifyFeedbackAudience,
  publishRelease,
  recordActivity,
  replaceReleaseFeedback,
} from "./feedback-v2";

type ApiKeyRequest = Request & {
  workspaceApiKey?: {
    id: string;
    workspaceId: string;
    scopes: string[];
    createdByUserId: string | null;
  };
};

type ApiProject = Pick<Project, "id" | "name" | "slug" | "stage" | "createdAt">;

function apiError(
  res: Response,
  status: number,
  code: string,
  message: string,
): Response {
  return res.status(status).json({ error: { code, message } });
}

function currentKey(req: Request) {
  return (req as ApiKeyRequest).workspaceApiKey!;
}

function hasScope(req: Request, scope: "read" | "write"): boolean {
  const scopes = currentKey(req).scopes;
  if (scopes.includes(scope)) return true;
  // A write key can always read.
  return scope === "read" && scopes.includes("write");
}

function requireScope(scope: "read" | "write") {
  return (req: Request, res: Response, next: NextFunction) => {
    if (!hasScope(req, scope)) {
      return apiError(
        res,
        403,
        "insufficient_scope",
        `This key does not have the ${scope} scope.`,
      );
    }
    next();
  };
}

function bearerToken(req: Request): string {
  const authorization = req.headers.authorization;
  if (typeof authorization === "string" && authorization.toLowerCase().startsWith("bearer ")) {
    return authorization.slice(7).trim();
  }
  const header = req.headers["x-api-key"];
  return typeof header === "string" ? header.trim() : "";
}

async function authenticateWorkspaceApiKey(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  const token = bearerToken(req);
  if (!token) {
    apiError(res, 401, "authentication_required", "Send an API key as a Bearer token.");
    return;
  }

  try {
    const record = await lookupApiKey(token);
    if (!record) {
      apiError(res, 401, "invalid_api_key", "This API key is invalid, expired or revoked.");
      return;
    }

    const [project] = await db
      .select({ id: projects.id })
      .from(projects)
      .where(eq(projects.id, record.workspaceId))
      .limit(1);
    if (!project) {
      apiError(res, 401, "invalid_api_key", "This API key is not attached to a workspace.");
      return;
    }

    const plan = await getWorkspacePlan(record.workspaceId);
    if (!planAllowsApiAccess(plan)) {
      apiError(
        res,
        403,
        "plan_required",
        "API access is available on the Basic and Business plans.",
      );
      return;
    }

    (req as ApiKeyRequest).workspaceApiKey = {
      id: record.id,
      workspaceId: record.workspaceId,
      scopes: record.scopes,
      createdByUserId: record.createdByUserId,
    };
    touchApiKey(record.id);
    next();
  } catch (error) {
    console.error("[api-v1] authentication failed:", error);
    apiError(res, 500, "internal_error", "Could not authenticate the API key.");
  }
}

const v1RateLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 120,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => (req as ApiKeyRequest).workspaceApiKey?.id ?? "workspace-api",
  message: {
    error: { code: "rate_limited", message: "Too many requests. Try again in a minute." },
  },
});

/* ── Serializers ──────────────────────────────────────────────────────── */

function iso(value: Date | null | undefined): string | null {
  return value ? value.toISOString() : null;
}

function memberDto(member: WorkspaceMember) {
  return {
    id: member.id,
    email: member.email,
    name: member.name,
    avatarUrl: member.avatarUrl,
    source: member.source,
    emailHealth: member.emailHealth,
    notifyStatusChanges: member.notifyStatusChanges,
    notifyReleases: member.notifyReleases,
    emailOptedOut: Boolean(member.emailOptedOutAt),
    firstSeenAt: iso(member.firstSeenAt),
    lastSeenAt: iso(member.lastSeenAt),
    createdAt: iso(member.createdAt),
    updatedAt: iso(member.updatedAt),
  };
}

function waitlistDto(
  waitlist: Waitlist,
  counts: { total: number; confirmed: number; pending: number },
) {
  return {
    id: waitlist.id,
    name: waitlist.name,
    slug: waitlist.slug,
    status: waitlist.status as WaitlistStatus,
    template: waitlist.template,
    publishedAt: iso(waitlist.publishedAt),
    members: counts.total,
    confirmed: counts.confirmed,
    pending: counts.pending,
    createdAt: iso(waitlist.createdAt),
    updatedAt: iso(waitlist.updatedAt),
  };
}

type FeedbackRow = {
  item: FeedbackItem;
  member: WorkspaceMember | null;
  topic: { id: string; name: string; slug: string; color: string | null } | null;
};

function feedbackDto(row: FeedbackRow) {
  const { item, member, topic } = row;
  const authorName = item.anonymous
    ? "Anonymous"
    : member?.name?.trim() ||
      item.authorName?.trim() ||
      (member?.email ? member.email.split("@")[0] : "API");
  return {
    id: item.id,
    kind: item.kind as FeedbackKind,
    title: item.title,
    body: item.body,
    status: item.status as FeedbackStatus,
    visibility: item.visibility as FeedbackVisibility,
    pinned: item.pinned,
    anonymous: item.anonymous,
    votesCount: item.votesCount,
    commentsCount: item.commentsCount,
    author: {
      memberId: item.authorMemberId,
      name: authorName,
      email: item.anonymous ? null : (member?.email ?? null),
    },
    topic: topic
      ? { id: topic.id, name: topic.name, slug: topic.slug, color: topic.color }
      : null,
    releaseId: item.releaseId,
    createdAt: iso(item.createdAt),
    updatedAt: iso(item.updatedAt),
  };
}

function releaseDto(
  release: Release,
  links: Array<{ id: string; title: string; status: string }>,
) {
  return {
    id: release.id,
    title: release.title,
    body: release.body,
    date: release.date,
    tags: release.tags,
    points: release.points,
    published: release.published,
    publishedAt: iso(release.publishedAt),
    scheduledAt: iso(release.scheduledAt),
    feedback: links,
    createdAt: iso(release.createdAt),
    updatedAt: iso(release.updatedAt),
  };
}

/* ── Pagination ───────────────────────────────────────────────────────── */

type Cursor = { createdAt: string; id: string };

function encodeCursor(createdAt: Date, id: string): string {
  return Buffer.from(JSON.stringify({ createdAt: createdAt.toISOString(), id }), "utf8")
    .toString("base64url");
}

function decodeCursor(value: unknown): Cursor | null {
  if (typeof value !== "string" || value.length === 0 || value.length > 512) return null;
  try {
    const parsed = JSON.parse(Buffer.from(value, "base64url").toString("utf8")) as Partial<Cursor>;
    if (typeof parsed.id !== "string" || typeof parsed.createdAt !== "string") return null;
    if (Number.isNaN(new Date(parsed.createdAt).getTime())) return null;
    return parsed as Cursor;
  } catch {
    return null;
  }
}

function pageLimit(value: unknown, fallback = 50, max = 100): number {
  const parsed = Number(value ?? fallback);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(Math.max(Math.trunc(parsed), 1), max);
}

/* ── Loaders ──────────────────────────────────────────────────────────── */

async function loadProject(workspaceId: string): Promise<ApiProject | null> {
  const [row] = await db
    .select({
      id: projects.id,
      name: projects.name,
      slug: projects.slug,
      stage: projects.stage,
      createdAt: projects.createdAt,
    })
    .from(projects)
    .where(eq(projects.id, workspaceId))
    .limit(1);
  return row ?? null;
}

async function loadMember(workspaceId: string, id: string): Promise<WorkspaceMember | null> {
  const [row] = await db
    .select()
    .from(workspaceMembers)
    .where(
      and(
        eq(workspaceMembers.id, id),
        eq(workspaceMembers.workspaceId, workspaceId),
        isNull(workspaceMembers.deletedAt),
      ),
    )
    .limit(1);
  return row ?? null;
}

async function loadFeedbackRow(
  workspaceId: string,
  id: string,
): Promise<FeedbackRow | null> {
  const [row] = await db
    .select({
      item: feedbackItems,
      member: workspaceMembers,
      topic: feedbackTopics,
    })
    .from(feedbackItems)
    .leftJoin(workspaceMembers, eq(workspaceMembers.id, feedbackItems.authorMemberId))
    .leftJoin(feedbackTopics, eq(feedbackTopics.id, feedbackItems.topicId))
    .where(and(eq(feedbackItems.id, id), eq(feedbackItems.workspaceId, workspaceId)))
    .limit(1);
  return row ?? null;
}

async function releaseLinks(releaseIds: string[]) {
  if (releaseIds.length === 0) return new Map<string, Array<{ id: string; title: string; status: string }>>();
  const rows = await db
    .select({
      releaseId: releaseFeedback.releaseId,
      id: feedbackItems.id,
      title: feedbackItems.title,
      status: feedbackItems.status,
    })
    .from(releaseFeedback)
    .innerJoin(feedbackItems, eq(feedbackItems.id, releaseFeedback.feedbackId))
    .where(inArray(releaseFeedback.releaseId, releaseIds));
  const byRelease = new Map<string, Array<{ id: string; title: string; status: string }>>();
  for (const row of rows) {
    const list = byRelease.get(row.releaseId) ?? [];
    list.push({ id: row.id, title: row.title, status: row.status });
    byRelease.set(row.releaseId, list);
  }
  return byRelease;
}

async function waitlistCounts(workspaceId: string, waitlistId?: string) {
  const rows = await db
    .select({
      waitlistId: waitlistEntries.waitlistId,
      total: sql<number>`count(*) filter (where ${waitlistEntries.status} <> 'unsubscribed')::int`,
      confirmed: sql<number>`count(*) filter (where ${waitlistEntries.status} = 'confirmed')::int`,
      pending: sql<number>`count(*) filter (where ${waitlistEntries.status} = 'pending')::int`,
    })
    .from(waitlistEntries)
    .innerJoin(waitlists, eq(waitlists.id, waitlistEntries.waitlistId))
    .where(
      waitlistId
        ? and(eq(waitlists.projectId, workspaceId), eq(waitlists.id, waitlistId))
        : eq(waitlists.projectId, workspaceId),
    )
    .groupBy(waitlistEntries.waitlistId);
  return new Map(
    rows.map((row) => [
      row.waitlistId,
      {
        total: Number(row.total),
        confirmed: Number(row.confirmed),
        pending: Number(row.pending),
      },
    ]),
  );
}

/* ── Validation ───────────────────────────────────────────────────────── */

const emailSchema = z.string().trim().toLowerCase().email().max(320);

const createMemberSchema = z.object({
  email: emailSchema,
  name: z.string().trim().min(1).max(120).optional(),
  source: z.enum(WORKSPACE_MEMBER_SOURCES).default("api"),
});

const patchMemberSchema = z.object({
  name: z.string().trim().min(1).max(120).nullable().optional(),
  notifyStatusChanges: z.boolean().optional(),
  notifyReleases: z.boolean().optional(),
  emailOptedOut: z.boolean().optional(),
});

const listFeedbackSchema = z.object({
  status: z.enum(FEEDBACK_STATUSES).optional(),
  kind: z.enum(FEEDBACK_KINDS).optional(),
  visibility: z.enum(["public", "internal"]).optional(),
  q: z.string().trim().max(120).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  cursor: z.string().max(512).optional(),
});

const createFeedbackSchema = z.object({
  title: z.string().trim().min(3).max(140),
  body: z.string().trim().max(4000).default(""),
  kind: z.enum(FEEDBACK_KINDS).default("idea"),
  visibility: z.enum(["public", "internal"]).default("public"),
  authorMemberId: z.string().uuid().optional(),
  authorEmail: emailSchema.optional(),
  authorName: z.string().trim().min(1).max(120).optional(),
  topicId: z.string().uuid().nullable().optional(),
});

const patchFeedbackSchema = z.object({
  title: z.string().trim().min(1).max(140).optional(),
  body: z.string().trim().max(4000).optional(),
  kind: z.enum(FEEDBACK_KINDS).optional(),
  status: z.enum(FEEDBACK_STATUSES).optional(),
  visibility: z.enum(["public", "internal"]).optional(),
  pinned: z.boolean().optional(),
  topicId: z.string().uuid().nullable().optional(),
  releaseId: z.string().uuid().nullable().optional(),
});

const createReleaseSchema = z.object({
  title: z.string().trim().min(1).max(140),
  body: z.string().trim().max(6000).default(""),
  date: z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  tags: z.array(z.string().trim().min(1).max(30)).max(10).default([]),
  points: z.array(z.string().trim().min(1).max(300)).max(30).default([]),
  published: z.boolean().default(false),
  scheduledAt: z.string().datetime({ offset: true }).nullable().optional(),
  feedbackIds: z.array(z.string().uuid()).max(200).default([]),
});

const patchReleaseSchema = createReleaseSchema.partial();

/* ── OpenAPI ──────────────────────────────────────────────────────────── */

function openApiSpec() {
  return {
    openapi: "3.0.1",
    info: {
      title: "Rocko API v1",
      description:
        "Workspace-scoped REST API for members, waitlists, feedback and Changelog entries. Create a key in Account → API. Keys are hashed, scoped and expire.",
      version: "1.0.0",
      contact: { name: "Rocko", email: "hello@askrocko.com", url: "https://askrocko.com" },
    },
    servers: [{ url: "https://askrocko.com" }],
    security: [{ bearerAuth: [] }],
    components: {
      securitySchemes: {
        bearerAuth: { type: "http", scheme: "bearer", bearerFormat: "wmk_..." },
      },
      schemas: {
        Error: {
          type: "object",
          properties: {
            error: {
              type: "object",
              properties: {
                code: { type: "string" },
                message: { type: "string" },
              },
              required: ["code", "message"],
            },
          },
        },
        Member: {
          type: "object",
          properties: {
            id: { type: "string", format: "uuid" },
            email: { type: "string", format: "email" },
            name: { type: "string", nullable: true },
            source: { type: "string" },
            createdAt: { type: "string", format: "date-time" },
          },
        },
        Feedback: {
          type: "object",
          properties: {
            id: { type: "string", format: "uuid" },
            kind: { type: "string", enum: [...FEEDBACK_KINDS] },
            title: { type: "string" },
            body: { type: "string" },
            status: { type: "string", enum: [...FEEDBACK_STATUSES] },
            visibility: { type: "string", enum: ["public", "internal"] },
            votesCount: { type: "integer" },
            commentsCount: { type: "integer" },
          },
        },
        ChangelogEntry: {
          type: "object",
          properties: {
            id: { type: "string", format: "uuid" },
            title: { type: "string" },
            body: { type: "string" },
            date: { type: "string", format: "date" },
            tags: { type: "array", items: { type: "string" } },
            published: { type: "boolean" },
            publishedAt: { type: "string", format: "date-time", nullable: true },
          },
        },
      },
    },
    paths: {
      "/api/v1/workspace": {
        get: {
          summary: "Read the workspace attached to the API key",
          responses: { "200": { description: "Workspace and key metadata." } },
        },
      },
      "/api/v1/members": {
        get: {
          summary: "List members",
          parameters: [
            { name: "q", in: "query", schema: { type: "string" } },
            { name: "limit", in: "query", schema: { type: "integer", maximum: 100 } },
            { name: "cursor", in: "query", schema: { type: "string" } },
          ],
          responses: { "200": { description: "A page of members." } },
        },
        post: {
          summary: "Create a member",
          requestBody: {
            required: true,
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  required: ["email"],
                  properties: {
                    email: { type: "string", format: "email" },
                    name: { type: "string" },
                    source: { type: "string", enum: [...WORKSPACE_MEMBER_SOURCES] },
                  },
                },
              },
            },
          },
          responses: { "201": { description: "Member created." } },
        },
      },
      "/api/v1/members/{id}": {
        get: {
          summary: "Read a member",
          parameters: [{ name: "id", in: "path", required: true, schema: { type: "string" } }],
          responses: { "200": { description: "Member detail with waitlist entries." } },
        },
        patch: { summary: "Update a member" },
        delete: { summary: "Soft-delete a member" },
      },
      "/api/v1/waitlists": {
        get: { summary: "List waitlists and their member counts" },
      },
      "/api/v1/waitlists/{id}": {
        get: { summary: "Read a waitlist" },
      },
      "/api/v1/waitlists/{id}/entries": {
        get: { summary: "List waitlist entries" },
      },
      "/api/v1/feedback": {
        get: { summary: "List feedback" },
        post: {
          summary: "Submit feedback",
          requestBody: {
            required: true,
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  required: ["title"],
                  properties: {
                    title: { type: "string" },
                    body: { type: "string" },
                    kind: { type: "string", enum: [...FEEDBACK_KINDS] },
                    visibility: { type: "string", enum: ["public", "internal"] },
                    authorEmail: { type: "string", format: "email" },
                  },
                },
              },
            },
          },
          responses: { "201": { description: "Feedback created." } },
        },
      },
      "/api/v1/feedback/{id}": {
        get: { summary: "Read feedback with comments" },
        patch: { summary: "Update feedback" },
      },
      "/api/v1/changelog": {
        get: { summary: "List Changelog entries" },
        post: { summary: "Create a Changelog entry" },
      },
      "/api/v1/changelog/{id}": {
        get: { summary: "Read a Changelog entry" },
        patch: { summary: "Update or publish a Changelog entry" },
        delete: { summary: "Delete a Changelog entry" },
      },
    },
  };
}

/* ── Routes ───────────────────────────────────────────────────────────── */

export function registerApiV1Routes(app: Express): void {
  app.get("/api/v1/openapi.json", (_req, res) => {
    res.set("Cache-Control", "public, max-age=300");
    return res.json(openApiSpec());
  });

  app.use("/api/v1", authenticateWorkspaceApiKey);
  app.use("/api/v1", v1RateLimiter);

  app.get("/api/v1/workspace", requireScope("read"), async (req, res) => {
    try {
      const key = currentKey(req);
      const [project, plan] = await Promise.all([
        loadProject(key.workspaceId),
        getWorkspacePlan(key.workspaceId),
      ]);
      if (!project) return apiError(res, 404, "not_found", "Workspace not found.");
      return res.json({
        workspace: {
          id: project.id,
          name: project.name,
          slug: project.slug,
          stage: project.stage,
          createdAt: iso(project.createdAt),
        },
        key: {
          id: key.id,
          scopes: key.scopes,
          plan,
        },
      });
    } catch (error) {
      console.error("[api-v1] workspace failed:", error);
      return apiError(res, 500, "internal_error", "Could not load the workspace.");
    }
  });

  /* Members */

  app.get("/api/v1/members", requireScope("read"), async (req, res) => {
    try {
      const key = currentKey(req);
      await ensureWorkspaceMembersBackfilled(key.workspaceId);
      const limit = pageLimit(req.query.limit);
      const cursor = decodeCursor(req.query.cursor);
      const q = String(req.query.q ?? "").trim();
      const pattern = `%${q}%`;
      const conditions = [
        eq(workspaceMembers.workspaceId, key.workspaceId),
        isNull(workspaceMembers.deletedAt),
      ];
      if (q) {
        conditions.push(
          or(
            ilike(workspaceMembers.email, pattern),
            ilike(sql`coalesce(${workspaceMembers.name}, '')`, pattern),
          )!,
        );
      }
      if (cursor) {
        conditions.push(
          sql`(${workspaceMembers.createdAt}, ${workspaceMembers.id}) < (${cursor.createdAt}, ${cursor.id})`,
        );
      }
      const rows = await db
        .select()
        .from(workspaceMembers)
        .where(and(...conditions))
        .orderBy(desc(workspaceMembers.createdAt), desc(workspaceMembers.id))
        .limit(limit + 1);
      const hasMore = rows.length > limit;
      const page = hasMore ? rows.slice(0, limit) : rows;
      const last = page[page.length - 1];
      return res.json({
        data: page.map(memberDto),
        nextCursor: hasMore && last ? encodeCursor(last.createdAt, last.id) : null,
      });
    } catch (error) {
      console.error("[api-v1] members list failed:", error);
      return apiError(res, 500, "internal_error", "Could not load members.");
    }
  });

  app.post("/api/v1/members", requireScope("write"), async (req, res) => {
    try {
      const key = currentKey(req);
      const parsed = createMemberSchema.safeParse(req.body);
      if (!parsed.success) {
        return apiError(res, 400, "invalid_request", parsed.error.errors[0].message);
      }
      const [existing] = await db
        .select()
        .from(workspaceMembers)
        .where(
          and(
            eq(workspaceMembers.workspaceId, key.workspaceId),
            eq(workspaceMembers.email, parsed.data.email),
            isNull(workspaceMembers.deletedAt),
          ),
        )
        .limit(1);
      if (existing) {
        if (parsed.data.name && parsed.data.name !== existing.name) {
          const [updated] = await db
            .update(workspaceMembers)
            .set({ name: parsed.data.name, updatedAt: new Date() })
            .where(eq(workspaceMembers.id, existing.id))
            .returning();
          return res.json({ data: memberDto(updated) });
        }
        return res.json({ data: memberDto(existing) });
      }
      const [created] = await db
        .insert(workspaceMembers)
        .values({
          workspaceId: key.workspaceId,
          email: parsed.data.email,
          name: parsed.data.name ?? null,
          source: parsed.data.source as WorkspaceMemberSource,
        })
        .returning();
      return res.status(201).json({ data: memberDto(created) });
    } catch (error) {
      if ((error as { code?: string }).code === "23505") {
        return apiError(res, 409, "member_exists", "That email is already a member.");
      }
      console.error("[api-v1] member create failed:", error);
      return apiError(res, 500, "internal_error", "Could not create the member.");
    }
  });

  app.get("/api/v1/members/:id", requireScope("read"), async (req, res) => {
    try {
      const key = currentKey(req);
      const member = await loadMember(key.workspaceId, String(req.params.id));
      if (!member) return apiError(res, 404, "not_found", "Member not found.");
      const [entries, feedbackCount] = await Promise.all([
        db
          .select({
            id: waitlistEntries.id,
            waitlistId: waitlistEntries.waitlistId,
            waitlistName: waitlists.name,
            status: waitlistEntries.status,
            position: waitlistEntries.position,
            createdAt: waitlistEntries.createdAt,
            confirmedAt: waitlistEntries.confirmedAt,
          })
          .from(waitlistEntries)
          .innerJoin(waitlists, eq(waitlists.id, waitlistEntries.waitlistId))
          .where(eq(waitlistEntries.workspaceMemberId, member.id))
          .orderBy(desc(waitlistEntries.createdAt)),
        db
          .select({ count: sql<number>`count(*)::int` })
          .from(feedbackItems)
          .where(eq(feedbackItems.authorMemberId, member.id)),
      ]);
      return res.json({
        data: {
          ...memberDto(member),
          waitlistEntries: entries.map((entry) => ({
            id: entry.id,
            waitlistId: entry.waitlistId,
            waitlistName: entry.waitlistName,
            status: entry.status,
            position: entry.position,
            createdAt: iso(entry.createdAt),
            confirmedAt: iso(entry.confirmedAt),
          })),
          feedbackCount: Number(feedbackCount[0]?.count ?? 0),
        },
      });
    } catch (error) {
      console.error("[api-v1] member load failed:", error);
      return apiError(res, 500, "internal_error", "Could not load the member.");
    }
  });

  app.patch("/api/v1/members/:id", requireScope("write"), async (req, res) => {
    try {
      const key = currentKey(req);
      const parsed = patchMemberSchema.safeParse(req.body);
      if (!parsed.success) {
        return apiError(res, 400, "invalid_request", parsed.error.errors[0].message);
      }
      const member = await loadMember(key.workspaceId, String(req.params.id));
      if (!member) return apiError(res, 404, "not_found", "Member not found.");
      const patch: Partial<WorkspaceMember> = { updatedAt: new Date() };
      if (parsed.data.name !== undefined) patch.name = parsed.data.name;
      if (parsed.data.notifyStatusChanges !== undefined) {
        patch.notifyStatusChanges = parsed.data.notifyStatusChanges;
      }
      if (parsed.data.notifyReleases !== undefined) {
        patch.notifyReleases = parsed.data.notifyReleases;
      }
      if (parsed.data.emailOptedOut !== undefined) {
        patch.emailOptedOutAt = parsed.data.emailOptedOut ? new Date() : null;
      }
      const [updated] = await db
        .update(workspaceMembers)
        .set(patch)
        .where(eq(workspaceMembers.id, member.id))
        .returning();
      return res.json({ data: memberDto(updated) });
    } catch (error) {
      console.error("[api-v1] member update failed:", error);
      return apiError(res, 500, "internal_error", "Could not update the member.");
    }
  });

  app.delete("/api/v1/members/:id", requireScope("write"), async (req, res) => {
    try {
      const key = currentKey(req);
      const member = await loadMember(key.workspaceId, String(req.params.id));
      if (!member) return apiError(res, 404, "not_found", "Member not found.");
      await db
        .update(workspaceMembers)
        .set({ deletedAt: new Date(), updatedAt: new Date() })
        .where(eq(workspaceMembers.id, member.id));
      return res.json({ data: { id: member.id, deleted: true } });
    } catch (error) {
      console.error("[api-v1] member delete failed:", error);
      return apiError(res, 500, "internal_error", "Could not delete the member.");
    }
  });

  /* Waitlists */

  app.get("/api/v1/waitlists", requireScope("read"), async (req, res) => {
    try {
      const key = currentKey(req);
      await ensureWorkspaceMembersBackfilled(key.workspaceId);
      const rows = await db
        .select()
        .from(waitlists)
        .where(eq(waitlists.projectId, key.workspaceId))
        .orderBy(desc(waitlists.createdAt));
      const counts = await waitlistCounts(key.workspaceId);
      return res.json({
        data: rows.map((row) =>
          waitlistDto(
            row,
            counts.get(row.id) ?? { total: 0, confirmed: 0, pending: 0 },
          ),
        ),
      });
    } catch (error) {
      console.error("[api-v1] waitlists list failed:", error);
      return apiError(res, 500, "internal_error", "Could not load waitlists.");
    }
  });

  app.get("/api/v1/waitlists/:id", requireScope("read"), async (req, res) => {
    try {
      const key = currentKey(req);
      const [row] = await db
        .select()
        .from(waitlists)
        .where(
          and(eq(waitlists.id, String(req.params.id)), eq(waitlists.projectId, key.workspaceId)),
        )
        .limit(1);
      if (!row) return apiError(res, 404, "not_found", "Waitlist not found.");
      const counts = await waitlistCounts(key.workspaceId, row.id);
      return res.json({
        data: waitlistDto(row, counts.get(row.id) ?? { total: 0, confirmed: 0, pending: 0 }),
      });
    } catch (error) {
      console.error("[api-v1] waitlist load failed:", error);
      return apiError(res, 500, "internal_error", "Could not load the waitlist.");
    }
  });

  app.get("/api/v1/waitlists/:id/entries", requireScope("read"), async (req, res) => {
    try {
      const key = currentKey(req);
      const [row] = await db
        .select({ id: waitlists.id })
        .from(waitlists)
        .where(
          and(eq(waitlists.id, String(req.params.id)), eq(waitlists.projectId, key.workspaceId)),
        )
        .limit(1);
      if (!row) return apiError(res, 404, "not_found", "Waitlist not found.");
      const limit = pageLimit(req.query.limit);
      const cursor = decodeCursor(req.query.cursor);
      const conditions = [eq(waitlistEntries.waitlistId, row.id)];
      if (cursor) {
        conditions.push(
          sql`(${waitlistEntries.createdAt}, ${waitlistEntries.id}) < (${cursor.createdAt}, ${cursor.id})`,
        );
      }
      const entries = await db
        .select({
          entry: waitlistEntries,
          member: workspaceMembers,
        })
        .from(waitlistEntries)
        .innerJoin(workspaceMembers, eq(workspaceMembers.id, waitlistEntries.workspaceMemberId))
        .where(and(...conditions))
        .orderBy(desc(waitlistEntries.createdAt), desc(waitlistEntries.id))
        .limit(limit + 1);
      const hasMore = entries.length > limit;
      const page = hasMore ? entries.slice(0, limit) : entries;
      const last = page[page.length - 1];
      return res.json({
        data: page.map(({ entry, member }) => ({
          id: entry.id,
          memberId: member.id,
          email: member.email,
          name: member.name,
          status: entry.status,
          position: entry.position,
          createdAt: iso(entry.createdAt),
          confirmedAt: iso(entry.confirmedAt),
          unsubscribedAt: iso(entry.unsubscribedAt),
        })),
        nextCursor:
          hasMore && last ? encodeCursor(last.entry.createdAt, last.entry.id) : null,
      });
    } catch (error) {
      console.error("[api-v1] waitlist entries failed:", error);
      return apiError(res, 500, "internal_error", "Could not load waitlist entries.");
    }
  });

  /* Feedback */

  app.get("/api/v1/feedback", requireScope("read"), async (req, res) => {
    try {
      const key = currentKey(req);
      const parsed = listFeedbackSchema.safeParse(req.query);
      if (!parsed.success) {
        return apiError(res, 400, "invalid_request", parsed.error.errors[0].message);
      }
      const { status, kind, visibility, q, limit, cursor: rawCursor } = parsed.data;
      const cursor = decodeCursor(rawCursor);
      const conditions = [eq(feedbackItems.workspaceId, key.workspaceId)];
      if (status) conditions.push(eq(feedbackItems.status, status));
      if (kind) conditions.push(eq(feedbackItems.kind, kind));
      if (visibility) conditions.push(eq(feedbackItems.visibility, visibility));
      if (q) {
        const pattern = `%${q}%`;
        conditions.push(
          or(
            ilike(feedbackItems.title, pattern),
            ilike(feedbackItems.body, pattern),
          )!,
        );
      }
      if (cursor) {
        conditions.push(
          sql`(${feedbackItems.createdAt}, ${feedbackItems.id}) < (${cursor.createdAt}, ${cursor.id})`,
        );
      }
      const rows = await db
        .select({
          item: feedbackItems,
          member: workspaceMembers,
          topic: feedbackTopics,
        })
        .from(feedbackItems)
        .leftJoin(workspaceMembers, eq(workspaceMembers.id, feedbackItems.authorMemberId))
        .leftJoin(feedbackTopics, eq(feedbackTopics.id, feedbackItems.topicId))
        .where(and(...conditions))
        .orderBy(desc(feedbackItems.createdAt), desc(feedbackItems.id))
        .limit(limit + 1);
      const hasMore = rows.length > limit;
      const page = hasMore ? rows.slice(0, limit) : rows;
      const last = page[page.length - 1];
      return res.json({
        data: page.map(feedbackDto),
        nextCursor: hasMore && last ? encodeCursor(last.item.createdAt, last.item.id) : null,
      });
    } catch (error) {
      console.error("[api-v1] feedback list failed:", error);
      return apiError(res, 500, "internal_error", "Could not load feedback.");
    }
  });

  app.post("/api/v1/feedback", requireScope("write"), async (req, res) => {
    try {
      const key = currentKey(req);
      const parsed = createFeedbackSchema.safeParse(req.body);
      if (!parsed.success) {
        return apiError(res, 400, "invalid_request", parsed.error.errors[0].message);
      }
      let member: WorkspaceMember | null = null;
      if (parsed.data.authorMemberId) {
        member = await loadMember(key.workspaceId, parsed.data.authorMemberId);
        if (!member) {
          return apiError(res, 400, "invalid_member", "Unknown authorMemberId for this workspace.");
        }
      } else if (parsed.data.authorEmail) {
        [member] = await db
          .select()
          .from(workspaceMembers)
          .where(
            and(
              eq(workspaceMembers.workspaceId, key.workspaceId),
              eq(workspaceMembers.email, parsed.data.authorEmail),
              isNull(workspaceMembers.deletedAt),
            ),
          )
          .limit(1);
        if (!member) {
          [member] = await db
            .insert(workspaceMembers)
            .values({
              workspaceId: key.workspaceId,
              email: parsed.data.authorEmail,
              name: parsed.data.authorName ?? null,
              source: "api",
            })
            .returning();
        }
      }
      if (parsed.data.topicId) {
        const [topic] = await db
          .select({ id: feedbackTopics.id })
          .from(feedbackTopics)
          .where(
            and(
              eq(feedbackTopics.id, parsed.data.topicId),
              eq(feedbackTopics.workspaceId, key.workspaceId),
            ),
          )
          .limit(1);
        if (!topic) return apiError(res, 400, "invalid_topic", "Unknown topicId.");
      }
      const [created] = await db
        .insert(feedbackItems)
        .values({
          workspaceId: key.workspaceId,
          authorMemberId: member?.id ?? null,
          authorName: member?.name ?? parsed.data.authorName ?? null,
          kind: parsed.data.kind,
          title: parsed.data.title,
          body: parsed.data.body,
          visibility: parsed.data.visibility,
          topicId: parsed.data.topicId ?? null,
          source: "api",
        })
        .returning();
      invalidatePublicBoardCache();
      const row = await loadFeedbackRow(key.workspaceId, created.id);
      return res.status(201).json({ data: row ? feedbackDto(row) : null });
    } catch (error) {
      console.error("[api-v1] feedback create failed:", error);
      return apiError(res, 500, "internal_error", "Could not create feedback.");
    }
  });

  app.get("/api/v1/feedback/:id", requireScope("read"), async (req, res) => {
    try {
      const key = currentKey(req);
      const row = await loadFeedbackRow(key.workspaceId, String(req.params.id));
      if (!row) return apiError(res, 404, "not_found", "Feedback not found.");
      const comments = await db
        .select()
        .from(feedbackComments)
        .where(eq(feedbackComments.feedbackId, row.item.id))
        .orderBy(asc(feedbackComments.createdAt));
      return res.json({
        data: {
          ...feedbackDto(row),
          comments: comments.map((comment) => ({
            id: comment.id,
            parentId: comment.parentId,
            body: comment.body,
            internal: comment.internal,
            authorName: comment.anonymous ? "Anonymous" : comment.authorName,
            anonymous: comment.anonymous,
            createdAt: iso(comment.createdAt),
          })),
        },
      });
    } catch (error) {
      console.error("[api-v1] feedback load failed:", error);
      return apiError(res, 500, "internal_error", "Could not load feedback.");
    }
  });

  app.patch("/api/v1/feedback/:id", requireScope("write"), async (req, res) => {
    try {
      const key = currentKey(req);
      const parsed = patchFeedbackSchema.safeParse(req.body);
      if (!parsed.success) {
        return apiError(res, 400, "invalid_request", parsed.error.errors[0].message);
      }
      const row = await loadFeedbackRow(key.workspaceId, String(req.params.id));
      if (!row) return apiError(res, 404, "not_found", "Feedback not found.");
      if (parsed.data.topicId) {
        const [topic] = await db
          .select({ id: feedbackTopics.id })
          .from(feedbackTopics)
          .where(
            and(
              eq(feedbackTopics.id, parsed.data.topicId),
              eq(feedbackTopics.workspaceId, key.workspaceId),
            ),
          )
          .limit(1);
        if (!topic) return apiError(res, 400, "invalid_topic", "Unknown topicId.");
      }
      if (parsed.data.releaseId) {
        const [release] = await db
          .select({ id: releases.id })
          .from(releases)
          .where(
            and(
              eq(releases.id, parsed.data.releaseId),
              eq(releases.workspaceId, key.workspaceId),
            ),
          )
          .limit(1);
        if (!release) return apiError(res, 400, "invalid_release", "Unknown releaseId.");
      }
      const patch: Partial<FeedbackItem> = { updatedAt: new Date() };
      for (const field of ["title", "body", "kind", "status", "visibility", "pinned", "topicId", "releaseId"] as const) {
        if (parsed.data[field] !== undefined) {
          (patch as Record<string, unknown>)[field] = parsed.data[field];
        }
      }
      const [updated] = await db
        .update(feedbackItems)
        .set(patch)
        .where(eq(feedbackItems.id, row.item.id))
        .returning();
      if (parsed.data.releaseId) {
        await db
          .insert(releaseFeedback)
          .values({ releaseId: parsed.data.releaseId, feedbackId: row.item.id })
          .onConflictDoNothing();
      }
      invalidatePublicBoardCache();

      const statusChanged =
        parsed.data.status !== undefined && parsed.data.status !== row.item.status;
      if (statusChanged) {
        const project = await loadProject(key.workspaceId);
        await recordActivity({
          projectId: key.workspaceId,
          userId: key.createdByUserId,
          type: "feedback.status_changed",
          subjectType: "feedback",
          subjectId: updated.id,
          payload: { from: row.item.status, to: updated.status },
        });
        if (project) {
          await notifyFeedbackAudience({
            projectId: key.workspaceId,
            feedbackIds: [updated.id],
            kind: "status",
            type: "feedback.status",
            title: "Feedback status changed",
            body: `${updated.title} is now ${updated.status.replace(/_/g, " ")}.`,
            href: "/boards/feedback",
            workspaceSlug: project.slug,
          });
        }
      }

      const fresh = await loadFeedbackRow(key.workspaceId, updated.id);
      return res.json({ data: fresh ? feedbackDto(fresh) : null });
    } catch (error) {
      console.error("[api-v1] feedback update failed:", error);
      return apiError(res, 500, "internal_error", "Could not update feedback.");
    }
  });

  /* Changelog (stored as `releases`) */

  app.get("/api/v1/changelog", requireScope("read"), async (req, res) => {
    try {
      const key = currentKey(req);
      const rows = await db
        .select()
        .from(releases)
        .where(eq(releases.workspaceId, key.workspaceId))
        .orderBy(desc(releases.date), desc(releases.createdAt));
      const links = await releaseLinks(rows.map((row) => row.id));
      return res.json({
        data: rows.map((row) => releaseDto(row, links.get(row.id) ?? [])),
      });
    } catch (error) {
      console.error("[api-v1] changelog list failed:", error);
      return apiError(res, 500, "internal_error", "Could not load the Changelog.");
    }
  });

  app.post("/api/v1/changelog", requireScope("write"), async (req, res) => {
    try {
      const key = currentKey(req);
      const parsed = createReleaseSchema.safeParse(req.body);
      if (!parsed.success) {
        return apiError(res, 400, "invalid_request", parsed.error.errors[0].message);
      }
      const project = await loadProject(key.workspaceId);
      if (!project) return apiError(res, 404, "not_found", "Workspace not found.");
      const now = new Date();
      const [created] = await db
        .insert(releases)
        .values({
          workspaceId: key.workspaceId,
          createdByUserId: key.createdByUserId,
          title: parsed.data.title,
          body: parsed.data.body,
          date: parsed.data.date ?? now.toISOString().slice(0, 10),
          tags: parsed.data.tags,
          points: parsed.data.points,
          published: parsed.data.published,
          publishedAt: parsed.data.published ? now : null,
          scheduledAt: parsed.data.scheduledAt ? new Date(parsed.data.scheduledAt) : null,
        })
        .returning();
      await replaceReleaseFeedback(created.id, parsed.data.feedbackIds);
      if (parsed.data.published) {
        await publishRelease(
          key.workspaceId,
          project.slug,
          created.id,
          key.createdByUserId,
        );
      }
      invalidatePublicBoardCache();
      const links = await releaseLinks([created.id]);
      const [fresh] = await db.select().from(releases).where(eq(releases.id, created.id)).limit(1);
      return res.status(201).json({
        data: fresh ? releaseDto(fresh, links.get(created.id) ?? []) : null,
      });
    } catch (error) {
      console.error("[api-v1] changelog create failed:", error);
      return apiError(res, 500, "internal_error", "Could not create the Changelog entry.");
    }
  });

  app.get("/api/v1/changelog/:id", requireScope("read"), async (req, res) => {
    try {
      const key = currentKey(req);
      const [row] = await db
        .select()
        .from(releases)
        .where(
          and(eq(releases.id, String(req.params.id)), eq(releases.workspaceId, key.workspaceId)),
        )
        .limit(1);
      if (!row) return apiError(res, 404, "not_found", "Changelog entry not found.");
      const links = await releaseLinks([row.id]);
      return res.json({ data: releaseDto(row, links.get(row.id) ?? []) });
    } catch (error) {
      console.error("[api-v1] changelog load failed:", error);
      return apiError(res, 500, "internal_error", "Could not load the Changelog entry.");
    }
  });

  app.patch("/api/v1/changelog/:id", requireScope("write"), async (req, res) => {
    try {
      const key = currentKey(req);
      const parsed = patchReleaseSchema.safeParse(req.body);
      if (!parsed.success) {
        return apiError(res, 400, "invalid_request", parsed.error.errors[0].message);
      }
      const [existing] = await db
        .select()
        .from(releases)
        .where(
          and(eq(releases.id, String(req.params.id)), eq(releases.workspaceId, key.workspaceId)),
        )
        .limit(1);
      if (!existing) return apiError(res, 404, "not_found", "Changelog entry not found.");
      const patch: Partial<Release> = { updatedAt: new Date() };
      for (const field of ["title", "body", "date", "tags", "points", "published"] as const) {
        if (parsed.data[field] !== undefined) {
          (patch as Record<string, unknown>)[field] = parsed.data[field];
        }
      }
      if (parsed.data.scheduledAt !== undefined) {
        patch.scheduledAt = parsed.data.scheduledAt ? new Date(parsed.data.scheduledAt) : null;
      }
      await db.update(releases).set(patch).where(eq(releases.id, existing.id));
      if (parsed.data.feedbackIds) {
        await replaceReleaseFeedback(existing.id, parsed.data.feedbackIds);
      }
      invalidatePublicBoardCache();
      if (parsed.data.published) {
        const project = await loadProject(key.workspaceId);
        if (project) {
          await publishRelease(key.workspaceId, project.slug, existing.id, key.createdByUserId);
        }
      }
      const [fresh] = await db.select().from(releases).where(eq(releases.id, existing.id)).limit(1);
      const links = await releaseLinks([existing.id]);
      return res.json({
        data: fresh ? releaseDto(fresh, links.get(existing.id) ?? []) : null,
      });
    } catch (error) {
      console.error("[api-v1] changelog update failed:", error);
      return apiError(res, 500, "internal_error", "Could not update the Changelog entry.");
    }
  });

  app.delete("/api/v1/changelog/:id", requireScope("write"), async (req, res) => {
    try {
      const key = currentKey(req);
      const [row] = await db
        .select({ id: releases.id })
        .from(releases)
        .where(
          and(eq(releases.id, String(req.params.id)), eq(releases.workspaceId, key.workspaceId)),
        )
        .limit(1);
      if (!row) return apiError(res, 404, "not_found", "Changelog entry not found.");
      await db.delete(releases).where(eq(releases.id, row.id));
      invalidatePublicBoardCache();
      return res.json({ data: { id: row.id, deleted: true } });
    } catch (error) {
      console.error("[api-v1] changelog delete failed:", error);
      return apiError(res, 500, "internal_error", "Could not delete the Changelog entry.");
    }
  });
}
