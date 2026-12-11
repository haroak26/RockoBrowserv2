import type { Express, Request, Response } from "express";
import fs from "fs";
import path from "path";
import { randomBytes } from "crypto";
import { z } from "zod";
import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import { db } from "../db";
import { storage } from "../storage";
import {
  communities,
  customDomains,
  feedbackItems,
  feedbackTopics,
  releases,
  subscriberAccounts,
  PLAN_LIMITS,
  projects,
  updateWidgetSchema,
  updateWidgetSubmissionSchema,
  WIDGET_MAX_TITLE,
  waitlists,
  waitlistSubscribers,
  workspaceMembers,
  widgetSubmissionSchema,
  widgetSubmissions,
  widgets,
  type Community,
  type PlanTier,
  type SubscriberAccount,
  type User,
  type Widget,
  type WidgetSubmission,
} from "@shared/schema";
import { workspaceSiteCommunityUrl } from "@shared/public-urls";
import { communityBoardAudience, communityRoleCanWrite } from "@shared/community";
import {
  WIDGET_DEFAULT_ACCENT,
  absoluteWidgetAssetUrl,
  emptyWidgetContent,
  normalizeWidgetConfig,
  widgetEmbedSnippet,
  type WidgetCommunityInfo,
  type WidgetConfig,
  type WidgetContent,
  type WidgetJoinWaitlist,
} from "@shared/widget";
import { comparePasswords } from "../password";
import { findMemberAccount } from "../lib/member/accounts";
import {
  readWidgetBearer,
  resolveWidgetAuthToken,
  signWidgetAuthToken,
} from "../lib/widget-auth";
import {
  normalizeWaitlistConfig,
  normalizeWaitlistTemplate,
  waitlistSignupState,
} from "@shared/waitlist";
import { normalizeCommunityConfig } from "@shared/community";
import { apiRateLimiter, getPublicUrl, publicRateLimiter, requireAuth } from "./helpers";
import { ensureWidgetSchema } from "../lib/widgets/schema";
import { ensureCommunitySchema } from "../lib/community/schema";
import { ensureProjectCommunity } from "../lib/community/defaults";
import { notifyProjectStakeholders } from "../lib/notifications";
import {
  ANONYMOUS_AUTHOR_NAME,
  communityMemberIdentity,
  type CommunityMemberIdentity,
} from "../lib/community/identity";
import {
  autoTagForKinds,
  inferFeedbackKinds,
} from "../lib/community/auto-feedback";
import { invalidatePublicCommunityForProject } from "./communities";
import { syncMemberAccount } from "../lib/workspace-members";

/**
 * Widget API.
 *
 * Owner surface (`/api/widgets/mine`) manages the workspace's single widget:
 * settings, the embed snippet and the connection status.
 *
 * Public surface (`/api/public/widgets/:key/*`) is called by the embed script
 * running on the customer's own site, so it is CSRF-exempt (the `/api/public/`
 * prefix) and answers with permissive CORS headers. The first `open` beacon
 * flips the widget from `pending` to `connected` — that is the moment the
 * install is proven to work end to end.
 */

const EMBED_KEY_RE = /^wk_[a-f0-9]{24}$/;
const SUBMISSION_ID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Newest-first inbox cap; the dashboard triages from the top of the list. */
const WIDGET_SUBMISSIONS_LIMIT = 200;

function currentUser(req: Request): User {
  return req.user as User;
}

async function resolveProject(
  req: Request,
  res: Response,
  projectId?: string | null,
  write = false,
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
  if (write && !communityRoleCanWrite(access.role)) {
    res.status(403).json({ message: "You have view-only access to this workspace" });
    return null;
  }
  return resolved;
}

function generateEmbedKey(): string {
  return `wk_${randomBytes(12).toString("hex")}`;
}

async function findWidgetByProject(projectId: string): Promise<Widget | null> {
  const [row] = await db
    .select()
    .from(widgets)
    .where(eq(widgets.projectId, projectId))
    .limit(1);
  return row ?? null;
}

/** One widget per workspace; created on first visit to the widget page. */
async function getOrCreateWidget(projectId: string): Promise<Widget> {
  const existing = await findWidgetByProject(projectId);
  if (existing) return existing;

  const [created] = await db
    .insert(widgets)
    .values({ projectId, embedKey: generateEmbedKey() })
    .onConflictDoNothing({ target: widgets.projectId })
    .returning();
  if (created) return created;

  // Lost a creation race — the winner's row is there now.
  const row = await findWidgetByProject(projectId);
  return row as Widget;
}

