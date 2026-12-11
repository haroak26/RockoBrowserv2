import { randomUUID } from "node:crypto";
import path from "node:path";
import type { Express, Request, Response } from "express";
import multer from "multer";
import { and, eq, inArray, sql } from "drizzle-orm";
import { z } from "zod";
import { db } from "../db";
import { storage } from "../storage";
import {
  featuredLaunchComments,
  featuredLaunchVotes,
  featuredLaunches,
  featuredSettings,
  subscriptions,
  waitlists,
  type PlanTier,
  type User,
} from "@shared/schema";
import {
  FEATURED_DESCRIPTION_MAX,
  FEATURED_IMAGES_MAX,
  FEATURED_TITLE_MAX,
  FEATURED_USERS_NEEDED_MAX,
  FEATURED_USERS_NEEDED_MIN,
  featuredShareLimit,
  type FeaturedLaunch,
  type FeaturedLaunchComment,
  type FeaturedLaunchWorkspace,
  type FeaturedSettings as FeaturedSettingsDto,
} from "@shared/featured";
import {
  apiRateLimiter,
  multerErrorMessage,
  publicRateLimiter,
  requireAuth,
  upload,
} from "./helpers";
import { requireRockoAccount } from "../lib/account/access";
import { ensureFeaturedSchema } from "../lib/featured/schema";
import { isObjectStorageConfigured, uploadBlob } from "../blob-storage";
import { validateImageUpload } from "../lib/uploads";
import { autoPauseWaitlistIfFull } from "./waitlists";

type LaunchRow = {
  id: string;
  waitlist_id: string;
  waitlist_name: string;
  waitlist_slug: string;
  workspace_name: string;
  workspace_slug: string;
  workspace_logo_url: string | null;
  maker_name: string | null;
  maker_username: string | null;
  maker_avatar_url: string | null;
  title: string;
  description: string;
  users_needed: number;
  image_urls: string[] | null;
  joined: number;
  votes: number;
  comments: number;
  created_at: Date | string;
};

function currentUser(req: Request): User {
  return req.user as User;
}

async function resolveProject(
  req: Request,
  res: Response,
  projectId?: string | null,
): Promise<string | null> {
  const user = currentUser(req);
  const resolved = projectId || user.lastProjectId || "";
  if (!resolved) {
    res.status(400).json({ message: "No workspace selected" });
    return null;
  }
  const access = await storage.canAccessProject(user.id, resolved);
  if (!access.allowed) {
    res.status(403).json({ message: "Access denied" });
    return null;
  }
  return resolved;
}

async function resolveProjectWriter(
  req: Request,
  res: Response,
  projectId?: string | null,
): Promise<string | null> {
  const resolved = await resolveProject(req, res, projectId);
  if (!resolved) return null;
  const access = await storage.canAccessProject(currentUser(req).id, resolved);
  if (access.role === "viewer" || !access.role) {
    res.status(403).json({ message: "You have view-only access to this workspace" });
    return null;
  }
  return resolved;
}

async function planForProject(projectId: string): Promise<PlanTier> {
  const subscription = await storage.getSubscription(projectId);
  return ((subscription?.plan as PlanTier) ?? "free");
}

async function featuredUsage(projectId: string): Promise<number> {
  const [row] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(featuredLaunches)
    .where(eq(featuredLaunches.projectId, projectId));
  return Number(row?.count ?? 0);
}

function isSafeLaunchImageUrl(value: string): boolean {
  if (value.startsWith("/api/objects/")) return true;
  try {
    const url = new URL(value);
    return url.protocol === "https:" || url.protocol === "http:";
  } catch {
    return false;
  }
}

const launchImageSchema = z
  .string()
  .trim()
  .min(1)
  .max(2048)
  .refine(isSafeLaunchImageUrl, "Use an http(s) URL or an uploaded image");

