import { and, asc, count, desc, eq, gte, inArray, isNotNull, isNull, ilike, like, lte, not, or, sql } from "drizzle-orm";
import { db } from "./db";
import { generateUniqueSupportCode } from "./lib/project-slug";
import { createHash, randomUUID, randomBytes } from "crypto";
import {
  usage,
  users,
  onboardingSessions,
  ONBOARDING_STEPS,
  projects,
  projectMembers,
  communities,
  waitlists,
  auditLogs,
  notifications,
  type Notification,
  type User,
  type OnboardingSession,
  type OnboardingStep,
  type Project,
  type ProjectMember,
  type Subscription,
  type UserUiPreferences,
  userSessions,
  type UserSession,
  sessionTable,
  featuredLaunchComments,
  devbaseNewsletterSubscribers,
} from "@shared/schema";
import { defaultAvatarUrl } from "@shared/avatar";
import { assertSignupEmailAllowed } from "./lib/account/abuse";
import { linkNewsletterAfterSignup } from "./lib/newsletter/account";
import { DEFAULT_ACCOUNT_KIND, WAITIMO_ACCOUNT, type AccountKind } from "@shared/accounts";
import type { StackNewsletterFrequency } from "@shared/newsletter";

function stepRank(step: string | null | undefined) {
  const index = ONBOARDING_STEPS.indexOf(step as OnboardingStep);
  return index === -1 ? 0 : index;
}

/**
 * Project ids are uuids. Ids that are not (stale fixtures, slugs, tampered
 * requests) must never reach Postgres: the uuid cast fails the whole query
 * with a 500 instead of a clean "not found / no access".
 */
const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function isUuid(value: string): boolean {
  return UUID_PATTERN.test(value);
}

function monotonicOnboardingSessionPatch(existing: OnboardingSession | undefined, data: Partial<OnboardingSession>): Partial<OnboardingSession> {
  if (!data.currentStep) return data;
  const currentStep = stepRank(data.currentStep) >= stepRank(existing?.currentStep) ? data.currentStep : existing?.currentStep;
  return { ...data, currentStep };
}

interface IPendingEmailResult {
  id: string;
  email: string;
  pendingEmail: string | null;
  pendingEmailToken: string | null;
  pendingEmailExpiry: Date | null;
}