async function findWidgetByKey(key: string): Promise<Widget | null> {
  if (!EMBED_KEY_RE.test(key)) return null;
  const [row] = await db
    .select()
    .from(widgets)
    .where(eq(widgets.embedKey, key))
    .limit(1);
  return row ?? null;
}

/**
 * The widget config the embed renders. Rocko branding is a workspace-level
 * setting, so it is stamped onto the stored config here (with the paid-plan
 * gate) instead of being saved per widget — downgrading a workspace restores the
 * lockup without touching the owner's settings.
 */
async function widgetConfigForProject(
  row: Widget,
  options?: { resolveAccentColor?: boolean },
): Promise<WidgetConfig> {
  const config = normalizeWidgetConfig(row.config);
  const [project] = await db
    .select({ hideBranding: projects.hideBranding, brandColor: projects.brandColor })
    .from(projects)
    .where(eq(projects.id, row.projectId))
    .limit(1);
  const hideBranding = Boolean(project?.hideBranding) && (await planAllowsHideBrandingForProject(row.projectId));
  const resolved: WidgetConfig = { ...config, hideBranding };
  if (options?.resolveAccentColor) {
    resolved.accentColor = config.accentColor ?? project?.brandColor ?? WIDGET_DEFAULT_ACCENT;
  }
  return resolved;
}

async function serializeWidget(row: Widget, scriptUrl: string) {
  const config = await widgetConfigForProject(row);
  const publicUrl = scriptUrl.replace(/\/widget\.js$/, "");
  const communityContext = await loadWidgetCommunityContext(row.projectId);
  const [content, availableWaitlists, planAllowsHideBranding, community] = await Promise.all([
    loadWidgetContent(row.projectId, communityContext),
    loadWidgetWaitlists(row.projectId),
    planAllowsHideBrandingForProject(row.projectId),
    loadWidgetCommunityInfo(row.projectId, publicUrl, communityContext),
  ]);
  return {
    id: row.id,
    embedKey: row.embedKey,
    status: row.status,
    config,
    content,
    community,
    availableWaitlists,
    openCount: row.openCount,
    submissionCount: row.submissionCount,
    firstOpenedAt: row.firstOpenedAt,
    lastOpenedAt: row.lastOpenedAt,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    scriptUrl,
    embedSnippet: widgetEmbedSnippet(scriptUrl, row.embedKey),
    planAllowsHideBranding,
  };
}

/** Paid plans can remove the Rocko lockup from the embed. */
async function planAllowsHideBrandingForProject(projectId: string): Promise<boolean> {
  const subscription = await storage.getSubscription(projectId);
  const plan = (subscription?.plan as PlanTier | undefined) ?? "free";
  return Boolean(PLAN_LIMITS[plan]?.hideBranding);
}

async function planForProject(projectId: string): Promise<PlanTier> {
  const subscription = await storage.getSubscription(projectId);
  return (subscription?.plan as PlanTier | undefined) ?? "free";
}

function subscriberCap(plan: PlanTier): number | null {
  const limit = PLAN_LIMITS[plan]?.subscribers ?? PLAN_LIMITS.free.subscribers;
  return limit === "unlimited" ? null : limit;
}

type WidgetWaitlistCount = { total: number; confirmed: number };

/**
 * Waitlists the widget can offer in its Join tab. `ids` narrows the result to
 * the owner's selection; the owner dashboard calls it without ids to list
 * every option. Draft lists are returned so the owner can see them, but the
 * public endpoint filters them out.
 */
