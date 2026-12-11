import type { Express, Request, Response } from "express";
import { rateLimit } from "express-rate-limit";
import path from "path";
import { randomBytes, randomInt } from "crypto";
import { and, desc, eq, inArray, isNull, lte, ne, or, sql } from "drizzle-orm";
import { z } from "zod";
import { db } from "../db";
import { storage } from "../storage";
import { validateImageUpload } from "../lib/uploads";
import { notifyProjectStakeholders } from "../lib/notifications";
import { generateArcCreateDraft } from "../lib/arc-create";
import {
  syncWaitlistSubscriber,
  syncWaitlistSubscriberById,
} from "../lib/workspace-members";
import {
  PLAN_LIMITS,
  COMMUNITY_MEMBERSHIP_STATUSES,
  communities,
  communityPostComments,
  communityPosts,
  customDomains,
  featuredLaunches,
  projectMembers,
  projects,
  subscriberAccounts,
  subscriptions,
  users,
  waitlists,
  waitlistSubscribers,
  WAITLIST_STATUSES,
  type Community,
  type PlanTier,
  type User,
  type Waitlist,
  type WaitlistSubscriber,
} from "@shared/schema";
import {
  WAITLIST_CONFIRMATION_TTL_HOURS,
  connectorWaitlistFields,
  connectorWaitlistSections,
  createWaitlistSchema,
  defaultWaitlistConfig,
  normalizeWaitlistConfig,
  normalizeWaitlistTemplate,
  slugifyWaitlistName,
  subscribeSchema,
  updateWaitlistSchema,
  waitlistSignupState,
  type WaitlistConfig,
  type WaitlistConfirmResult,
  type WaitlistConfirmRewards,
  type WaitlistSubscribeResult,
  type WaitlistTemplate,
  type WaitlistUnsubscribeResult,
} from "@shared/waitlist";
import {
  COMMUNITY_VISIBILITIES,
  communityAllowsWaitlistJoin,
  communityApprovesOnJoin,
  communityRoleCanWrite,
  effectiveCommunityConfig,
  normalizeCommunityConfig,
  type CommunityVisibility,
} from "@shared/community";
import {
  publicCommunityPath,
  workspaceSiteCommunityAuthUrl,
  workspaceSiteCommunityUrl,
  workspaceSiteWaitlistUrl,
} from "@shared/public-urls";
import { loadWaitlistByPublicPath } from "../lib/public-pages";
import { recalculateWaitlistPositions } from "../lib/waitlist-queue";
import { isRewardsLive, rewardUnlocked } from "@shared/rewards";
import {
  apiRateLimiter,
  publicRateLimiter,
  requireAuth,
  upload,
  extractClientIp,
  checkPlanLimit,
  planIncludesFeature,
  getPublicUrl,
  audit,
} from "./helpers";
import {
  ensureWaitlistSchema,
  ensureWorkspaceScopedWaitlistSlugs,
} from "../lib/waitlist/schema";
import { ensureCommunitySchema } from "../lib/community/schema";
import { ensureFeaturedSchema } from "../lib/featured/schema";
import { ensureAudienceSchema } from "../lib/audience/schema";
import { analyzeSubscriber } from "../lib/audience/email-intelligence";
import { isDisposableAddress } from "../lib/audience/health";
import { ensureProjectCommunity } from "../lib/community/defaults";
import { invalidatePublicCommunityForProject } from "./communities";
import {
  ensureMemberCredentials,
  ensurePasswordlessMemberAccount,
  findMemberAccount,
  markCredentialsSent,
  removeCommunityMember,
} from "../lib/member/accounts";
import { establishSubscriberSession } from "../auth";
import { uploadBlob } from "../blob-storage";
import {
  canDeliverMail,
  sendFirstMemberEmail,
  sendWaitlistAutoPausedEmail,
  sendWaitlistEmail,
} from "../email";
import { claimFirstMemberMilestone } from "../lib/milestones";
import {
  buildWaitlistConfirmationEmail,
  buildWaitlistConfirmedEmail,
  buildWaitlistUnsubscribedEmail,
} from "../lib/waitlist/emails";
import {
  buildCommunityRejectedEmail,
  buildCommunityWelcomeEmail,
} from "../lib/community/emails";
import {
  loadProjectMailContext,
  projectEmailLogo,
  projectMailFrom,
} from "../lib/project-mail";

const MAX_PAGE_SIZE = 100;
const DEFAULT_PAGE_SIZE = 25;
const EXPORT_ROW_LIMIT = 50_000;
const RESEND_COOLDOWN_MS = 60_000;

/** Tiny in-memory cooldown so a submit loop can't spam one inbox. */
const lastSentAt = new Map<string, number>();
/** Confirmation guesses are capped per waitlist+email to stop 6-digit brute force. */
const confirmationAttempts = new Map<string, { count: number; resetAt: number }>();
const MAX_CONFIRMATION_ATTEMPTS = 5;
const CONFIRMATION_ATTEMPT_WINDOW_MS = 15 * 60_000;

function confirmationAttemptKey(waitlistId: string, email: string): string {
  return `${waitlistId}:${email.trim().toLowerCase()}`;
}

function confirmationAttemptsExceeded(key: string): boolean {
  const entry = confirmationAttempts.get(key);
  if (!entry) return false;
  if (entry.resetAt <= nowMs()) {
    confirmationAttempts.delete(key);
    return false;
  }
  return entry.count >= MAX_CONFIRMATION_ATTEMPTS;
}

function registerConfirmationFailure(key: string): void {
  const entry = confirmationAttempts.get(key);
  if (!entry || entry.resetAt <= nowMs()) {
    confirmationAttempts.set(key, { count: 1, resetAt: nowMs() + CONFIRMATION_ATTEMPT_WINDOW_MS });
    return;
  }
  entry.count += 1;
}

function clearConfirmationFailures(key: string): void {
  confirmationAttempts.delete(key);
}

/**
 * Confirmation links are also 6-digit codes, so /confirm needs its own cap:
 * /verify is keyed by email, while a link guess only has the waitlist and IP.
 */
const confirmAttempts = new Map<string, { count: number; resetAt: number }>();
const MAX_CONFIRM_ATTEMPTS = 20;

function confirmAttemptKey(waitlistId: string, ip: string): string {
  return `${waitlistId}:${ip || "unknown"}`;
}

function confirmAttemptsExceeded(key: string): boolean {
  const entry = confirmAttempts.get(key);
  if (!entry) return false;
  if (entry.resetAt <= nowMs()) {
    confirmAttempts.delete(key);
    return false;
  }
  return entry.count >= MAX_CONFIRM_ATTEMPTS;
}

function registerConfirmFailure(key: string): void {
  const entry = confirmAttempts.get(key);
  if (!entry || entry.resetAt <= nowMs()) {
    confirmAttempts.set(key, { count: 1, resetAt: nowMs() + CONFIRMATION_ATTEMPT_WINDOW_MS });
    return;
  }
  entry.count += 1;
}

/**
 * Short-lived cache for the public waitlist payload. Public pages are read
 * constantly and change rarely; the TTL keeps responses fresh while removing
 * the repeated count/plan queries. Cleared on signup so counts stay honest.
 */
const PUBLIC_WAITLIST_TTL_MS = 30_000;
const publicWaitlistCache = new Map<string, { at: number; body: unknown }>();

function invalidatePublicWaitlist(waitlistId: string): void {
  publicWaitlistCache.delete(waitlistId);
}

/** Drops cached public payloads for every waitlist in a workspace. */
export async function invalidatePublicWaitlistsForProject(projectId: string): Promise<void> {
  const rows = await db
    .select({ id: waitlists.id })
    .from(waitlists)
    .where(eq(waitlists.projectId, projectId));
  for (const row of rows) invalidatePublicWaitlist(row.id);
}

async function ready(): Promise<void> {
  await ensureWaitlistSchema();
  await ensureCommunitySchema();
  await ensureAudienceSchema();
}

function currentUser(req: Request): User {
  return req.user as User;
}

function publicBase(req: Request): string {
  return getPublicUrl(req);
}

function withoutSubscriberSecrets(row: WaitlistSubscriber): Omit<
  WaitlistSubscriber,
  "confirmToken" | "confirmTokenExpiresAt" | "unsubscribeToken" | "ipAddress"
> {
  const {
    confirmToken: _confirmToken,
    confirmTokenExpiresAt: _confirmTokenExpiresAt,
    unsubscribeToken: _unsubscribeToken,
    ipAddress: _ipAddress,
    ...safe
  } = row;
  return safe;
}

function nowMs(): number {
  return Date.now();
}

async function workspaceSlugFor(waitlist: Waitlist): Promise<string> {
  const project = await loadProjectMailContext(waitlist.projectId);
  return project?.slug ?? "";
}

function unsubscribeUrlFor(req: Request, token: string): string {
  return `${publicBase(req)}/unsubscribe?token=${encodeURIComponent(token)}`;
}

function joinUrlFor(workspaceSlug: string, slug: string): string {
  return workspaceSiteWaitlistUrl(workspaceSlug, slug);
}

function referralUrl(workspaceSlug: string, slug: string, code: string): string {
  return `${workspaceSiteWaitlistUrl(workspaceSlug, slug)}?ref=${encodeURIComponent(code)}`;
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

/** Mutations require a writer role; viewers can still read the workspace. */
async function resolveProjectWriter(
  req: Request,
  res: Response,
  projectId?: string | null,
): Promise<string | null> {
  const resolved = await resolveProject(req, res, projectId);
  if (!resolved) return null;
  const access = await storage.canAccessProject(currentUser(req).id, resolved);
  if (!communityRoleCanWrite(access.role)) {
    res.status(403).json({ message: "You have view-only access to this workspace" });
    return null;
  }
  return resolved;
}

async function planForProject(projectId: string): Promise<PlanTier> {
  // One round trip: the workspace's own subscription plan.
  const [row] = await db
    .select({ plan: subscriptions.plan })
    .from(subscriptions)
    .where(eq(subscriptions.projectId, projectId))
    .limit(1);
  return ((row?.plan as PlanTier) ?? "free");
}

function subscriberCap(plan: PlanTier): number | null {
  const limit = PLAN_LIMITS[plan]?.subscribers ?? PLAN_LIMITS.free.subscribers;
  return limit === "unlimited" ? null : limit;
}

type SubscriberCounts = {
  total: number;
  confirmed: number;
  pending: number;
  unsubscribed: number;
};

async function countSubscribers(waitlistId: string): Promise<SubscriberCounts> {
  const [row] = await db
    .select({
      total: sql<number>`count(*) filter (where ${waitlistSubscribers.status} <> 'unsubscribed')::int`,
      confirmed: sql<number>`count(*) filter (where ${waitlistSubscribers.status} = 'confirmed')::int`,
      pending: sql<number>`count(*) filter (where ${waitlistSubscribers.status} = 'pending')::int`,
      unsubscribed: sql<number>`count(*) filter (where ${waitlistSubscribers.status} = 'unsubscribed')::int`,
    })
    .from(waitlistSubscribers)
    .where(eq(waitlistSubscribers.waitlistId, waitlistId));
  return {
    total: Number(row?.total ?? 0),
    confirmed: Number(row?.confirmed ?? 0),
    pending: Number(row?.pending ?? 0),
    unsubscribed: Number(row?.unsubscribed ?? 0),
  };
}

/** The tighter of the plan cap and the waitlist's own hard signup cap. */
function effectiveSignupCap(
  plan: PlanTier,
  waitlist: { maxSignups?: number | null },
): number | null {
  const planCap = subscriberCap(plan);
  const listCap = waitlist.maxSignups ?? null;
  if (planCap === null) return listCap;
  if (listCap === null) return planCap;
  return Math.min(planCap, listCap);
}

/**
 * Pause a published waitlist once it reaches its hard cap. The conditional
 * update makes the email fire once even when two signups land together.
 */
export async function autoPauseWaitlistIfFull(waitlist: Waitlist): Promise<Waitlist> {
  const maxSignups = waitlist.maxSignups ?? null;
  if (!maxSignups || waitlist.status !== "published") return waitlist;

  const counts = await countSubscribers(waitlist.id);
  if (counts.total < maxSignups) return waitlist;

  const [paused] = await db
    .update(waitlists)
    .set({ status: "paused", updatedAt: new Date() })
    .where(and(eq(waitlists.id, waitlist.id), eq(waitlists.status, "published")))
    .returning();
  if (!paused) return waitlist;

  invalidatePublicWaitlist(waitlist.id);
  void notifyProjectStakeholders(waitlist.projectId, {
    type: "subscriber",
    title: `${waitlist.name} reached its signup limit`,
    body: `The waitlist paused automatically at ${maxSignups.toLocaleString()} signups.`,
    href: `/workspaces/waitlists/${waitlist.id}?tab=publish`,
  }).catch(() => {});

  runAfterResponse("waitlist auto-paused email", async () => {
    const [owner] = await db
      .select({
        email: users.email,
        name: users.displayName,
        username: users.username,
        projectName: projects.name,
      })
      .from(projects)
      .innerJoin(users, eq(users.id, projects.ownerId))
      .where(eq(projects.id, waitlist.projectId))
      .limit(1);
    if (!owner?.email) return;
    await sendWaitlistAutoPausedEmail(
      owner.email,
      owner.name?.trim() || owner.username || "there",
      owner.projectName,
      waitlist.name,
      maxSignups,
      waitlist.id,
    );
  });

  return paused;
}

type RecentWaitlistMember = {
  name: string | null;
  initials: string;
  avatarUrl: string | null;
};

function waitlistMemberInitials(name: string | null, email: string): string {
  const source = name?.trim() || email.split("@")[0] || "Member";
  const parts = source.split(/[\s._-]+/).filter(Boolean);
  return `${parts[0]?.[0] ?? ""}${parts[1]?.[0] ?? ""}`.toUpperCase() || "M";
}

/** Most recent confirmed members, used by the public "already joined" stack. */
async function recentWaitlistMembers(
  waitlist: Waitlist,
  limit = 3,
): Promise<RecentWaitlistMember[]> {
  const rows = await db
    .select({
      name: waitlistSubscribers.name,
      email: waitlistSubscribers.email,
      avatarUrl: subscriberAccounts.avatarUrl,
    })
    .from(waitlistSubscribers)
    .leftJoin(
      subscriberAccounts,
      and(
        waitlist.communityId
          ? eq(subscriberAccounts.communityId, waitlist.communityId)
          : sql`false`,
        eq(sql`lower(${subscriberAccounts.email})`, sql`lower(${waitlistSubscribers.email})`),
      ),
    )
    .where(
      and(
        eq(waitlistSubscribers.waitlistId, waitlist.id),
        eq(waitlistSubscribers.status, "confirmed"),
      ),
    )
    .orderBy(
      desc(waitlistSubscribers.confirmedAt),
      desc(waitlistSubscribers.createdAt),
    )
    .limit(limit);

  return rows.map((row) => ({
    name: row.name,
    initials: waitlistMemberInitials(row.name, row.email),
    avatarUrl: row.avatarUrl ?? null,
  }));
}

async function countCommunityMemberships(waitlistId: string) {
  const [row] = await db
    .select({
      pending: sql<number>`count(*) filter (where ${waitlistSubscribers.communityStatus} = 'pending')::int`,
      approved: sql<number>`count(*) filter (where ${waitlistSubscribers.communityStatus} = 'approved')::int`,
      rejected: sql<number>`count(*) filter (where ${waitlistSubscribers.communityStatus} = 'rejected')::int`,
    })
    .from(waitlistSubscribers)
    .where(eq(waitlistSubscribers.waitlistId, waitlistId));
  return {
    pending: Number(row?.pending ?? 0),
    approved: Number(row?.approved ?? 0),
    rejected: Number(row?.rejected ?? 0),
  };
}

async function confirmedReferralCounts(
  waitlistId: string,
  codes: string[],
): Promise<Map<string, number>> {
  if (codes.length === 0) return new Map();
  const rows = await db
    .select({
      code: waitlistSubscribers.referredBy,
      n: sql<number>`count(*)::int`,
    })
    .from(waitlistSubscribers)
    .where(
      and(
        eq(waitlistSubscribers.waitlistId, waitlistId),
        eq(waitlistSubscribers.status, "confirmed"),
        inArray(waitlistSubscribers.referredBy, codes),
      ),
    )
    .groupBy(waitlistSubscribers.referredBy);
  return new Map(rows.map((row) => [String(row.code), Number(row.n)]));
}

async function referralCountFor(waitlistId: string, code: string): Promise<number> {
  const [row] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(waitlistSubscribers)
    .where(
      and(
        eq(waitlistSubscribers.waitlistId, waitlistId),
        eq(waitlistSubscribers.status, "confirmed"),
        eq(waitlistSubscribers.referredBy, code),
      ),
    );
  return Number(row?.n ?? 0);
}

async function generateUniqueWaitlistSlug(
  name: string,
  projectId: string,
  excludeId?: string,
): Promise<string> {
  const base = slugifyWaitlistName(name);
  const rows = await db
    .select({ id: waitlists.id, slug: waitlists.slug })
    .from(waitlists)
    .where(eq(waitlists.projectId, projectId));
  const taken = new Set(rows.filter((r) => r.id !== excludeId).map((r) => r.slug));
  if (!taken.has(base)) return base;
  for (let i = 2; i < 1000; i++) {
    const candidate = `${base}-${i}`;
    if (!taken.has(candidate)) return candidate;
  }
  return `${base}-${Date.now().toString(36)}`;
}

function generateReferralCode(): string {
  return randomBytes(5).toString("hex");
}

function generateToken(): string {
  return randomBytes(24).toString("hex");
}

/** Six digits, matching the product account verification UI. */
function generateConfirmationCode(): string {
  return String(randomInt(100000, 1000000));
}

/**
 * Minimal RFC-4180-ish CSV parser: handles quoted fields, escaped quotes and
 * CRLF. Returns rows of raw cell strings with fully empty rows removed.
 */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < text.length; i += 1) {
    const char = text[i];
    if (quoted) {
      if (char === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i += 1;
        } else {
          quoted = false;
        }
      } else {
        cell += char;
      }
      continue;
    }
    if (char === '"') quoted = true;
    else if (char === ",") {
      row.push(cell);
      cell = "";
    } else if (char === "\n" || char === "\r") {
      if (char === "\r" && text[i + 1] === "\n") i += 1;
      row.push(cell);
      cell = "";
      if (row.some((value) => value.trim() !== "")) rows.push(row);
      row = [];
    } else {
      cell += char;
    }
  }
  row.push(cell);
  if (row.some((value) => value.trim() !== "")) rows.push(row);
  return rows;
}