export interface IStorage {
  getUserById(id: string): Promise<User | undefined>;
  getUserByUsername(username: string): Promise<User | undefined>;
  getUserByEmail(email: string): Promise<User | undefined>;
  createUser(data: { username: string; email: string; password: string; displayName?: string; avatarUrl?: string; emailVerified?: boolean; emailVerificationToken?: string; emailVerificationExpiry?: Date; onboardingStep?: number; usernameChangeAllowed?: boolean; accountKind?: AccountKind }): Promise<User>;
  updateUser(id: string, data: Partial<{ username: string; usernameChangeAllowed: boolean; usernameChangedAt: Date | null; displayName: string; avatarUrl: string | null; email: string; password: string; emailVerified: boolean; emailVerificationToken: string | null; emailVerificationExpiry: Date | null; pendingEmail: string | null; pendingEmailToken: string | null; pendingEmailExpiry: Date | null; passwordResetToken: string | null; passwordResetExpiry: Date | null; newsletterSubscribed: boolean; productUpdates: boolean; securityAlerts: boolean; billingUpdates: boolean; emailChangeCount: number; totpSecret: string | null; totpEnabled: boolean; onboardingStep: number; theme: string; uiPreferences: UserUiPreferences; lastProjectId: string | null; accountKind: AccountKind; devbaseNewsletterSubscribed: boolean; devbaseNewsletterFrequency: StackNewsletterFrequency; accountStatus: string; accountStatusReason: string | null; accountStatusChangedAt: Date | null; sessionVersion: number }>): Promise<User>;
  bumpUserSessionVersion(id: string): Promise<User>;
  deleteUser(id: string): Promise<void>;
  getSubscription(projectId: string): Promise<Subscription | undefined>;
  getSubscriptionByStripeCustomerId(customerId: string): Promise<Subscription | undefined>;
  listSubscriptionsByUser(userId: string): Promise<Subscription[]>;
  createSubscription(projectId: string, ownerId: string, data?: Partial<Subscription>): Promise<Subscription>;
  updateSubscription(projectId: string, data: Partial<Subscription>): Promise<Subscription>;
  getUserByEmailVerificationToken(token: string): Promise<User | undefined>;
  getUserByPendingEmailToken(token: string): Promise<User | undefined>;
  getUserByPasswordResetToken(token: string): Promise<User | undefined>;
  getOnboardingSession(userId: string): Promise<OnboardingSession | undefined>;
  createOnboardingSession(userId: string, data?: Partial<OnboardingSession>): Promise<OnboardingSession>;
  upsertOnboardingSession(userId: string, data: Partial<OnboardingSession>): Promise<OnboardingSession>;
  createProject(ownerId: string, data: { name: string; slug: string; logoUrl?: string; tagline?: string | null; description?: string | null; domain?: string | null; brandColor?: string }): Promise<Project>;
  updateProject(projectId: string, data: { name?: string; logoUrl?: string; slug?: string; supportCode?: string; tagline?: string | null; description?: string | null; domain?: string | null; brandColor?: string; hideBranding?: boolean; stage?: string; graduatedAt?: Date | null }): Promise<Project>;
  deleteProject(projectId: string): Promise<void>;
  listProjects(userId: string): Promise<(Project & { role: string })[]>;
  getProjectById(id: string): Promise<Project | undefined>;
  canAccessProject(userId: string, projectId: string): Promise<{ allowed: boolean; role: string | null }>;
  listProjectMembers(projectId: string): Promise<ProjectMember[]>;
  getProjectMember(id: string): Promise<ProjectMember | undefined>;
  getProjectMemberByEmail(projectId: string, email: string): Promise<ProjectMember | undefined>;
  getProjectMemberByToken(token: string): Promise<ProjectMember | undefined>;
  getProjectMemberByUserId(projectId: string, userId: string): Promise<ProjectMember | undefined>;
  createProjectMember(projectId: string, data: { email: string; role: string; userId?: string; inviteToken?: string; inviteExpiry?: Date; status?: string }): Promise<ProjectMember>;
  updateProjectMember(id: string, data: { role?: string; userId?: string | null; status?: string; inviteToken?: string | null; inviteExpiry?: Date | null }): Promise<ProjectMember>;
  removeProjectMember(id: string): Promise<void>;
  getUsage(userId: string): Promise<{ storageUsed: number; designFilesCount: number; versionCount: number; componentCount: number }>;
  incrementUsage(userId: string, field: string, amount?: number): Promise<void>;
  createAuditLog(userId: string, action: string, details?: string, ipAddress?: string): Promise<void>;
  getAuditLogs(userId: string, limit?: number): Promise<Array<{ id: string; action: string; details: string | null; createdAt: Date }>>;
  listUserSessions(userId: string): Promise<UserSession[]>;
  getUserSessionBySessionId(sessionId: string): Promise<UserSession | undefined>;
  createUserSession(userId: string, data: { sessionId: string; userAgent?: string; browser?: string; os?: string; device?: string; ipAddress?: string; location?: string }): Promise<UserSession>;
  updateUserSession(id: string, data: { isCurrent?: boolean; lastActiveAt?: Date }): Promise<UserSession>;
  deleteUserSession(id: string): Promise<void>;
  deleteUserSessionsByUserId(userId: string, excludeSessionId?: string): Promise<void>;
  deleteExpressSessionBySid(sid: string): Promise<void>;
  deleteExpressSessionsBySids(sids: string[]): Promise<void>;
  listNotifications(userId: string, limit?: number): Promise<Notification[]>;
  countUnreadNotifications(userId: string): Promise<number>;
  markNotificationsRead(userId: string, id?: string): Promise<void>;
  createNotifications(rows: Array<{ userId: string; type: string; title: string; body?: string | null; href?: string | null }>): Promise<void>;
}

