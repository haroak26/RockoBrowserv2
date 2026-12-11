import type { Express, Request, Response, NextFunction } from "express";
import Stripe from "stripe";
import { z } from "zod";
import { timingSafeEqual } from "crypto";
import { rateLimit } from "express-rate-limit";
import path from "path";
import { storage } from "../storage";
import { SESSION_COOKIE, sessionCookieClearOptions } from "../auth";
import { db } from "../db";
import { notifyProjectStakeholders } from "../lib/notifications";
import { and, eq, ne, sql } from "drizzle-orm";
import { isUsablePasswordHash, verifyPasswordForUser } from "../password";
import { sendPasswordResetEmail, sendAccountDeletionEmail, sendSubscriptionUpdateEmail, sendMemberAcceptedInviteEmail, sendMemberDeclinedInviteEmail, sendMemberLeftProjectEmail, sendMemberRemovedEmail } from "../email";
import { uploadBlob, deleteBlob, deleteOwnedBlob, blobPathname, isObjectStorageConfigured } from "../blob-storage";
import { validateImageUpload } from "../lib/uploads";
import { addToProductUpdatesAudience, deleteResendContact, removeFromProductUpdatesAudience } from "../resend";
import { generateUniqueProjectSlug } from "../lib/project-slug";
import { findProjectNameConflict, projectNameConflictMessage } from "../lib/project-name-conflict";
import {
  deriveProjectLogo,
  normalizeDomain,
  persistRemoteProjectLogo,
} from "../lib/project-logo";
import { inspectSite } from "../lib/site-metadata";
import { DEFAULT_BRAND_COLOR } from "@shared/color";
import { invalidatePublicWaitlistsForProject } from "./waitlists";
import { invalidatePublicCommunityForProject } from "./communities";
import { ensureProjectStageSchema } from "../lib/project/schema";
import { ensureUsernameChangeSchema } from "../lib/account/schema";
import { requireRockoAccount } from "../lib/account/access";
import { recordAccountDeletionHold } from "../lib/account/abuse";
import { removeDevbaseNewsletterForDeletedAccount, updateDevbaseNewsletterPreference } from "../lib/newsletter/account";
import { ensureProjectCommunity } from "../lib/community/defaults";
import { removeProjectCustomDomains } from "../lib/custom-domain-cleanup";

import {
  signupSchema, loginSchema, verifyEmailSchema, resendVerificationSchema,
  updateProfileSchema, deleteAccountSchema,
  createProjectSchema, updateProjectSchema, updateProjectStageSchema,
  PLAN_LIMITS,
  type PlanTier, type User,
  type ProjectMember,
  customDomains, projects, users, waitlistSubscribers, waitlists,
  communities, communityAiUsage, communityChangelogEntries, releases,
} from "@shared/schema";
import {
  requireAuth, upload,
  apiRateLimiter, authRateLimiter, publicRateLimiter, publicStrictRateLimiter,
  safeUserPayload, createLoginChallenge, getActiveChallenge,
  checkAndNotifyNewDevice, trackVerificationAttempt, clearVerificationAttempts,
  getPublicUrl, checkPlanLimit, requireSessionAuth,
} from "./helpers";

const STRIPE_API_VERSION = "2026-02-25.clover" as const;
type PaidPlan = "free" | "pro" | "team";
const CURRENCIES = ["usd", "gbp", "eur"] as const;
type Currency = (typeof CURRENCIES)[number];

// Plan labels are Basic (pro) and Business (team); the env vars use the
// customer-facing names so a checkout can never pick up a retired price.
const PRICE_ENV_NAMES: Record<Exclude<PaidPlan, "free">, string[]> = {
  pro: ["BASIC"],
  team: ["BUSINESS"],
};

/** User-facing plan names — internal keys stay pro/team for stored data. */
const PLAN_LABELS: Record<PaidPlan, string> = {
  free: "Free",
  pro: "Basic",
  team: "Business",
};

/** Every configured env-var price id for a plan, base name first. */
function stripePriceIdsFor(plan: PaidPlan): string[] {
  const names = PRICE_ENV_NAMES[plan as Exclude<PaidPlan, "free">] ?? [];
  const ids: string[] = [];
  for (const name of names) {
    const base = process.env[`STRIPE_PRICE_${name}`];
    if (base) ids.push(base);
    for (const currency of CURRENCIES) {
      const value = process.env[`STRIPE_PRICE_${name}_${currency.toUpperCase()}`];
      if (value) ids.push(value);
    }
  }
  return [...new Set(ids)];
}

function stripePriceFor(plan: PaidPlan, currency?: Currency): string | null {
  const names = PRICE_ENV_NAMES[plan as Exclude<PaidPlan, "free">] ?? [];
  // Base name first — Stripe localises currency through Adaptive Pricing, so a
  // single price id is enough. Currency-suffixed vars are still honoured, both
  // for callers that send a currency and as a fallback when only those exist.
  const order = currency
    ? [`_${currency.toUpperCase()}`, "", ...CURRENCIES.map((code) => `_${code.toUpperCase()}`)]
    : ["", ...CURRENCIES.map((code) => `_${code.toUpperCase()}`)];
  const suffixes = [...new Set(order)];
  for (const name of names) {
    for (const suffix of suffixes) {
      const value = process.env[`STRIPE_PRICE_${name}${suffix}`];
      if (value) return value;
    }
  }
  return null;
}

/** The account's default settlement currency. Adaptive Pricing requires price
    currencies to be settlement currencies — a mismatch makes Stripe reject the
    whole session with `line_items[0][price]` — so only enable it on a match.
    Memoised per process; on failure we fall back to not enabling it. */
let settlementCurrencyCache: string | null = null;
async function getStripeSettlementCurrency(stripe: Stripe): Promise<string | null> {
  if (settlementCurrencyCache) return settlementCurrencyCache;
  try {
    const account = await stripe.accounts.retrieve();
    settlementCurrencyCache = account.default_currency ?? null;
    return settlementCurrencyCache;
  } catch {
    return null;
  }
}

async function notifyProjectAdminsAndOwners(
  projectId: string,
  projectName: string,
  member: ProjectMember,
  event: "accepted" | "declined" | "left" | "removed",
  extra?: { removedBy?: string; excludeMemberId?: string },
): Promise<void> {
  try {
    const members = await storage.listProjectMembers(projectId);
    const recipients = members.filter((m) => m.status === "active" && ["owner", "admin"].includes(m.role));
    const memberLabel = member.displayName || member.email.split("@")[0] || "A team member";
    for (const recipient of recipients) {
      if (recipient.id === member.id) continue;
      if (extra?.excludeMemberId && recipient.id === extra.excludeMemberId) continue;
      const recipientName = recipient.displayName || undefined;
      switch (event) {
        case "accepted":
          await sendMemberAcceptedInviteEmail(recipient.email, recipientName, projectName, memberLabel, member.email, member.role);
          break;
        case "declined":
          await sendMemberDeclinedInviteEmail(recipient.email, recipientName, projectName, memberLabel, member.email);
          break;
        case "left":
          await sendMemberLeftProjectEmail(recipient.email, recipientName, projectName, memberLabel, member.email, member.role);
          break;
        case "removed":
          await sendMemberRemovedEmail(recipient.email, recipientName, projectName, memberLabel, member.email, extra?.removedBy || "An admin");
          break;
      }
    }
  } catch (err) {
    console.error("[projects] failed to notify admins/owners:", err);
  }
}

function planInfoFromPriceId(priceId: string | undefined | null): { plan: PaidPlan } | null {
  if (!priceId) return null;
  for (const plan of ["free", "pro", "team"] as const) {
    if (stripePriceIdsFor(plan).includes(priceId)) return { plan };
  }
  return null;
}