function normalizeTemplate(value: string): WaitlistTemplate {
  return normalizeWaitlistTemplate(value);
}

function canResend(key: string): boolean {
  const last = lastSentAt.get(key);
  if (last && nowMs() - last < RESEND_COOLDOWN_MS) return false;
  lastSentAt.set(key, nowMs());
  return true;
}

/**
 * Fire-and-forget side effects. A public signup must never wait on an email
 * provider: retries, backoff and provider outages used to hold the request
 * open for tens of seconds while the subscriber row already existed, so the
 * visitor saw "Joining…" (or a timeout) even though the join had landed.
 */
function runAfterResponse(label: string, task: () => Promise<unknown>): void {
  setImmediate(() => {
    void task().catch((error) => console.error(`[waitlists] ${label} failed:`, error));
  });
}

/** Marks a pending subscriber confirmed (used when email verification can't happen). */
async function confirmSubscriberNow(
  waitlist: Waitlist,
  subscriber: WaitlistSubscriber,
): Promise<WaitlistSubscriber> {
  const [updated] = await db
    .update(waitlistSubscribers)
    .set({
      status: "confirmed",
      confirmedAt: new Date(),
      unsubscribedAt: null,
      confirmTokenExpiresAt: null,
    })
    .where(eq(waitlistSubscribers.id, subscriber.id))
    .returning();
  invalidatePublicWaitlist(waitlist.id);
  const confirmed = updated ?? { ...subscriber, status: "confirmed" };
  // A confirmation can change the queue in two ways: the new member takes a
  // place, and their referrer moves up. Recompute the whole list now so every
  // response and email reads the enforced order.
  const positions = await recalculateWaitlistPositions(waitlist.id);
  const ranked = { ...confirmed, position: positions.get(confirmed.id) ?? confirmed.position };
  await syncWaitlistSubscriber(ranked, waitlist.projectId);
  return ranked;
}

/** Record an audit event on the workspace owner's account. */
async function auditProjectOwner(
  projectId: string,
  action: string,
  details: string,
  ipAddress?: string | null,
): Promise<void> {
  try {
    const [owner] = await db
      .select({ ownerId: projects.ownerId })
      .from(projects)
      .where(eq(projects.id, projectId))
      .limit(1);
    if (owner?.ownerId) {
      await storage.createAuditLog(owner.ownerId, action, details, ipAddress ?? undefined);
    }
  } catch {
    // Audit writes must never break the action they describe.
  }
}

/**
 * One post-confirmation path: mark the subscriber confirmed, apply the
 * community decision, then deliver the receipt and the sign-in details. Every
 * route that can confirm a subscriber (email link, no-mail fallback, failed
 * mail rescue) goes through here, so a member can never end up confirmed
 * without their community membership and credentials.
 */
async function finalizeSubscriberConfirmation(
  req: Request,
  waitlist: Waitlist,
  subscriber: WaitlistSubscriber,
  config: WaitlistConfig,
): Promise<{
  subscriber: WaitlistSubscriber;
  community?: NonNullable<WaitlistConfirmResult["community"]>;
}> {
  const wasPending = subscriber.status !== "confirmed";
  const confirmed = await confirmSubscriberNow(waitlist, subscriber);

  /* One in-app notification per real confirmation (never on repeat calls),
     fanned out to the workspace's owners and admins. */
  if (wasPending) {
    void auditProjectOwner(
      waitlist.projectId,
      "member.confirmed",
      `A member confirmed on "${config.brand.name}"`,
    );
    notifyProjectStakeholders(waitlist.projectId, {
      type: "subscriber",
      title: `${confirmed.name?.trim() || confirmed.email} joined`,
      body: `A new member just confirmed their spot on ${config.brand.name}.`,
      href: "/workspaces/members",
    }).catch(() => {});

    // The conditional update makes this a once-per-workspace event even when
    // two confirmations land at the same time.
    const milestone = await claimFirstMemberMilestone(waitlist.projectId).catch((error) => {
      console.error("[waitlists] first member milestone failed:", error);
      return null;
    });
    if (milestone && canDeliverMail()) {
      runAfterResponse("first member email", async () => {
        const owner = await storage.getUserById(milestone.ownerId);
        if (!owner?.email) return;
        await sendFirstMemberEmail(
          owner.email,
          owner.displayName?.trim() || owner.username,
          milestone.projectName,
          confirmed.name?.trim() || confirmed.email,
          confirmed.email,
          confirmed.position,
        );
      });
    }

    // Silent deliverability + enrichment pass. It runs only after the member
    // verified their address, and it never sends them another email.
    runAfterResponse("audience intelligence", () => analyzeSubscriber(confirmed.id));
  }

  let community: NonNullable<WaitlistConfirmResult["community"]> | undefined;
  try {
    community = await applyCommunityOnConfirm(req, waitlist, confirmed);
  } catch (communityErr) {
    console.error("[waitlists] community step failed on confirm:", communityErr);
  }
  if (community) {
    // A referral confirmation changes the public member counts.
    void invalidatePublicCommunityForProject(waitlist.projectId).catch(() => {});
  }

  // A community-linked signup gets one member email: submitted while the
  // application is pending, welcome when access is instant. Waitlist-only
  // signups keep the receipt with position and referral link.
  const published = community ? await loadPublishedCommunity(waitlist) : null;
  if (published && community) {
    const communityConfig = normalizeCommunityConfig(published.config, published.name);
    if (canDeliverMail()) {
      runAfterResponse("community member email", () =>
        sendCommunityMemberEmail(
          req,
          waitlist,
          published,
          confirmed,
          communityConfig,
          community.status === "approved" ? "welcome" : "submitted",
        ),
      );
    }
  } else if (canDeliverMail()) {
    runAfterResponse("member email", () =>
      sendConfirmedEmail(
        req,
        waitlist,
        confirmed,
        config.brand.name,
        config.brand.accent,
      ),
    );
  }

  return { subscriber: confirmed, community };
}

/** Confirms a subscriber and builds the "joined" response the public form expects. */
async function confirmAndBuildSubscribeResult(
  req: Request,
  waitlist: Waitlist,
  subscriber: WaitlistSubscriber,
): Promise<WaitlistSubscribeResult> {
  const config = normalizeWaitlistConfig(waitlist.config, normalizeTemplate(waitlist.template), waitlist.name);
  const { subscriber: joined } = await finalizeSubscriberConfirmation(req, waitlist, subscriber, config);
  // Confirmation is also the moment the member gets a board session, so the
  // success page can open the community without a second sign-in.
  const published = await loadPublishedCommunity(waitlist);
  if (published) {
    const account = await ensurePasswordlessMemberAccount(
      published.id,
      joined.email,
      joined.name,
    );
    await establishSubscriberSession(req, account.id, account.sessionVersion ?? 0);
  }
  const counts = await countSubscribers(waitlist.id);
  const workspaceSlug = await workspaceSlugFor(waitlist);
  return {
    pending: false,
    message: "You're on the list.",
    position: joined.position,
    referralCode: joined.referralCode,
    referralUrl: referralUrl(workspaceSlug, waitlist.slug, joined.referralCode),
    subscriberCount: counts.confirmed,
  };
}

/** Shared shape for the confirm-link and OTP verification responses. */
async function buildWaitlistConfirmResult(
  req: Request,
  waitlist: Waitlist,
  workspaceSlug: string,
  subscriber: WaitlistSubscriber,
  communityResult: WaitlistConfirmResult["community"],
  alreadyConfirmed: boolean,
): Promise<WaitlistConfirmResult> {
  const config = normalizeWaitlistConfig(
    waitlist.config,
    normalizeTemplate(waitlist.template),
    waitlist.name,
  );
  const referrals = await referralCountFor(waitlist.id, subscriber.referralCode);
  const counts = await countSubscribers(waitlist.id);
  const project = await loadProjectMailContext(waitlist.projectId);
  const rewardsLive = isRewardsLive(project?.rewards);
  const rewards: WaitlistConfirmRewards | undefined = rewardsLive
    ? {
        rewards: project!.rewards.rewards.map((reward) => {
          const unlocked = rewardUnlocked(reward, referrals);
          if (unlocked) return reward;
          let safeUrl = "";
          if (reward.url) {
            try {
              const parsed = new URL(reward.url, "https://askrocko.com");
              if (parsed.protocol === "http:" || parsed.protocol === "https:") {
                safeUrl = parsed.toString();
              }
            } catch {}
          }
          return { ...reward, code: "", url: safeUrl };
        }),
        referralCount: referrals,
      }
    : undefined;
  invalidatePublicWaitlist(waitlist.id);
  if (communityResult) {
    void invalidatePublicCommunityForProject(waitlist.projectId).catch(() => {});
  }
  return {
    position: subscriber.position,
    // Stored positions are the enforced queue order, so the effective place is
    // the same number on every surface.
    effectivePosition: subscriber.position,
    referrals,
    referralCode: subscriber.referralCode,
    referralUrl: referralUrl(workspaceSlug, waitlist.slug, subscriber.referralCode),
    subscriberCount: counts.confirmed,
    brandName: config.brand.name,
    alreadyConfirmed,
    community: communityResult,
    rewards,
  };
}

/**
 * Delivers the confirmation (or confirmation-receipt) email in the background
 * and falls back to confirming the signup when no email can be sent.
 */
function deliverSubscriberEmailInBackground(
  req: Request,
  waitlist: Waitlist,
  subscriber: WaitlistSubscriber,
  config: WaitlistConfig,
): void {
  runAfterResponse("member email", async () => {
    // Confirmed members already received their lifecycle email. Re-submitting
    // the form must never send another receipt or sign-in mail.
    if (subscriber.status === "confirmed") return;
    if (!canDeliverMail()) {
      await finalizeSubscriberConfirmation(req, waitlist, subscriber, config);
      return;
    }
    const sent = await sendConfirmationEmail(req, waitlist, subscriber, config.brand.name, config.brand.accent);
    if (!sent) await finalizeSubscriberConfirmation(req, waitlist, subscriber, config);
  });
}