class DatabaseStorage implements IStorage {
  // ── Users ────────────────────────────────────────────────────────────────
  async getUserById(id: string): Promise<User | undefined> {
    const [user] = await db.select().from(users).where(eq(users.id, id));
    return user;
  }

  async getUserByUsername(username: string): Promise<User | undefined> {
    const [user] = await db.select().from(users).where(eq(users.username, username));
    return user;
  }

  async getUserByEmail(email: string): Promise<User | undefined> {
    const [user] = await db.select().from(users).where(eq(users.email, email));
    return user;
  }

  async createUser(data: {
    username: string; email: string; password: string;
    displayName?: string; avatarUrl?: string;
    emailVerified?: boolean; emailVerificationToken?: string;
    emailVerificationExpiry?: Date; onboardingStep?: number;
    usernameChangeAllowed?: boolean; accountKind?: AccountKind;
  }): Promise<User> {
    // A deleted account leaves a 14-day email-only hold. Creating any account
    // from that email inside the window permanently blocks it.
    await assertSignupEmailAllowed(data.email);

    const accountKind = data.accountKind ?? DEFAULT_ACCOUNT_KIND;
    const user = await db.transaction(async (tx) => {
      const [created] = await tx.insert(users).values({
        ...data,
        accountKind,
        devbaseNewsletterSubscribed: accountKind === WAITIMO_ACCOUNT,
        devbaseNewsletterFrequency: "weekly",
        avatarUrl: data.avatarUrl ?? defaultAvatarUrl(data.username),
        publicId: `usr_${randomBytes(12).toString("hex")}`,
      }).returning();
      const existing = await tx.select().from(onboardingSessions)
        .where(eq(onboardingSessions.userId, created.id)).limit(1);
      const patch = monotonicOnboardingSessionPatch(existing[0], {
        currentStep: data.emailVerified ? "profile_name" : "email_verification",
        emailVerificationStatus: data.emailVerified ? "verified" : "pending",
        displayNameStatus: data.displayName ? "complete" : "not_started",
      });
      await tx.insert(onboardingSessions).values({
        userId: created.id, ...patch, updatedAt: new Date(),
      }).onConflictDoUpdate({
        target: onboardingSessions.userId,
        set: { ...patch, updatedAt: new Date() },
      });
      return created;
    });

    // Links any newsletter signup made with this email before the account
    // existed; Rocko accounts are subscribed weekly by default.
    return linkNewsletterAfterSignup(user);
  }

  async updateUser(id: string, data: Record<string, unknown>): Promise<User> {
    const [user] = await db.update(users).set(data).where(eq(users.id, id)).returning();
    return user;
  }

  async bumpUserSessionVersion(id: string): Promise<User> {
    const [user] = await db
      .update(users)
      .set({ sessionVersion: sql`${users.sessionVersion} + 1` })
      .where(eq(users.id, id))
      .returning();
    return user;
  }

  async deleteUser(id: string): Promise<void> {
    await db.transaction(async (tx) => {
      const ownedProjects = await tx.select({ id: projects.id }).from(projects).where(eq(projects.ownerId, id));
      const ownedProjectIds = ownedProjects.map((w) => w.id);

      if (ownedProjectIds.length > 0) {
        await tx.delete(projectMembers).where(inArray(projectMembers.projectId, ownedProjectIds));
      }
      await tx.delete(projectMembers).where(eq(projectMembers.userId, id));
      // Public WaitBase comments keep the thread but lose the deleted author's
      // name and avatar, so no profile data survives the account.
      await tx
        .update(featuredLaunchComments)
        .set({ authorName: "Deleted user", authorAvatarUrl: null, userId: null })
        .where(eq(featuredLaunchComments.userId, id));
      // Newsletter rows carry a name and email; remove them atomically so the
      // deletion hold is the only email-only record left behind.
      const [target] = await tx
        .select({ email: users.email })
        .from(users)
        .where(eq(users.id, id))
        .limit(1);
      if (target?.email) {
        await tx
          .delete(devbaseNewsletterSubscribers)
          .where(
            or(
              eq(devbaseNewsletterSubscribers.userId, id),
              eq(devbaseNewsletterSubscribers.email, target.email.toLowerCase()),
            ),
          );
      }
      await tx.delete(onboardingSessions).where(eq(onboardingSessions.userId, id));
      await tx.delete(auditLogs).where(eq(auditLogs.userId, id));
      await tx.delete(usage).where(eq(usage.userId, id));
      const { subscriptions } = await import("@shared/schema");
      await tx.delete(subscriptions).where(eq(subscriptions.userId, id));
      await tx.delete(projects).where(eq(projects.ownerId, id));
      await tx.delete(users).where(eq(users.id, id));
    });
  }