const launchInputSchema = z.object({
  projectId: z.string().uuid().optional(),
  title: z.string().trim().min(1, "Add a launch title").max(FEATURED_TITLE_MAX),
  description: z.string().trim().max(FEATURED_DESCRIPTION_MAX).default(""),
  usersNeeded: z
    .number()
    .int()
    .min(FEATURED_USERS_NEEDED_MIN)
    .max(FEATURED_USERS_NEEDED_MAX),
  imageUrls: z.array(launchImageSchema).max(FEATURED_IMAGES_MAX).default([]),
});

const createLaunchSchema = launchInputSchema.extend({
  waitlistId: z.string().uuid(),
});

function imageUrlsForRow(row: LaunchRow): string[] {
  const source = Array.isArray(row.image_urls) ? row.image_urls : [];
  return [
    ...new Set(
      source.filter(
        (url): url is string => typeof url === "string" && url.trim().length > 0,
      ),
    ),
  ];
}

function toFeaturedLaunch(row: LaunchRow): FeaturedLaunch {
  return {
    id: String(row.id),
    waitlistId: String(row.waitlist_id),
    waitlistName: String(row.waitlist_name),
    waitlistSlug: String(row.waitlist_slug),
    workspaceName: String(row.workspace_name),
    workspaceSlug: String(row.workspace_slug),
    workspaceLogoUrl: row.workspace_logo_url ?? null,
    makers: [
      {
        name: String(row.maker_name ?? row.workspace_name),
        username: String(row.maker_username ?? row.workspace_slug),
        avatarUrl: row.maker_avatar_url ?? null,
      },
    ],
    imageUrls: imageUrlsForRow(row),
    title: String(row.title),
    description: String(row.description ?? ""),
    usersNeeded: Number(row.users_needed ?? 0),
    joined: Number(row.joined ?? 0),
    votes: Number(row.votes ?? 0),
    comments: Number(row.comments ?? 0),
    createdAt: new Date(row.created_at).toISOString(),
  };
}

const launchSelect = sql`
  select
    fl.id,
    w.id as waitlist_id,
    w.name as waitlist_name,
    w.slug as waitlist_slug,
    p.name as workspace_name,
    p.slug as workspace_slug,
    p.logo_url as workspace_logo_url,
    coalesce(nullif(btrim(u.display_name), ''), u.username, p.name) as maker_name,
    coalesce(u.username, p.slug) as maker_username,
    u.avatar_url as maker_avatar_url,
    fl.title,
    fl.description,
    fl.users_needed,
    case
      when jsonb_array_length(fl.image_urls) > 0 then fl.image_urls
      else coalesce((
        select jsonb_agg(distinct candidate.url)
        from (
          select w.config #>> '{content,heroImageUrl}' as url
          union all
          select section ->> 'imageUrl'
          from jsonb_array_elements(coalesce(w.config -> 'sections', '[]'::jsonb)) as section
        ) as candidate
        where candidate.url is not null and btrim(candidate.url) <> ''
      ), '[]'::jsonb)
    end as image_urls,
    fl.created_at,
    (
      select count(*)::int
      from featured_launch_votes fv
      where fv.launch_id = fl.id
    ) as votes,
    (
      select count(*)::int
      from featured_launch_comments fc
      where fc.launch_id = fl.id
    ) as comments,
    (
      select count(*)::int
      from members ws
      where ws.waitlist_id = w.id
        and ws.status = 'confirmed'
    ) as joined
  from featured_launches fl
  join featured_settings fs
    on fs.project_id = fl.project_id
   and fs.enabled = true
  join waitlists w on w.id = fl.waitlist_id
  join projects p on p.id = fl.project_id
  left join users u on u.id = p.owner_id
  where w.status = 'published'
`;

async function findPublicLaunch(id: string): Promise<LaunchRow | null> {
  if (!z.string().uuid().safeParse(id).success) return null;
  const result = await db.execute<LaunchRow>(sql`${launchSelect} and fl.id = ${id} limit 1`);
  return result.rows[0] ?? null;
}