async function loadWidgetWaitlists(
  projectId: string,
  ids?: string[],
): Promise<WidgetJoinWaitlist[]> {
  await ensureCommunitySchema();
  const rows = await db
    .select()
    .from(waitlists)
    .where(eq(waitlists.projectId, projectId))
    .orderBy(asc(waitlists.name));
  const selected = ids === undefined ? rows : rows.filter((row) => ids.includes(row.id));
  if (selected.length === 0) return [];

  const [projectRow] = await db
    .select({ slug: projects.slug })
    .from(projects)
    .where(eq(projects.id, projectId))
    .limit(1);
  const workspaceSlug = projectRow?.slug ?? "";

  const plan = await planForProject(projectId);
  const cap = subscriberCap(plan);
  const countRows = await db
    .select({
      waitlistId: waitlistSubscribers.waitlistId,
      total: sql<number>`count(*) filter (where ${waitlistSubscribers.status} <> 'unsubscribed')::int`,
      confirmed: sql<number>`count(*) filter (where ${waitlistSubscribers.status} = 'confirmed')::int`,
    })
    .from(waitlistSubscribers)
    .where(inArray(waitlistSubscribers.waitlistId, selected.map((row) => row.id)))
    .groupBy(waitlistSubscribers.waitlistId);
  const counts = new Map<string, WidgetWaitlistCount>(
    countRows.map((row) => [
      row.waitlistId,
      { total: Number(row.total) || 0, confirmed: Number(row.confirmed) || 0 },
    ]),
  );

  return selected.map((row) => {
    const config = normalizeWaitlistConfig(
      row.config,
      normalizeWaitlistTemplate(row.template),
      row.name,
    );
    const count = counts.get(row.id) ?? { total: 0, confirmed: 0 };
    const status = (["draft", "published", "paused"] as const).includes(
      row.status as WidgetJoinWaitlist["status"],
    )
      ? (row.status as WidgetJoinWaitlist["status"])
      : "draft";
    return {
      id: row.id,
      name: row.name,
      slug: row.slug,
      workspaceSlug,
      status,
      fields: config.form.fields.map((field) => ({
        key: field.key,
        label: field.label,
        type: field.type,
        required: field.required,
        placeholder: field.placeholder,
        options: field.options,
      })),
      subscriberCount: count.confirmed,
      acceptingSignups:
        waitlistSignupState(
          status,
          count.total,
          cap === null ? row.maxSignups ?? null : row.maxSignups ? Math.min(cap, row.maxSignups) : cap,
        ) === "open",
    };
  });
}

type WidgetCommunityContext = {
  row: Community;
  config: ReturnType<typeof normalizeCommunityConfig>;
  stage: string;
};

async function projectStage(projectId: string): Promise<string> {
  const [row] = await db
    .select({ stage: projects.stage })
    .from(projects)
    .where(eq(projects.id, projectId))
    .limit(1);
  return row?.stage === "live" ? "live" : "collect";
}

/** The published community that backs the widget's content and sign-in. */
async function loadWidgetCommunityContext(projectId: string): Promise<WidgetCommunityContext | null> {
  const row = await ensureProjectCommunity(projectId);
  if (!row) return null;
  return {
    row,
    config: normalizeCommunityConfig(row.config, row.name),
    stage: await projectStage(projectId),
  };
}

/** Reads the community without creating one — session lookups stay side-effect free. */
async function findWidgetCommunityContext(projectId: string): Promise<WidgetCommunityContext | null> {
  await ensureCommunitySchema();
  const [row] = await db
    .select()
    .from(communities)
    .where(eq(communities.projectId, projectId))
    .limit(1);
  if (!row) return null;
  return {
    row,
    config: normalizeCommunityConfig(row.config, row.name),
    stage: await projectStage(projectId),
  };
}

/**
 * Real community content for the widget's Community, Changelog and Roadmap
 * tabs. Only published, public communities are exposed to the embed — the
 * same visibility rules the public community page uses.
 */
async function loadWidgetContent(
  projectId: string,
  context?: WidgetCommunityContext | null,
): Promise<WidgetContent> {
  const resolved = context === undefined ? await loadWidgetCommunityContext(projectId) : context;
  // The embed is a public surface. A private board stays out of the widget.
  if (resolved && resolved.config.visibility === "private") return emptyWidgetContent();

  const now = new Date();
  const due = sql`(${feedbackItems.scheduledAt} is null or ${feedbackItems.scheduledAt} <= ${now})`;
  const [releaseRows, itemRows] = await Promise.all([
    db
      .select()
      .from(releases)
      .where(
        and(
          eq(releases.workspaceId, projectId),
          eq(releases.published, true),
          sql`(${releases.scheduledAt} is null or ${releases.scheduledAt} <= ${now})`,
        ),
      )
      .orderBy(desc(releases.date), desc(releases.createdAt))
      .limit(50),
    db
      .select({ item: feedbackItems, topic: feedbackTopics })
      .from(feedbackItems)
      .leftJoin(feedbackTopics, eq(feedbackTopics.id, feedbackItems.topicId))
      .where(
        and(
          eq(feedbackItems.workspaceId, projectId),
          eq(feedbackItems.visibility, "public"),
          sql`${feedbackItems.hiddenAt} is null`,
          due,
        ),
      )
      .orderBy(desc(feedbackItems.pinned), desc(feedbackItems.votesCount), desc(feedbackItems.createdAt))
      .limit(100),
  ]);

  return {
    posts: itemRows.map(({ item, topic }) => ({
      id: item.id,
      title: item.title,
      body: item.body,
      author: item.anonymous ? ANONYMOUS_AUTHOR_NAME : item.authorName || "Member",
      tag: topic?.name || item.kind,
      votes: item.votesCount,
      createdAt: item.createdAt.toISOString(),
    })),
    changelog: releaseRows.map((entry) => ({
      id: entry.id,
      date: entry.date,
      tag: entry.tags[0] ?? "New",
      title: entry.title,
      body: entry.body,
    })),
    roadmap: itemRows
      .filter(({ item }) => ["planned", "in_progress", "shipped"].includes(item.status))
      .map(({ item, topic }) => ({
        id: item.id,
        title: item.title,
        body: item.body,
        tag: topic?.name || item.kind,
        stage: item.status === "shipped" ? "complete" : (item.status as "planned" | "in_progress"),
      })),
  };
}