  // ── Subscriptions (per workspace) ───────────────────────────────────────────
  async getSubscription(projectId: string): Promise<Subscription | undefined> {
    const { subscriptions } = await import("@shared/schema");
    const [sub] = await db.select().from(subscriptions).where(eq(subscriptions.projectId, projectId));
    return sub;
  }

  async getSubscriptionByStripeCustomerId(customerId: string): Promise<Subscription | undefined> {
    const { subscriptions } = await import("@shared/schema");
    const [sub] = await db.select().from(subscriptions).where(eq(subscriptions.stripeCustomerId, customerId));
    return sub;
  }

  async listSubscriptionsByUser(userId: string): Promise<Subscription[]> {
    const { subscriptions } = await import("@shared/schema");
    return db.select().from(subscriptions).where(eq(subscriptions.userId, userId));
  }

  async createSubscription(projectId: string, ownerId: string, data?: Partial<Subscription>): Promise<Subscription> {
    const { subscriptions } = await import("@shared/schema");
    const existing = await this.getSubscription(projectId);
    if (existing) return this.updateSubscription(projectId, data ?? {});
    const [sub] = await db.insert(subscriptions).values({
      projectId, userId: ownerId, ...data, updatedAt: new Date(),
    }).returning();
    return sub;
  }

  async updateSubscription(projectId: string, data: Partial<Subscription>): Promise<Subscription> {
    const { subscriptions } = await import("@shared/schema");
    const [sub] = await db.update(subscriptions).set({ ...data, updatedAt: new Date() }).where(eq(subscriptions.projectId, projectId)).returning();
    return sub;
  }

  async getUserByEmailVerificationToken(token: string): Promise<User | undefined> {
    const [user] = await db.select().from(users).where(eq(users.emailVerificationToken, token));
    return user;
  }

  async getUserByPendingEmailToken(token: string): Promise<User | undefined> {
    const [user] = await db.select().from(users).where(eq(users.pendingEmailToken, token));
    return user;
  }

  async getUserByPasswordResetToken(token: string): Promise<User | undefined> {
    const [user] = await db.select().from(users).where(eq(users.passwordResetToken, token));
    return user;
  }

  // ── Onboarding Sessions ───────────────────────────────────────────────────
  async getOnboardingSession(userId: string): Promise<OnboardingSession | undefined> {
    const [session] = await db.select().from(onboardingSessions).where(eq(onboardingSessions.userId, userId));
    return session;
  }

  async createOnboardingSession(userId: string, data: Partial<OnboardingSession> = {}): Promise<OnboardingSession> {
    const existing = await this.getOnboardingSession(userId);
    const patch = monotonicOnboardingSessionPatch(existing, data);
    const [session] = await db.insert(onboardingSessions).values({
      userId, ...patch, updatedAt: new Date(),
    }).onConflictDoUpdate({
      target: onboardingSessions.userId,
      set: { ...patch, updatedAt: new Date() },
    }).returning();
    return session;
  }

  async upsertOnboardingSession(userId: string, data: Partial<OnboardingSession>): Promise<OnboardingSession> {
    return this.createOnboardingSession(userId, data);
  }