/** Cheap public-visibility check for engagement writes. */
async function findPublicLaunchId(id: string): Promise<string | null> {
  if (!z.string().uuid().safeParse(id).success) return null;
  const result = await db.execute<{ id: string }>(sql`
    select fl.id
    from featured_launches fl
    join featured_settings fs
      on fs.project_id = fl.project_id
     and fs.enabled = true
    join waitlists w on w.id = fl.waitlist_id
    where fl.id = ${id}
      and w.status = 'published'
    limit 1
  `);
  return result.rows[0]?.id ? String(result.rows[0].id) : null;
}

function serializeComment(
  row: typeof featuredLaunchComments.$inferSelect,
  viewerId?: string,
): FeaturedLaunchComment {
  return {
    id: row.id,
    body: row.body,
    authorName: row.authorName,
    authorAvatarUrl: row.authorAvatarUrl ?? null,
    createdAt: row.createdAt.toISOString(),
    isMine: Boolean(viewerId && row.userId === viewerId),
  };
}

async function saveLaunch(
  req: Request,
  res: Response,
  projectId: string,
  waitlistId: string,
  input: z.infer<typeof launchInputSchema>,
): Promise<void> {
  const [waitlist] = await db
    .select({ id: waitlists.id, status: waitlists.status })
    .from(waitlists)
    .where(and(eq(waitlists.id, waitlistId), eq(waitlists.projectId, projectId)))
    .limit(1);
  if (!waitlist) {
    res.status(404).json({ message: "Waitlist not found" });
    return;
  }
  if (waitlist.status !== "published") {
    res.status(400).json({ message: "Publish the waitlist before featuring it" });
    return;
  }

  const [existing] = await db
    .select({ id: featuredLaunches.id })
    .from(featuredLaunches)
    .where(eq(featuredLaunches.waitlistId, waitlist.id))
    .limit(1);
  if (!existing) {
    const plan = await planForProject(projectId);
    const limit = featuredShareLimit(plan);
    if (limit !== "unlimited" && (await featuredUsage(projectId)) >= limit) {
      const message =
        limit === 1
          ? "Your plan can feature one waitlist. Upgrade to feature more."
          : `Your plan can feature ${limit} waitlists.`;
      res.status(403).json({ code: "featured-limit", message });
      return;
    }
  }

  const [launch] = await db
    .insert(featuredLaunches)
    .values({
      projectId,
      waitlistId: waitlist.id,
      createdBy: currentUser(req).id,
      title: input.title,
      description: input.description,
      usersNeeded: input.usersNeeded,
      imageUrls: input.imageUrls,
    })
    .onConflictDoUpdate({
      target: featuredLaunches.waitlistId,
      set: {
        title: input.title,
        description: input.description,
        usersNeeded: input.usersNeeded,
        imageUrls: input.imageUrls,
        updatedAt: new Date(),
      },
    })
    .returning();

  // The WaitBase audience goal and the waitlist signup cap are one number.
  try {
    const [updatedWaitlist] = await db
      .update(waitlists)
      .set({
        maxSignups: input.usersNeeded > 0 ? input.usersNeeded : null,
        updatedAt: new Date(),
      })
      .where(eq(waitlists.id, waitlist.id))
      .returning();
    if (updatedWaitlist) await autoPauseWaitlistIfFull(updatedWaitlist);
  } catch (error) {
    console.error("[featured] waitlist cap sync failed:", error);
  }

  res.json({ launch });
}