function serializeSubmission(row: WidgetSubmission) {
  return {
    id: row.id,
    stack: row.stack,
    message: row.message,
    status: row.status === "triaged" ? "triaged" : "new",
    createdAt: row.createdAt,
  };
}

/**
 * Where the widget's "View in community" deep-links. The published community
 * page when one exists (custom domain preferred), the app root otherwise.
 */
async function resolveWidgetCommunityUrl(
  projectId: string,
  publicUrl: string,
  community?: { id: string; slug: string } | null,
): Promise<string> {
  const resolved =
    community ??
    (
      await db
        .select({ id: communities.id, slug: communities.slug })
        .from(communities)
        .where(eq(communities.projectId, projectId))
        .limit(1)
    )[0];
  if (!resolved) return publicUrl;

  const [domain] = await db
    .select({ hostname: customDomains.hostname })
    .from(customDomains)
    .where(and(eq(customDomains.communityId, resolved.id), eq(customDomains.status, "active")))
    .limit(1);
  if (domain?.hostname) return `https://${domain.hostname}`;
  const [projectRow] = await db
    .select({ slug: projects.slug })
    .from(projects)
    .where(eq(projects.id, projectId))
    .limit(1);
  return projectRow?.slug
    ? workspaceSiteCommunityUrl(projectRow.slug, resolved.slug)
    : publicUrl;
}

/** Public community descriptor the embed uses for its sign-in flow. */
async function loadWidgetCommunityInfo(
  projectId: string,
  publicUrl: string,
  context?: WidgetCommunityContext | null,
): Promise<WidgetCommunityInfo | null> {
  const resolved = context === undefined ? await loadWidgetCommunityContext(projectId) : context;
  if (!resolved) return null;
  const { row, config, stage } = resolved;
  // The widget is a public surface, so it only advertises a board everyone can
  // read. Waitlist-scoped and private boards are reached from their own page.
  if (communityBoardAudience(config, row.launchedAt, stage) !== "public") return null;
  const [url, projectRows] = await Promise.all([
    resolveWidgetCommunityUrl(projectId, publicUrl, row),
    db
      .select({ name: projects.name, logoUrl: projects.logoUrl })
      .from(projects)
      .where(eq(projects.id, projectId))
      .limit(1),
  ]);
  return {
    slug: row.slug,
    name: config.name,
    projectName: projectRows[0]?.name ?? config.name,
    logoUrl: absoluteWidgetAssetUrl(projectRows[0]?.logoUrl ?? config.logoUrl, publicUrl),
    url,
    // Both the app path (/c/:slug) and a custom domain serve /auth.
    signInUrl: `${url.replace(/\/+$/, "")}/auth`,
    guestPosting: config.guestPosting,
    membersCanPost: config.membersCanPost,
    anonymousPosting: config.anonymousPosting,
  };
}

function widgetIdentityFromAccount(account: SubscriberAccount): CommunityMemberIdentity {
  return {
    kind: "subscriber",
    id: account.id,
    email: account.email.trim().toLowerCase(),
    name: account.name?.trim() || account.email.split("@")[0],
    avatarUrl: account.avatarUrl ?? null,
  };
}

/** The member account behind a request: widget bearer token, then the same-origin session. */
async function resolveWidgetAccount(
  req: Request,
  communityId: string | null | undefined,
): Promise<SubscriberAccount | null> {
  if (!communityId) return null;
  const token =
    readWidgetBearer(req.headers.authorization) ??
    (typeof (req.body as { authToken?: unknown })?.authToken === "string"
      ? ((req.body as { authToken: string }).authToken)
      : null);
  const fromToken = await resolveWidgetAuthToken(token, communityId);
  if (fromToken) return fromToken;
  if (req.subscriber && req.subscriber.communityId === communityId) return req.subscriber;
  return null;
}