  // ── Projects ────────────────────────────────────────────────────────────
  async createProject(ownerId: string, data: { name: string; slug: string; logoUrl?: string; tagline?: string | null; description?: string | null; domain?: string | null; brandColor?: string }): Promise<Project> {
    const [project] = await db.insert(projects).values({
      ownerId,
      ...data,
      supportCode: await generateUniqueSupportCode(),
    }).returning();
    return project;
  }

  async updateProject(projectId: string, data: { name?: string; logoUrl?: string; slug?: string; supportCode?: string; tagline?: string | null; description?: string | null; domain?: string | null; brandColor?: string; hideBranding?: boolean; stage?: string; graduatedAt?: Date | null }): Promise<Project> {
    const previous = data.brandColor
      ? (
          await db
            .select({ brandColor: projects.brandColor })
            .from(projects)
            .where(eq(projects.id, projectId))
        )[0]
      : undefined;
    const [project] = await db.update(projects).set(data).where(eq(projects.id, projectId)).returning();
    // Pages inherit the workspace brand colour until the owner overrides their
    // accent. When the workspace colour changes, move the pages that are still
    // following it (including the old built-in green) to the new colour.
    if (previous && data.brandColor && previous.brandColor !== data.brandColor) {
      await db.execute(sql`
        UPDATE "waitlists"
        SET "config" = jsonb_set("config", '{brand,accent}', to_jsonb(${data.brandColor}::text))
        WHERE "project_id" = ${projectId}
          AND lower("config" #>> '{brand,accent}') IN (lower(${previous.brandColor}), '#698f3f')
      `);
      await db.execute(sql`
        UPDATE "communities"
        SET "config" = jsonb_set("config", '{accent}', to_jsonb(${data.brandColor}::text))
        WHERE "project_id" = ${projectId}
          AND lower("config" ->> 'accent') IN (lower(${previous.brandColor}), '#698f3f')
      `);
    }
    return project;
  }

  async deleteProject(projectId: string): Promise<void> {
    await db.delete(projects).where(eq(projects.id, projectId));
  }

  /** Assigns a support code to any project that is missing one (lazy migration backfill). */
  private async ensureSupportCodes(rows: Project[]): Promise<Project[]> {
    const missing = rows.filter(w => !w.supportCode);
    if (missing.length === 0) return rows;
    const patched = await Promise.all(missing.map(async (w) => {
      try {
        return await this.updateProject(w.id, { supportCode: await generateUniqueSupportCode() });
      } catch {
        return w;
      }
    }));
    const byId = new Map(patched.map(w => [w.id, w]));
    return rows.map(w => (w.supportCode ? w : byId.get(w.id) ?? w));
  }

  async listProjects(userId: string): Promise<(Project & { role: string })[]> {
    const [owned, memberRows] = await Promise.all([
      db.select().from(projects).where(eq(projects.ownerId, userId)),
      db.select({
        project: projects,
        role: projectMembers.role,
      }).from(projectMembers)
        .innerJoin(projects, eq(projectMembers.projectId, projects.id))
        .where(and(eq(projectMembers.userId, userId), eq(projectMembers.status, "active"))),
    ]);
    const rows: (Project & { role: string })[] = owned.map(w => ({ ...w, role: "owner" }));
    for (const mr of memberRows) {
      if (!rows.find(r => r.id === mr.project.id)) {
        rows.push({ ...mr.project, role: mr.role });
      }
    }
    const withCodes = await this.ensureSupportCodes(rows.map(r => r as Project));
    const byId = new Map(withCodes.map(w => [w.id, w]));
    return rows.map(r => ({ ...r, supportCode: byId.get(r.id)?.supportCode ?? r.supportCode }));
  }

  async getProjectById(id: string): Promise<Project | undefined> {
    if (!isUuid(id)) return undefined;
    const [project] = await db.select().from(projects).where(eq(projects.id, id));
    if (!project || project.supportCode) return project;
    return this.ensureSupportCodes([project]).then(rows => rows[0]);
  }