export function registerFeaturedRoutes(app: Express): void {
  /** Public launch feed for Stack. */
  app.get("/api/featured", publicRateLimiter, async (_req, res) => {
    try {
      await ensureFeaturedSchema();
      const result = await db.execute<LaunchRow>(
        sql`${launchSelect} order by fl.created_at desc limit 100`,
      );
      const launches = result.rows.map(toFeaturedLaunch);

      res.set("Cache-Control", "public, s-maxage=30, stale-while-revalidate=120");
      return res.json({ launches });
    } catch (err) {
      console.error("[featured] public feed failed:", err);
      return res.status(500).json({ message: "Failed to load featured launches" });
    }
  });

  /** Owner view: master switch plus every waitlist and its launch details. */
  app.get("/api/featured/mine", requireAuth, requireRockoAccount, apiRateLimiter, async (req, res) => {
    try {
      await ensureFeaturedSchema();
      const projectId = await resolveProject(req, res, req.query.projectId as string | undefined);
      if (!projectId) return;

      const [settingsRows, launches, waitlistRows, plan] = await Promise.all([
        db
          .select({ enabled: featuredSettings.enabled })
          .from(featuredSettings)
          .where(eq(featuredSettings.projectId, projectId))
          .limit(1),
        db
          .select()
          .from(featuredLaunches)
          .where(eq(featuredLaunches.projectId, projectId)),
        db
          .select({
            id: waitlists.id,
            name: waitlists.name,
            slug: waitlists.slug,
            status: waitlists.status,
            maxSignups: waitlists.maxSignups,
            subscriberCount: sql<number>`(
              select count(*)::int
              from members ws
              where ws.waitlist_id = ${waitlists.id}
                and ws.status = 'confirmed'
            )`,
          })
          .from(waitlists)
          .where(eq(waitlists.projectId, projectId))
          .orderBy(waitlists.createdAt),
        planForProject(projectId),
      ]);
      const [settings] = settingsRows;
      const launchByWaitlist = new Map(launches.map((launch) => [launch.waitlistId, launch]));
      const body: FeaturedSettingsDto = {
        enabled: settings?.enabled ?? false,
        limit: featuredShareLimit(plan),
        waitlists: waitlistRows.map((waitlist) => {
          const launch = launchByWaitlist.get(waitlist.id);
          return {
            id: waitlist.id,
            name: waitlist.name,
            slug: waitlist.slug,
            status: waitlist.status,
            subscriberCount: Number(waitlist.subscriberCount ?? 0),
            maxSignups: waitlist.maxSignups ?? null,
            launch: launch
              ? {
                  id: launch.id,
                  title: launch.title,
                  description: launch.description,
                  usersNeeded: launch.usersNeeded,
                  imageUrls: launch.imageUrls ?? [],
                  createdAt: launch.createdAt.toISOString(),
                }
              : null,
          };
        }),
      };
      return res.json(body);
    } catch (err) {
      console.error("[featured] settings load failed:", err);
      return res.status(500).json({ message: "Failed to load featured settings" });
    }
  });

  /** All workspaces and waitlists the signed-in owner can publish to the board. */
  app.get("/api/featured/choices", requireAuth, requireRockoAccount, apiRateLimiter, async (req, res) => {
    try {
      await ensureFeaturedSchema();
      const user = currentUser(req);
      const projects = await storage.listProjects(user.id);
      const writable = projects.filter((project) => project.role && project.role !== "viewer");
      const projectIds = writable.map((project) => project.id);

      const [waitlistRows, launchRows, subscriptionRows] = await Promise.all([
        projectIds.length
          ? db
              .select({
                id: waitlists.id,
                projectId: waitlists.projectId,
                name: waitlists.name,
                slug: waitlists.slug,
                status: waitlists.status,
                maxSignups: waitlists.maxSignups,
                createdAt: waitlists.createdAt,
                subscriberCount: sql<number>`(
                  select count(*)::int
                  from members ws
                  where ws.waitlist_id = ${waitlists.id}
                    and ws.status = 'confirmed'
                )`,
              })
              .from(waitlists)
              .where(inArray(waitlists.projectId, projectIds))
              .orderBy(waitlists.createdAt)
          : Promise.resolve([]),
        projectIds.length
          ? db
              .select()
              .from(featuredLaunches)
              .where(inArray(featuredLaunches.projectId, projectIds))
          : Promise.resolve([]),
        projectIds.length
          ? db
              .select({ projectId: subscriptions.projectId, plan: subscriptions.plan })
              .from(subscriptions)
              .where(inArray(subscriptions.projectId, projectIds))
          : Promise.resolve([]),
      ]);

      const launchByWaitlist = new Map(launchRows.map((launch) => [launch.waitlistId, launch]));
      const planByProject = new Map(
        subscriptionRows.map((row) => [row.projectId, (row.plan as PlanTier) ?? "free"]),
      );

      const workspaces: FeaturedLaunchWorkspace[] = writable.map((project) => {
        const projectWaitlists = waitlistRows.filter((row) => row.projectId === project.id);
        const projectLaunches = launchRows.filter((row) => row.projectId === project.id);
        return {
          id: project.id,
          name: project.name,
          slug: project.slug ?? "",
          logoUrl: project.logoUrl ?? null,
          role: project.role,
          plan: planByProject.get(project.id) ?? "free",
          limit: featuredShareLimit(planByProject.get(project.id)),
          launchCount: projectLaunches.length,
          waitlists: projectWaitlists.map((waitlist) => {
            const launch = launchByWaitlist.get(waitlist.id);
            return {
              id: waitlist.id,
              name: waitlist.name,
              slug: waitlist.slug,
              status: waitlist.status,
              subscriberCount: Number(waitlist.subscriberCount ?? 0),
              maxSignups: waitlist.maxSignups ?? null,
              launch: launch
                ? {
                    id: launch.id,
                    title: launch.title,
                    description: launch.description,
                    usersNeeded: launch.usersNeeded,
                    imageUrls: launch.imageUrls ?? [],
                    createdAt: launch.createdAt.toISOString(),
                  }
                : null,
            };
          }),
        };
      });

      return res.json({ workspaces });
    } catch (err) {
      console.error("[featured] choices load failed:", err);
      return res.status(500).json({ message: "Failed to load your workspaces" });
    }
  });

  /** Master switch for the workspace's presence on the promoted page. */
  app.put("/api/featured/mine", requireAuth, requireRockoAccount, apiRateLimiter, async (req, res) => {
    try {
      await ensureFeaturedSchema();
      const parsed = z.object({ enabled: z.boolean() }).safeParse(req.body);
      if (!parsed.success) return res.status(400).json({ message: "Invalid request" });
      const projectId = await resolveProjectWriter(
        req,
        res,
        req.body?.projectId as string | undefined,
      );
      if (!projectId) return;

      const [settings] = await db
        .insert(featuredSettings)
        .values({ projectId, enabled: parsed.data.enabled })
        .onConflictDoUpdate({
          target: featuredSettings.projectId,
          set: { enabled: parsed.data.enabled, updatedAt: new Date() },
        })
        .returning();
      return res.json({ enabled: settings.enabled });
    } catch (err) {
      console.error("[featured] settings save failed:", err);
      return res.status(500).json({ message: "Failed to save featured settings" });
    }
  });

  /** Publish a new launch for one of the owner's published waitlists. */
  app.post("/api/featured/launches", requireAuth, requireRockoAccount, apiRateLimiter, async (req, res) => {
    try {
      await ensureFeaturedSchema();
      const parsed = createLaunchSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ message: parsed.error.errors[0]?.message ?? "Invalid launch" });
      }
      const projectId = await resolveProjectWriter(
        req,
        res,
        req.body?.projectId as string | undefined,
      );
      if (!projectId) return;
      return saveLaunch(req, res, projectId, parsed.data.waitlistId, parsed.data);
    } catch (err) {
      console.error("[featured] launch create failed:", err);
      return res.status(500).json({ message: "Failed to create launch" });
    }
  });

  /** Create or edit one launch card for a waitlist owned by the workspace. */
  app.put("/api/featured/mine/:waitlistId", requireAuth, requireRockoAccount, apiRateLimiter, async (req, res) => {
    try {
      await ensureFeaturedSchema();
      const parsed = launchInputSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ message: parsed.error.errors[0]?.message ?? "Invalid launch" });
      }
      const projectId = await resolveProjectWriter(
        req,
        res,
        req.body?.projectId as string | undefined,
      );
      if (!projectId) return;
      return saveLaunch(req, res, projectId, String(req.params.waitlistId ?? ""), parsed.data);
    } catch (err) {
      console.error("[featured] launch save failed:", err);
      return res.status(500).json({ message: "Failed to save launch" });
    }
  });

  /** Remove a waitlist from the featured page. */
  app.delete("/api/featured/mine/:waitlistId", requireAuth, requireRockoAccount, apiRateLimiter, async (req, res) => {
    try {
      await ensureFeaturedSchema();
      const projectId = await resolveProjectWriter(
        req,
        res,
        req.query.projectId as string | undefined,
      );
      if (!projectId) return;
      await db
        .delete(featuredLaunches)
        .where(
          and(
            eq(featuredLaunches.projectId, projectId),
            eq(featuredLaunches.waitlistId, String(req.params.waitlistId ?? "")),
          ),
        );
      return res.json({ ok: true });
    } catch (err) {
      console.error("[featured] launch delete failed:", err);
      return res.status(500).json({ message: "Failed to remove launch" });
    }
  });

  /** Upload product shots for the launch composer. */
  app.post(
    "/api/featured/images",
    requireAuth,
    requireRockoAccount,
    apiRateLimiter,
    upload.array("images", FEATURED_IMAGES_MAX),
    async (req, res) => {
      try {
        const files = (req.files as Express.Multer.File[] | undefined) ?? [];
        if (files.length === 0) {
          return res.status(400).json({ message: "Choose at least one image" });
        }
        if (!isObjectStorageConfigured()) {
          return res
            .status(503)
            .json({ message: "Image uploads are not configured on this server" });
        }
        const urls: string[] = [];
        for (const file of files) {
          const image = validateImageUpload(file);
          if (!image) {
            return res.status(400).json({ message: "Launch images must be PNG, JPEG, WEBP, GIF or AVIF files" });
          }
          const { url } = await uploadBlob({
            pathname: `devbase/launch-images/${currentUser(req).id}/${Date.now()}-${randomUUID().slice(0, 8)}${image.ext}`,
            body: file.buffer,
            contentType: image.contentType,
          });
          urls.push(url);
        }
        return res.status(201).json({ urls });
      } catch (err) {
        if (err instanceof multer.MulterError) {
          return res.status(400).json({ message: multerErrorMessage(err) });
        }
        console.error("[featured] image upload failed:", err);
        return res.status(500).json({ message: "Failed to upload launch images" });
      }
    },
  );

  /** Launch ids this user has upvoted, so the page opens with the right state. */
  app.get("/api/featured/my-votes", requireAuth, apiRateLimiter, async (req, res) => {
    try {
      await ensureFeaturedSchema();
      const rows = await db
        .select({ launchId: featuredLaunchVotes.launchId })
        .from(featuredLaunchVotes)
        .where(eq(featuredLaunchVotes.userId, currentUser(req).id))
        .limit(500);
      return res.json({ launchIds: rows.map((row) => row.launchId) });
    } catch (err) {
      console.error("[featured] my votes failed:", err);
      return res.status(500).json({ message: "Failed to load your votes" });
    }
  });

  /** One public launch with its real engagement counts. */
  app.get("/api/featured/:id", publicRateLimiter, async (req, res) => {
    try {
      await ensureFeaturedSchema();
      const row = await findPublicLaunch(String(req.params.id ?? ""));
      if (!row) return res.status(404).json({ message: "Launch not found" });
      res.set("Cache-Control", "public, s-maxage=30, stale-while-revalidate=120");
      return res.json({ launch: toFeaturedLaunch(row) });
    } catch (err) {
      console.error("[featured] launch load failed:", err);
      return res.status(500).json({ message: "Failed to load launch" });
    }
  });

  /** Comments on a public launch, oldest first. */
  app.get("/api/featured/:id/comments", publicRateLimiter, async (req, res) => {
    try {
      await ensureFeaturedSchema();
      const row = await findPublicLaunch(String(req.params.id ?? ""));
      if (!row) return res.status(404).json({ message: "Launch not found" });
      const comments = await db
        .select()
        .from(featuredLaunchComments)
        .where(eq(featuredLaunchComments.launchId, row.id))
        .orderBy(featuredLaunchComments.createdAt);
      const viewerId = req.user?.id;
      res.set("Cache-Control", "no-store");
      return res.json({ comments: comments.map((comment) => serializeComment(comment, viewerId)) });
    } catch (err) {
      console.error("[featured] comments load failed:", err);
      return res.status(500).json({ message: "Failed to load comments" });
    }
  });

  /** Add a comment to a public launch. */
  app.post("/api/featured/:id/comments", requireAuth, apiRateLimiter, async (req, res) => {
    try {
      await ensureFeaturedSchema();
      const parsed = z
        .object({ body: z.string().trim().min(1, "Write a comment").max(1_000) })
        .safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ message: parsed.error.errors[0]?.message ?? "Invalid comment" });
      }
      const row = await findPublicLaunch(String(req.params.id ?? ""));
      if (!row) return res.status(404).json({ message: "Launch not found" });

      const user = currentUser(req);
      const [comment] = await db
        .insert(featuredLaunchComments)
        .values({
          launchId: row.id,
          userId: user.id,
          authorName: user.displayName?.trim() || user.username || "Rocko user",
          authorAvatarUrl: user.avatarUrl ?? null,
          body: parsed.data.body,
        })
        .returning();
      return res.status(201).json({ comment: serializeComment(comment, user.id) });
    } catch (err) {
      console.error("[featured] comment create failed:", err);
      return res.status(500).json({ message: "Failed to save comment" });
    }
  });

  /** Persist a signed-in user's upvote on a launch. */
  app.post("/api/featured/:id/vote", requireAuth, apiRateLimiter, async (req, res) => {
    try {
      await ensureFeaturedSchema();
      const launchId = await findPublicLaunchId(String(req.params.id ?? ""));
      if (!launchId) return res.status(404).json({ message: "Launch not found" });
      await db.execute(sql`
        insert into featured_launch_votes (launch_id, user_id)
        values (${launchId}, ${currentUser(req).id})
        on conflict do nothing
      `);
      const result = await db.execute<{ votes: number }>(sql`
        select count(*)::int as votes
        from featured_launch_votes
        where launch_id = ${launchId}
      `);
      res.set("Cache-Control", "no-store");
      return res.json({ votes: Number(result.rows[0]?.votes ?? 0), voted: true });
    } catch (err) {
      console.error("[featured] vote failed:", err);
      return res.status(500).json({ message: "Failed to save your vote" });
    }
  });

  app.delete("/api/featured/:id/vote", requireAuth, apiRateLimiter, async (req, res) => {
    try {
      await ensureFeaturedSchema();
      const launchId = await findPublicLaunchId(String(req.params.id ?? ""));
      if (!launchId) return res.status(404).json({ message: "Launch not found" });
      await db.execute(sql`
        delete from featured_launch_votes
        where launch_id = ${launchId}
          and user_id = ${currentUser(req).id}
      `);
      const result = await db.execute<{ votes: number }>(sql`
        select count(*)::int as votes
        from featured_launch_votes
        where launch_id = ${launchId}
      `);
      res.set("Cache-Control", "no-store");
      return res.json({ votes: Number(result.rows[0]?.votes ?? 0), voted: false });
    } catch (err) {
      console.error("[featured] unvote failed:", err);
      return res.status(500).json({ message: "Failed to remove your vote" });
    }
  });

}