/**
 * Who sent a widget note. The signed widget token wins, then the board member
 * session, and finally a same-origin Rocko user session — so an owner who is
 * already signed in to the app never sees a second prompt.
 */
async function resolveWidgetIdentity(
  req: Request,
  communityId: string | null | undefined,
): Promise<CommunityMemberIdentity | null> {
  const account = await resolveWidgetAccount(req, communityId);
  if (account) return widgetIdentityFromAccount(account);
  return communityId ? communityMemberIdentity(req, communityId) : null;
}

/**
 * Widget stacks are the embed's fixed vocabulary; community tags are the
 * owner's. Match the chip to a real tag first, then fall back to the same
 * deterministic Bug/Feature inference the feed uses.
 */
function widgetPostTag(
  config: { tags: string[]; disabledTags: string[] },
  stack: string,
  title: string,
  body: string,
): string {
  const enabled = config.tags.filter((tag) => !config.disabledTags.includes(tag));
  const exact = stack
    ? enabled.find((tag) => tag.toLowerCase() === stack.trim().toLowerCase())
    : undefined;
  const kinds = inferFeedbackKinds({ tag: stack, title, body });
  return (
    exact ??
    autoTagForKinds(enabled, kinds) ??
    enabled.find((tag) => tag.toLowerCase() === "feedback") ??
    enabled[0] ??
    "Feedback"
  );
}

function widgetMemberDto(account: { email: string; name: string | null; avatarUrl: string | null }) {
  return {
    name: account.name?.trim() || account.email.split("@")[0],
    email: account.email,
    avatarUrl: account.avatarUrl ?? null,
  };
}

/**
 * The embed runs on the customer's origin, so the public widget endpoints must
 * answer cross-origin. No credentials are involved (the embed key is the only
 * identity), so a wildcard origin is safe here.
 */
function widgetCors(req: Request, res: Response, next: () => void) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization");
  res.setHeader("Access-Control-Max-Age", "86400");
  if (req.method === "OPTIONS") {
    res.sendStatus(204);
    return;
  }
  next();
}