function csvCell(value: unknown): string {
  let str = value === null || value === undefined ? "" : String(value);
  if (/^[=+\-@\t\r]/.test(str)) str = `'${str}`;
  return /[",\n\r]/.test(str) ? `"${str.replace(/"/g, '""')}"` : str;
}

const statusPatchSchema = z.object({ status: z.enum(WAITLIST_STATUSES) });

const subscriberStatusSchema = z.enum(["pending", "confirmed", "unsubscribed"]);

const subscriberListQuerySchema = z.object({
  status: subscriberStatusSchema.optional(),
  communityStatus: z.enum(COMMUNITY_MEMBERSHIP_STATUSES).optional(),
  q: z.string().trim().max(120).optional(),
  sort: z.enum(["newest", "oldest", "position"]).optional().default("newest"),
  page: z.coerce.number().int().min(1).max(10_000).optional().default(1),
  limit: z.coerce.number().int().min(1).max(MAX_PAGE_SIZE).optional().default(DEFAULT_PAGE_SIZE),
});

/**
 * Public waitlist payload shared by the page route and the custom-domain
 * resolver, so a connected domain can render without a second round trip.
 */
export async function getPublicWaitlistPayload(
  workspaceSlug: string,
  slug: string,
): Promise<Record<string, unknown> | null> {
  await ready();
  const cachedRow = await loadWaitlistByPublicPath(workspaceSlug, slug);
  if (!cachedRow) return null;
  const key = cachedRow.waitlist.id;

  const cached = publicWaitlistCache.get(key);
  if (cached && Date.now() - cached.at < PUBLIC_WAITLIST_TTL_MS) {
    return cached.body as Record<string, unknown>;
  }

  const waitlist = cachedRow.waitlist;
  if (waitlist.status === "draft") return null;

  const [counts, plan, projectRows, publishedCommunity, recentMembers] = await Promise.all([
    countSubscribers(waitlist.id),
    planForProject(waitlist.projectId),
    db
      .select({
        logoUrl: projects.logoUrl,
        domain: projects.domain,
        stage: projects.stage,
        graduatedAt: projects.graduatedAt,
        hideBranding: projects.hideBranding,
      })
      .from(projects)
      .where(eq(projects.id, waitlist.projectId))
      .limit(1),
    loadPublishedCommunity(waitlist),
    recentWaitlistMembers(waitlist, 3),
  ]);
  const cap = effectiveSignupCap(plan, waitlist);
  const full = cap !== null && counts.total >= cap;
  const template = normalizeTemplate(waitlist.template);
  const config = normalizeWaitlistConfig(waitlist.config, template, waitlist.name);
  // The workspace logo is the source of truth: config copies made at creation
  // time must not pin an old logo after a rebrand. A stored waitlist logo is
  // only used when the workspace has none.
  config.brand.logoUrl = projectRows[0]?.logoUrl ?? config.brand.logoUrl ?? null;
  const body: Record<string, unknown> = {
    slug: waitlist.slug,
    workspaceSlug: cachedRow.project.slug,
    name: waitlist.name,
    status: waitlist.status,
    template,
    config,
    /** Project lifecycle: the public page changes its CTA once live. */
    stage: projectRows[0]?.stage === "live" ? "live" : "collect",
    graduatedAt: projectRows[0]?.graduatedAt ? projectRows[0].graduatedAt.toISOString() : null,
    /** Where "Get started" points once the workspace is live. */
    productUrl: projectRows[0]?.domain ?? null,
    /** Linked community the live page links to, when one is published. */
    communitySlug: publishedCommunity?.slug ?? null,
    /** Paid plans remove the Rocko attribution from the page. */
    hideBranding:
      Boolean(projectRows[0]?.hideBranding) &&
      Boolean(PLAN_LIMITS[plan]?.hideBranding ?? false),
    subscriberCount: counts.confirmed,
    recentMembers,
    acceptingSignups: waitlist.status === "published" && !full,
    full,
    cap,
    // Announcements are retired; keep the field empty for older clients.
    announcements: [],
  };
  publicWaitlistCache.set(key, { at: Date.now(), body });
  return body;
}

/**
 * The public waitlist endpoints are also called by the embeddable widget from
 * the customer's own origin. No credentials are involved, so a wildcard origin
 * is safe here — exactly like the public widget endpoints.
 */
function waitlistPublicCors(req: Request, res: Response, next: () => void) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");
  res.setHeader("Access-Control-Max-Age", "86400");
  if (req.method === "OPTIONS") {
    res.sendStatus(204);
    return;
  }
  next();
}

export function registerWaitlistRoutes(app: Express): void {
  const subscribeRateLimiter = rateLimit({
    windowMs: 60 * 1000,
    max: 20,
    standardHeaders: true,
    legacyHeaders: false,
    message: { message: "Too many requests, please try again in a minute." },
  });

  app.use("/api/public", waitlistPublicCors);

  /* ── Authenticated: waitlists CRUD ─────────────────────────────────────── */

  app.get("/api/waitlists", apiRateLimiter, requireAuth, async (req, res) => {
    await ready();
    const projectId = await resolveProject(req, res, req.query.projectId as string | undefined);
    if (!projectId) return;

    const rows = await db
      .select({
        id: waitlists.id,
        name: waitlists.name,
        slug: waitlists.slug,
        template: waitlists.template,
        config: waitlists.config,
        status: waitlists.status,
        maxSignups: waitlists.maxSignups,
        publishedAt: waitlists.publishedAt,
        createdAt: waitlists.createdAt,
        updatedAt: waitlists.updatedAt,
        subscriberCount: sql<number>`(
          select count(*) from ${waitlistSubscribers}
          where ${waitlistSubscribers.waitlistId} = ${waitlists.id}
            and ${waitlistSubscribers.status} = 'confirmed'
        )`.mapWith(Number),
        pendingCount: sql<number>`(
          select count(*) from ${waitlistSubscribers}
          where ${waitlistSubscribers.waitlistId} = ${waitlists.id}
            and ${waitlistSubscribers.status} = 'pending'
        )`.mapWith(Number),
      })
      .from(waitlists)
      .where(eq(waitlists.projectId, projectId))
      .orderBy(desc(waitlists.updatedAt));

    return res.json(
      rows.map(({ config, ...row }) => {
        const normalized = normalizeWaitlistConfig(
          config,
          normalizeWaitlistTemplate(row.template),
          row.name,
        );
        return { ...row, subheadline: normalized.content.subheadline };
      }),
    );
  });

  app.post("/api/waitlists", apiRateLimiter, requireAuth, async (req, res) => {
    await ready();
    const parsed = createWaitlistSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ message: "Invalid request", errors: parsed.error.issues });
    }
    const projectId = await resolveProjectWriter(req, res, parsed.data.projectId);
    if (!projectId) return;

    const plan = await planForProject(projectId);
    const [existing] = await db
      .select({ count: sql<number>`count(*)`.mapWith(Number) })
      .from(waitlists)
      .where(eq(waitlists.projectId, projectId));
    const limit = checkPlanLimit(plan, "waitlists", existing?.count ?? 0);
    if (!limit.allowed) {
      return res.status(403).json({ message: limit.message ?? "Plan limit reached", code: "plan_limit" });
    }

    const template = parsed.data.template;
    const slug = parsed.data.slug
      ? parsed.data.slug
      : await generateUniqueWaitlistSlug(parsed.data.name, projectId);
    const [slugTaken] = await db
      .select({ id: waitlists.id })
      .from(waitlists)
      .where(and(eq(waitlists.projectId, projectId), eq(waitlists.slug, slug)))
      .limit(1);
    if (slugTaken) {
      return res.status(409).json({ message: "That URL is already taken", code: "slug_taken" });
    }

    const project = await storage.getProjectById(projectId);
    const config = parsed.data.config
      ? normalizeWaitlistConfig(parsed.data.config, template, parsed.data.name)
      : defaultWaitlistConfig(template);
    config.brand.name = project?.name || config.brand.name;
    config.brand.logoUrl = project?.logoUrl ?? config.brand.logoUrl;
    if (!parsed.data.config) {
      // New pages inherit the workspace's brand colour; the built-in green is
      // only a fallback for workspaces without one.
      config.brand.accent = project?.brandColor ?? config.brand.accent;
    }
    if (parsed.data.content) {
      config.content = { ...config.content, ...parsed.data.content };
    }
    if (parsed.data.sections) {
      config.sections = connectorWaitlistSections(parsed.data.sections);
    }
    if (parsed.data.fields) {
      config.form.fields = connectorWaitlistFields(parsed.data.fields);
    }

    const values = {
      projectId,
      createdBy: currentUser(req).id,
      name: parsed.data.name,
      slug,
      template,
      status: "draft",
      config,
    };
    let created: Waitlist | undefined;
    try {
      [created] = await db.insert(waitlists).values(values).returning();
    } catch (error) {
      if ((error as { code?: string }).code !== "23505") throw error;
      // Old databases can still enforce a global waitlist slug. Slugs are scoped
      // to the workspace site now, so repair the index and retry once.
      await ensureWorkspaceScopedWaitlistSlugs();
      try {
        [created] = await db.insert(waitlists).values(values).returning();
      } catch (retryError) {
        if ((retryError as { code?: string }).code === "23505") {
          return res.status(409).json({ message: "That URL is already taken", code: "slug_taken" });
        }
        throw retryError;
      }
    }
    if (!created) {
      return res.status(500).json({ message: "Could not create the waitlist" });
    }

    // Waitlists feed the workspace's community by default. Owners can unlink a
    // list from the community editor, but every new list starts linked so
    // confirmed members actually reach the board.
    const projectCommunity = await ensureProjectCommunity(
      projectId,
      currentUser(req).id,
    ).catch(() => null);
    if (projectCommunity) {
      created.communityId = projectCommunity.id;
      await db
        .update(waitlists)
        .set({ communityId: projectCommunity.id })
        .where(eq(waitlists.id, created.id));
    }

    // A domain can be reserved before any page exists. The first waitlist
    // claims it so owners don't have to reconnect it afterwards.
    const [orphanDomain] = await db
      .select()
      .from(customDomains)
      .where(
        and(
          eq(customDomains.projectId, projectId),
          isNull(customDomains.waitlistId),
          isNull(customDomains.communityId),
        ),
      )
      .orderBy(desc(customDomains.createdAt))
      .limit(1);

    if (orphanDomain) {
      await db
        .update(customDomains)
        .set({ waitlistId: created.id, updatedAt: new Date() })
        .where(eq(customDomains.id, orphanDomain.id));
      if (orphanDomain.status === "active") {
        created.config = { ...config, customDomain: orphanDomain.hostname };
        await db
          .update(waitlists)
          .set({ config: created.config, updatedAt: new Date() })
          .where(eq(waitlists.id, created.id));
      }
    }

    audit(req, "waitlist.created", `Created "${created.name}"`);
    return res.status(201).json({ ...created, subscriberCount: 0, pendingCount: 0 });
  });

  const arcCreateSchema = z
    .object({
      projectId: z.string().uuid(),
      prompt: z.string().trim().min(2).max(800).optional(),
      brandColor: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(),
      // Older clients sent a four-part interview. Keep accepting it so a
      // cached app bundle keeps working while the new Arc Create UI rolls out.
      answers: z
        .object({
          product: z.string().trim().min(2).max(200),
          audience: z.string().trim().min(2).max(300),
          promise: z.string().trim().max(400).default(""),
          tone: z.string().trim().max(120).default(""),
          brandColor: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(),
        })
        .optional(),
    })
    .refine((value) => Boolean(value.prompt || value.answers), {
      message: "Describe what you are launching",
      path: ["prompt"],
    });

  app.post("/api/waitlists/auto-draft", apiRateLimiter, requireAuth, async (req, res) => {
    await ready();
    const parsed = arcCreateSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ message: "Invalid request", errors: parsed.error.issues });
    }
    const projectId = await resolveProjectWriter(req, res, parsed.data.projectId);
    if (!projectId) return;
    const project = await storage.getProjectById(projectId);
    const legacy = parsed.data.answers;
    const prompt =
      parsed.data.prompt ??
      [
        legacy?.product,
        legacy?.audience ? `For ${legacy.audience}.` : "",
        legacy?.promise ? `Joining gets them ${legacy.promise}.` : "",
        legacy?.tone ? `Tone: ${legacy.tone}.` : "",
      ]
        .filter(Boolean)
        .join(" ");
    const draft = await generateArcCreateDraft({
      prompt,
      brandColor: parsed.data.brandColor ?? legacy?.brandColor ?? project?.brandColor,
      brandName: project?.name,
    }).catch(() => null);
    if (!draft) {
      return res.status(502).json({
        message: "Arc couldn't build that page. Try again or start from a blank page.",
        code: "arc_create_failed",
      });
    }
    return res.json(draft);
  });

  app.get("/api/waitlists/:id", apiRateLimiter, requireAuth, async (req, res) => {
    await ready();
    const waitlist = await getAccessibleWaitlist(req, res);
    if (!waitlist) return;
    const [counts, plan] = await Promise.all([
      countSubscribers(waitlist.id),
      planForProject(waitlist.projectId),
    ]);
    return res.json({
      ...waitlist,
      subscriberCount: counts.confirmed,
      counts,
      cap: effectiveSignupCap(plan, waitlist),
    });
  });

  app.patch("/api/waitlists/:id", apiRateLimiter, requireAuth, async (req, res) => {
    await ready();
    const waitlist = await getAccessibleWaitlist(req, res, true);
    if (!waitlist) return;

    const parsed = updateWaitlistSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ message: "Invalid request", errors: parsed.error.issues });
    }
    const { name, slug, template, maxSignups, config } = parsed.data;

    // Only the verified custom-domain flow may set this field. It is mirrored
    // into browser redirects, so accepting it from the editor would be an open
    // redirect primitive.
    if (config !== undefined) {
      const stored = normalizeWaitlistConfig(
        waitlist.config,
        normalizeTemplate(waitlist.template),
        waitlist.name,
      );
      config.customDomain = stored.customDomain;
    }

    const patch: Record<string, unknown> = { updatedAt: new Date() };
    if (name !== undefined) patch.name = name;
    if (maxSignups !== undefined) patch.maxSignups = maxSignups;
    if (slug !== undefined && slug !== waitlist.slug) {
      const [taken] = await db
        .select({ id: waitlists.id })
        .from(waitlists)
        .where(and(eq(waitlists.projectId, waitlist.projectId), eq(waitlists.slug, slug), ne(waitlists.id, waitlist.id)))
        .limit(1);
      if (taken) {
        return res.status(409).json({ message: "That URL is already taken", code: "slug_taken" });
      }
      patch.slug = slug;
    }

    const nextTemplate = template ?? config?.template ?? normalizeTemplate(waitlist.template);
    if (template !== undefined) patch.template = template;
    if (config !== undefined) {
      patch.template = config.template;
      patch.config = config;
    } else if (template !== undefined) {
      const current = normalizeWaitlistConfig(waitlist.config, normalizeTemplate(waitlist.template), waitlist.name);
      current.template = template;
      patch.config = current;
    }
    if (name !== undefined && config === undefined && name !== waitlist.name) {
      const current = normalizeWaitlistConfig(waitlist.config, nextTemplate, waitlist.name);
      current.brand.name = name;
      patch.config = current;
    }

    let updated: Waitlist | undefined;
    try {
      [updated] = await db
        .update(waitlists)
        .set(patch)
        .where(eq(waitlists.id, waitlist.id))
        .returning();
    } catch (error) {
      if ((error as { code?: string }).code !== "23505") throw error;
      await ensureWorkspaceScopedWaitlistSlugs();
      try {
        [updated] = await db
          .update(waitlists)
          .set(patch)
          .where(eq(waitlists.id, waitlist.id))
          .returning();
      } catch (retryError) {
        if ((retryError as { code?: string }).code === "23505") {
          return res.status(409).json({ message: "That URL is already taken", code: "slug_taken" });
        }
        throw retryError;
      }
    }
    if (!updated) {
      return res.status(404).json({ message: "Waitlist not found" });
    }
    // The publish cap and the WaitBase launch goal are one number. Keep the
    // launch row in step whenever the publish page changes it.
    if (maxSignups !== undefined) {
      try {
        await ensureFeaturedSchema();
        await db
          .update(featuredLaunches)
          .set({ usersNeeded: maxSignups ?? 0, updatedAt: new Date() })
          .where(eq(featuredLaunches.waitlistId, waitlist.id));
      } catch (error) {
        console.error("[waitlists] launch cap sync failed:", error);
      }
    }
    // A saved copy/slug/template must be visible on the public page too, not
    // just after the short public cache expires.
    invalidatePublicWaitlist(waitlist.id);
    if (updated.slug !== waitlist.slug) invalidatePublicWaitlist(updated.id);
    const finalWaitlist = maxSignups !== undefined
      ? await autoPauseWaitlistIfFull(updated)
      : updated;
    const counts = await countSubscribers(waitlist.id);
    return res.json({ ...finalWaitlist, subscriberCount: counts.confirmed, counts });
  });

  app.post("/api/waitlists/:id/logo", apiRateLimiter, requireAuth, upload.single("logo"), async (req, res) => {
    await ready();
    const waitlist = await getAccessibleWaitlist(req, res, true);
    if (!waitlist) return;
    if (!req.file) return res.status(400).json({ message: "Logo image is required" });
    try {
      const image = validateImageUpload(req.file);
      if (!image) {
        return res.status(400).json({ message: "Use a PNG, JPEG, WEBP, GIF or AVIF image" });
      }
      const filename = `waitlist-logos/wl-${waitlist.id}-${Date.now()}${image.ext}`;
      const { url } = await uploadBlob({
        pathname: filename,
        body: req.file.buffer,
        contentType: image.contentType,
      });
      return res.json({ logoUrl: url });
    } catch {
      return res.status(500).json({ message: "Failed to upload logo" });
    }
  });

  app.patch("/api/waitlists/:id/status", apiRateLimiter, requireAuth, async (req, res) => {
    await ready();
    const waitlist = await getAccessibleWaitlist(req, res, true);
    if (!waitlist) return;

    const parsed = statusPatchSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ message: "Invalid status", errors: parsed.error.issues });
    }
    const { status } = parsed.data;
    // Connected apps may publish and pause, but closing is permanent and stays
    // a deliberate dashboard action.
    if (req.mcpAuthType && status === "closed") {
      return res.status(403).json({
        code: "waitlist_close_forbidden",
        message:
          "Connected apps can publish or pause a waitlist but cannot close it. Close it from the Rocko dashboard.",
      });
    }
    // Closing is permanent: a closed waitlist keeps its page but can never
    // collect signups or be reopened.
    if (waitlist.status === "closed" && status !== "closed") {
      return res.status(409).json({
        code: "waitlist_closed",
        message: "This waitlist is permanently closed and cannot be reopened.",
      });
    }
    const pageVisible = status === "published" || status === "closed";
    const [updated] = await db
      .update(waitlists)
      .set({
        status,
        publishedAt: pageVisible ? (waitlist.publishedAt ?? new Date()) : waitlist.publishedAt,
        updatedAt: new Date(),
      })
      .where(eq(waitlists.id, waitlist.id))
      .returning();
    // Publishing, pausing and unpublishing all change the public payload.
    invalidatePublicWaitlist(waitlist.id);
    const counts = await countSubscribers(waitlist.id);
    audit(req, "waitlist.status", `Set "${waitlist.name}" to ${status}`);
    return res.json({ ...updated, subscriberCount: counts.confirmed, counts });
  });

  app.delete("/api/waitlists/:id", apiRateLimiter, requireAuth, async (req, res) => {
    await ready();
    const waitlist = await getAccessibleWaitlist(req, res, true);
    if (!waitlist) return;
    audit(req, "waitlist.deleted", `Deleted "${waitlist.name}"`);
    await db.delete(waitlists).where(eq(waitlists.id, waitlist.id));
    invalidatePublicWaitlist(waitlist.id);
    return res.json({ ok: true });
  });

  /* ── Authenticated: subscribers ────────────────────────────────────────── */

  app.get("/api/waitlists/:id/subscribers", apiRateLimiter, requireAuth, async (req, res) => {
    await ready();
    const waitlist = await getAccessibleWaitlist(req, res);
    if (!waitlist) return;

    const parsed = subscriberListQuerySchema.safeParse(req.query);
    if (!parsed.success) return res.status(400).json({ message: "Invalid query" });
    const { status, communityStatus, q, sort, page, limit } = parsed.data;

    const conditions = [eq(waitlistSubscribers.waitlistId, waitlist.id)];
    if (status) conditions.push(eq(waitlistSubscribers.status, status));
    if (communityStatus) conditions.push(eq(waitlistSubscribers.communityStatus, communityStatus));
    if (q) {
      const like = `%${q.replace(/[%_]/g, (m) => `\\${m}`)}%`;
      conditions.push(
        sql`(${waitlistSubscribers.email} ilike ${like} or coalesce(${waitlistSubscribers.name}, '') ilike ${like})`,
      );
    }
    const where = and(...conditions);

    const [{ total }] = await db
      .select({ total: sql<number>`count(*)::int` })
      .from(waitlistSubscribers)
      .where(where);

    const order =
      sort === "oldest"
        ? sql`${waitlistSubscribers.createdAt} asc`
        : sort === "position"
          ? sql`${waitlistSubscribers.position} asc`
          : sql`${waitlistSubscribers.createdAt} desc`;

    const rows = await db
      .select({
        id: waitlistSubscribers.id,
        waitlistId: waitlists.id,
        waitlistName: waitlists.name,
        waitlistSlug: waitlists.slug,
        email: waitlistSubscribers.email,
        name: waitlistSubscribers.name,
        fields: waitlistSubscribers.fields,
        position: waitlistSubscribers.position,
        referralCode: waitlistSubscribers.referralCode,
        referredBy: waitlistSubscribers.referredBy,
        status: waitlistSubscribers.status,
        confirmedAt: waitlistSubscribers.confirmedAt,
        unsubscribedAt: waitlistSubscribers.unsubscribedAt,
        communityId: waitlists.communityId,
        communityStatus: waitlistSubscribers.communityStatus,
        communityRejectionReason: waitlistSubscribers.communityRejectionReason,
        communityReviewedAt: waitlistSubscribers.communityReviewedAt,
        communityJoinedAt: waitlistSubscribers.communityJoinedAt,
        createdAt: waitlistSubscribers.createdAt,
        avatarUrl: subscriberAccounts.avatarUrl,
      })
      .from(waitlistSubscribers)
      .innerJoin(waitlists, eq(waitlists.id, waitlistSubscribers.waitlistId))
      .leftJoin(
        subscriberAccounts,
        and(
          eq(subscriberAccounts.communityId, waitlists.communityId),
          eq(
            sql`lower(${subscriberAccounts.email})`,
            sql`lower(${waitlistSubscribers.email})`,
          ),
        ),
      )
      .where(where)
      .orderBy(order)
      .limit(limit)
      .offset((page - 1) * limit);

    const referralCounts = await confirmedReferralCounts(
      waitlist.id,
      rows.map((row) => row.referralCode),
    );
    const counts = await countSubscribers(waitlist.id);
    const communityCounts = await countCommunityMemberships(waitlist.id);

    return res.json({
      rows: rows.map((row) => {
        const referrals = referralCounts.get(row.referralCode) ?? 0;
        return {
          ...row,
          referrals,
          effectivePosition: row.position,
        };
      }),
      total: Number(total ?? 0),
      page,
      limit,
      hasMore: (page - 1) * limit + rows.length < Number(total ?? 0),
      counts,
      communityCounts,
      community: waitlist.communityId ? { id: waitlist.communityId } : null,
    });
  });

  app.get("/api/waitlists/:id/subscribers/export.csv", apiRateLimiter, requireAuth, async (req, res) => {
    await ready();
    const waitlist = await getAccessibleWaitlist(req, res);
    if (!waitlist) return;
    if (!planIncludesFeature(await planForProject(waitlist.projectId), "memberAnalytics")) {
      return res.status(403).json({
        message: "CSV export is available on Basic and above.",
      });
    }

    const rows = await db
      .select()
      .from(waitlistSubscribers)
      .where(eq(waitlistSubscribers.waitlistId, waitlist.id))
      .orderBy(desc(waitlistSubscribers.createdAt))
      .limit(EXPORT_ROW_LIMIT);

    const config = normalizeWaitlistConfig(waitlist.config, normalizeTemplate(waitlist.template), waitlist.name);
    const fieldKeys = Array.from(new Set(config.form.fields.map((field) => field.key)));
    const referralCounts = await confirmedReferralCounts(
      waitlist.id,
      rows.map((row) => row.referralCode),
    );

    const header = [
      "email",
      "name",
      "status",
      "community_status",
      "community_rejection_reason",
      "community_joined_at",
      "position",
      "effective_position",
      "referrals",
      "referral_code",
      "referred_by",
      "confirmed_at",
      "unsubscribed_at",
      "joined_at",
      ...fieldKeys.filter((key) => key !== "email" && key !== "name").map((key) => `field:${key}`),
    ];

    const lines = [header.join(",")];
    for (const row of rows) {
      const referrals = referralCounts.get(row.referralCode) ?? 0;
      const values: Record<string, unknown> = row.fields ?? {};
      lines.push(
        [
          row.email,
          row.name ?? "",
          row.status,
          row.communityStatus,
          row.communityRejectionReason ?? "",
          row.communityJoinedAt?.toISOString() ?? "",
          row.position,
          row.position,
          referrals,
          row.referralCode,
          row.referredBy ?? "",
          row.confirmedAt?.toISOString() ?? "",
          row.unsubscribedAt?.toISOString() ?? "",
          row.createdAt.toISOString(),
          ...fieldKeys
            .filter((key) => key !== "email" && key !== "name")
            .map((key) => values[key] ?? ""),
        ]
          .map(csvCell)
          .join(","),
      );
    }

    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader("Content-Disposition", `attachment; filename="${waitlist.slug}-members.csv"`);
    return res.send(lines.join("\n"));
  });

  /**
   * CSV import for existing applicants. Accepts the export's shape
   * (email/name plus `field:<key>` columns) or plain field keys, marks rows
   * confirmed and de-dupes against the list.
   */
  app.post("/api/waitlists/:id/subscribers/import", apiRateLimiter, requireAuth, async (req, res) => {
    await ready();
    const waitlist = await getAccessibleWaitlist(req, res, true);
    if (!waitlist) return;

    const parsed = z.object({ csv: z.string().min(1).max(5_000_000) }).safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ message: "Paste CSV data to import" });

    const table = parseCsv(parsed.data.csv);
    if (table.length < 2) {
      return res
        .status(400)
        .json({ message: "The CSV needs a header row and at least one row of data" });
    }
    const header = table[0].map((column) => column.trim().toLowerCase());
    const emailIndex = header.indexOf("email");
    if (emailIndex === -1) {
      return res.status(400).json({ message: 'The CSV needs an "email" column' });
    }
    const nameIndex = header.indexOf("name");

    const config = normalizeWaitlistConfig(waitlist.config, normalizeTemplate(waitlist.template), waitlist.name);
    const knownFields = new Set(config.form.fields.map((field) => field.key.toLowerCase()));

    const candidates: { email: string; name: string | null; fields: Record<string, string> }[] = [];
    const seen = new Set<string>();
    let invalid = 0;
    let duplicate = 0;
    for (const row of table.slice(1)) {
      const email = String(row[emailIndex] ?? "").trim().toLowerCase().slice(0, 300);
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        invalid++;
        continue;
      }
      if (seen.has(email)) {
        duplicate++;
        continue;
      }
      seen.add(email);
      const name =
        nameIndex >= 0 ? String(row[nameIndex] ?? "").trim().slice(0, 200) || null : null;
      const fields: Record<string, string> = { email };
      if (name) fields.name = name;
      header.forEach((column, index) => {
        const key = column.startsWith("field:") ? column.slice(6) : column;
        if (key === "email" || key === "name" || !knownFields.has(key)) return;
        const value = String(row[index] ?? "").trim().slice(0, 2000);
        if (value) fields[key] = value;
      });
      candidates.push({ email, name, fields });
    }

    if (candidates.length === 0) {
      return res.json({ imported: 0, skipped: { invalid, duplicate, overCap: 0 } });
    }

    const existingRows = await db
      .select({ email: waitlistSubscribers.email })
      .from(waitlistSubscribers)
      .where(
        and(
          eq(waitlistSubscribers.waitlistId, waitlist.id),
          inArray(
            waitlistSubscribers.email,
            candidates.map((row) => row.email),
          ),
        ),
      );
    const existing = new Set(existingRows.map((row) => row.email));
    const fresh = candidates.filter((row) => {
      if (existing.has(row.email)) {
        duplicate++;
        return false;
      }
      return true;
    });

    const counts = await countSubscribers(waitlist.id);
    const plan = await planForProject(waitlist.projectId);
    const cap = effectiveSignupCap(plan, waitlist);
    const remaining = cap === null ? fresh.length : Math.max(0, cap - counts.total);
    const accepted = fresh.slice(0, remaining);
    const overCap = fresh.length - accepted.length;

    let imported: WaitlistSubscriber[] = [];
    if (accepted.length > 0) {
      imported = await db.transaction(async (tx) => {
        // Serialise with public signups so positions never collide.
        await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${waitlist.id}))`);
        const [maxRow] = await tx
          .select({
            max: sql<number>`COALESCE(MAX(GREATEST(${waitlistSubscribers.joinOrder}, ${waitlistSubscribers.position})), 0)`.mapWith(Number),
          })
          .from(waitlistSubscribers)
          .where(eq(waitlistSubscribers.waitlistId, waitlist.id));
        let position = maxRow?.max ?? 0;
        const inserted = await tx
          .insert(waitlistSubscribers)
          .values(
            accepted.map((row) => ({
              waitlistId: waitlist.id,
              email: row.email,
              name: row.name,
              fields: row.fields,
              position: ++position,
              joinOrder: position,
              referralCode: generateReferralCode(),
              source: "csv-import",
              status: "confirmed",
              confirmedAt: new Date(),
              unsubscribeToken: generateToken(),
            })),
          )
          .onConflictDoNothing()
          .returning();
        return inserted;
      });

      // A CSV import is an owner action, not a member signup. Suppress automatic
      // mail; the owner can approve members or resend access deliberately.
      if (imported.length > 0) {
        await autoPauseWaitlistIfFull(waitlist);
        await recalculateWaitlistPositions(waitlist.id);
        invalidatePublicWaitlist(waitlist.id);
        runAfterResponse("csv member sync", async () => {
          for (const row of imported) {
            await syncWaitlistSubscriber(row, waitlist.projectId);
          }
        });
      }
    }

    return res.json({ imported: imported.length, skipped: { invalid, duplicate, overCap } });
  });

  app.get("/api/waitlists/:id/subscribers/:subscriberId", apiRateLimiter, requireAuth, async (req, res) => {
    await ready();
    const waitlist = await getAccessibleWaitlist(req, res);
    if (!waitlist) return;

    const subscriber = await getSubscriber(waitlist.id, req.params.subscriberId);
    if (!subscriber) return res.status(404).json({ message: "Member not found" });

    const referrals = await referralCountFor(waitlist.id, subscriber.referralCode);
    let referrerEmail: string | null = null;
    if (subscriber.referredBy) {
      const [referrer] = await db
        .select({ email: waitlistSubscribers.email })
        .from(waitlistSubscribers)
        .where(
          and(
            eq(waitlistSubscribers.waitlistId, waitlist.id),
            eq(waitlistSubscribers.referralCode, subscriber.referredBy),
          ),
        )
        .limit(1);
      referrerEmail = referrer?.email ?? null;
    }
    const referred = await db
      .select({ email: waitlistSubscribers.email, status: waitlistSubscribers.status, createdAt: waitlistSubscribers.createdAt })
      .from(waitlistSubscribers)
      .where(
        and(
          eq(waitlistSubscribers.waitlistId, waitlist.id),
          eq(waitlistSubscribers.referredBy, subscriber.referralCode),
        ),
      )
      .orderBy(desc(waitlistSubscribers.createdAt))
      .limit(50);

    /* The member's community contributions. Feed posts/comments reference the
       community-scoped member account, matched to the waitlist row by email. */
    const [account] = waitlist.communityId
      ? await db
          .select({ id: subscriberAccounts.id, avatarUrl: subscriberAccounts.avatarUrl })
          .from(subscriberAccounts)
          .where(
            and(
              eq(subscriberAccounts.communityId, waitlist.communityId),
              sql`lower(${subscriberAccounts.email}) = ${subscriber.email.toLowerCase()}`,
            ),
          )
          .limit(1)
      : [];

    let memberPosts: {
      id: string;
      title: string;
      body: string;
      tag: string;
      votes: number;
      pinned: boolean;
      anonymous: boolean;
      commentCount: number;
      createdAt: Date;
    }[] = [];
    let memberComments: {
      id: string;
      body: string;
      createdAt: Date;
      postId: string;
      postTitle: string;
    }[] = [];
    if (waitlist.communityId && account) {
      const postRows = await db
        .select({
          id: communityPosts.id,
          title: communityPosts.title,
          body: communityPosts.body,
          tag: communityPosts.tag,
          votes: communityPosts.votes,
          pinned: communityPosts.pinned,
          anonymous: communityPosts.anonymous,
          createdAt: communityPosts.createdAt,
        })
        .from(communityPosts)
        .where(
          and(
            eq(communityPosts.communityId, waitlist.communityId),
            eq(communityPosts.subscriberId, account.id),
            or(
              isNull(communityPosts.scheduledAt),
              lte(communityPosts.scheduledAt, new Date()),
            ),
          ),
        )
        .orderBy(desc(communityPosts.createdAt))
        .limit(50);

      const postIds = postRows.map((post) => post.id);
      const commentCounts = postIds.length
        ? await db
            .select({
              postId: communityPostComments.postId,
              count: sql<number>`count(*)::int`,
            })
            .from(communityPostComments)
            .where(inArray(communityPostComments.postId, postIds))
            .groupBy(communityPostComments.postId)
        : [];
      const commentCountByPost = new Map(commentCounts.map((row) => [row.postId, row.count]));
      memberPosts = postRows.map((post) => ({
        ...post,
        commentCount: commentCountByPost.get(post.id) ?? 0,
      }));

      memberComments = await db
        .select({
          id: communityPostComments.id,
          body: communityPostComments.body,
          createdAt: communityPostComments.createdAt,
          postId: communityPosts.id,
          postTitle: communityPosts.title,
        })
        .from(communityPostComments)
        .innerJoin(communityPosts, eq(communityPosts.id, communityPostComments.postId))
        .where(
          and(
            eq(communityPosts.communityId, waitlist.communityId),
            eq(communityPostComments.subscriberId, account.id),
          ),
        )
        .orderBy(desc(communityPostComments.createdAt))
        .limit(50);
    }

    return res.json({
      ...withoutSubscriberSecrets(subscriber),
      referrals,
      effectivePosition: subscriber.position,
      referrerEmail,
      referred,
      avatarUrl: account?.avatarUrl ?? null,
      communityPosts: memberPosts,
      communityComments: memberComments,
    });
  });

  app.patch("/api/waitlists/:id/subscribers/:subscriberId", apiRateLimiter, requireAuth, async (req, res) => {
    await ready();
    const waitlist = await getAccessibleWaitlist(req, res, true);
    if (!waitlist) return;
    const subscriber = await getSubscriber(waitlist.id, req.params.subscriberId);
    if (!subscriber) return res.status(404).json({ message: "Member not found" });

    const parsed = z
      .object({
        status: subscriberStatusSchema.optional(),
        name: z.string().trim().max(120).nullable().optional(),
      })
      .safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ message: "Invalid request" });

    const patch: Partial<WaitlistSubscriber> = {};
    if (parsed.data.name !== undefined) patch.name = parsed.data.name;
    if (parsed.data.status) {
      patch.status = parsed.data.status;
      if (parsed.data.status === "confirmed") {
        patch.confirmedAt = subscriber.confirmedAt ?? new Date();
        patch.unsubscribedAt = null;
        patch.confirmTokenExpiresAt = null;
      }
      if (parsed.data.status === "unsubscribed") {
        patch.unsubscribedAt = new Date();
      }
      if (parsed.data.status === "pending") {
        patch.confirmedAt = null;
        patch.unsubscribedAt = null;
      }
    }

    const [updated] = await db
      .update(waitlistSubscribers)
      .set(patch)
      .where(eq(waitlistSubscribers.id, subscriber.id))
      .returning();
    if (updated) void syncWaitlistSubscriber(updated, waitlist.projectId);

    let rankedPosition: number | undefined;
    if (updated && parsed.data.status) {
      const positions = await recalculateWaitlistPositions(waitlist.id);
      rankedPosition = positions.get(updated.id);
      invalidatePublicWaitlist(waitlist.id);
    }

    if (parsed.data.status === "unsubscribed" && waitlist.communityId) {
      await removeCommunityMember(waitlist.communityId, subscriber.email);
      void invalidatePublicCommunityForProject(waitlist.projectId).catch(() => {});
    }

    return res.json({
      ...withoutSubscriberSecrets(updated),
      position: rankedPosition ?? updated?.position,
    });
  });

  app.post("/api/waitlists/:id/subscribers/:subscriberId/resend", apiRateLimiter, requireAuth, async (req, res) => {
    await ready();
    const waitlist = await getAccessibleWaitlist(req, res, true);
    if (!waitlist) return;
    const subscriber = await getSubscriber(waitlist.id, req.params.subscriberId);
    if (!subscriber) return res.status(404).json({ message: "Member not found" });

    const config = normalizeWaitlistConfig(waitlist.config, normalizeTemplate(waitlist.template), waitlist.name);
    let target = subscriber;
    if (subscriber.status !== "confirmed") {
      const [rotated] = await db
        .update(waitlistSubscribers)
        .set({
          confirmToken: generateConfirmationCode(),
          confirmTokenExpiresAt: new Date(nowMs() + WAITLIST_CONFIRMATION_TTL_HOURS * 3600_000),
        })
        .where(eq(waitlistSubscribers.id, subscriber.id))
        .returning();
      if (rotated) target = rotated;
    }
    const sent = target.status === "confirmed"
      ? await sendConfirmedEmail(req, waitlist, target, config.brand.name, config.brand.accent)
      : await sendConfirmationEmail(req, waitlist, target, config.brand.name, config.brand.accent);

    return res.json({ sent });
  });

  app.delete("/api/waitlists/:id/subscribers/:subscriberId", apiRateLimiter, requireAuth, async (req, res) => {
    await ready();
    const waitlist = await getAccessibleWaitlist(req, res, true);
    if (!waitlist) return;
    const subscriber = await getSubscriber(waitlist.id, req.params.subscriberId);
    if (!subscriber) return res.status(404).json({ message: "Member not found" });
    await db.delete(waitlistSubscribers).where(eq(waitlistSubscribers.id, subscriber.id));
    await recalculateWaitlistPositions(waitlist.id);
    invalidatePublicWaitlist(waitlist.id);
    return res.json({ ok: true });
  });

  app.get("/api/subscribers", apiRateLimiter, requireAuth, async (req, res) => {
    await ready();
    const projectId = await resolveProject(req, res, req.query.projectId as string | undefined);
    if (!projectId) return;

    const parsed = subscriberListQuerySchema
      .extend({ waitlistId: z.string().uuid().optional() })
      .safeParse(req.query);
    if (!parsed.success) return res.status(400).json({ message: "Invalid query" });
    const { status, communityStatus, q, sort, page, limit, waitlistId } = parsed.data;

    const conditions = [eq(waitlists.projectId, projectId)];
    if (waitlistId) conditions.push(eq(waitlists.id, waitlistId));
    if (status) conditions.push(eq(waitlistSubscribers.status, status));
    if (communityStatus) conditions.push(eq(waitlistSubscribers.communityStatus, communityStatus));
    if (q) {
      const like = `%${q.replace(/[%_]/g, (m) => `\\${m}`)}%`;
      conditions.push(
        sql`(${waitlistSubscribers.email} ilike ${like} or coalesce(${waitlistSubscribers.name}, '') ilike ${like})`,
      );
    }
    const where = and(...conditions);

    const [{ total }] = await db
      .select({ total: sql<number>`count(*)::int` })
      .from(waitlistSubscribers)
      .innerJoin(waitlists, eq(waitlists.id, waitlistSubscribers.waitlistId))
      .where(where);

    const rows = await db
      .select({
        id: waitlistSubscribers.id,
        waitlistId: waitlistSubscribers.waitlistId,
        waitlistName: waitlists.name,
        waitlistSlug: waitlists.slug,
        email: waitlistSubscribers.email,
        name: waitlistSubscribers.name,
        fields: waitlistSubscribers.fields,
        position: waitlistSubscribers.position,
        referralCode: waitlistSubscribers.referralCode,
        referredBy: waitlistSubscribers.referredBy,
        status: waitlistSubscribers.status,
        confirmedAt: waitlistSubscribers.confirmedAt,
        communityId: waitlists.communityId,
        communityStatus: waitlistSubscribers.communityStatus,
        communityRejectionReason: waitlistSubscribers.communityRejectionReason,
        communityJoinedAt: waitlistSubscribers.communityJoinedAt,
        createdAt: waitlistSubscribers.createdAt,
        avatarUrl: subscriberAccounts.avatarUrl,
      })
      .from(waitlistSubscribers)
      .innerJoin(waitlists, eq(waitlists.id, waitlistSubscribers.waitlistId))
      .leftJoin(
        subscriberAccounts,
        and(
          eq(subscriberAccounts.communityId, waitlists.communityId),
          eq(
            sql`lower(${subscriberAccounts.email})`,
            sql`lower(${waitlistSubscribers.email})`,
          ),
        ),
      )
      .where(where)
      .orderBy(
        sort === "oldest"
          ? sql`${waitlistSubscribers.createdAt} asc`
          : sort === "position"
            ? sql`${waitlistSubscribers.position} asc`
            : sql`${waitlistSubscribers.createdAt} desc`,
      )
      .limit(limit)
      .offset((page - 1) * limit);

    const [counts] = await db
      .select({
        confirmed: sql<number>`count(*) filter (where ${waitlistSubscribers.status} = 'confirmed')::int`,
        pending: sql<number>`count(*) filter (where ${waitlistSubscribers.status} = 'pending')::int`,
        unsubscribed: sql<number>`count(*) filter (where ${waitlistSubscribers.status} = 'unsubscribed')::int`,
        communityPending: sql<number>`count(*) filter (where ${waitlistSubscribers.communityStatus} = 'pending')::int`,
        communityApproved: sql<number>`count(*) filter (where ${waitlistSubscribers.communityStatus} = 'approved')::int`,
        communityRejected: sql<number>`count(*) filter (where ${waitlistSubscribers.communityStatus} = 'rejected')::int`,
      })
      .from(waitlistSubscribers)
      .innerJoin(waitlists, eq(waitlists.id, waitlistSubscribers.waitlistId))
      .where(eq(waitlists.projectId, projectId));

    return res.json({
      rows,
      total: Number(total ?? 0),
      page,
      limit,
      hasMore: (page - 1) * limit + rows.length < Number(total ?? 0),
      counts: {
        confirmed: Number(counts?.confirmed ?? 0),
        pending: Number(counts?.pending ?? 0),
        unsubscribed: Number(counts?.unsubscribed ?? 0),
      },
      communityCounts: {
        pending: Number(counts?.communityPending ?? 0),
        approved: Number(counts?.communityApproved ?? 0),
        rejected: Number(counts?.communityRejected ?? 0),
      },
    });
  });

  /**
   * Project-scoped subscriber removal. The subscribers page lists people
   * across every waitlist in a workspace, so the delete must not depend on a
   * waitlist id being present in the client — it resolves the subscriber
   * against the caller's accessible project instead.
   */
  app.delete("/api/subscribers/:subscriberId", apiRateLimiter, requireAuth, async (req, res) => {
    await ready();
    const projectId = await resolveProjectWriter(req, res, req.query.projectId as string | undefined);
    if (!projectId) return;

    const parsed = z.string().uuid().safeParse(req.params.subscriberId);
    if (!parsed.success) return res.status(404).json({ message: "Member not found" });

    const [subscriber] = await db
      .select({ id: waitlistSubscribers.id, waitlistId: waitlistSubscribers.waitlistId })
      .from(waitlistSubscribers)
      .innerJoin(waitlists, eq(waitlists.id, waitlistSubscribers.waitlistId))
      .where(and(eq(waitlistSubscribers.id, parsed.data), eq(waitlists.projectId, projectId)))
      .limit(1);
    if (!subscriber) return res.status(404).json({ message: "Member not found" });

    await db.delete(waitlistSubscribers).where(eq(waitlistSubscribers.id, subscriber.id));
    await recalculateWaitlistPositions(subscriber.waitlistId);
    invalidatePublicWaitlist(subscriber.waitlistId);
    return res.json({ ok: true });
  });

  app.get("/api/projects/waitlist-stats", apiRateLimiter, requireAuth, async (req, res) => {
    await ready();
    const projectId = await resolveProject(req, res, req.query.projectId as string | undefined);
    if (!projectId) return;

    const [waitlistAggResult, subscriberAggResult, recent, series] = await Promise.all([
      db
        .select({
          total: sql<number>`count(*)::int`,
          published: sql<number>`count(*) filter (where ${waitlists.status} = 'published')::int`,
        })
        .from(waitlists)
        .where(eq(waitlists.projectId, projectId)),
      db
        .select({
          total: sql<number>`count(*) filter (where ${waitlistSubscribers.status} <> 'unsubscribed')::int`,
          confirmed: sql<number>`count(*) filter (where ${waitlistSubscribers.status} = 'confirmed')::int`,
          pending: sql<number>`count(*) filter (where ${waitlistSubscribers.status} = 'pending')::int`,
          last7Days: sql<number>`count(*) filter (where ${waitlistSubscribers.createdAt} >= now() - interval '7 days' and ${waitlistSubscribers.status} <> 'unsubscribed')::int`,
          referred: sql<number>`count(*) filter (where ${waitlistSubscribers.referredBy} is not null and ${waitlistSubscribers.status} = 'confirmed')::int`,
          inReview: sql<number>`count(*) filter (where ${waitlistSubscribers.communityStatus} = 'pending')::int`,
          members: sql<number>`count(*) filter (where ${waitlistSubscribers.communityStatus} = 'approved')::int`,
          declined: sql<number>`count(*) filter (where ${waitlistSubscribers.communityStatus} = 'rejected')::int`,
        })
        .from(waitlistSubscribers)
        .innerJoin(waitlists, eq(waitlists.id, waitlistSubscribers.waitlistId))
        .where(eq(waitlists.projectId, projectId)),
      db
        .select({
          id: waitlistSubscribers.id,
          email: waitlistSubscribers.email,
          name: waitlistSubscribers.name,
          status: waitlistSubscribers.status,
          position: waitlistSubscribers.position,
          createdAt: waitlistSubscribers.createdAt,
          waitlistName: waitlists.name,
          waitlistSlug: waitlists.slug,
          waitlistId: waitlists.id,
        })
        .from(waitlistSubscribers)
        .innerJoin(waitlists, eq(waitlists.id, waitlistSubscribers.waitlistId))
        .where(eq(waitlists.projectId, projectId))
        .orderBy(desc(waitlistSubscribers.createdAt))
        .limit(8),
      db.execute<{
        day: string;
        subscribers: number;
        referred: number;
        waitlists: number;
      }>(sql`
        with days as (
          select generate_series(
            date_trunc('day', now()) - interval '6 days',
            date_trunc('day', now()),
            interval '1 day'
          ) as day
        ),
        signup_counts as (
          select
            date_trunc('day', s.created_at) as day,
            count(*) filter (where s.status <> 'unsubscribed')::int as subscribers,
            count(*) filter (where s.referred_by is not null)::int as referred
          from members s
          join waitlists w on w.id = s.waitlist_id
          where w.project_id = ${projectId}
            and s.created_at >= date_trunc('day', now()) - interval '6 days'
          group by 1
        ),
        waitlist_counts as (
          select
            date_trunc('day', w.created_at) as day,
            count(*)::int as waitlists
          from waitlists w
          where w.project_id = ${projectId}
            and w.created_at >= date_trunc('day', now()) - interval '6 days'
          group by 1
        )
        select
          to_char(d.day, 'YYYY-MM-DD') as day,
          coalesce(s.subscribers, 0) as subscribers,
          coalesce(s.referred, 0) as referred,
          coalesce(w.waitlists, 0) as waitlists
        from days d
        left join signup_counts s on s.day = d.day
        left join waitlist_counts w on w.day = d.day
        order by d.day
      `),
    ]);
    const [waitlistAgg] = waitlistAggResult;
    const [subscriberAgg] = subscriberAggResult;

    return res.json({
      waitlists: { total: Number(waitlistAgg?.total ?? 0), published: Number(waitlistAgg?.published ?? 0) },
      series: series.rows,
      subscribers: {
        total: Number(subscriberAgg?.total ?? 0),
        confirmed: Number(subscriberAgg?.confirmed ?? 0),
        pending: Number(subscriberAgg?.pending ?? 0),
        last7Days: Number(subscriberAgg?.last7Days ?? 0),
        referred: Number(subscriberAgg?.referred ?? 0),
        inReview: Number(subscriberAgg?.inReview ?? 0),
        members: Number(subscriberAgg?.members ?? 0),
        declined: Number(subscriberAgg?.declined ?? 0),
      },
      recent,
    });
  });

  const ANALYTICS_RANGE_DAYS = { "7d": 7, "30d": 30, "90d": 90 } as const;
  const analyticsQuerySchema = z.object({
    range: z.enum(["7d", "30d", "90d"]).optional().default("30d"),
    waitlistId: z.string().uuid().optional(),
  });

  app.get("/api/projects/analytics", apiRateLimiter, requireAuth, async (req, res) => {
    await ready();
    const projectId = await resolveProject(req, res, req.query.projectId as string | undefined);
    if (!projectId) return;
    if (!planIncludesFeature(await planForProject(projectId), "memberAnalytics")) {
      return res.status(403).json({
        message: "Member analytics are available on Basic and above.",
      });
    }

    const parsed = analyticsQuerySchema.safeParse(req.query);
    if (!parsed.success) return res.status(400).json({ message: "Invalid query" });
    const { range, waitlistId } = parsed.data;
    const days = ANALYTICS_RANGE_DAYS[range];

    const scope = [eq(waitlists.projectId, projectId)];
    if (waitlistId) scope.push(eq(waitlists.id, waitlistId));
    const scopeWhere = and(...scope);

    const rangeStart = sql`(date_trunc('day', now()) - make_interval(days => ${days - 1}))`;
    const previousStart = sql`(date_trunc('day', now()) - make_interval(days => ${days * 2 - 1}))`;

    const [subscriberTotals] = await db
      .select({
        total: sql<number>`count(*) filter (where ${waitlistSubscribers.status} <> 'unsubscribed')::int`,
        confirmed: sql<number>`count(*) filter (where ${waitlistSubscribers.status} = 'confirmed')::int`,
        pending: sql<number>`count(*) filter (where ${waitlistSubscribers.status} = 'pending')::int`,
        unsubscribed: sql<number>`count(*) filter (where ${waitlistSubscribers.status} = 'unsubscribed')::int`,
        referred: sql<number>`count(*) filter (where ${waitlistSubscribers.referredBy} is not null and ${waitlistSubscribers.status} = 'confirmed')::int`,
        newInRange: sql<number>`count(*) filter (where ${waitlistSubscribers.createdAt} >= ${rangeStart} and ${waitlistSubscribers.status} <> 'unsubscribed')::int`,
        newConfirmedInRange: sql<number>`count(*) filter (where ${waitlistSubscribers.createdAt} >= ${rangeStart} and ${waitlistSubscribers.status} = 'confirmed')::int`,
        newReferredInRange: sql<number>`count(*) filter (where ${waitlistSubscribers.createdAt} >= ${rangeStart} and ${waitlistSubscribers.referredBy} is not null)::int`,
        newPrevious: sql<number>`count(*) filter (where ${waitlistSubscribers.createdAt} >= ${previousStart} and ${waitlistSubscribers.createdAt} < ${rangeStart} and ${waitlistSubscribers.status} <> 'unsubscribed')::int`,
      })
      .from(waitlistSubscribers)
      .innerJoin(waitlists, eq(waitlists.id, waitlistSubscribers.waitlistId))
      .where(scopeWhere);

    const [waitlistTotals] = await db
      .select({
        total: sql<number>`count(*)::int`,
        published: sql<number>`count(*) filter (where ${waitlists.status} = 'published')::int`,
      })
      .from(waitlists)
      .where(eq(waitlists.projectId, projectId));

    const series = await db.execute<{ day: string; signups: number; confirmed: number }>(sql`
      with days as (
        select generate_series(
          date_trunc('day', now()) - make_interval(days => ${days - 1}),
          date_trunc('day', now()),
          interval '1 day'
        ) as day
      ),
      signup_counts as (
        select
          date_trunc('day', s.created_at) as day,
          count(*) filter (where s.status <> 'unsubscribed')::int as signups,
          count(*) filter (where s.status = 'confirmed')::int as confirmed
        from members s
        join waitlists w on w.id = s.waitlist_id
        where w.project_id = ${projectId}
          ${waitlistId ? sql`and w.id = ${waitlistId}` : sql``}
          and s.created_at >= date_trunc('day', now()) - make_interval(days => ${days - 1})
        group by 1
      )
      select
        to_char(d.day, 'YYYY-MM-DD') as day,
        coalesce(s.signups, 0) as signups,
        coalesce(s.confirmed, 0) as confirmed
      from days d
      left join signup_counts s on s.day = d.day
      order by d.day
    `);

    const newInRangeExpr = sql`count(*) filter (where ${waitlistSubscribers.createdAt} >= ${rangeStart} and ${waitlistSubscribers.status} <> 'unsubscribed')`;

    const breakdown = await db
      .select({
        id: waitlists.id,
        name: waitlists.name,
        slug: waitlists.slug,
        status: waitlists.status,
        confirmed: sql<number>`count(*) filter (where ${waitlistSubscribers.status} = 'confirmed')::int`,
        pending: sql<number>`count(*) filter (where ${waitlistSubscribers.status} = 'pending')::int`,
        unsubscribed: sql<number>`count(*) filter (where ${waitlistSubscribers.status} = 'unsubscribed')::int`,
        newInRange: sql<number>`${newInRangeExpr}::int`,
        referred: sql<number>`count(*) filter (where ${waitlistSubscribers.referredBy} is not null and ${waitlistSubscribers.status} = 'confirmed')::int`,
      })
      .from(waitlists)
      .leftJoin(waitlistSubscribers, eq(waitlistSubscribers.waitlistId, waitlists.id))
      .where(scopeWhere)
      .groupBy(waitlists.id)
      .orderBy(
        desc(newInRangeExpr),
        desc(sql`count(*) filter (where ${waitlistSubscribers.status} = 'confirmed')`),
      );

    const totals = subscriberTotals ?? {
      total: 0, confirmed: 0, pending: 0, unsubscribed: 0, referred: 0,
      newInRange: 0, newConfirmedInRange: 0, newReferredInRange: 0, newPrevious: 0,
    };

    return res.json({
      range: { key: range, days },
      waitlists: { total: Number(waitlistTotals?.total ?? 0), published: Number(waitlistTotals?.published ?? 0) },
      subscribers: {
        total: Number(totals.total),
        confirmed: Number(totals.confirmed),
        pending: Number(totals.pending),
        unsubscribed: Number(totals.unsubscribed),
        referred: Number(totals.referred),
        newInRange: Number(totals.newInRange),
        newConfirmedInRange: Number(totals.newConfirmedInRange),
        newReferredInRange: Number(totals.newReferredInRange),
        newPrevious: Number(totals.newPrevious),
      },
      series: series.rows,
      breakdown,
    });
  });

  /* ── Public ────────────────────────────────────────────────────────────── */

  app.get("/api/public/workspaces/:workspaceSlug/waitlists/:slug", publicRateLimiter, async (req, res) => {
    const body = await getPublicWaitlistPayload(String(req.params.workspaceSlug), String(req.params.slug));
    if (!body) return res.status(404).json({ message: "This waitlist is not available" });
    res.set("Cache-Control", "public, s-maxage=30, stale-while-revalidate=120");
    res.set("X-Rocko-Cache", "public");
    return res.json(body);
  });

  app.post("/api/public/workspaces/:workspaceSlug/waitlists/:slug/subscribe", subscribeRateLimiter, async (req, res) => {
    await ready();
    const workspaceSlug = String(req.params.workspaceSlug).toLowerCase();
    // Slugs are stored lowercase; a mixed-case URL renders but would 404 here.
    const slug = String(req.params.slug).toLowerCase();
    const publicRow = await loadWaitlistByPublicPath(workspaceSlug, slug);
    const waitlist = publicRow?.waitlist;
    if (!waitlist || waitlist.status === "draft") {
      return res.status(404).json({ message: "This waitlist is not available" });
    }

    // Paused and over-cap lists must not collect new signups.
    {
      const counts = await countSubscribers(waitlist.id);
      const plan = await planForProject(waitlist.projectId);
      const state = waitlistSignupState(
        waitlist.status,
        counts.total,
        effectiveSignupCap(plan, waitlist),
      );
      if (state !== "open") {
        if (state === "full" && waitlist.maxSignups) {
          void autoPauseWaitlistIfFull(waitlist);
        }
        return res.status(403).json({
          code: state,
          message:
            state === "full"
              ? "This waitlist is full, no more spots are available."
              : state === "closed"
                ? "This waitlist is permanently closed."
                : "Signups are paused for this waitlist.",
        });
      }
    }

    const parsed = subscribeSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ message: "Invalid submission" });
    }
    if (parsed.data.company_website && parsed.data.company_website.trim().length > 0) {
      // Honeypot: pretend it worked so the bot moves on.
      const counts = await countSubscribers(waitlist.id);
      const result: WaitlistSubscribeResult = {
        pending: true,
        message: "Check your inbox to verify your email.",
        subscriberCount: counts.confirmed,
      };
      return res.json(result);
    }

    const template = normalizeTemplate(waitlist.template);
    const config = normalizeWaitlistConfig(waitlist.config, template, waitlist.name);
    const values = parsed.data.values ?? {};

    const errors: Record<string, string> = {};
    const cleanValues: Record<string, string> = {};
    for (const field of config.form.fields) {
      const raw = String(values[field.key] ?? "")
        .trim()
        .slice(0, field.type === "longtext" ? 2000 : 300);
      if (field.required && !raw) {
        errors[field.key] = `${field.label} is required`;
        continue;
      }
      if (raw && field.type === "email" && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(raw)) {
        errors[field.key] = "Enter a valid email address";
        continue;
      }
      if (raw && field.type === "url" && !/^https?:\/\//i.test(raw)) {
        errors[field.key] = "Enter a valid URL (https://...)";
        continue;
      }
      if (raw && field.type === "select" && field.options?.length && !field.options.includes(raw)) {
        errors[field.key] = "Choose one of the available options";
        continue;
      }
      if (raw) cleanValues[field.key] = raw;
    }

    const email = (cleanValues.email ?? "").toLowerCase();
    if (!email && !errors.email) {
      errors.email = "Email is required";
    }
    if (Object.keys(errors).length > 0 || !email) {
      return res.status(400).json({ message: "Please check the form", errors });
    }

    // The workspace team owns this list. Blocking their emails here also
    // covers signed-out owners and staff, not just the current browser session.
    const [ownerRow] = await db
      .select({ email: users.email, ownerId: projects.ownerId })
      .from(projects)
      .innerJoin(users, eq(users.id, projects.ownerId))
      .where(eq(projects.id, waitlist.projectId))
      .limit(1);
    const [teamRow] = await db
      .select({ id: projectMembers.id })
      .from(projectMembers)
      .where(
        and(
          eq(projectMembers.projectId, waitlist.projectId),
          eq(sql`lower(${projectMembers.email})`, email),
          eq(projectMembers.status, "active"),
        ),
      )
      .limit(1);
    if (ownerRow?.email?.trim().toLowerCase() === email || teamRow) {
      return res.status(400).json({
        message: "Please check the form",
        errors: {
          email: "You're part of this workspace, so you can't join its waitlist with this email.",
        },
      });
    }

    // Throwaway inboxes are refused here, before any verification email goes
    // out. This check always runs; it is part of the signup contract.
    if (isDisposableAddress(email)) {
      return res.status(400).json({
        message: "Please check the form",
        errors: {
          email: "Temporary email addresses aren't accepted. Use a permanent address.",
        },
      });
    }

    const name = cleanValues.name?.trim() || null;
    const ipAddress = extractClientIp(req) || null;
    const userAgent = String(req.headers["user-agent"] ?? "").slice(0, 300);
    const referralInput = String(parsed.data.ref ?? "").trim().toLowerCase();

    const [counts, plan] = await Promise.all([
      countSubscribers(waitlist.id),
      planForProject(waitlist.projectId),
    ]);
    const cap = effectiveSignupCap(plan, waitlist);
    if (cap !== null && counts.total >= cap) {
      if (waitlist.maxSignups) void autoPauseWaitlistIfFull(waitlist);
      return res.status(403).json({ message: "This waitlist is full", code: "waitlist_full" });
    }

    const [existing] = await db
      .select()
      .from(waitlistSubscribers)
      .where(and(eq(waitlistSubscribers.waitlistId, waitlist.id), eq(waitlistSubscribers.email, email)))
      .limit(1);

    const respondPending = (extra?: Partial<WaitlistSubscribeResult>) => {
      // The public payload caches counts; a signup changes them.
      invalidatePublicWaitlist(waitlist.id);
      const result: WaitlistSubscribeResult = {
        pending: true,
        message: "Check your inbox to verify your email.",
        subscriberCount: counts.confirmed,
        ...extra,
      };
      return res.json(result);
    };

    if (existing) {
      // A confirmed member resubmitting the form is not a new signup and must
      // not trigger another receipt or sign-in email. Return their saved
      // position and let the page explain they are already on the list.
      if (existing.status === "confirmed") {
        invalidatePublicWaitlist(waitlist.id);
        const result: WaitlistSubscribeResult = {
          pending: false,
          duplicate: true,
          existing: true,
          message: "You're already on the list.",
          position: existing.position,
          referralCode: existing.referralCode,
          referralUrl: referralUrl(publicRow.project.slug, waitlist.slug, existing.referralCode),
          subscriberCount: counts.confirmed,
        };
        return res.json(result);
      }
      if (!canResend(existing.id)) {
        return respondPending({ existing: true });
      }
      const token = generateConfirmationCode();
      const [updated] = await db
        .update(waitlistSubscribers)
        .set({
          status: "pending",
          confirmToken: token,
          confirmTokenExpiresAt: new Date(nowMs() + WAITLIST_CONFIRMATION_TTL_HOURS * 3600_000),
          unsubscribedAt: null,
        })
        .where(eq(waitlistSubscribers.id, existing.id))
        .returning();
      if (updated) {
        void syncWaitlistSubscriber(updated, waitlist.projectId);
        if (!canDeliverMail()) {
          return res.json({ ...(await confirmAndBuildSubscribeResult(req, waitlist, updated)), existing: true });
        }
        deliverSubscriberEmailInBackground(req, waitlist, updated, config);
      }
      return respondPending({ existing: true });
    }

    // A member account already exists for this workspace. Point them at the
    // member sign-in instead of creating a second identity for the same email.
    // Existing subscribers are handled above, so resubmitting the same form
    // still reads as "already on the list".
    const [workspaceCommunity] = await db
      .select({ id: communities.id, slug: communities.slug })
      .from(communities)
      .where(eq(communities.projectId, waitlist.projectId))
      .limit(1);
    if (workspaceCommunity) {
      const account = await findMemberAccount(workspaceCommunity.id, email);
      if (account?.status === "active") {
        const counts = await countSubscribers(waitlist.id);
        return res.status(409).json({
          code: "email_in_use",
          message: "That email already has a member account. Sign in to continue.",
          email,
          signInUrl: workspaceSiteCommunityAuthUrl(workspaceSlug, workspaceCommunity.slug),
          subscriberCount: counts.confirmed,
        });
      }
    }

    let referredBy: string | null = null;
    if (referralInput && referralInput !== "self") {
      const [referrer] = await db
        .select({ referralCode: waitlistSubscribers.referralCode })
        .from(waitlistSubscribers)
        .where(
          and(
            eq(waitlistSubscribers.waitlistId, waitlist.id),
            eq(waitlistSubscribers.referralCode, referralInput),
          ),
        )
        .limit(1);
      if (referrer) referredBy = referrer.referralCode;
    }

    const token = generateConfirmationCode();
    const confirmTokenExpiresAt = new Date(nowMs() + WAITLIST_CONFIRMATION_TTL_HOURS * 3600_000);
    let created: WaitlistSubscriber | undefined;

    for (let attempt = 0; attempt < 5; attempt++) {
      const referralCode = generateReferralCode();
      try {
        created = await db.transaction(async (tx) => {
          // Serialise position assignment per waitlist so concurrent joins can't collide.
          await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${waitlist.id}))`);
          const [row] = await tx
            .insert(waitlistSubscribers)
            .values({
              waitlistId: waitlist.id,
              email,
              name,
              fields: cleanValues,
              position: sql`(SELECT COALESCE(MAX(GREATEST(${waitlistSubscribers.joinOrder}, ${waitlistSubscribers.position})), 0) + 1 FROM ${waitlistSubscribers} WHERE ${waitlistSubscribers.waitlistId} = ${waitlist.id})` as unknown as number,
              joinOrder: sql`(SELECT COALESCE(MAX(GREATEST(${waitlistSubscribers.joinOrder}, ${waitlistSubscribers.position})), 0) + 1 FROM ${waitlistSubscribers} WHERE ${waitlistSubscribers.waitlistId} = ${waitlist.id})` as unknown as number,
              referralCode,
              referredBy,
              source: userAgent,
              status: "pending",
              confirmToken: token,
              confirmTokenExpiresAt,
              unsubscribeToken: generateToken(),
              ipAddress,
            })
            .returning();
          return row;
        });
        break;
      } catch (error) {
        const code = (error as { code?: string })?.code;
        if (code === "23505" && attempt < 4) {
          const [raced] = await db
            .select()
            .from(waitlistSubscribers)
            .where(and(eq(waitlistSubscribers.waitlistId, waitlist.id), eq(waitlistSubscribers.email, email)))
            .limit(1);
          if (raced) {
            deliverSubscriberEmailInBackground(req, waitlist, raced, config);
            return respondPending({ existing: true });
          }
          continue;
        }
        console.error("[waitlists] subscribe failed:", error);
        return res.status(500).json({ message: "Could not join the waitlist. Please try again." });
      }
    }

    if (!created) {
      return res.status(500).json({ message: "Could not join the waitlist. Please try again." });
    }
    const subscriber = created;
    void syncWaitlistSubscriber(subscriber, waitlist.projectId);
    if (ownerRow?.ownerId) {
      void storage
        .createAuditLog(ownerRow.ownerId, "member.signup", `New signup on "${waitlist.name}"`, ipAddress ?? undefined)
        .catch(() => {});
    }

    // With no mail transport at all, double opt-in can never complete. Confirm
    // the signup up front so the visitor sees their real position instead of
    // being told to check an inbox that will never receive anything.
    if (!canDeliverMail()) {
      const result = await confirmAndBuildSubscribeResult(req, waitlist, subscriber);
      await autoPauseWaitlistIfFull(waitlist);
      return res.status(201).json(result);
    }

    // The row is committed and holds a position; answer the visitor now and
    // let the confirmation email go out in the background.
    deliverSubscriberEmailInBackground(req, waitlist, subscriber, config);
    invalidatePublicWaitlist(waitlist.id);
    const updatedCounts = await countSubscribers(waitlist.id);
    await autoPauseWaitlistIfFull(waitlist);
    const result: WaitlistSubscribeResult = {
      pending: true,
      message: "Check your inbox to verify your email.",
      subscriberCount: updatedCounts.confirmed,
    };
    return res.status(201).json(result);
  });

  app.post("/api/public/workspaces/:workspaceSlug/waitlists/:slug/confirm", subscribeRateLimiter, async (req, res) => {
    await ready();
    const workspaceSlug = String(req.params.workspaceSlug).toLowerCase();
    const slug = String(req.params.slug).toLowerCase();
    const token = String((req.body as { token?: string })?.token ?? "").trim();
    if (!token) return res.status(400).json({ message: "Missing token" });

    const publicRow = await loadWaitlistByPublicPath(workspaceSlug, slug);
    const waitlist = publicRow?.waitlist;
    if (!waitlist) return res.status(404).json({ message: "This waitlist is not available" });

    const attemptKey = confirmAttemptKey(waitlist.id, extractClientIp(req));
    if (confirmAttemptsExceeded(attemptKey)) {
      return res.status(429).json({
        message: "Too many attempts. Wait a few minutes, or request a new link.",
      });
    }

    const [subscriber] = await db
      .select()
      .from(waitlistSubscribers)
      .where(and(eq(waitlistSubscribers.waitlistId, waitlist.id), eq(waitlistSubscribers.confirmToken, token)))
      .limit(1);
    if (!subscriber) {
      registerConfirmFailure(attemptKey);
      return res.status(404).json({ message: "This link is not valid" });
    }
    confirmAttempts.delete(attemptKey);

    const wasConfirmed = subscriber.status === "confirmed";
    if (!wasConfirmed && subscriber.confirmTokenExpiresAt && subscriber.confirmTokenExpiresAt.getTime() < nowMs()) {
      return res.status(410).json({ message: "This confirmation code has expired" });
    }

    // Verification only proves the address already holds a position, so it
    // must never be blocked by a paused or full list.
    const config = normalizeWaitlistConfig(waitlist.config, normalizeTemplate(waitlist.template), waitlist.name);
    let current = subscriber;
    let communityResult: WaitlistConfirmResult["community"];
    if (!wasConfirmed) {
      const finalized = await finalizeSubscriberConfirmation(req, waitlist, subscriber, config);
      current = finalized.subscriber;
      communityResult = finalized.community;
    } else {
      const community = await loadPublishedCommunity(waitlist);
      if (community && current.communityStatus !== "none") {
        communityResult = communityResultFor(community, current, publicRow.project.slug);
      }
    }

    // Verification is a sign-in. Establish the board session now so the
    // application tracker or "Open community" action works immediately.
    const published = await loadPublishedCommunity(waitlist);
    if (published && !wasConfirmed) {
      const account = await ensurePasswordlessMemberAccount(
        published.id,
        current.email,
        current.name,
      );
      await establishSubscriberSession(req, account.id, account.sessionVersion ?? 0);
    }

    return res.json(
      await buildWaitlistConfirmResult(
        req,
        waitlist,
        publicRow.project.slug,
        current,
        communityResult,
        wasConfirmed,
      ),
    );
  });

  /** OTP verification for the public waitlist form. */
  app.post(
    "/api/public/workspaces/:workspaceSlug/waitlists/:slug/verify",
    subscribeRateLimiter,
    async (req, res) => {
      await ready();
      const workspaceSlug = String(req.params.workspaceSlug).toLowerCase();
      const slug = String(req.params.slug).toLowerCase();
      const email = String((req.body as { email?: string })?.email ?? "").trim().toLowerCase();
      const code = String((req.body as { code?: string })?.code ?? "").trim();
      if (!email || !/^\d{6}$/.test(code)) {
        return res.status(400).json({ message: "Enter the 6-digit code from your email" });
      }

      const publicRow = await loadWaitlistByPublicPath(workspaceSlug, slug);
      const waitlist = publicRow?.waitlist;
      if (!waitlist) return res.status(404).json({ message: "This waitlist is not available" });

      const attemptKey = confirmationAttemptKey(waitlist.id, email);
      if (confirmationAttemptsExceeded(attemptKey)) {
        return res.status(429).json({
          message: "Too many attempts. Request a new code or try again later.",
        });
      }
      const [subscriber] = await db
        .select()
        .from(waitlistSubscribers)
        .where(
          and(
            eq(waitlistSubscribers.waitlistId, waitlist.id),
            eq(waitlistSubscribers.email, email),
          ),
        )
        .limit(1);
      if (!subscriber) {
        registerConfirmationFailure(attemptKey);
        return res.status(400).json({ message: "That code doesn't match. Request a new one." });
      }
      if (subscriber.status === "confirmed") {
        return res.status(409).json({
          message: "This email is already verified. Sign in to continue.",
          code: "already_verified",
        });
      }
      if (
        !subscriber.confirmToken ||
        subscriber.confirmToken !== code
      ) {
        registerConfirmationFailure(attemptKey);
        if (confirmationAttemptsExceeded(attemptKey)) {
          return res.status(429).json({
            message: "Too many attempts. Request a new code or try again later.",
          });
        }
        return res.status(400).json({ message: "That code doesn't match. Try again." });
      }
      if (subscriber.confirmTokenExpiresAt && subscriber.confirmTokenExpiresAt.getTime() < nowMs()) {
        return res.status(410).json({ message: "This code has expired. Request a new one." });
      }

      const config = normalizeWaitlistConfig(
        waitlist.config,
        normalizeTemplate(waitlist.template),
        waitlist.name,
      );
      clearConfirmationFailures(attemptKey);
      const finalized = await finalizeSubscriberConfirmation(req, waitlist, subscriber, config);

      const published = await loadPublishedCommunity(waitlist);
      if (published) {
        const account = await ensurePasswordlessMemberAccount(
          published.id,
          finalized.subscriber.email,
          finalized.subscriber.name,
        );
        await establishSubscriberSession(req, account.id, account.sessionVersion ?? 0);
      }

      return res.json(
        await buildWaitlistConfirmResult(
          req,
          waitlist,
          publicRow.project.slug,
          finalized.subscriber,
          finalized.community,
          false,
        ),
      );
    },
  );

  /** Re-issues the waitlist verification code. Never reveals whether the address exists. */
  app.post(
    "/api/public/workspaces/:workspaceSlug/waitlists/:slug/verify/resend",
    subscribeRateLimiter,
    async (req, res) => {
      await ready();
      const workspaceSlug = String(req.params.workspaceSlug).toLowerCase();
      const slug = String(req.params.slug).toLowerCase();
      const email = String((req.body as { email?: string })?.email ?? "").trim().toLowerCase();
      if (!email) return res.status(400).json({ message: "Enter your email address" });

      const publicRow = await loadWaitlistByPublicPath(workspaceSlug, slug);
      const waitlist = publicRow?.waitlist;
      if (!waitlist) return res.status(404).json({ message: "This waitlist is not available" });

      const [subscriber] = await db
        .select()
        .from(waitlistSubscribers)
        .where(
          and(
            eq(waitlistSubscribers.waitlistId, waitlist.id),
            eq(waitlistSubscribers.email, email),
          ),
        )
        .limit(1);
      if (
        !subscriber ||
        subscriber.status === "confirmed" ||
        !canResend(subscriber.id)
      ) {
        return res.json({ ok: true });
      }

      const code = generateConfirmationCode();
      const nextExpiry = new Date(nowMs() + WAITLIST_CONFIRMATION_TTL_HOURS * 3600_000);
      const [updated] = await db
        .update(waitlistSubscribers)
        .set({ confirmToken: code, confirmTokenExpiresAt: nextExpiry })
        .where(eq(waitlistSubscribers.id, subscriber.id))
        .returning();
      if (!updated) {
        return res.json({
          ok: true,
          emailSent: false,
          reason: "A new code could not be prepared for this address.",
        });
      }
      if (!canDeliverMail()) {
        return res.json({
          ok: true,
          emailSent: false,
          reason: "Email delivery is not configured for this workspace.",
        });
      }
      const config = normalizeWaitlistConfig(
        waitlist.config,
        normalizeTemplate(waitlist.template),
        waitlist.name,
      );
      const emailSent = await sendConfirmationEmail(
        req,
        waitlist,
        updated,
        config.brand.name,
        config.brand.accent,
      );
      return res.json({
        ok: true,
        emailSent,
        reason: emailSent
          ? undefined
          : "The mail provider rejected the verification email. Check the sender domain and try again.",
      });
    },
  );

  /**
   * RFC 8058 one-click unsubscribe target. Mailbox providers POST here
   * directly from the List-Unsubscribe header; no body or session required.
   */
  app.post("/api/public/waitlists/unsubscribe/one-click", subscribeRateLimiter, async (req, res) => {
    await ready();
    const token = String(req.query.token ?? "").trim();
    if (!token) return res.status(400).send("Missing token");
    const [subscriber] = await db
      .select()
      .from(waitlistSubscribers)
      .where(eq(waitlistSubscribers.unsubscribeToken, token))
      .limit(1);
    if (!subscriber) return res.status(404).send("Unknown token");
    if (subscriber.status !== "unsubscribed") {
      await db
        .update(waitlistSubscribers)
        .set({ status: "unsubscribed", unsubscribedAt: new Date() })
        .where(eq(waitlistSubscribers.id, subscriber.id));
    }
    void syncWaitlistSubscriberById(subscriber.id);
    await recalculateWaitlistPositions(subscriber.waitlistId);
    invalidatePublicWaitlist(subscriber.waitlistId);
    const [waitlist] = await db
      .select({ projectId: waitlists.projectId, communityId: waitlists.communityId })
      .from(waitlists)
      .where(eq(waitlists.id, subscriber.waitlistId))
      .limit(1);
    if (waitlist?.communityId) {
      await removeCommunityMember(waitlist.communityId, subscriber.email);
      void invalidatePublicCommunityForProject(waitlist.projectId).catch(() => {});
    }
    return res.status(200).send("Unsubscribed");
  });

  app.post("/api/public/waitlists/unsubscribe", subscribeRateLimiter, async (req, res) => {
    await ready();
    const token = String((req.body as { token?: string })?.token ?? "").trim();
    if (!token) return res.status(400).json({ message: "Missing token" });

    const [subscriber] = await db
      .select()
      .from(waitlistSubscribers)
      .where(eq(waitlistSubscribers.unsubscribeToken, token))
      .limit(1);
    if (!subscriber) return res.status(404).json({ message: "This link is not valid" });

    const [waitlist] = await db.select().from(waitlists).where(eq(waitlists.id, subscriber.waitlistId)).limit(1);
    const config = waitlist
      ? normalizeWaitlistConfig(waitlist.config, normalizeTemplate(waitlist.template), waitlist.name)
      : null;

    const alreadyUnsubscribed = subscriber.status === "unsubscribed";
    if (!alreadyUnsubscribed) {
      await db
        .update(waitlistSubscribers)
        .set({ status: "unsubscribed", unsubscribedAt: new Date() })
        .where(eq(waitlistSubscribers.id, subscriber.id));
    }
    void syncWaitlistSubscriberById(subscriber.id);
    if (!alreadyUnsubscribed) {
      await recalculateWaitlistPositions(subscriber.waitlistId);
      invalidatePublicWaitlist(subscriber.waitlistId);
    }
    if (waitlist?.communityId) {
      await removeCommunityMember(waitlist.communityId, subscriber.email);
      void invalidatePublicCommunityForProject(waitlist.projectId).catch(() => {});
    }
    if (!alreadyUnsubscribed) {
      if (waitlist && config) {
        const project = await loadProjectMailContext(waitlist.projectId);
        const joinUrl = joinUrlFor(project?.slug ?? "", waitlist.slug);
        const logo = await projectEmailLogo(project, getPublicUrl(req));
        const email = buildWaitlistUnsubscribedEmail({
          brandName: config.brand.name,
          waitlistName: waitlist.name,
          accent: config.brand.accent,
          joinUrl,
          logoUrl: logo.logoUrl,
        });
        await sendWaitlistEmail({
          to: subscriber.email,
          ...email,
          attachments: logo.attachments,
          from: projectMailFrom(project, "waitlist") ?? undefined,
        });
      }
    }

    const result: WaitlistUnsubscribeResult = {
      message: alreadyUnsubscribed
        ? "You are already off this list."
        : "You have been removed from the list.",
      brandName: config?.brand.name ?? waitlist?.name ?? "Rocko",
      alreadyUnsubscribed,
    };
    return res.json(result);
  });

  /**
   * Legacy waitlist URLs. Before workspace-scoped links, /w/:slug was unique.
   * Keep old bookmarks, emails and cached clients working by forwarding to the
   * canonical workspace path when the slug still resolves to one workspace.
   */
  async function legacyWaitlistRedirect(req: Request, res: Response) {
    await ready();
    const slug = String(req.params.slug ?? "").toLowerCase();
    const rows = await db
      .select({ workspaceSlug: projects.slug })
      .from(waitlists)
      .innerJoin(projects, eq(projects.id, waitlists.projectId))
      .where(eq(waitlists.slug, slug))
      .limit(2);
    if (rows.length === 0) {
      return res.status(404).json({ message: "This waitlist is not available" });
    }
    if (rows.length > 1) {
      return res.status(409).json({
        message: "This waitlist name exists in more than one workspace. Open it from your workspace.",
      });
    }
    return res.redirect(
      307,
      `/api/public/workspaces/${encodeURIComponent(rows[0].workspaceSlug)}/waitlists/${encodeURIComponent(slug)}${req.path.endsWith("/subscribe") ? "/subscribe" : req.path.endsWith("/confirm") ? "/confirm" : ""}`,
    );
  }

  app.get("/api/public/waitlists/:slug", legacyWaitlistRedirect);
  app.post("/api/public/waitlists/:slug/subscribe", legacyWaitlistRedirect);
  app.post("/api/public/waitlists/:slug/confirm", legacyWaitlistRedirect);

  /* ── Authenticated: community applications ─────────────────────────────── */

  const communityReviewSchema = z.object({
    action: z.enum(["approve", "reject", "remove"]),
    reason: z.string().trim().max(500).optional(),
  });

  const subscriberBulkSchema = z.object({
    ids: z.array(z.string().uuid()).min(1).max(200),
    action: z.enum(["approve", "reject", "resend", "delete"]),
    reason: z.string().trim().max(500).optional(),
  });

  /**
   * Bulk actions for the applications queue: approve, decline, resend the
   * decision email (or delete the subscriber). Invalid or ineligible rows are
   * skipped and reported instead of failing the whole batch.
   */
  app.post(
    "/api/waitlists/:id/subscribers/bulk",
    apiRateLimiter,
    requireAuth,
    async (req, res) => {
      await ready();
      const waitlist = await getAccessibleWaitlist(req, res, true);
      if (!waitlist) return;

      const parsed = subscriberBulkSchema.safeParse(req.body);
      if (!parsed.success) return res.status(400).json({ message: "Invalid request" });

      const rows = await db
        .select()
        .from(waitlistSubscribers)
        .where(
          and(
            eq(waitlistSubscribers.waitlistId, waitlist.id),
            inArray(waitlistSubscribers.id, parsed.data.ids),
          ),
        );
      let skipped = parsed.data.ids.length - rows.length;

      if (parsed.data.action === "delete") {
        await db
          .delete(waitlistSubscribers)
          .where(
            and(
              eq(waitlistSubscribers.waitlistId, waitlist.id),
              inArray(waitlistSubscribers.id, parsed.data.ids),
            ),
          );
        return res.json({ updated: rows.length, skipped, emailSent: 0 });
      }

      const community = await loadPublishedCommunity(waitlist);
      if (!community) {
        return res.status(404).json({ message: "This waitlist is not linked to a published community" });
      }
      const config = normalizeCommunityConfig(community.config, community.name);
      const reviewerId = currentUser(req).id;

      let updated = 0;
      let emailSent = 0;
      for (const subscriber of rows) {
        if (subscriber.status !== "confirmed") {
          skipped++;
          continue;
        }
        if (parsed.data.action === "resend") {
          if (subscriber.communityStatus === "approved") {
            const sent = await sendCommunityMemberEmail(req, waitlist, community, subscriber, config, "approved");
            if (sent) emailSent++;
            updated++;
          } else if (subscriber.communityStatus === "rejected") {
            const sent = await sendCommunityRejectionEmail(
              req,
              community,
              subscriber,
              subscriber.communityRejectionReason,
            );
            if (sent) emailSent++;
            updated++;
          } else {
            skipped++;
          }
          continue;
        }
        const result = await applyCommunityDecision(
          req,
          waitlist,
          community,
          subscriber,
          parsed.data.action,
          parsed.data.reason,
          reviewerId,
        );
        updated++;
        if (result.emailSent) emailSent++;
      }

      return res.json({ updated, skipped, emailSent });
    },
  );

  app.post(
    "/api/waitlists/:id/subscribers/:subscriberId/community",
    apiRateLimiter,
    requireAuth,
    async (req, res) => {
      await ready();
      const waitlist = await getAccessibleWaitlist(req, res, true);
      if (!waitlist) return;
      const subscriber = await getSubscriber(waitlist.id, req.params.subscriberId);
      if (!subscriber) return res.status(404).json({ message: "Member not found" });

      const parsed = communityReviewSchema.safeParse(req.body);
      if (!parsed.success) return res.status(400).json({ message: "Invalid request" });

      const community = await loadPublishedCommunity(waitlist);
      if (!community) {
        return res.status(404).json({ message: "This waitlist is not linked to a published community" });
      }
      if (subscriber.status !== "confirmed") {
        return res.status(409).json({ message: "The member must verify their email first" });
      }

      const result = await applyCommunityDecision(
        req,
        waitlist,
        community,
        subscriber,
        parsed.data.action,
        parsed.data.reason,
        currentUser(req).id,
      );
      const workspaceSlug = await workspaceSlugFor(waitlist);
      return res.json({
        subscriber: result.subscriber,
        emailSent: result.emailSent,
        ...(parsed.data.action === "approve"
          ? { community: communityResultFor(community, result.subscriber, workspaceSlug) }
          : {}),
      });
    },
  );

  /** Re-sends the latest decision mail (welcome or rejection). */
  app.post(
    "/api/waitlists/:id/subscribers/:subscriberId/community/resend",
    apiRateLimiter,
    requireAuth,
    async (req, res) => {
      await ready();
      const waitlist = await getAccessibleWaitlist(req, res, true);
      if (!waitlist) return;
      const subscriber = await getSubscriber(waitlist.id, req.params.subscriberId);
      if (!subscriber) return res.status(404).json({ message: "Member not found" });

      const community = await loadPublishedCommunity(waitlist);
      if (!community) {
        return res.status(404).json({ message: "This waitlist is not linked to a published community" });
      }
      const config = normalizeCommunityConfig(community.config, community.name);

      if (subscriber.communityStatus === "approved") {
        const sent = await sendCommunityMemberEmail(req, waitlist, community, subscriber, config, "approved");
        return res.json({ sent });
      }
      if (subscriber.communityStatus === "rejected") {
        const sent = await sendCommunityRejectionEmail(
          req,
          community,
          subscriber,
          subscriber.communityRejectionReason,
        );
        return res.json({ sent });
      }
      return res.status(409).json({ message: "There is no decision to resend yet" });
    },
  );

  /**
   * Launches the community. The first launch is the board's public/private
   * switch and turns member posting on. Communities using the optional
   * `on_launch` access mode also approve their confirmed queue in one pass
   * here; manual review and instant-join keep their rules.
   */
  app.post("/api/communities/mine/launch", apiRateLimiter, requireAuth, async (req, res) => {
    try {
      await ensureCommunitySchema();
      const projectId = await resolveProjectWriter(req, res, req.body?.projectId as string | undefined);
      if (!projectId) return;

      const requestedVisibility = req.body?.visibility;
      const launchVisibility: CommunityVisibility =
        typeof requestedVisibility === "string" &&
        (COMMUNITY_VISIBILITIES as readonly string[]).includes(requestedVisibility)
          ? (requestedVisibility as CommunityVisibility)
          : "public";

      const now = new Date();
      const reviewerId = currentUser(req).id;

      // Lock the community row so two launch clicks (or a retry) serialize:
      // the second request lands after the first commit and admits nobody.
      const result = await db.transaction(async (tx) => {
        const [community] = await tx
          .select()
          .from(communities)
          .where(eq(communities.projectId, projectId))
          .limit(1)
          .for("update");
        if (!community) return null;

        const config = normalizeCommunityConfig(community.config, community.name);
        const firstLaunch = !community.launchedAt;
        // The first launch is the public/private switch and turns member
        // posting on. Re-launches only clear the admission queue, so they must
        // not rewrite (and potentially clobber) the owner's chosen config.
        const launchConfig = firstLaunch
          ? {
              ...config,
              visibility: launchVisibility,
              membersCanPost: true,
              allowWaitlistJoin: true,
            }
          : config;
        const [updated] = await tx
          .update(communities)
          .set(
            firstLaunch
              ? {
                  config: launchConfig,
                  launchedAt: now,
                  status: "published",
                  publishedAt: community.publishedAt ?? now,
                  updatedAt: now,
                }
              : {
                  status: "published",
                  publishedAt: community.publishedAt ?? now,
                  updatedAt: now,
                },
          )
          .where(eq(communities.id, community.id))
          .returning();
        const launched = updated ?? community;

        let admittedRows: { subscriber: WaitlistSubscriber; waitlist: Waitlist }[] = [];
        const admissionConfig = firstLaunch ? launchConfig : config;
        // First launch opens the waitlist door. Anyone who confirmed before
        // that point is admitted unless the owner explicitly chose manual
        // review. Re-launches only clear the on_launch queue.
        const canAdmitPending =
          communityAllowsWaitlistJoin(admissionConfig) &&
          (firstLaunch ? config.approval !== "manual" : config.approval === "on_launch");
        if (canAdmitPending) {
          const pending = await tx
            .select({ subscriber: waitlistSubscribers, waitlist: waitlists })
            .from(waitlistSubscribers)
            .innerJoin(waitlists, eq(waitlists.id, waitlistSubscribers.waitlistId))
            .where(
              and(
                eq(waitlists.communityId, community.id),
                eq(waitlistSubscribers.status, "confirmed"),
                eq(waitlistSubscribers.communityStatus, "pending"),
              ),
            )
            .for("update");

          // The same address can be pending on several linked waitlists. Admit
          // it once, with one account and one welcome email.
          const byEmail = new Map<string, (typeof pending)[number]>();
          for (const row of pending) {
            const email = row.subscriber.email.trim().toLowerCase();
            if (!byEmail.has(email)) byEmail.set(email, row);
          }
          const unique = [...byEmail.values()];
          if (unique.length > 0) {
            const ids = unique.map((row) => row.subscriber.id);
            const changed = await tx
              .update(waitlistSubscribers)
              .set({
                communityStatus: "approved",
                communityRejectionReason: null,
                communityReviewedAt: now,
                communityReviewedBy: reviewerId,
                communityJoinedAt: sql`coalesce(${waitlistSubscribers.communityJoinedAt}, ${now})`,
              })
              // Re-check pending so a concurrent reject/remove is never
              // overwritten by the launch admission.
              .where(
                and(
                  inArray(waitlistSubscribers.id, ids),
                  eq(waitlistSubscribers.communityStatus, "pending"),
                ),
              )
              .returning({ id: waitlistSubscribers.id });
            const admittedIds = new Set(changed.map((row) => row.id));
            admittedRows = unique.filter((row) => admittedIds.has(row.subscriber.id));
          }
        }

        return { community, launched, launchConfig, firstLaunch, admittedRows };
      });

      if (!result) {
        return res.status(404).json({ message: "Save your community before launching" });
      }
      const { community, launched, launchConfig, firstLaunch, admittedRows } = result;

      // Account provisioning is best-effort per member: one failure must not
      // turn a committed launch into a 500 that hides the successful state.
      for (const { subscriber } of admittedRows) {
        try {
          await ensurePasswordlessMemberAccount(
            community.id,
            subscriber.email,
            subscriber.name,
          );
        } catch (err) {
          console.error("[communities] launch account provisioning failed:", subscriber.email, err);
        }
      }

      if (admittedRows.length > 0 && canDeliverMail()) {
        runAfterResponse("community launch emails", async () => {
          for (const { subscriber, waitlist } of admittedRows) {
            try {
              const sent = await sendCommunityMemberEmail(
                req,
                waitlist,
                launched,
                {
                  ...subscriber,
                  communityStatus: "approved",
                  communityRejectionReason: null,
                  communityReviewedAt: now,
                  communityJoinedAt: subscriber.communityJoinedAt ?? now,
                },
                launchConfig,
                "welcome",
              );
              if (!sent) {
                console.warn("[communities] launch welcome email not sent:", subscriber.email);
              }
            } catch (err) {
              console.error("[communities] launch welcome email failed:", subscriber.email, err);
            }
          }
        });
      }

      await invalidatePublicCommunityForProject(projectId).catch((err) =>
        console.error("[communities] launch cache invalidation failed:", err),
      );
      return res.json({
        launchedAt: (launched.launchedAt ?? now).toISOString(),
        admitted: admittedRows.length,
        alreadyLaunched: !firstLaunch,
        config: launchConfig,
      });
    } catch (err) {
      console.error("[communities] launch failed:", err);
      return res.status(500).json({ message: "Failed to launch community" });
    }
  });

  /* ── Helpers bound to routes ───────────────────────────────────────────── */

  async function getAccessibleWaitlist(
    req: Request,
    res: Response,
    write = false,
  ): Promise<Waitlist | null> {
    const parsed = z.string().uuid().safeParse(req.params.id);
    if (!parsed.success) {
      res.status(404).json({ message: "Waitlist not found" });
      return null;
    }
    const user = currentUser(req);
    const [waitlist] = await db.select().from(waitlists).where(eq(waitlists.id, parsed.data)).limit(1);
    if (!waitlist) {
      res.status(404).json({ message: "Waitlist not found" });
      return null;
    }
    const access = await storage.canAccessProject(user.id, waitlist.projectId);
    if (!access.allowed) {
      res.status(403).json({ message: "Access denied" });
      return null;
    }
    if (write && !communityRoleCanWrite(access.role)) {
      res.status(403).json({ message: "You have view-only access to this workspace" });
      return null;
    }
    return waitlist;
  }

  async function getSubscriber(waitlistId: string, rawId: unknown): Promise<WaitlistSubscriber | null> {
    const parsed = z.string().uuid().safeParse(rawId);
    if (!parsed.success) return null;
    const [row] = await db
      .select()
      .from(waitlistSubscribers)
      .where(and(eq(waitlistSubscribers.id, parsed.data), eq(waitlistSubscribers.waitlistId, waitlistId)))
      .limit(1);
    return row ?? null;
  }
}

/* ── Email helpers ───────────────────────────────────────────────────────── */

async function sendConfirmationEmail(
  req: Request,
  waitlist: Waitlist,
  subscriber: WaitlistSubscriber,
  brandName: string,
  accent: string,
): Promise<boolean> {
  const token = subscriber.confirmToken;
  if (!token) return false;
  const project = await loadProjectMailContext(waitlist.projectId);
  const logo = await projectEmailLogo(project, getPublicUrl(req));
  const email = buildWaitlistConfirmationEmail({
    brandName,
    waitlistName: waitlist.name,
    code: token,
    accent,
    expiresHours: WAITLIST_CONFIRMATION_TTL_HOURS,
    logoUrl: logo.logoUrl,
  });
  return sendWaitlistEmail({
    to: subscriber.email,
    ...email,
    headers: listUnsubscribeHeaders(req, subscriber),
    attachments: logo.attachments,
    from: projectMailFrom(project, "waitlist") ?? undefined,
  });
}

async function sendConfirmedEmail(
  req: Request,
  waitlist: Waitlist,
  subscriber: WaitlistSubscriber,
  brandName: string,
  accent: string,
): Promise<boolean> {
  const referralCount = await referralCountFor(waitlist.id, subscriber.referralCode);
  const unsubscribeLink = unsubscribeUrlFor(req, subscriber.unsubscribeToken);
  const project = await loadProjectMailContext(waitlist.projectId);
  const referralLink = referralUrl(project?.slug ?? "", waitlist.slug, subscriber.referralCode);
  const logo = await projectEmailLogo(project, getPublicUrl(req));
  const rewards: WaitlistConfirmRewards | null = isRewardsLive(project?.rewards)
    ? {
        rewards: project!.rewards.rewards,
        referralCount,
      }
    : null;
  const effectivePosition = subscriber.position;

  // A verified email is not an approved application. The receipt must say so
  // while the member waits for a review or for the community to launch.
  const community = await loadPublishedCommunity(waitlist);
  const communityConfig = community
    ? normalizeCommunityConfig(community.config, community.name)
    : null;
  const waitingForReview =
    community !== null &&
    subscriber.communityStatus !== "approved" &&
    communityConfig?.approval === "manual";
  const waitingForLaunch =
    community !== null &&
    subscriber.communityStatus !== "approved" &&
    communityConfig?.approval === "on_launch";
  const waitingForDoor =
    community !== null &&
    subscriber.communityStatus !== "approved" &&
    !waitingForReview &&
    !waitingForLaunch;
  const resolvedHeadline = "You're on the list";
  const resolvedBody = waitingForReview
    ? `Your email is verified. ${brandName || "We"} reviews requests before granting access, and we'll email you as soon as a decision is made.`
    : waitingForLaunch
      ? `Your email is verified and your spot is saved. ${community?.name ?? "The community"} opens access when it launches, and we'll email your sign-in details then.`
      : waitingForDoor
        ? `Your email is verified and your spot is saved. ${community?.name ?? "The community"} is not open to waitlist members yet, and we'll email your sign-in details when it is.`
        : "Your email is verified and your spot is saved. Share your referral link to move up the list.";

  const email = buildWaitlistConfirmedEmail({
    brandName,
    waitlistName: waitlist.name,
    headline: resolvedHeadline,
    body: resolvedBody,
    subject: waitingForReview ? `Your request for ${waitlist.name} is in review` : undefined,
    footerNote: waitingForReview ? `Your request for ${waitlist.name} is in review` : undefined,
    referralUrl: referralLink,
    accent,
    unsubscribeUrl: unsubscribeLink,
    rewards,
    logoUrl: logo.logoUrl,
  });
  return sendWaitlistEmail({
    to: subscriber.email,
    ...email,
    headers: listUnsubscribeHeaders(req, subscriber),
    attachments: logo.attachments,
    from: projectMailFrom(project, "waitlist") ?? undefined,
  });
}

/** RFC 8058 one-click unsubscribe headers so inbox providers can opt users out. */
function listUnsubscribeHeaders(
  req: Request,
  subscriber: WaitlistSubscriber,
): Record<string, string> {
  const url = `${publicBase(req)}/api/public/waitlists/unsubscribe/one-click?token=${encodeURIComponent(subscriber.unsubscribeToken)}`;
  return {
    "List-Unsubscribe": `<${url}>`,
    "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
  };
}

/* ── Community membership helpers ────────────────────────────────────────── */

function communityUrlFor(workspaceSlug: string, slug: string): string {
  return workspaceSiteCommunityUrl(workspaceSlug, slug);
}

async function loadPublishedCommunity(waitlist: Waitlist): Promise<Community | null> {
  if (!waitlist.communityId) return null;
  const [community] = await db
    .select()
    .from(communities)
    .where(eq(communities.id, waitlist.communityId))
    .limit(1);
  if (!community) return null;
  return community;
}

function communityResultFor(
  community: Community,
  subscriber: WaitlistSubscriber,
  workspaceSlug: string,
): NonNullable<WaitlistConfirmResult["community"]> {
  const config = normalizeCommunityConfig(community.config, community.name);
  return {
    name: config.name,
    slug: community.slug,
    workspaceSlug,
    status: subscriber.communityStatus === "approved" ? "approved" : "pending",
    approval: config.approval,
  };
}

/**
 * One email for every community-linked member state. The submitted and
 * approved variants use the same layout, credentials block and links; only the
 * copy and action differ. A newly created account gets its password here, and
 * the mail is marked sent once delivery succeeds.
 */
type CommunityMemberEmailKind = "welcome" | "submitted" | "approved";

async function sendCommunityMemberEmail(
  req: Request,
  waitlist: Waitlist,
  community: Community,
  subscriber: WaitlistSubscriber,
  config: ReturnType<typeof normalizeCommunityConfig>,
  kind: CommunityMemberEmailKind,
): Promise<boolean> {
  const project = await loadProjectMailContext(community.projectId);
  const workspaceSlug = project?.slug ?? "";
  const communityUrl = communityUrlFor(workspaceSlug, community.slug);
  const signInUrl = `${workspaceSiteCommunityAuthUrl(workspaceSlug, community.slug)}?next=${encodeURIComponent(publicCommunityPath(community.slug))}`;
  const referralLink = referralUrl(workspaceSlug, waitlist.slug, subscriber.referralCode);
  const logo = await projectEmailLogo(project, getPublicUrl(req));
  const { account, password, pendingPasswordHash } = await ensureMemberCredentials(
    community.id,
    subscriber.email,
    subscriber.name,
  );

  const pendingAtLaunch = kind === "submitted" && config.approval === "on_launch";
  const custom = config.emails.welcome;
  const content =
    kind === "welcome"
      ? {
          subject: custom.enabled ? custom.subject : `Welcome to ${config.name}`,
          headline: "You're on the list",
          body: custom.enabled
            ? custom.body
            : `Hi {{name}},

Your email is verified and your membership for {{community_name}} is active. Sign in with the password below, or use the sign-in link.`,
          actionLabel: `Open ${config.name}`,
        }
      : kind === "approved"
        ? {
            subject: `You're approved for ${config.name}`,
            headline: "Application approved",
            body: `Hi {{name}},

Your application to {{community_name}} was approved. Sign in with the password below, or use the sign-in link to join the community.`,
            actionLabel: `Open ${config.name}`,
          }
        : {
            subject: pendingAtLaunch
              ? `Your spot in ${config.name} is saved`
              : `Your application to ${config.name} is submitted`,
            headline: pendingAtLaunch ? "You're on the list" : "Your application has been submitted",
            body: pendingAtLaunch
              ? `Hi {{name}},

Your email is verified and your spot in {{community_name}} is saved. The community opens access when it launches. Sign in with the password below to check your status.`
              : `Hi {{name}},

Your email is verified and your application to {{community_name}} is in. Sign in with the password below to check its status; we'll email you when there's a decision.`,
            actionLabel: "View your application",
          };

  const description = (config.tagline || config.about || "").trim();
  const communityDescription =
    description.length > 320 ? `${description.slice(0, 317).trimEnd()}…` : description;
  const email = buildCommunityWelcomeEmail({
    brandName: config.name,
    communityName: config.name,
    communityDescription,
    subject: content.subject,
    headline: content.headline,
    body: content.body,
    communityUrl,
    memberName: subscriber.name,
    memberEmail: subscriber.email,
    memberPassword: password ?? null,
    signInUrl,
    referralUrl: referralLink,
    accent: config.accent,
    unsubscribeUrl: unsubscribeUrlFor(req, subscriber.unsubscribeToken),
    logoUrl: logo.logoUrl,
    actionUrl: communityUrl,
    actionLabel: content.actionLabel,
    hideBranding: Boolean(project?.hideBranding),
  });

  const sent = await sendWaitlistEmail({
    to: subscriber.email,
    ...email,
    headers: listUnsubscribeHeaders(req, subscriber),
    attachments: logo.attachments,
    from: projectMailFrom(project, "community") ?? undefined,
  });
  if (sent && password) {
    await markCredentialsSent(account.id, pendingPasswordHash);
  }
  return sent;
}

async function sendCommunityRejectionEmail(
  req: Request,
  community: Community,
  subscriber: WaitlistSubscriber,
  reason?: string | null,
): Promise<boolean> {
  const config = normalizeCommunityConfig(community.config, community.name);
  const project = await loadProjectMailContext(community.projectId);
  const logo = await projectEmailLogo(project, getPublicUrl(req));
  const email = buildCommunityRejectedEmail({
    brandName: config.name,
    communityName: config.name,
    reason,
    accent: config.accent,
    logoUrl: logo.logoUrl,
    hideBranding: Boolean(project?.hideBranding),
  });
  return sendWaitlistEmail({
    to: subscriber.email,
    ...email,
    attachments: logo.attachments,
    from: projectMailFrom(project, "community") ?? undefined,
  });
}

/**
 * Applies an approve/decline decision to one subscriber and sends the matching
 * email. Shared by the single review route and the bulk actions endpoint.
 */
async function applyCommunityDecision(
  req: Request,
  waitlist: Waitlist,
  community: Community,
  subscriber: WaitlistSubscriber,
  action: "approve" | "reject" | "remove",
  reason: string | undefined,
  reviewerId: string,
): Promise<{ subscriber: WaitlistSubscriber; emailSent: boolean }> {
  const config = normalizeCommunityConfig(community.config, community.name);
  const now = new Date();

  if (action === "remove") {
    // Revokes community access without deleting the waitlist signup or the
    // member account, so the person drops back to the waitlist.
    const [updated] = await db
      .update(waitlistSubscribers)
      .set({
        communityStatus: "none",
        communityRejectionReason: null,
        communityReviewedAt: null,
        communityReviewedBy: null,
        communityJoinedAt: null,
      })
      .where(eq(waitlistSubscribers.id, subscriber.id))
      .returning();
    void invalidatePublicCommunityForProject(community.projectId).catch(() => {});
    return { subscriber: updated ?? subscriber, emailSent: false };
  }

  if (action === "approve") {
    const [updated] = await db
      .update(waitlistSubscribers)
      .set({
        communityStatus: "approved",
        communityRejectionReason: null,
        communityReviewedAt: now,
        communityReviewedBy: reviewerId,
        communityJoinedAt: subscriber.communityJoinedAt ?? now,
      })
      .where(eq(waitlistSubscribers.id, subscriber.id))
      .returning();
    const next = updated ?? subscriber;
    // One welcome email carries the sign-in link, the community description
    // and the member's referral link. No separate credentials mail follows.
    const emailSent =
      next.status === "confirmed"
        ? await sendCommunityMemberEmail(req, waitlist, community, next, config, "approved")
        : false;
    void invalidatePublicCommunityForProject(community.projectId).catch(() => {});
    return { subscriber: next, emailSent };
  }

  const [updated] = await db
    .update(waitlistSubscribers)
    .set({
      communityStatus: "rejected",
      communityRejectionReason: reason ?? null,
      communityReviewedAt: now,
      communityReviewedBy: reviewerId,
      communityJoinedAt: null,
    })
    .where(eq(waitlistSubscribers.id, subscriber.id))
    .returning();
  const next = updated ?? subscriber;
  const emailSent = await sendCommunityRejectionEmail(req, community, next, reason);
  void invalidatePublicCommunityForProject(community.projectId).catch(() => {});
  return { subscriber: next, emailSent };
}

/**
 * Applies the community flow after a confirmed email: instant members are
 * approved (and welcomed if enabled), everything else waits in the queue.
 */
async function applyCommunityOnConfirm(
  req: Request,
  waitlist: Waitlist,
  subscriber: WaitlistSubscriber,
): Promise<NonNullable<WaitlistConfirmResult["community"]> | undefined> {
  const community = await loadPublishedCommunity(waitlist);
  if (!community) return undefined;
  const config = effectiveCommunityConfig(
    normalizeCommunityConfig(community.config, community.name),
    community.launchedAt,
  );
  const now = new Date();

  // Already-approved members keep access even if the owner later closes the
  // waitlist door; the toggle only decides new admissions.
  if (subscriber.communityStatus === "approved") {
    return communityResultFor(community, subscriber, await workspaceSlugFor(waitlist));
  }

  const waitlistJoinOpen = communityAllowsWaitlistJoin(config);
  const autoApprove =
    waitlistJoinOpen && communityApprovesOnJoin(config.approval, community.launchedAt);

  const patch: Partial<WaitlistSubscriber> = autoApprove
    ? {
        communityStatus: "approved",
        communityJoinedAt: now,
        communityReviewedAt: now,
        communityRejectionReason: null,
      }
    : { communityStatus: "pending" };

  const [updated] = await db
    .update(waitlistSubscribers)
    .set(patch)
    .where(eq(waitlistSubscribers.id, subscriber.id))
    .returning();
  let next = updated ?? { ...subscriber, ...patch };

  // A confirmation can race the launch between our config read and update.
  // If the community has launched by now, admit the member instead of leaving
  // them pending forever.
  if (next.communityStatus === "pending" && config.approval === "on_launch") {
    const [fresh] = await db
      .select({ launchedAt: communities.launchedAt })
      .from(communities)
      .where(eq(communities.id, community.id))
      .limit(1);
    if (fresh?.launchedAt) {
      const [approved] = await db
        .update(waitlistSubscribers)
        .set({
          communityStatus: "approved",
          communityJoinedAt: next.communityJoinedAt ?? now,
          communityReviewedAt: now,
          communityRejectionReason: null,
        })
        .where(
          and(
            eq(waitlistSubscribers.id, subscriber.id),
            eq(waitlistSubscribers.communityStatus, "pending"),
          ),
        )
        .returning();
      if (approved) next = approved;
    }
  }

  return communityResultFor(community, next, await workspaceSlugFor(waitlist));
}