export function registerRemainingRoutes(app: Express): void {
  // ── Stripe subscription checkout / change plan ─────────────────────────────
  app.post("/api/billing/checkout", authRateLimiter, requireAuth, async (req, res) => {
    const stripeSecretKey = process.env.STRIPE_SECRET_KEY;
    if (!stripeSecretKey) return res.status(503).json({ message: "Billing not configured" });
    try {
      const stripe = new Stripe(stripeSecretKey, { apiVersion: STRIPE_API_VERSION });
      const user = req.user as User;
      const { projectId, plan, currency } = z.object({
        projectId: z.string().min(1),
        plan: z.enum(["free", "pro", "team"]),
        currency: z.enum(CURRENCIES).optional(),
      }).parse(req.body);
      if (plan === "free") return res.status(400).json({ message: "Free plan cannot be purchased" });
      const priceId = stripePriceFor(plan, currency);
      if (!priceId) return res.status(400).json({ message: `Plan "${PLAN_LABELS[plan]}" is not configured. Please contact support.` });
      let price: Stripe.Price;
      try {
        price = await stripe.prices.retrieve(priceId, { expand: ["product"] });
      } catch {
        return res.status(400).json({ message: `Plan "${PLAN_LABELS[plan]}" price is not configured correctly. Please contact support.` });
      }
      /* Archived prices still retrieve fine but cannot be used in a new
         checkout session, and subscription mode needs a recurring price.
         An active price under an archived product also fails Stripe's
         line-item check, so surface that as unavailable here. */
      if (!price.active) {
        return res.status(400).json({ message: `Plan "${PLAN_LABELS[plan]}" is no longer available. Please contact support.` });
      }
      const priceProduct = typeof price.product === "string" ? null : price.product;
      if (priceProduct && "active" in priceProduct && !priceProduct.active) {
        return res.status(400).json({ message: `Plan "${PLAN_LABELS[plan]}" is no longer available. Please contact support.` });
      }
      if (price.type !== "recurring") {
        return res.status(400).json({ message: `Plan "${PLAN_LABELS[plan]}" is misconfigured. Please contact support.` });
      }
      const fullUser = await storage.getUserById(user.id);
      if (!fullUser) return res.status(404).json({ message: "User not found" });
      const project = await storage.getProjectById(projectId);
      if (!project || project.ownerId !== user.id) return res.status(404).json({ message: "Workspace not found" });
      let sub = await storage.getSubscription(projectId);
      let customerId = sub?.stripeCustomerId ?? null;
      if (customerId) {
        try { const c = await stripe.customers.retrieve(customerId); if ((c as Stripe.DeletedCustomer).deleted) customerId = null; } catch { customerId = null; }
      }
      if (!customerId) {
        const created = await stripe.customers.create({ email: fullUser.email, name: project.name, metadata: { userId: String(fullUser.id), projectId } });
        customerId = created.id;
        sub = await storage.createSubscription(projectId, fullUser.id, { stripeCustomerId: customerId });
      }
      const existingSubs = await stripe.subscriptions.list({ customer: customerId, status: "all", limit: 100 });
      const liveSubs = existingSubs.data.filter((s) => s.status === "active" || s.status === "trialing" || s.status === "past_due" || s.status === "unpaid").sort((a, b) => (b.created ?? 0) - (a.created ?? 0));
      const liveSub = liveSubs[0] ?? null;
      for (const extra of liveSubs.slice(1)) { try { await stripe.subscriptions.cancel(extra.id); } catch {} }
      if (liveSub) {
        const currentItem = liveSub.items.data[0];
        if (!currentItem?.id) return res.status(409).json({ message: "Subscription is missing billable items. Please contact support." });
        if (currentItem?.price?.id === priceId && !liveSub.cancel_at_period_end) return res.status(400).json({ message: "You are already on this plan" });
        const subCurrency = liveSub.currency ?? "usd";
        if (subCurrency === price.currency) {
          const items = [{ id: currentItem.id, price: priceId, quantity: currentItem.quantity ?? 1 }, ...liveSub.items.data.slice(1).map((item) => ({ id: item.id, deleted: true }))] as Stripe.SubscriptionUpdateParams.Item[];
          const updatedSub = await stripe.subscriptions.update(liveSub.id, { items, proration_behavior: "create_prorations", cancel_at_period_end: false });
          const renewsAt = (updatedSub as unknown as { current_period_end?: number }).current_period_end;
          await storage.updateSubscription(projectId, {
            stripeCustomerId: customerId, stripeSubscriptionId: updatedSub.id,
            plan, billingPeriod: "monthly", subscriptionStatus: updatedSub.status,
            cancelAtPeriodEnd: false, planRenewsAt: renewsAt ? new Date(renewsAt * 1000) : null,
          });
          return res.json({ ok: true, switched: true, plan: PLAN_LABELS[plan], message: `Switched to the ${PLAN_LABELS[plan]} plan` });
        }
      }
      sub = await storage.updateSubscription(projectId, { billingPeriod: "monthly" });
      const sessionParams: Stripe.Checkout.SessionCreateParams = {
        mode: "subscription",
        ui_mode: "hosted",
        success_url: `${getPublicUrl(req)}/workspaces/configure/billing?billing=success&plan=${plan}&project=${projectId}`,
        cancel_url: `${getPublicUrl(req)}/workspaces/configure/billing?billing=cancelled&project=${projectId}`,
        line_items: [{ price: priceId, quantity: 1 }],
        billing_address_collection: "auto",
        name_collection: { individual: { enabled: true } },
        payment_method_collection: "always",
        allow_promotion_codes: true,
        consent_collection: { terms_of_service: "required" },
        submit_type: "auto",
        origin_context: "web",
        customer: customerId,
        metadata: { userId: String(fullUser.id), projectId, plan },
        subscription_data: { metadata: { userId: String(fullUser.id), projectId, plan } },
      };
      const useAdaptivePricing = price.currency === (await getStripeSettlementCurrency(stripe));
      const createSession = (adaptivePricing: boolean) =>
        stripe.checkout.sessions.create({
          ...sessionParams,
          ...(adaptivePricing ? { adaptive_pricing: { enabled: true } } : {}),
        });
      let session: Stripe.Checkout.Session;
      try {
        session = await createSession(useAdaptivePricing);
      } catch (err) {
        /* Adaptive Pricing can still be refused for reasons we cannot detect
           up front (multi-currency settlement setup, account restrictions).
           Checkout must never hard-fail because of it, so retry without it. */
        if (!useAdaptivePricing || !(err instanceof Stripe.errors.StripeInvalidRequestError)) throw err;
        console.warn(`[billing/checkout] adaptive pricing rejected (${err.param ?? "no param"}): ${err.message} — retrying without it`);
        session = await createSession(false);
      }
      return res.json({ url: session.url });
    } catch (err) {
      if (err instanceof z.ZodError) return res.status(400).json({ message: err.errors[0].message });
      if (err instanceof Stripe.errors.StripeInvalidRequestError) {
        console.error(`[billing/checkout] Stripe rejected the session (type=${err.rawType}, code=${err.code ?? "-"}, param=${err.param ?? "-"}): ${err.message}`);
        return res.status(400).json({ message: "We couldn't start checkout right now. Please try again or contact support." });
      }
      console.error("[billing/checkout] error:", err);
      return res.status(500).json({ message: "Failed to create checkout session" });
    }
  });

  app.post("/api/billing/cancel", authRateLimiter, requireAuth, async (req, res) => {
    const stripeSecretKey = process.env.STRIPE_SECRET_KEY;
    if (!stripeSecretKey) return res.status(503).json({ message: "Billing not configured" });
    try {
      const stripe = new Stripe(stripeSecretKey, { apiVersion: STRIPE_API_VERSION });
      const user = req.user as User;
      const { projectId, immediately } = z.object({
        projectId: z.string().min(1),
        immediately: z.boolean().optional(),
      }).parse(req.body ?? {});
      const project = await storage.getProjectById(projectId);
      if (!project || project.ownerId !== user.id) return res.status(404).json({ message: "Workspace not found" });
      const sub = await storage.getSubscription(projectId);
      if (!sub?.stripeCustomerId) return res.status(400).json({ message: "No active subscription" });
      const subs = await stripe.subscriptions.list({ customer: sub.stripeCustomerId, status: "all", limit: 100 });
      const live = subs.data.filter((s) => s.status !== "canceled" && s.status !== "incomplete_expired");
      if (live.length === 0) {
        await storage.updateSubscription(projectId, { plan: "free", stripeSubscriptionId: null, subscriptionStatus: "canceled", cancelAtPeriodEnd: false, planRenewsAt: null });
        return res.json({ ok: true, cancelAtPeriodEnd: false });
      }
      let cancelAtPeriodEnd = false;
      for (const s of live) {
        if (immediately) { await stripe.subscriptions.cancel(s.id); } else { await stripe.subscriptions.update(s.id, { cancel_at_period_end: true }); cancelAtPeriodEnd = true; }
      }
      const latest = live[live.length - 1];
      const renewsAt = (latest as unknown as { current_period_end?: number }).current_period_end;
      await storage.updateSubscription(projectId, { subscriptionStatus: "canceled", cancelAtPeriodEnd, planRenewsAt: renewsAt ? new Date(renewsAt * 1000) : null, ...(immediately ? { plan: "free", stripeSubscriptionId: null } : {}) });
      return res.json({ ok: true, cancelAtPeriodEnd });
    } catch (err) {
      if (err instanceof z.ZodError) return res.status(400).json({ message: err.errors[0].message });
      console.error("[billing/cancel] error:", err);
      return res.status(500).json({ message: "Failed to cancel subscription" });
    }
  });

  app.post("/api/billing/pause", authRateLimiter, requireAuth, async (req, res) => {
    const stripeSecretKey = process.env.STRIPE_SECRET_KEY;
    if (!stripeSecretKey) return res.status(503).json({ message: "Billing not configured" });
    try {
      const stripe = new Stripe(stripeSecretKey, { apiVersion: STRIPE_API_VERSION });
      const user = req.user as User;
      const { projectId } = z.object({ projectId: z.string().min(1) }).parse(req.body ?? {});
      const project = await storage.getProjectById(projectId);
      if (!project || project.ownerId !== user.id) return res.status(404).json({ message: "Workspace not found" });
      const sub = await storage.getSubscription(projectId);
      if (!sub?.stripeCustomerId) return res.status(400).json({ message: "No active subscription" });
      const subs = await stripe.subscriptions.list({ customer: sub.stripeCustomerId, status: "all", limit: 100 });
      const live = subs.data.filter((s) => s.status !== "canceled" && s.status !== "incomplete_expired");
      if (live.length === 0) return res.status(400).json({ message: "No active subscription" });
      for (const s of live) {
        if (!s.pause_collection) {
          await stripe.subscriptions.update(s.id, { pause_collection: { behavior: "void" } });
        }
      }
      await storage.updateSubscription(projectId, { subscriptionStatus: "paused" });
      return res.json({ ok: true, paused: true });
    } catch (err) {
      if (err instanceof z.ZodError) return res.status(400).json({ message: err.errors[0].message });
      console.error("[billing/pause] error:", err);
      return res.status(500).json({ message: "Failed to pause subscription" });
    }
  });

  app.post("/api/billing/resume", authRateLimiter, requireAuth, async (req, res) => {
    const stripeSecretKey = process.env.STRIPE_SECRET_KEY;
    if (!stripeSecretKey) return res.status(503).json({ message: "Billing not configured" });
    try {
      const stripe = new Stripe(stripeSecretKey, { apiVersion: STRIPE_API_VERSION });
      const user = req.user as User;
      const { projectId } = z.object({ projectId: z.string().min(1) }).parse(req.body ?? {});
      const project = await storage.getProjectById(projectId);
      if (!project || project.ownerId !== user.id) return res.status(404).json({ message: "Workspace not found" });
      const sub = await storage.getSubscription(projectId);
      if (!sub?.stripeCustomerId) return res.status(400).json({ message: "No active subscription" });
      const subs = await stripe.subscriptions.list({ customer: sub.stripeCustomerId, status: "all", limit: 100 });
      const live = subs.data.filter((s) => s.status !== "canceled" && s.status !== "incomplete_expired");
      if (live.length === 0) return res.status(400).json({ message: "No active subscription" });
      let latest: Stripe.Subscription = live[live.length - 1];
      for (const s of live) {
        latest = s.pause_collection ? await stripe.subscriptions.update(s.id, { pause_collection: "" }) : s;
      }
      const renewsAt = (latest as unknown as { current_period_end?: number }).current_period_end;
      await storage.updateSubscription(projectId, {
        subscriptionStatus: latest.status,
        cancelAtPeriodEnd: !!latest.cancel_at_period_end,
        planRenewsAt: renewsAt ? new Date(renewsAt * 1000) : null,
      });
      return res.json({ ok: true, paused: false });
    } catch (err) {
      if (err instanceof z.ZodError) return res.status(400).json({ message: err.errors[0].message });
      console.error("[billing/resume] error:", err);
      return res.status(500).json({ message: "Failed to resume subscription" });
    }
  });

  app.get("/api/projects/:projectId/plan", requireAuth, async (req, res) => {
    const user = req.user as User;
    const projectId = String(req.params.projectId);
    const access = await storage.canAccessProject(user.id, projectId);
    if (!access.allowed) return res.status(403).json({ message: "Access denied" });

    // Real usage for this workspace's plan: waitlists, active subscribers, the
    // biggest signup form (fields) and connected custom domains. Start the
    // subscription read alongside the aggregates instead of paying two
    // sequential database round trips on every shell load.
    const [sub, [[boardRow], [subscriberRow], [domainRow], [autoTriageRow]]] = await Promise.all([
      storage.getSubscription(projectId),
      Promise.all([
        db
          .select({
            waitlists: sql<number>`count(*)`.mapWith(Number),
            formFields: sql<number>`coalesce(max(
              case when jsonb_typeof(${waitlists.config} -> 'form' -> 'fields') = 'array'
                then jsonb_array_length(${waitlists.config} -> 'form' -> 'fields')
                else 0 end
            ), 0)`.mapWith(Number),
          })
          .from(waitlists)
          .where(eq(waitlists.projectId, projectId)),
        db
          .select({ subscribers: sql<number>`count(*)`.mapWith(Number) })
          .from(waitlistSubscribers)
          .innerJoin(waitlists, eq(waitlistSubscribers.waitlistId, waitlists.id))
          .where(
            and(eq(waitlists.projectId, projectId), ne(waitlistSubscribers.status, "unsubscribed")),
          ),
        db
          .select({ domains: sql<number>`count(*)`.mapWith(Number) })
          .from(customDomains)
          .where(eq(customDomains.projectId, projectId)),
        db
          .select({
            autoTriageRequests: sql<number>`coalesce(sum(${communityAiUsage.count}), 0)`.mapWith(Number),
          })
          .from(communityAiUsage)
          .innerJoin(communities, eq(communities.id, communityAiUsage.communityId))
          .where(
            and(
              eq(communities.projectId, projectId),
              eq(communityAiUsage.day, sql`current_date`),
            ),
          ),
      ]),
    ]);
    const plan = (sub?.plan as PlanTier) || "free";
    const limits = PLAN_LIMITS[plan] ?? PLAN_LIMITS.free;

    return res.json({
      plan, status: sub?.subscriptionStatus ?? null,
      paused: sub?.subscriptionStatus === "paused",
      cancelAtPeriodEnd: sub?.cancelAtPeriodEnd ?? false,
      billingPeriod: "monthly", renewsAt: sub?.planRenewsAt ? sub.planRenewsAt.toISOString() : null,
      limits,
      usage: {
        waitlists: boardRow?.waitlists ?? 0,
        subscribers: subscriberRow?.subscribers ?? 0,
        formFields: boardRow?.formFields ?? 0,
        domains: domainRow?.domains ?? 0,
        autoTriageRequests: autoTriageRow?.autoTriageRequests ?? 0,
      },
    });
  });

  app.get("/api/me/export", requireSessionAuth, async (req, res) => {
    const user = req.user as User;
    const fullUser = await storage.getUserById(user.id);
    if (!fullUser) return res.status(404).json({ message: "User not found" });
    const subs = await storage.listSubscriptionsByUser(user.id);
    const userProjects = await storage.listProjects(fullUser.id);
    const exportedAt = new Date().toISOString();
    const payload = {
      exportedAt,
      account: { id: fullUser.id, username: fullUser.username, displayName: fullUser.displayName, email: fullUser.email, emailVerified: fullUser.emailVerified, pendingEmail: fullUser.pendingEmail, createdAt: fullUser.createdAt ? fullUser.createdAt.toISOString() : null },
      billing: {
        subscriptions: subs.map((sub) => ({
          projectId: sub.projectId,
          plan: sub.plan,
          subscriptionStatus: sub.subscriptionStatus,
          cancelAtPeriodEnd: sub.cancelAtPeriodEnd,
          planRenewsAt: sub.planRenewsAt ? sub.planRenewsAt.toISOString() : null,
        })),
      },
      notifications: { newsletterSubscribed: fullUser.newsletterSubscribed, transactionalEmails: true },
      projects: userProjects.map((w) => ({ id: w.id, name: w.name, createdAt: w.createdAt ? w.createdAt.toISOString() : null })),
    };
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    res.setHeader("Content-Disposition", `attachment; filename=\"rocko-account-export-${exportedAt.slice(0, 10)}.json\"`);
    return res.status(200).send(JSON.stringify(payload, null, 2));
  });

  // ── Projects ─────────────────────────────────────────────────────────────
  app.get("/api/projects", requireAuth, async (req, res) => {
    const user = req.user as User;
    return res.json(await storage.listProjects(user.id));
  });

  app.post("/api/projects", requireAuth, requireRockoAccount, async (req, res) => {
    try {
      const user = req.user as User;
      const input = createProjectSchema.parse(req.body);
      const nameConflict = await findProjectNameConflict(user.id, input.name);
      if (nameConflict) {
        return res.status(409).json({
          message: projectNameConflictMessage(nameConflict),
          code: "PROJECT_NAME_CONFLICT",
          details: { projectId: nameConflict.projectId, words: nameConflict.words },
        });
      }
      // Copy an autofill favicon into object storage before it is saved, so
      // public pages never hotlink the source site.
      const { logoUrl: requestedLogo, ...details } = input;
      let project = await storage.createProject(user.id, {
        ...details,
        slug: await generateUniqueProjectSlug(input.name),
      });
      if (requestedLogo) {
        const storedLogo = await persistRemoteProjectLogo({
          projectId: project.id,
          url: requestedLogo,
        });
        if (storedLogo) {
          project = await storage.updateProject(project.id, { logoUrl: storedLogo });
        }
      }
      await storage.upsertOnboardingSession(user.id, { currentStep: "finalizing", projectStatus: "complete", projectId: project.id, projectName: project.name });
      // Every project owns one published community. Ensure it exists at
      // creation time so no community screen ever asks the owner to set it up.
      await ensureProjectCommunity(project.id, user.id).catch((err) =>
        console.error("[projects] community auto-create failed:", err),
      );
      // No logo but a website? Derive a favicon (or initials tile) in the
      // background so a quick create looks finished without an upload.
      if (!project.logoUrl && project.domain) {
        void deriveProjectLogo({ projectId: project.id, name: project.name, domain: project.domain })
          .then((logoUrl) =>
            logoUrl
              ? storage.updateProject(project.id, { logoUrl }).then(() => {
                  invalidatePublicWaitlistsForProject(project.id).catch(() => {});
                  invalidatePublicCommunityForProject(project.id).catch(() => {});
                })
              : undefined,
          )
          .catch((err) => console.error("[projects] logo derivation failed:", err));
      }
      return res.status(201).json({ ...project, role: "owner" });
    } catch (err) {
      if (err instanceof z.ZodError) return res.status(400).json({ message: err.errors[0].message });
      return res.status(500).json({ message: "Failed to create workspace" });
    }
  });

  // Arc Autofill reads a product website so the create/onboarding forms can prefill the
  // name, tagline, description and favicon instead of asking for each by hand.
  const autofillProjectSchema = z.object({
    url: z.string().trim().min(1, "Enter your product URL").max(2000),
  });

  app.post("/api/projects/autofill", apiRateLimiter, requireAuth, requireRockoAccount, async (req, res) => {
    try {
      const { url } = autofillProjectSchema.parse(req.body);
      const domain = normalizeDomain(url);
      if (!domain) return res.status(400).json({ message: "Enter a valid website, like acme.com" });

      const meta = await inspectSite(domain);
      if (!meta) {
        return res.status(422).json({
          message: "Arc Autofill couldn't read that website. Check the address or enter the details manually.",
        });
      }

      let logoUrl: string | null = null;
      if (meta.logo && isObjectStorageConfigured()) {
        try {
          const stored = await uploadBlob({
            pathname: `project-logos/autofill-${domain}-${Date.now()}.${meta.logo.ext}`,
            body: meta.logo.body,
            contentType: meta.logo.contentType,
          });
          logoUrl = stored.url;
        } catch (err) {
          console.error("[projects/autofill] failed to store favicon:", err);
        }
      }
      // The metadata reader can know the favicon URL even when it could not
      // download the bytes. Copy that URL now so the create step never has to
      // hotlink the customer's site.
      if (!logoUrl && meta.faviconUrl && isObjectStorageConfigured()) {
        logoUrl = await persistRemoteProjectLogo({
          projectId: `autofill-${domain}`,
          url: meta.faviconUrl,
        });
      }

      return res.json({
        domain: meta.domain,
        name: meta.name,
        tagline: meta.tagline,
        description: meta.description,
        brandColor: meta.brandColor ?? DEFAULT_BRAND_COLOR,
        logoUrl: logoUrl ?? meta.faviconUrl,
      });
    } catch (err) {
      if (err instanceof z.ZodError) return res.status(400).json({ message: err.errors[0].message });
      console.error("[projects/autofill]", err);
      return res.status(500).json({ message: "Arc Autofill couldn't read that website" });
    }
  });

  app.post("/api/projects/logo", requireAuth, requireRockoAccount, upload.single("logo"), async (req, res) => {
    try {
      if (!req.file) return res.status(400).json({ message: "Logo image is required" });
      const image = validateImageUpload(req.file);
      if (!image) {
        return res.status(400).json({ message: "Use a PNG, JPEG, WEBP, GIF or AVIF image" });
      }
      const user = req.user as User;
      const safeUser = user.id.replace(/[^a-f0-9-]/gi, "");
      const { url: logoUrl } = await uploadBlob({
        pathname: `project-logos/tmp-${safeUser}-${Date.now()}${image.ext}`,
        body: req.file.buffer,
        contentType: image.contentType,
      });
      return res.json({ logoUrl });
    } catch { return res.status(500).json({ message: "Failed to upload logo" }); }
  });

  // Re-reads the workspace's own website and applies any changed brand copy.
  // The user never supplies a URL here: it comes from the saved domain, so
  // this can only refresh the workspace the caller already has access to.
  app.post("/api/projects/:projectId/refresh-brand", apiRateLimiter, requireAuth, async (req, res) => {
    try {
      const user = req.user as User;
      const projectId = String(req.params.projectId);
      const project = await storage.getProjectById(projectId);
      if (!project) return res.status(404).json({ message: "Workspace not found" });
      const access = await storage.canAccessProject(user.id, projectId);
      if (!access.allowed || !["owner", "editor"].includes(access.role ?? "")) {
        return res.status(403).json({ message: "Not authorized" });
      }
      if (!project.domain) {
        return res.status(400).json({
          message: "Add your product website to the workspace first, then fetch changes from it.",
          code: "NO_DOMAIN",
        });
      }

      const meta = await inspectSite(project.domain);
      if (!meta) {
        return res.status(422).json({
          message: "We couldn't read that website. Check the address or update the details manually.",
        });
      }

      const patch: { tagline?: string | null; description?: string | null; brandColor?: string } = {};
      const changes: Array<"tagline" | "description" | "brandColor"> = [];
      // Only replace copy the site actually provides — a missing headline on
      // the page must not wipe a tagline the user wrote by hand.
      if (meta.tagline && meta.tagline !== (project.tagline ?? null)) {
        patch.tagline = meta.tagline;
        changes.push("tagline");
      }
      if (meta.description && meta.description !== (project.description ?? null)) {
        patch.description = meta.description;
        changes.push("description");
      }
      if (meta.brandColor && meta.brandColor !== project.brandColor) {
        patch.brandColor = meta.brandColor;
        changes.push("brandColor");
      }

      if (changes.length === 0) {
        return res.json({ updated: false, changes: [], project: { ...project, role: access.role } });
      }

      const updated = await storage.updateProject(project.id, patch);
      await Promise.all([
        invalidatePublicWaitlistsForProject(projectId),
        invalidatePublicCommunityForProject(projectId),
      ]);
      return res.json({
        updated: true,
        changes,
        tagline: updated.tagline,
        description: updated.description,
        brandColor: updated.brandColor,
        project: { ...updated, role: access.role },
      });
    } catch (err) {
      console.error("[projects/refresh-brand]", err);
      return res.status(500).json({ message: "Failed to fetch changes from your website" });
    }
  });

  app.post("/api/projects/:projectId/logo", requireAuth, upload.single("logo"), async (req, res) => {
    try {
      const user = req.user as User;
      const projectId = String(req.params.projectId);
      const project = await storage.getProjectById(projectId);
      if (!project) return res.status(404).json({ message: "Workspace not found" });
      const access = await storage.canAccessProject(user.id, projectId);
      if (!access.allowed || !["owner", "editor"].includes(access.role ?? "")) return res.status(403).json({ message: "Not authorized" });
      if (!req.file) return res.status(400).json({ message: "Logo image is required" });
      const image = validateImageUpload(req.file);
      if (!image) {
        return res.status(400).json({ message: "Use a PNG, JPEG, WEBP, GIF or AVIF image" });
      }
      const filename = `project-logos/ws-${projectId}-${Date.now()}${image.ext}`;
      const ownedPrefix = `project-logos/ws-${projectId}-`;
      if (project.logoUrl) await deleteOwnedBlob(project.logoUrl, ownedPrefix);
      const { url: logoUrl } = await uploadBlob({ pathname: filename, body: req.file.buffer, contentType: image.contentType });
      await storage.updateProject(projectId, { logoUrl });
      await Promise.all([
        invalidatePublicWaitlistsForProject(projectId),
        invalidatePublicCommunityForProject(projectId),
      ]);
      return res.json({ logoUrl });
    } catch { return res.status(500).json({ message: "Failed to upload logo" }); }
  });

  app.patch("/api/projects/:projectId", requireAuth, async (req, res) => {
    try {
      const user = req.user as User;
      const projectId = String(req.params.projectId);
      const project = await storage.getProjectById(projectId);
      if (!project) return res.status(404).json({ message: "Workspace not found" });
      const access = await storage.canAccessProject(user.id, projectId);
      if (!access.allowed || !["owner", "editor"].includes(access.role ?? "")) return res.status(403).json({ message: "Not authorized" });
      const patch = updateProjectSchema.parse(req.body);
      if (patch.logoUrl) {
        const storedPath = blobPathname(patch.logoUrl);
        if (storedPath && !storedPath.startsWith("project-logos/")) {
          return res.status(400).json({ message: "Use a workspace logo uploaded through Rocko" });
        }
        const storedLogo = await persistRemoteProjectLogo({
          projectId,
          url: patch.logoUrl,
        });
        if (storedLogo) patch.logoUrl = storedLogo;
        else delete patch.logoUrl;
      }
      if (patch.hideBranding === true) {
        const subscription = await storage.getSubscription(projectId);
        const plan = (subscription?.plan as PlanTier) ?? "free";
        if (!PLAN_LIMITS[plan]?.hideBranding) {
          return res.status(402).json({
            message: "Removing Rocko branding is available on the Business plan.",
            code: "plan_limit",
          });
        }
      }
      if (patch.name && patch.name.trim() !== project.name.trim()) {
        const nameConflict = await findProjectNameConflict(project.ownerId, patch.name, project.id);
        if (nameConflict) {
          return res.status(409).json({
            message: projectNameConflictMessage(nameConflict),
            code: "PROJECT_NAME_CONFLICT",
            details: { projectId: nameConflict.projectId, words: nameConflict.words },
          });
        }
      }
      const updated = await storage.updateProject(project.id, patch);
      if (
        typeof req.body?.logoUrl !== "undefined" ||
        typeof patch.hideBranding !== "undefined" ||
        typeof patch.brandColor !== "undefined"
      ) {
        await Promise.all([
          invalidatePublicWaitlistsForProject(projectId),
          invalidatePublicCommunityForProject(projectId),
        ]);
      }
      return res.json({ ...updated, role: access.role });
    } catch (err) {
      if (err instanceof z.ZodError) return res.status(400).json({ message: err.errors[0].message });
      return res.status(500).json({ message: "Failed to update workspace" });
    }
  });

  app.delete("/api/projects/:projectId", requireAuth, async (req, res) => {
    try {
      const user = req.user as User;
      const projectId = String(req.params.projectId);
      const project = await storage.getProjectById(projectId);
      if (!project || project.ownerId !== user.id) return res.status(404).json({ message: "Workspace not found" });
      // Billing is per workspace: a deleted project must not keep billing. Cancel
      // its subscription and drop its Stripe customer before the row cascades.
      const stripeSecretKey = process.env.STRIPE_SECRET_KEY;
      const sub = await storage.getSubscription(projectId);
      if (stripeSecretKey && sub?.stripeCustomerId) {
        try {
          const stripe = new Stripe(stripeSecretKey, { apiVersion: STRIPE_API_VERSION });
          const subs = await stripe.subscriptions.list({ customer: sub.stripeCustomerId, status: "all", limit: 100 });
          for (const s of subs.data.filter((s) => s.status !== "canceled" && s.status !== "incomplete_expired")) await stripe.subscriptions.cancel(s.id);
          await stripe.customers.del(sub.stripeCustomerId);
        } catch {
          return res.status(503).json({ message: "Couldn't reach Stripe to cancel this workspace's subscription." });
        }
      }
      const domainFailures = await removeProjectCustomDomains([projectId]);
      if (domainFailures.length > 0) {
        console.error("[projects/delete] custom domain cleanup failed:", domainFailures);
        return res.status(503).json({
          message: "Couldn't remove this workspace's custom domains from Cloudflare. Try again in a moment.",
        });
      }
      await storage.deleteProject(projectId);
      return res.json({ ok: true });
    } catch { return res.status(500).json({ message: "Failed to delete workspace" }); }
  });

  /**
   * Move the workspace between its two stages. Going live is the one-way
   * ceremony: the first move stamps `graduatedAt` (founding badges derive from
   * it) and publishes a single "We're live" changelog entry. Moving back to
   * collect never deletes data or the stamp, so going live again is free.
   */
  app.patch("/api/projects/:projectId/stage", requireAuth, apiRateLimiter, async (req, res) => {
    try {
      await ensureProjectStageSchema();
      const user = req.user as User;
      const projectId = String(req.params.projectId);
      const project = await storage.getProjectById(projectId);
      if (!project) return res.status(404).json({ message: "Workspace not found" });
      const access = await storage.canAccessProject(user.id, projectId);
      if (!access.allowed || !["owner", "admin"].includes(access.role ?? "")) {
        return res.status(403).json({ message: "Not authorized" });
      }
      const { stage } = updateProjectStageSchema.parse(req.body);
      const enteringLive = stage === "live" && project.stage !== "live";

      const patch: { stage: string; graduatedAt?: Date } = { stage };
      if (enteringLive && !project.graduatedAt) patch.graduatedAt = new Date();
      await storage.updateProject(projectId, patch);

      if (enteringLive) {
        const [community] = await db
          .select({ id: communities.id })
          .from(communities)
          .where(eq(communities.projectId, projectId))
          .limit(1);
        if (community) {
          // The ceremony must never block the stage change itself: a failed
          // changelog insert is logged and the live state stands.
          try {
            const [existingEntry] = await db
              .select({ id: communityChangelogEntries.id })
              .from(communityChangelogEntries)
              .where(
                and(
                  eq(communityChangelogEntries.communityId, community.id),
                  eq(communityChangelogEntries.title, "We're live"),
                ),
              )
              .limit(1);
            const date = (project.graduatedAt ?? new Date()).toISOString().slice(0, 10);
            const body = `${project.name} has left early access and is now live. Thank you to every founding member who helped get us here.`;
            if (!existingEntry) {
              await db.insert(communityChangelogEntries).values({
                communityId: community.id,
                createdBy: user.id,
                date,
                tag: "New",
                title: "We're live",
                body,
                published: true,
              });
            }
            const [existingRelease] = await db
              .select({ id: releases.id })
              .from(releases)
              .where(and(eq(releases.workspaceId, projectId), eq(releases.title, "We're live")))
              .limit(1);
            if (!existingRelease) {
              await db.insert(releases).values({
                workspaceId: projectId,
                createdByUserId: user.id,
                title: "We're live",
                body,
                date,
                tags: ["New"],
                published: true,
                publishedAt: new Date(),
              });
            }
          } catch (ceremonyErr) {
            console.error("[projects] go-live changelog entry failed:", ceremonyErr);
          }
        }
      }

      await Promise.all([
        invalidatePublicWaitlistsForProject(projectId),
        invalidatePublicCommunityForProject(projectId),
      ]);
      const updated = await storage.getProjectById(projectId);
      return res.json({ ...updated, role: access.role });
    } catch (err) {
      if (err instanceof z.ZodError) {
        return res.status(400).json({ message: err.errors[0].message });
      }
      console.error("[projects] stage update failed:", err);
      return res.status(500).json({ message: "Failed to update stage" });
    }
  });

  // ── Project Members ──────────────────────────────────────────────────────
  app.get("/api/projects/:projectId/members", requireAuth, async (req, res) => {
    const user = req.user as User;
    const projectId = String(req.params.projectId);
    const access = await storage.canAccessProject(user.id, projectId);
    if (!access.allowed) return res.status(403).json({ message: "Not authorized" });
    const members = await storage.listProjectMembers(projectId);
    return res.json(
      members.map(({ inviteToken: _inviteToken, inviteExpiry: _inviteExpiry, ...member }) => member),
    );
  });

  app.post("/api/projects/:projectId/leave", requireAuth, async (req, res) => {
    try {
      const user = req.user as User;
      const projectId = String(req.params.projectId);
      const project = await storage.getProjectById(projectId);
      if (!project) return res.status(404).json({ message: "Workspace not found" });
      const access = await storage.canAccessProject(user.id, projectId);
      if (!access.allowed) return res.status(403).json({ message: "Not authorized" });
      if (access.role === "owner") return res.status(403).json({ message: "The project owner cannot leave. Transfer ownership or delete the workspace instead." });
      const member = await storage.getProjectMemberByUserId(projectId, user.id);
      if (!member) return res.status(404).json({ message: "Membership not found" });
      await storage.removeProjectMember(member.id);
      notifyProjectAdminsAndOwners(project.id, project.name, member, "left").catch(() => {});
      return res.json({ ok: true });
    } catch { return res.status(500).json({ message: "Failed to leave project" }); }
  });

  // ── Profile & account management ─────────────────────────────────────────
  app.put("/api/me", apiRateLimiter, requireSessionAuth, async (req, res) => {
    try {
      const user = req.user as User;
      const input = updateProfileSchema.parse(req.body);
      const updateData: Parameters<typeof storage.updateUser>[1] = {};
      if (input.displayName !== undefined) updateData.displayName = input.displayName;
      if (input.avatarUrl !== undefined) updateData.avatarUrl = input.avatarUrl ?? undefined;
      if (input.theme !== undefined) updateData.theme = input.theme;
      if (input.email !== undefined && input.email !== user.email) {
        return res.status(400).json({ message: "Changing your email address is not supported." });
      }
      if (input.username !== undefined) {
        await ensureUsernameChangeSchema();
        const current = await storage.getUserById(user.id);
        if (!current) return res.status(401).json({ message: "Not authenticated" });
        if (input.username !== current.username) {
          if (!current.usernameChangeAllowed) {
            return res.status(403).json({ message: "Your username can only be changed once." });
          }
          const taken = await storage.getUserByUsername(input.username);
          if (taken && taken.id !== current.id) {
            return res.status(409).json({ message: "That username is already taken. Try another one." });
          }
          updateData.username = input.username;
          updateData.usernameChangeAllowed = false;
          updateData.usernameChangedAt = new Date();
        }
      }
      let updated;
      try {
        updated = await storage.updateUser(user.id, updateData);
      } catch (err) {
        if ((err as { code?: string }).code === "23505") {
          return res.status(409).json({ message: "That username is already taken. Try another one." });
        }
        throw err;
      }
      if (input.displayName !== undefined) {
        await storage.upsertOnboardingSession(user.id, { currentStep: input.displayName?.trim() ? "project" : "profile_name", displayNameStatus: input.displayName?.trim() ? "complete" : "not_started" });
      }
      return res.status(200).json({ ...safeUserPayload(updated), emailChangePending: false });
    } catch (err) {
      if (err instanceof z.ZodError) return res.status(400).json({ message: err.errors[0].message });
      return res.status(500).json({ message: "Failed to update profile" });
    }
  });

  app.post("/api/me/avatar", apiRateLimiter, requireSessionAuth, upload.single("avatar"), async (req, res) => {
    try {
      const user = req.user as User;
      if (!req.file) return res.status(400).json({ message: "Avatar image is required" });
      const image = validateImageUpload(req.file);
      if (!image) {
        return res.status(400).json({ message: "Use a PNG, JPEG, WEBP, GIF or AVIF image" });
      }
      const safeBasename = user.id.replace(/[^a-f0-9-]/gi, "");
      const filename = `avatars/${safeBasename}-${Date.now()}${image.ext}`;
      if (user.avatarUrl) await deleteOwnedBlob(user.avatarUrl, `avatars/${safeBasename}-`);
      const { url: avatarUrl } = await uploadBlob({ pathname: filename, body: req.file.buffer, contentType: image.contentType });
      const updated = await storage.updateUser(user.id, { avatarUrl });
      return res.json({ avatarUrl, user: safeUserPayload(updated) });
    } catch { return res.status(500).json({ message: "Failed to upload avatar" }); }
  });

  app.get("/api/me/verify-email", apiRateLimiter, async (req, res) => {
    const token = req.query.token as string;
    if (!token) return res.status(400).send("Missing token");
    const user = await storage.getUserByEmailVerificationToken(token);
    if (!user) return res.status(400).send("Invalid or expired verification link.");
    // Legacy token links now hand off to the PIN-based verify screen, where
    // the user can request a fresh code.
    return res.redirect(`/auth/verify-email?email=${encodeURIComponent(user.email)}`);
  });

  app.get("/api/me/notifications", requireAuth, async (req, res) => {
    const user = req.user as User;
    const full = await storage.getUserById(user.id);
    return res.json({
      newsletter: full?.newsletterSubscribed ?? true,
      productUpdates: full?.productUpdates ?? true,
      securityAlerts: full?.securityAlerts ?? true,
      billingUpdates: full?.billingUpdates ?? true,
      devbaseNewsletter: full?.devbaseNewsletterSubscribed ?? false,
      devbaseNewsletterFrequency: full?.devbaseNewsletterFrequency ?? "weekly",
    });
  });

  app.put("/api/me/notifications", requireAuth, async (req, res) => {
    try {
      const user = req.user as User;
      const body = z.object({ newsletter: z.boolean().optional(), productUpdates: z.boolean().optional(), securityAlerts: z.boolean().optional(), billingUpdates: z.boolean().optional(), devbaseNewsletter: z.boolean().optional() }).parse(req.body);
      const update: Record<string, boolean> = {};
      if (body.newsletter !== undefined) update.newsletterSubscribed = body.newsletter;
      if (body.productUpdates !== undefined) update.productUpdates = body.productUpdates;
      if (body.securityAlerts !== undefined) update.securityAlerts = body.securityAlerts;
      if (body.billingUpdates !== undefined) update.billingUpdates = body.billingUpdates;
      await storage.updateUser(user.id, update as any);
      // Mirror the product-updates preference into the Resend segment so
      // marketing broadcasts reach exactly the people who opted in. Fire and
      // forget: the save must not fail if Resend is unreachable.
      if (body.productUpdates !== undefined) {
        if (body.productUpdates) {
          void addToProductUpdatesAudience(user.email, { firstName: user.displayName });
        } else {
          void removeFromProductUpdatesAudience(user.email);
        }
      }

      let devbaseNewsletter = user.devbaseNewsletterSubscribed ?? false;
      let devbaseNewsletterFrequency = user.devbaseNewsletterFrequency ?? "weekly";
      if (body.devbaseNewsletter !== undefined) {
        const fullUser = (await storage.getUserById(user.id)) ?? user;
        const preference = await updateDevbaseNewsletterPreference(fullUser, body.devbaseNewsletter);
        devbaseNewsletter = preference.subscribed;
        devbaseNewsletterFrequency = preference.frequency;
      }

      return res.json({ ...body, devbaseNewsletter, devbaseNewsletterFrequency });
    } catch (err) { if (err instanceof z.ZodError) return res.status(400).json({ message: err.errors[0].message }); return res.status(500).json({ message: "Failed to update preferences" }); }
  });

  app.put("/api/me/last-project", requireAuth, async (req, res) => {
    try {
      const user = req.user as User;
      const { projectId } = z.object({ projectId: z.string() }).parse(req.body);
      await db.update(users).set({ lastProjectId: projectId }).where(eq(users.id, user.id));
      return res.json({ ok: true });
    } catch (err) { if (err instanceof z.ZodError) return res.status(400).json({ message: err.errors[0].message }); return res.status(500).json({ message: "Failed to update" }); }
  });

  app.delete("/api/me", authRateLimiter, requireSessionAuth, async (req, res) => {
    try {
      const user = req.user as User;
      const input = deleteAccountSchema.parse(req.body);
      const fullUser = await storage.getUserById(user.id);
      if (!fullUser) return res.status(404).json({ message: "User not found" });
      // Typed confirmation is checked server-side so erasure intent is proven
      // even when the provider can no longer verify a password.
      const confirm = input.confirm.trim().toLowerCase();
      const expected = [fullUser.email, fullUser.username]
        .filter((value): value is string => Boolean(value))
        .map((value) => value.trim().toLowerCase());
      if (!expected.includes(confirm)) {
        return res.status(400).json({ message: "Type your email address to confirm deletion" });
      }
      // Passwordless legacy accounts prove intent with the authenticated
      // session plus the typed confirmation above.
      const hasPassword = isUsablePasswordHash(fullUser.password);
      if (hasPassword && !(await verifyPasswordForUser(fullUser, input.password))) {
        return res.status(400).json({ message: "Password is incorrect" });
      }
      const userEmail = fullUser.email;
      const userDisplayName = fullUser.displayName ?? fullUser.username;
      const stripeSecretKey = process.env.STRIPE_SECRET_KEY;
      // Billing is per workspace: every project the account pays for owns its
      // own Stripe customer, so cancel and delete each one.
      const userSubs = await storage.listSubscriptionsByUser(user.id);
      const customerIds = [...new Set(userSubs.map((s) => s.stripeCustomerId).filter((id): id is string => Boolean(id)))];
      if (stripeSecretKey && customerIds.length > 0) {
        try {
          const stripe = new Stripe(stripeSecretKey, { apiVersion: STRIPE_API_VERSION });
          for (const customerId of customerIds) {
            const subs = await stripe.subscriptions.list({ customer: customerId, status: "all", limit: 100 });
            for (const s of subs.data.filter((s) => s.status !== "canceled" && s.status !== "incomplete_expired")) await stripe.subscriptions.cancel(s.id);
            await stripe.customers.del(customerId);
          }
        } catch (e) {
          return res.status(503).json({ message: "Couldn't reach Stripe to cancel your subscription." });
        }
      }
      const ownedProjects = (await storage.listProjects(user.id)).filter((w) => w.role === "owner");
      const domainFailures = await removeProjectCustomDomains(ownedProjects.map((w) => w.id));
      if (domainFailures.length > 0) {
        console.error("[me/delete] custom domain cleanup failed:", domainFailures);
        return res.status(503).json({
          message: "Couldn't remove your custom domains from Cloudflare. Try again in a moment.",
        });
      }
      // Keep only the email, for 14 days, so a same-email signup inside the
      // window can be permanently blocked for free-tier abuse.
      await recordAccountDeletionHold(userEmail);
      // Audit rows are removed with the account, so leave a server-side trail.
      console.log(`[me/delete] deleting user ${user.id} (password set: ${hasPassword})`);
      await storage.deleteUser(user.id);
      await removeDevbaseNewsletterForDeletedAccount(userEmail).catch((err) =>
        console.error("[me/delete] newsletter cleanup failed:", err),
      );
      void deleteResendContact(userEmail).catch((err) =>
        console.error("[me/delete] Resend contact cleanup failed:", err),
      );
      const safeUser = user.id.replace(/[^a-f0-9-]/gi, "");
      if (fullUser.avatarUrl) {
        await deleteOwnedBlob(fullUser.avatarUrl, `avatars/${safeUser}-`).catch(() => {});
      }
      for (const project of ownedProjects) {
        if (project.logoUrl) {
          await deleteOwnedBlob(project.logoUrl, `project-logos/ws-${project.id}-`).catch(() => {});
        }
      }
      sendAccountDeletionEmail(userEmail, userDisplayName).catch(() => {});
      req.session.destroy(() => {
        res.clearCookie(SESSION_COOKIE, sessionCookieClearOptions(req));
        res.clearCookie("XSRF-TOKEN", { ...sessionCookieClearOptions(req), httpOnly: false });
        return res.status(200).json({ message: "Account deleted" });
      });
    } catch (err) {
      if (err instanceof z.ZodError) return res.status(400).json({ message: err.errors[0].message });
      return res.status(500).json({ message: "Failed to delete account" });
    }
  });

  app.post("/api/billing/portal", authRateLimiter, requireAuth, async (req, res) => {
    const stripeSecretKey = process.env.STRIPE_SECRET_KEY;
    if (!stripeSecretKey) return res.status(503).json({ message: "Billing not configured" });
    try {
      const stripe = new Stripe(stripeSecretKey, { apiVersion: STRIPE_API_VERSION });
      const user = req.user as User;
      const fullUser = await storage.getUserById(user.id);
      if (!fullUser) return res.status(404).json({ message: "User not found" });
      const { projectId } = z.object({ projectId: z.string().min(1) }).parse(req.body ?? {});
      const project = await storage.getProjectById(projectId);
      if (!project || project.ownerId !== user.id) return res.status(404).json({ message: "Workspace not found" });
      let sub = await storage.getSubscription(projectId);
      let customerId = sub?.stripeCustomerId ?? null;
      if (customerId) {
        try { const c = await stripe.customers.retrieve(customerId); if ((c as Stripe.DeletedCustomer).deleted) customerId = null; } catch { customerId = null; }
      }
      if (!customerId) {
        const created = await stripe.customers.create({ email: fullUser.email, name: project.name, metadata: { userId: String(fullUser.id), projectId } });
        customerId = created.id;
        await storage.createSubscription(projectId, fullUser.id, { stripeCustomerId: customerId });
      }
      const portalSession = await stripe.billingPortal.sessions.create({ customer: customerId, return_url: `${getPublicUrl(req)}/workspaces/configure/billing` });
      return res.json({ url: portalSession.url });
    } catch { return res.status(500).json({ message: "Failed to open billing portal" }); }
  });

  // ── Stripe webhook ────────────────────────────────────────────────────────
  app.post("/api/billing/webhook", async (req, res) => {
    const stripeSecretKey = process.env.STRIPE_SECRET_KEY;
    // Production and local development use different Stripe webhook endpoints,
    // so each has its own signing secret.
    const webhookSecret =
      process.env.NODE_ENV === "development"
        ? process.env.STRIPE_WEBHOOK_SECRET_DEV
        : process.env.STRIPE_WEBHOOK_SECRET;
    if (!stripeSecretKey || !webhookSecret) return res.status(503).send("Billing not configured");
    const sig = req.headers["stripe-signature"];
    const raw = req.rawBody;
    if (!sig || !raw) return res.status(400).send("Missing signature");
    const stripe = new Stripe(stripeSecretKey, { apiVersion: STRIPE_API_VERSION });
    let event: Stripe.Event;
    try { event = stripe.webhooks.constructEvent(raw as Buffer, sig as string, webhookSecret); } catch { return res.status(400).json({ message: "Invalid webhook signature" }); }
    try {
      switch (event.type) {
        case "checkout.session.completed": {
          const session = event.data.object as Stripe.Checkout.Session;
          let subscriptionId: string | null = typeof session.subscription === "string" ? session.subscription : session.subscription?.id ?? null;
          const projectIdFromMeta = session.metadata?.projectId ?? null;
          const userIdFromMeta = session.metadata?.userId ?? null;
          if (!subscriptionId) break;
          const stripeSub = await stripe.subscriptions.retrieve(subscriptionId);
          const customerId = typeof stripeSub.customer === "string" ? stripeSub.customer : stripeSub.customer.id;
          let billingRow = await storage.getSubscriptionByStripeCustomerId(customerId);
          if (!billingRow && projectIdFromMeta) billingRow = await storage.getSubscription(projectIdFromMeta);
          if (!billingRow && projectIdFromMeta && userIdFromMeta) {
            billingRow = await storage.createSubscription(projectIdFromMeta, String(userIdFromMeta), { stripeCustomerId: customerId });
          }
          if (!billingRow?.projectId) break;
          const priceId = stripeSub.items.data[0]?.price?.id;
          const priceInfo = planInfoFromPriceId(priceId);
          const isLive = stripeSub.status === "active" || stripeSub.status === "trialing" || stripeSub.status === "past_due";
          const renewsAt = (stripeSub as unknown as { current_period_end?: number }).current_period_end;
          const paused = Boolean(stripeSub.pause_collection);
          const prevSub = billingRow;
          await storage.updateSubscription(billingRow.projectId, {
            stripeCustomerId: customerId, stripeSubscriptionId: isLive ? stripeSub.id : null,
            plan: isLive && priceInfo ? priceInfo.plan : "free",
            billingPeriod: "monthly",
            subscriptionStatus: paused ? "paused" : stripeSub.status, planRenewsAt: renewsAt ? new Date(renewsAt * 1000) : null, cancelAtPeriodEnd: !!stripeSub.cancel_at_period_end,
          });
          if (isLive) {
            const customerSubs = await stripe.subscriptions.list({ customer: customerId, status: "all", limit: 100 });
            for (const s of customerSubs.data) {
              if (s.id === stripeSub.id) continue;
              if (s.status === "active" || s.status === "trialing" || s.status === "past_due" || s.status === "unpaid") {
                try { await stripe.subscriptions.cancel(s.id); } catch {}
              }
            }
          }
          const user = billingRow.userId ? await storage.getUserById(billingRow.userId) : null;
          if (isLive && user?.email && priceInfo) {
            const planLabel = PLAN_LABELS[priceInfo.plan];
            const isNewSub = event.type === "checkout.session.completed" || !prevSub?.stripeSubscriptionId;
            const displayName = user.displayName ?? user.username ?? "";
            sendSubscriptionUpdateEmail(user.email, displayName, planLabel, isNewSub ? "new" : "updated").catch(() => {});
          }
          break;
        }
        case "customer.subscription.created":
        case "customer.subscription.updated":
        case "customer.subscription.paused":
        case "customer.subscription.resumed": {
          const stripeEventSub = event.data.object as Stripe.Subscription;
          const subscriptionId = stripeEventSub.id;
          const projectIdFromMeta = stripeEventSub.metadata?.projectId ?? null;
          const userIdFromMeta = stripeEventSub.metadata?.userId ?? null;
          const stripeSub = await stripe.subscriptions.retrieve(subscriptionId);
          const customerId = typeof stripeSub.customer === "string" ? stripeSub.customer : stripeSub.customer.id;
          let billingRow = await storage.getSubscriptionByStripeCustomerId(customerId);
          if (!billingRow && projectIdFromMeta) billingRow = await storage.getSubscription(projectIdFromMeta);
          if (!billingRow && projectIdFromMeta && userIdFromMeta) {
            billingRow = await storage.createSubscription(projectIdFromMeta, String(userIdFromMeta), { stripeCustomerId: customerId });
          }
          if (!billingRow?.projectId) break;
          const priceId = stripeSub.items.data[0]?.price?.id;
          const priceInfo = planInfoFromPriceId(priceId);
          const isLive = stripeSub.status === "active" || stripeSub.status === "trialing" || stripeSub.status === "past_due";
          const renewsAt = (stripeSub as unknown as { current_period_end?: number }).current_period_end;
          const paused = Boolean(stripeSub.pause_collection);
          const prevSub = billingRow;
          await storage.updateSubscription(billingRow.projectId, {
            stripeCustomerId: customerId, stripeSubscriptionId: isLive ? stripeSub.id : null,
            plan: isLive && priceInfo ? priceInfo.plan : "free",
            billingPeriod: "monthly",
            subscriptionStatus: paused ? "paused" : stripeSub.status, planRenewsAt: renewsAt ? new Date(renewsAt * 1000) : null, cancelAtPeriodEnd: !!stripeSub.cancel_at_period_end,
          });
          const user = billingRow.userId ? await storage.getUserById(billingRow.userId) : null;
          if (isLive && user?.email && priceInfo) {
            const planLabel = PLAN_LABELS[priceInfo.plan];
            const isNewSub = !prevSub?.stripeSubscriptionId;
            const displayName = user.displayName ?? user.username ?? "";
            sendSubscriptionUpdateEmail(user.email, displayName, planLabel, isNewSub ? "new" : "updated").catch(() => {});
          }
          break;
        }
        case "customer.subscription.deleted": {
          const deletedSub = event.data.object as Stripe.Subscription;
          const customerId = typeof deletedSub.customer === "string" ? deletedSub.customer : deletedSub.customer.id;
          const projectIdFromMeta = deletedSub.metadata?.projectId ?? null;
          let billingRow = await storage.getSubscriptionByStripeCustomerId(customerId);
          if (!billingRow && projectIdFromMeta) billingRow = await storage.getSubscription(projectIdFromMeta);
          if (!billingRow?.projectId) break;
          if (billingRow.stripeSubscriptionId && billingRow.stripeSubscriptionId !== deletedSub.id) break;
          await storage.updateSubscription(billingRow.projectId, { stripeSubscriptionId: null, plan: "free", billingPeriod: "monthly", subscriptionStatus: "canceled", planRenewsAt: null, cancelAtPeriodEnd: false });
          const user = billingRow.userId ? await storage.getUserById(billingRow.userId) : null;
          if (user?.email) {
            const displayName = user.displayName ?? user.username ?? "";
            const prevPlanLabel = billingRow.plan ? PLAN_LABELS[billingRow.plan as PaidPlan] ?? PLAN_LABELS.pro : PLAN_LABELS.pro;
            sendSubscriptionUpdateEmail(user.email, displayName, prevPlanLabel, "cancelled").catch(() => {});
          }
          break;
        }
        default: break;
      }
      return res.json({ received: true });
    } catch { return res.status(500).send("webhook handler error"); }
  });

}