export function registerWidgetRoutes(app: Express) {
  /* ── Owner: the workspace's widget ─────────────────────────────────────── */

  app.get("/api/widgets/mine", requireAuth, apiRateLimiter, async (req, res) => {
    await ensureWidgetSchema();
    const projectId = await resolveProject(req, res, req.query.projectId as string | undefined);
    if (!projectId) return;

    const widget = await getOrCreateWidget(projectId);
    const scriptUrl = `${getPublicUrl(req)}/widget.js`;
    res.json({ widget: await serializeWidget(widget, scriptUrl) });
  });

  app.put("/api/widgets/mine", requireAuth, apiRateLimiter, async (req, res) => {
    const parsed = updateWidgetSchema.safeParse(req.body);
    if (!parsed.success) {
      const message = parsed.error.issues[0]?.message || "Invalid widget settings";
      return res.status(400).json({ message });
    }
    await ensureWidgetSchema();
    const projectId = await resolveProject(req, res, parsed.data.projectId, true);
    if (!projectId) return;

    const existing = await getOrCreateWidget(projectId);
    const config = normalizeWidgetConfig({ ...existing.config, ...parsed.data.config });
    if (config.joinWaitlistIds.length > 0) {
      const owned = await db
        .select({ id: waitlists.id })
        .from(waitlists)
        .where(
          and(
            eq(waitlists.projectId, projectId),
            inArray(waitlists.id, config.joinWaitlistIds),
          ),
        );
      const ownedIds = new Set(owned.map((row) => row.id));
      config.joinWaitlistIds = config.joinWaitlistIds.filter((id) => ownedIds.has(id));
    }
    const [updated] = await db
      .update(widgets)
      .set({ config, updatedAt: new Date() })
      .where(eq(widgets.id, existing.id))
      .returning();

    const scriptUrl = `${getPublicUrl(req)}/widget.js`;
    res.json({ widget: await serializeWidget(updated ?? existing, scriptUrl) });
  });

  /**
   * Turns the widget on: `disabled` → `pending`, which is what unlocks the
   * embed snippet on the dashboard. Idempotent — enabling an already enabled
   * widget just returns it, so a double click or a retry never regresses the
   * state (e.g. a connected widget is not pushed back to pending).
   */
  app.post("/api/widgets/mine/enable", requireAuth, apiRateLimiter, async (req, res) => {
    await ensureWidgetSchema();
    const projectId = await resolveProject(req, res, (req.body as { projectId?: string })?.projectId, true);
    if (!projectId) return;

    const existing = await getOrCreateWidget(projectId);
    const [enabled] = await db
      .update(widgets)
      .set({ status: "pending", updatedAt: new Date() })
      .where(and(eq(widgets.id, existing.id), eq(widgets.status, "disabled")))
      .returning();

    const scriptUrl = `${getPublicUrl(req)}/widget.js`;
    res.json({ widget: await serializeWidget(enabled ?? existing, scriptUrl) });
  });

  /* ── Owner: the submissions inbox ────────────────────────────────────── */

  /**
   * Newest-first submissions for the workspace's widget, plus the counts the
   * inbox filters need. Counts are aggregated over every row so the badges
   * stay truthful even when the list itself is capped.
   */
  app.get("/api/widgets/mine/submissions", requireAuth, apiRateLimiter, async (req, res) => {
    await ensureWidgetSchema();
    const projectId = await resolveProject(req, res, req.query.projectId as string | undefined);
    if (!projectId) return;

    const widget = await getOrCreateWidget(projectId);
    const [rows, [summary]] = await Promise.all([
      db
        .select()
        .from(widgetSubmissions)
        .where(eq(widgetSubmissions.widgetId, widget.id))
        .orderBy(desc(widgetSubmissions.createdAt))
        .limit(WIDGET_SUBMISSIONS_LIMIT),
      db
        .select({
          total: sql<number>`count(*)::int`,
          pending: sql<number>`(count(*) filter (where ${widgetSubmissions.status} = 'new'))::int`,
        })
        .from(widgetSubmissions)
        .where(eq(widgetSubmissions.widgetId, widget.id)),
    ]);

    res.json({
      submissions: rows.map(serializeSubmission),
      counts: { total: summary?.total ?? 0, new: summary?.pending ?? 0 },
    });
  });

  /** Marks a submission triaged (or back to new). Project-scoped. */
  app.patch("/api/widgets/mine/submissions/:id", requireAuth, apiRateLimiter, async (req, res) => {
    const parsed = updateWidgetSubmissionSchema.safeParse(req.body);
    if (!parsed.success) {
      const message = parsed.error.issues[0]?.message || "Invalid submission update";
      return res.status(400).json({ message });
    }
    await ensureWidgetSchema();
    const projectId = await resolveProject(req, res, parsed.data.projectId, true);
    if (!projectId) return;

    const id = String(req.params.id ?? "");
    const widget = SUBMISSION_ID_RE.test(id) ? await findWidgetByProject(projectId) : null;
    if (!widget) return res.status(404).json({ message: "Submission not found" });

    const [updated] = await db
      .update(widgetSubmissions)
      .set({ status: parsed.data.status })
      .where(and(eq(widgetSubmissions.id, id), eq(widgetSubmissions.widgetId, widget.id)))
      .returning();
    if (!updated) return res.status(404).json({ message: "Submission not found" });

    res.json({ submission: serializeSubmission(updated) });
  });

  /**
   * Removes a submission and keeps the widget's lifetime counter in step so
   * the "Feedback received" metric matches the inbox.
   */
  app.delete("/api/widgets/mine/submissions/:id", requireAuth, apiRateLimiter, async (req, res) => {
    await ensureWidgetSchema();
    const projectId = await resolveProject(req, res, req.query.projectId as string | undefined, true);
    if (!projectId) return;

    const id = String(req.params.id ?? "");
    const widget = SUBMISSION_ID_RE.test(id) ? await findWidgetByProject(projectId) : null;
    if (!widget) return res.status(404).json({ message: "Submission not found" });

    const [deleted] = await db
      .delete(widgetSubmissions)
      .where(and(eq(widgetSubmissions.id, id), eq(widgetSubmissions.widgetId, widget.id)))
      .returning();
    if (!deleted) return res.status(404).json({ message: "Submission not found" });

    await db
      .update(widgets)
      .set({ submissionCount: sql`greatest(${widgets.submissionCount} - 1, 0)` })
      .where(eq(widgets.id, widget.id));

    res.json({ ok: true });
  });

  /* ── Public: what the embed script calls ─────────────────────────────── */

  app.use("/api/public/widgets", widgetCors);

  /** Config the embed renders with. Fetched once per page load. */
  app.get("/api/public/widgets/:key/config", publicRateLimiter, async (req, res) => {
    await ensureWidgetSchema();
    const widget = await findWidgetByKey(String(req.params.key ?? ""));
    // Disabled widgets answer like unknown ones — an old snippet must not
    // render anything the owner switched off.
    if (!widget || widget.status === "disabled") {
      return res.status(404).json({ message: "Unknown widget" });
    }

    const publicUrl = getPublicUrl(req);
    const communityContext = await loadWidgetCommunityContext(widget.projectId);
    const config = await widgetConfigForProject(widget, { resolveAccentColor: true });
    const [communityUrl, community, content, joinWaitlists] = await Promise.all([
      resolveWidgetCommunityUrl(widget.projectId, publicUrl, communityContext?.row ?? null),
      loadWidgetCommunityInfo(widget.projectId, publicUrl, communityContext),
      loadWidgetContent(widget.projectId, communityContext),
      config.joinEnabled
        ? loadWidgetWaitlists(
            widget.projectId,
            config.joinWaitlistIds.length > 0 ? config.joinWaitlistIds : undefined,
          )
        : Promise.resolve([]),
    ]);
    // Settings must be live: a saved accent or copy change has to show up on
    // the customer's next page load, never a cached copy of the old config.
    res.setHeader("Cache-Control", "no-store");
    res.json({
      key: widget.embedKey,
      status: widget.status,
      config,
      communityUrl,
      community,
      content,
      joinWaitlists: joinWaitlists.filter((row) => row.status !== "draft"),
    });
  });

  /**
   * The visitor's community identity for this embed. Called on load so a
   * member who is already signed in to the community is recognised without a
   * second prompt. Same-origin sessions work through the cookie; the embed on
   * a customer's site uses the bearer token returned by the login endpoint.
   */
  app.get("/api/public/widgets/:key/session", publicRateLimiter, async (req, res) => {
    await ensureWidgetSchema();
    const widget = await findWidgetByKey(String(req.params.key ?? ""));
    if (!widget || widget.status === "disabled") {
      return res.status(404).json({ message: "Unknown widget" });
    }

    const context = await findWidgetCommunityContext(widget.projectId);
    if (!context) {
      res.setHeader("Cache-Control", "no-store");
      return res.json({ signedIn: false, member: null, community: null, token: null });
    }

    const account = await resolveWidgetAccount(req, context.row.id);
    const identity = account
      ? widgetIdentityFromAccount(account)
      : communityMemberIdentity(req, context.row.id);
    const community = await loadWidgetCommunityInfo(
      widget.projectId,
      getPublicUrl(req),
      context,
    );
    res.setHeader("Cache-Control", "no-store");
    return res.json({
      signedIn: Boolean(identity),
      member: identity
        ? { name: identity.name, email: identity.email, avatarUrl: identity.avatarUrl }
        : null,
      community,
      token: account ? signWidgetAuthToken(account, context.row.id) : null,
    });
  });

  const widgetLoginSchema = z.object({
    email: z.string().trim().email().max(320),
    password: z.string().min(1).max(200),
  });

  /**
   * Email + password sign-in for the embed. Returns a token instead of
   * relying on a cross-site cookie, so widget sessions work on any host page.
   */
  app.post("/api/public/widgets/:key/auth/login", publicRateLimiter, async (req, res) => {
    await ensureWidgetSchema();
    const widget = await findWidgetByKey(String(req.params.key ?? ""));
    if (!widget || widget.status === "disabled") {
      return res.status(404).json({ message: "Unknown widget" });
    }
    const context = await findWidgetCommunityContext(widget.projectId);
    if (!context) {
      return res.status(404).json({ message: "This widget is not linked to a community yet" });
    }
    const parsed = widgetLoginSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ message: "Enter your email and password" });
    }

    const account = await findMemberAccount(context.row.id, parsed.data.email);
    if (!account || account.status !== "active") {
      return res.status(401).json({ message: "Invalid email or password" });
    }
    const ok = await comparePasswords(parsed.data.password, account.password);
    if (!ok) {
      return res.status(401).json({ message: "Invalid email or password" });
    }

    const community = await loadWidgetCommunityInfo(
      widget.projectId,
      getPublicUrl(req),
      context,
    );
    return res.json({
      token: signWidgetAuthToken(account, context.row.id),
      member: widgetMemberDto(account),
      community,
    });
  });

  /**
   * Fired every time a visitor opens the widget. The first beacon marks the
   * install as connected and notifies the workspace's team.
   */
  app.post("/api/public/widgets/:key/open", publicRateLimiter, async (req, res) => {
    await ensureWidgetSchema();
    const widget = await findWidgetByKey(String(req.params.key ?? ""));
    if (!widget || widget.status === "disabled") {
      return res.status(404).json({ message: "Unknown widget" });
    }

    const firstOpen = !widget.firstOpenedAt;
    const now = new Date();
    await db
      .update(widgets)
      .set({
        openCount: sql`${widgets.openCount} + 1`,
        lastOpenedAt: now,
        ...(firstOpen
          ? { firstOpenedAt: now, status: "connected", updatedAt: now }
          : {}),
      })
      .where(eq(widgets.id, widget.id));

    if (firstOpen) {
      await notifyProjectStakeholders(widget.projectId, {
        type: "widget",
        title: "Your widget is connected",
        body: "Someone opened the feedback widget on your site for the first time.",
        href: "/boards/widget",
      });
    }

    res.json({ ok: true, firstOpen, status: firstOpen ? "connected" : widget.status });
  });

  /** Feedback sent from the embed composer — one note in the inbox and the feed. */
  app.post("/api/public/widgets/:key/submissions", publicRateLimiter, async (req, res) => {
    const parsed = widgetSubmissionSchema.safeParse(req.body);
    if (!parsed.success) {
      const message = parsed.error.issues[0]?.message || "Invalid submission";
      return res.status(400).json({ message });
    }
    await ensureWidgetSchema();
    const widget = await findWidgetByKey(String(req.params.key ?? ""));
    if (!widget || widget.status === "disabled") {
      return res.status(404).json({ message: "Unknown widget" });
    }

    const context = await loadWidgetCommunityContext(widget.projectId);
    const identity = await resolveWidgetIdentity(req, context?.row.id);

    // A board that only accepts members still lets owners and signed-in
    // members through. Guests are asked to sign in or join before writing.
    if (context && !context.config.guestPosting && !identity) {
      return res.status(401).json({
        code: "community-auth",
        message: "Sign in or create an account to post.",
      });
    }

    const config = context?.config;
    const anonymous = parsed.data.anonymous && (config?.anonymousPosting ?? false);
    const firstLine =
      parsed.data.message.split("\n").map((line) => line.trim()).find(Boolean) ??
      "Widget feedback";
    const title = (parsed.data.title || firstLine).slice(0, WIDGET_MAX_TITLE);
    const authorName = anonymous
      ? ANONYMOUS_AUTHOR_NAME
      : identity?.name || "Website visitor";

    // Widget notes write the single 2.0 feedback object. The legacy community
    // post/mirror split is retired.
    let authorMemberId: string | null = null;
    if (identity?.kind === "subscriber") {
      const linked = await syncMemberAccount(identity.id);
      authorMemberId = linked?.member.id ?? null;
    }
    const kind = /bug/i.test(parsed.data.stack)
      ? "bug"
      : /question|help/i.test(parsed.data.stack)
        ? "question"
        : "idea";
    const created = await db.transaction(async (tx) => {
      await tx.insert(widgetSubmissions).values({
        widgetId: widget.id,
        stack: parsed.data.stack,
        message: parsed.data.message,
      });
      await tx
        .update(widgets)
        .set({ submissionCount: sql`${widgets.submissionCount} + 1` })
        .where(eq(widgets.id, widget.id));
      const [item] = await tx
        .insert(feedbackItems)
        .values({
          workspaceId: widget.projectId,
          authorMemberId,
          authorUserId: identity?.kind === "user" ? identity.id : null,
          authorName,
          anonymous,
          kind,
          title,
          body: parsed.data.message,
          status: "under_review",
          visibility: context?.config.visibility === "private" ? "internal" : "public",
          source: "widget",
        })
        .returning();
      return item ?? null;
    });

    if (created) {
      void notifyProjectStakeholders(widget.projectId, {
        type: "feedback",
        title: "New widget feedback",
        body: created.title,
        href: "/boards/feedback",
      });
    }

    res.json({ ok: true, postId: created?.id ?? null });
  });

  /**
   * The embed bundle. Cloudflare Pages serves the built file directly in
   * production; this route keeps local development and API-only deployments
   * working from the same URL.
   */
  app.get("/widget.js", (_req, res) => {
    const candidates = [
      path.resolve(process.cwd(), "dist/public/widget.js"),
      path.resolve(process.cwd(), "dist/widget/widget.js"),
    ];
    const file = candidates.find((candidate) => fs.existsSync(candidate));
    res.setHeader("Content-Type", "application/javascript; charset=utf-8");
    if (!file) {
      res.setHeader("Cache-Control", "no-store");
      return res
        .status(404)
        .send("/* Rocko widget bundle not built — run `npm run build:widget` */");
    }
    res.setHeader("Cache-Control", "public, max-age=0, must-revalidate");
    res.sendFile(file);
  });
}