  async canAccessProject(userId: string, projectId: string): Promise<{ allowed: boolean; role: string | null }> {
    if (!isUuid(projectId)) return { allowed: false, role: null };
    if (userId) {
      const [ws] = await db.select().from(projects).where(and(eq(projects.id, projectId), eq(projects.ownerId, userId)));
      if (ws) return { allowed: true, role: "owner" };
    }
    const [member] = await db.select().from(projectMembers)
      .where(and(
        eq(projectMembers.projectId, projectId),
        eq(projectMembers.userId, userId),
        eq(projectMembers.status, "active"),
      ));
    if (member) return { allowed: true, role: member.role };
    return { allowed: false, role: null };
  }

  // ── Project Members ─────────────────────────────────────────────────────
  async listProjectMembers(projectId: string): Promise<ProjectMember[]> {
    return db.select().from(projectMembers).where(eq(projectMembers.projectId, projectId));
  }

  async getProjectMember(id: string): Promise<ProjectMember | undefined> {
    const [member] = await db.select().from(projectMembers).where(eq(projectMembers.id, id));
    return member;
  }

  async getProjectMemberByEmail(projectId: string, email: string): Promise<ProjectMember | undefined> {
    const [member] = await db.select().from(projectMembers)
      .where(and(eq(projectMembers.projectId, projectId), eq(projectMembers.email, email)));
    return member;
  }

  async getProjectMemberByToken(token: string): Promise<ProjectMember | undefined> {
    const [member] = await db.select().from(projectMembers).where(eq(projectMembers.inviteToken, token));
    return member;
  }

  async getProjectMemberByUserId(projectId: string, userId: string): Promise<ProjectMember | undefined> {
    const [member] = await db.select().from(projectMembers)
      .where(and(eq(projectMembers.projectId, projectId), eq(projectMembers.userId, userId)));
    return member;
  }

  async createProjectMember(projectId: string, data: {
    email: string; role: string; userId?: string; inviteToken?: string; inviteExpiry?: Date; status?: string;
  }): Promise<ProjectMember> {
    const [member] = await db.insert(projectMembers).values({ projectId, ...data }).returning();
    return member;
  }

  async updateProjectMember(id: string, data: {
    role?: string; userId?: string | null; status?: string; inviteToken?: string | null; inviteExpiry?: Date | null;
  }): Promise<ProjectMember> {
    const [member] = await db.update(projectMembers).set(data).where(eq(projectMembers.id, id)).returning();
    return member;
  }

  async removeProjectMember(id: string): Promise<void> {
    await db.delete(projectMembers).where(eq(projectMembers.id, id));
  }

  // ── Usage ─────────────────────────────────────────────────────────────────
  async getUsage(userId: string): Promise<{
    storageUsed: number; designFilesCount: number; versionCount: number; componentCount: number;
  }> {
    // Usage rows are keyed to a billing period; always read the current one so
    // a stale month can never shadow the active counters.
    const now = new Date();
    const periodStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
    const [row] = await db.select().from(usage)
      .where(and(eq(usage.userId, userId), gte(usage.periodStart, periodStart)))
      .orderBy(desc(usage.periodStart))
      .limit(1);
    return row ?? { storageUsed: 0, designFilesCount: 0, versionCount: 0, componentCount: 0 };
  }

  async incrementUsage(userId: string, field: string, amount: number = 1): Promise<void> {
    const validFields = ["storage_used", "design_files_count", "version_count", "component_count"];
    if (!validFields.includes(field)) return;
    const col = field as keyof typeof usage.$inferInsert;
    const now = new Date();
    const periodStart = new Date(now.getFullYear(), now.getMonth(), 1);
    const periodEnd = new Date(now.getFullYear(), now.getMonth() + 1, 0, 23, 59, 59, 999);
    const [existing] = await db.select().from(usage)
      .where(and(eq(usage.userId, userId), gte(usage.periodStart, periodStart)));
    if (existing) {
      await db.update(usage).set({ [col]: sql`${usage[col]} + ${amount}` }).where(eq(usage.id, existing.id));
    } else {
      await db.insert(usage).values({
        userId, [col]: amount, periodStart, periodEnd,
      } as any);
    }
  }

  // ── Audit Logs ────────────────────────────────────────────────────────────
  async createAuditLog(userId: string, action: string, details?: string, ipAddress?: string): Promise<void> {
    await db.insert(auditLogs).values({ userId, action, details: details ?? null, ipAddress: ipAddress ?? null });
  }

  async getAuditLogs(userId: string, limit = 50): Promise<Array<{ id: string; action: string; details: string | null; createdAt: Date }>> {
    return db.select({
      id: auditLogs.id, action: auditLogs.action, details: auditLogs.details, createdAt: auditLogs.createdAt,
    }).from(auditLogs).where(eq(auditLogs.userId, userId)).orderBy(desc(auditLogs.createdAt)).limit(limit);
  }

  // ── User Sessions ─────────────────────────────────────────────────────────
  async listUserSessions(userId: string): Promise<UserSession[]> {
    return db.select().from(userSessions).where(eq(userSessions.userId, userId)).orderBy(desc(userSessions.lastActiveAt));
  }

  async getUserSessionBySessionId(sessionId: string): Promise<UserSession | undefined> {
    const [session] = await db.select().from(userSessions).where(eq(userSessions.sessionId, sessionId));
    return session;
  }

  async createUserSession(userId: string, data: {
    sessionId: string; userAgent?: string; browser?: string; os?: string; device?: string; ipAddress?: string; location?: string;
  }): Promise<UserSession> {
    const [session] = await db.insert(userSessions).values({ userId, ...data }).returning();
    return session;
  }

  async updateUserSession(id: string, data: { isCurrent?: boolean; lastActiveAt?: Date }): Promise<UserSession> {
    const [session] = await db.update(userSessions).set(data).where(eq(userSessions.id, id)).returning();
    return session;
  }

  async deleteUserSession(id: string): Promise<void> {
    await db.delete(userSessions).where(eq(userSessions.id, id));
  }

  async deleteUserSessionsByUserId(userId: string, excludeSessionId?: string): Promise<void> {
    const conditions = [eq(userSessions.userId, userId)];
    if (excludeSessionId) conditions.push(not(eq(userSessions.sessionId, excludeSessionId)));
    await db.delete(userSessions).where(and(...conditions));
  }

  async deleteExpressSessionBySid(sid: string): Promise<void> {
    await db.delete(sessionTable).where(eq(sessionTable.sid, sid));
  }

  async deleteExpressSessionsBySids(sids: string[]): Promise<void> {
    if (sids.length === 0) return;
    await db.delete(sessionTable).where(inArray(sessionTable.sid, sids));
  }

  // ── Notifications ─────────────────────────────────────────────────────────
  async listNotifications(userId: string, limit = 20): Promise<Notification[]> {
    return db.select().from(notifications)
      .where(eq(notifications.userId, userId))
      .orderBy(desc(notifications.createdAt))
      .limit(limit);
  }

  async countUnreadNotifications(userId: string): Promise<number> {
    const [row] = await db.select({ value: count() }).from(notifications)
      .where(and(eq(notifications.userId, userId), isNull(notifications.readAt)));
    return row?.value ?? 0;
  }

  async markNotificationsRead(userId: string, id?: string): Promise<void> {
    const conditions = [eq(notifications.userId, userId), isNull(notifications.readAt)];
    if (id) conditions.push(eq(notifications.id, id));
    await db.update(notifications).set({ readAt: new Date() }).where(and(...conditions));
  }

  async createNotifications(rows: Array<{ userId: string; type: string; title: string; body?: string | null; href?: string | null }>): Promise<void> {
    if (rows.length === 0) return;
    await db.insert(notifications).values(rows);
  }

}

export const storage: IStorage = new DatabaseStorage();
