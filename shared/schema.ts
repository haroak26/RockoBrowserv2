import {
  pgTable,
  text,
  uuid,
  timestamp,
  integer,
  real,
  json,
  jsonb,
  boolean,
  date,
  index,
  uniqueIndex,
  primaryKey,
  foreignKey,
  check,
} from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { sql } from "drizzle-orm";
import { z } from "zod";
import type { WaitlistConfig } from "./waitlist";
import { DEFAULT_BRAND_COLOR, normalizeHexColor } from "./color";
import type { ProjectRewards } from "./rewards";
import { normalizeCommunityHex, type CommunityConfig } from "./community";
import {
  WIDGET_JOIN_MAX_WAITLISTS,
  WIDGET_LAUNCHER_ICON_KEYS,
  WIDGET_LAUNCHER_MODES,
  WIDGET_PLACEHOLDER_MAX,
  WIDGET_POSITIONS,
  WIDGET_SUBTITLE_MAX,
  WIDGET_TITLE_MAX,
  normalizeWidgetHex,
  type WidgetConfig,
} from "./widget";
import type { CommunityAttachment } from "./community-posts";
import type { BroadcastAudience } from "./broadcast";
import { ACCOUNT_KINDS, DEFAULT_ACCOUNT_KIND, type AccountKind } from "./accounts";
import type { StackNewsletterFrequency } from "./newsletter";
import {
  DEFAULT_AUDIENCE_SETTINGS,
  type AudienceSettings,
  type EmailEnrichment,
  type EmailHealth,
} from "./audience";

// ── Users ──────────────────────────────────────────────────────────────────

export interface UserMcpServerConfig {
  id: string;
  name: string;
  url: string;
  headers?: Record<string, string>;
  enabled: boolean;
  createdAt: string;
  updatedAt: string;
}

export type UserRoutineSchedule = "daily" | "weekdays" | "weekly";

export interface UserRoutineConfig {
  id: string;
  name: string;
  description: string;
  prompt: string;
  schedule: UserRoutineSchedule;
  /** HH:MM in the routine's timezone. */
  time: string;
  timeZone: string;
  enabled: boolean;
  nextRunAt: string;
  lastRunAt?: string;
  lastStatus?: "success" | "failed" | "missing-connections";
  lastError?: string;
  lastResult?: string;
  createdAt: string;
  updatedAt: string;
}

export interface UserSkillAttachment {
  id?: string;
  name: string;
  type?: string;
  size?: number;
  kind?: "image" | "file";
  url?: string;
  text?: string;
}

export interface UserSkillConfig {
  id: string;
  name: string;
  description?: string;
  instructions: string;
  enabled: boolean;
  /** `user_style` is generated for the user and managed by the style system. */
  kind?: "custom" | "user_style";
  temperature?: number;
  attachments?: UserSkillAttachment[];
  createdAt: number;
  updatedAt: number;
}

export interface UserStyleConfig {
  instructions: string;
  enabled: boolean;
  status: "learning" | "ready" | "manual" | "relearning";
  promptSamples: number;
  testSamples: number;
  learnEnabled: boolean;
  manualEdited: boolean;
  temperature?: number;
  compiledAt?: number;
  updatedAt: number;
}

export interface UserUiPreferences {
  sidebarCollapsed?: boolean;
  /** External MCP servers the signed-in user lets Rocko connect to. */
  mcpServers?: UserMcpServerConfig[];
  /** Scheduled Rocko routines owned by this user. */
  routines?: UserRoutineConfig[];
  /** Saved skills available to chat, projects and routines. */
  skills?: UserSkillConfig[];
  /** Learned writing style used for content written as the user. */
  userStyle?: UserStyleConfig;
}

export const users = pgTable("users", {
  id: uuid("id").primaryKey().defaultRandom(),
  publicId: text("public_id").notNull().unique(),
  username: text("username").notNull().unique(),
  email: text("email").notNull().unique(),
  password: text("password").notNull(),
  displayName: text("display_name"),
  avatarUrl: text("avatar_url"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  // Email verification
  emailVerified: boolean("email_verified").notNull().default(false),
  emailVerificationToken: text("email_verification_token"),
  emailVerificationExpiry: timestamp("email_verification_expiry"),
  pendingEmail: text("pending_email"),
  pendingEmailToken: text("pending_email_token"),
  pendingEmailExpiry: timestamp("pending_email_expiry"),
  passwordResetToken: text("password_reset_token"),
  passwordResetExpiry: timestamp("password_reset_expiry"),
  // Email preferences
  newsletterSubscribed: boolean("newsletter_subscribed").notNull().default(true),
  /** Account-linked WaitBase newsletter. Defaults on for Rocko accounts. */
  devbaseNewsletterSubscribed: boolean("devbase_newsletter_subscribed").notNull().default(false),
  devbaseNewsletterFrequency: text("devbase_newsletter_frequency")
    .$type<StackNewsletterFrequency>()
    .notNull()
    .default("weekly"),
  productUpdates: boolean("product_updates").notNull().default(true),
  securityAlerts: boolean("security_alerts").notNull().default(true),
  billingUpdates: boolean("billing_updates").notNull().default(true),
  emailChangeCount: integer("email_change_count").notNull().default(0),
  /** Google sign-ups may change their generated handle exactly once. */
  usernameChangeAllowed: boolean("username_change_allowed").notNull().default(false),
  /** Stamped when the one-time handle change is used, so it is never re-granted. */
  usernameChangedAt: timestamp("username_changed_at"),
  theme: text("theme").notNull().default("system"),
  /** Small UI preferences that are not part of the customize surface. */
  uiPreferences: jsonb("ui_preferences")
    .$type<UserUiPreferences>()
    .notNull()
    .default({}),
  totpSecret: text("totp_secret"),
  totpEnabled: boolean("totp_enabled").notNull().default(false),
  onboardingStep: integer("onboarding_step").notNull().default(0),
  lastProjectId: text("last_project_id"),
  /**
   * WaitBase accounts can upvote and comment. Rocko accounts own workspaces,
   * submit launches and take part in events. Upgrading is one-way.
   */
  accountKind: text("account_kind").$type<AccountKind>().notNull().default(DEFAULT_ACCOUNT_KIND),
  // Account lifecycle controls (managed by internal ops tooling)
  accountStatus: text("account_status").notNull().default("active"),
  accountStatusReason: text("account_status_reason"),
  accountStatusChangedAt: timestamp("account_status_changed_at"),
  /** Bumped on password changes so older sessions stop authenticating. */
  sessionVersion: integer("session_version").notNull().default(0),
}, (t) => ({
  accountKindCheck: check("users_account_kind_check", sql`${t.accountKind} in ('devbase', 'waitimo')`),
  newsletterFrequencyCheck: check(
    "users_devbase_newsletter_frequency_check",
    sql`${t.devbaseNewsletterFrequency} in ('daily', 'weekly')`,
  ),
  emailVerificationTokenIdx: index("users_email_verification_token_idx")
    .on(t.emailVerificationToken)
    .where(sql`${t.emailVerificationToken} is not null`),
  pendingEmailTokenIdx: index("users_pending_email_token_idx")
    .on(t.pendingEmailToken)
    .where(sql`${t.pendingEmailToken} is not null`),
  passwordResetTokenIdx: index("users_password_reset_token_idx")
    .on(t.passwordResetToken)
    .where(sql`${t.passwordResetToken} is not null`),
}));

export const ACCOUNT_STATUSES = ["active", "paused", "banned"] as const;
export type AccountStatus = (typeof ACCOUNT_STATUSES)[number];

/**
 * Email-only tombstones for deleted accounts. No name or profile data is kept.
 * The row expires after 14 days; a signup inside that window moves the email
 * into the permanent blocklist below.
 */
export const accountDeletionHolds = pgTable("account_deletion_holds", {
  email: text("email").primaryKey(),
  deletedAt: timestamp("deleted_at").notNull().defaultNow(),
  expiresAt: timestamp("expires_at").notNull(),
});

/** Permanent abuse blocklist. These rows are never auto-deleted. */
export const blockedSignupEmails = pgTable("blocked_signup_emails", {
  email: text("email").primaryKey(),
  reason: text("reason").notNull().default("signup_within_deletion_hold"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

/** Public newsletter signups, linked to an account when the email matches. */
export const devbaseNewsletterSubscribers = pgTable("devbase_newsletter_subscribers", {
  id: uuid("id").primaryKey().defaultRandom(),
  email: text("email").notNull().unique(),
  name: text("name"),
  frequency: text("frequency").$type<StackNewsletterFrequency>().notNull().default("weekly"),
  userId: uuid("user_id").references(() => users.id, { onDelete: "set null" }),
  source: text("source").notNull().default("public"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
}, (t) => ({
  frequencyCheck: check(
    "devbase_newsletter_subscribers_frequency_check",
    sql`${t.frequency} in ('daily', 'weekly')`,
  ),
  userIdx: index("devbase_newsletter_subscribers_user_idx").on(t.userId),
}));

export type AccountDeletionHold = typeof accountDeletionHolds.$inferSelect;
export type BlockedSignupEmail = typeof blockedSignupEmails.$inferSelect;
export type DevbaseNewsletterSubscriber = typeof devbaseNewsletterSubscribers.$inferSelect;

export type User = typeof users.$inferSelect;
export type SafeUser = Omit<User, "password" | "emailVerificationToken" | "emailVerificationExpiry" | "pendingEmailToken" | "pendingEmailExpiry" | "passwordResetToken" | "passwordResetExpiry">;

export const insertUserSchema = createInsertSchema(users).omit({ id: true, createdAt: true });

export const signupSchema = z.object({
  name: z.string().trim().min(1, "Enter your name").max(64, "Name is too long").optional(),
  /** Optional account tier chosen by the signup surface. Defaults to Rocko. */
  accountKind: z.enum(ACCOUNT_KINDS).optional(),
  username: z
    .string()
    .trim()
    .toLowerCase()
    .min(3, "Username must be at least 3 characters")
    .max(24, "Username must be 24 characters or fewer")
    .regex(/^[a-z0-9_]+$/, "Use lowercase letters, numbers and underscores only")
    .optional(),
  email: z.string().email("Invalid email address"),
  password: z.string().min(8, "Password must be at least 8 characters"),
});

export const onboardingProfileSchema = z.object({
  displayName: z.string().trim().min(1, "Enter your name").max(64, "Name is too long"),
  username: z
    .string()
    .trim()
    .toLowerCase()
    .min(3, "Username must be at least 3 characters")
    .max(24, "Username must be 24 characters or fewer")
    .regex(/^[a-z0-9_]+$/, "Use lowercase letters, numbers and underscores only"),
});

export const loginSchema = z.object({
  email: z.string().email("Invalid email address"),
  password: z.string().min(1, "Password is required"),
});

export const verifyEmailSchema = z.object({
  email: z.string().email("Invalid email address"),
  code: z.string().length(6, "Verification code must be 6 digits"),
});

export const resendVerificationSchema = z.object({
  email: z.string().email("Invalid email address"),
});

export const updateProfileSchema = z.object({
  displayName: z.string().max(64, "Display name too long").optional(),
  username: z
    .string()
    .trim()
    .toLowerCase()
    .min(3, "Username must be at least 3 characters")
    .max(24, "Username must be 24 characters or fewer")
    .regex(/^[a-z0-9_]+$/, "Use lowercase letters, numbers and underscores only")
    .optional(),
  email: z.string().email("Invalid email address").optional(),
  avatarUrl: z.string().max(500, "Avatar URL too long").nullable().optional(),
  theme: z.enum(["system", "light", "dark"]).optional(),
});

export const changePasswordSchema = z.object({
  currentPassword: z.string().min(1, "Current password is required"),
  newPassword: z.string().min(8, "New password must be at least 8 characters"),
});

export const deleteAccountSchema = z.object({
  // Optional because social/enterprise accounts have no password to check.
  password: z.string().optional().default(""),
  // Typed email (or username) confirmation; checked server-side so intent is
  // proven even when the provider can't verify the password.
  confirm: z.string().min(1, "Type your email address to confirm deletion"),
});

export const forgotPasswordSchema = z.object({
  email: z.string().email("Invalid email address"),
});

export const resetPasswordSchema = z.object({
  token: z.string().min(1),
  password: z.string().min(8, "Password must be at least 8 characters"),
});

export const onboardingStepSchema = z.object({
  step: z.number().int().min(0),
});

// ── Projects ─────────────────────────────────────────────────────────────

/** Workspace-wide lifecycle: collect signups, then go live with the product. */
export const PROJECT_STAGES = ["collect", "live"] as const;
export type ProjectStage = (typeof PROJECT_STAGES)[number];

export const projects = pgTable("projects", {
  id: uuid("id").primaryKey().defaultRandom(),
  ownerId: uuid("owner_id").notNull(),
  name: text("name").notNull(),
  slug: text("slug").notNull().unique(),
  supportCode: text("support_code").unique(),
  logoUrl: text("logo_url"),
  tagline: text("tagline"),
  description: text("description"),
  domain: text("domain"),
  brandColor: text("brand_color").notNull().default(DEFAULT_BRAND_COLOR),
  /** Workspace-wide stage: `collect` while building the list, `live` once shipped. */
  stage: text("stage").notNull().default("collect"),
  /** Stamped the first time the workspace goes live; founding badges derive from it. */
  graduatedAt: timestamp("graduated_at"),
  /** Per-template subject + HTML overrides for the workspace's public emails. */
  /** Business plans can hide the Rocko badge on the waitlist, community and widget. */
  hideBranding: boolean("hide_branding").notNull().default(false),
  /** Referral reward automations, draft until the owner launches them. */
  rewards: jsonb("rewards")
    .$type<ProjectRewards>()
    .notNull()
    .default({ status: "draft", rewards: [] }),
  /** Silent email intelligence for members who verified with a 6-digit code. */
  audienceSettings: jsonb("audience_settings")
    .$type<AudienceSettings>()
    .notNull()
    .default(DEFAULT_AUDIENCE_SETTINGS),
  /** Stamped once, when the workspace's first member confirms their signup. */
  firstMemberAt: timestamp("first_member_at"),
  /** Set when the owner has seen the one-time first-member celebration. */
  firstMemberCelebratedAt: timestamp("first_member_celebrated_at"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (t) => [
  index("projects_owner_idx").on(t.ownerId),
]);

export type Project = typeof projects.$inferSelect;

export const PROJECT_ROLES = ["owner", "admin", "editor", "viewer"] as const;
export type ProjectRole = (typeof PROJECT_ROLES)[number];

// ── Announcements ────────────────────────────────────────────────────────

export const ANNOUNCEMENT_STATUSES = ["draft", "published"] as const;
export type AnnouncementStatus = (typeof ANNOUNCEMENT_STATUSES)[number];

/** Where a published announcement is shown. */
export const ANNOUNCEMENT_SURFACES = ["community", "waitlist"] as const;
export type AnnouncementSurface = (typeof ANNOUNCEMENT_SURFACES)[number];

export const announcements = pgTable("announcements", {
  id: uuid("id").primaryKey().defaultRandom(),
  projectId: uuid("project_id").notNull().references(() => projects.id, { onDelete: "cascade" }),
  title: text("title").notNull(),
  /** Legacy long copy from when banners had a description. No longer shown. */
  body: text("body"),
  /** Optional link rendered right after the title on the banner. */
  linkLabel: text("link_label"),
  linkUrl: text("link_url"),
  /** Optional hex colours for the title and link text on the banner. */
  titleColor: text("title_color"),
  linkColor: text("link_color"),
  status: text("status").notNull().default("draft"),
  /** Pages that show this announcement once published. */
  surfaces: jsonb("surfaces").$type<AnnouncementSurface[]>().notNull().default(["community"]),
  /** Email approved members when this is published. */
  emailMembers: boolean("email_members").notNull().default(true),
  emailSentAt: timestamp("email_sent_at"),
  createdBy: uuid("created_by"),
  publishedAt: timestamp("published_at"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
}, (t) => [
  index("announcements_project_idx").on(t.projectId, t.createdAt.desc()),
]);

export type Announcement = typeof announcements.$inferSelect;

const ANNOUNCEMENT_LINK_LABEL_MAX = 60;
const ANNOUNCEMENT_LINK_URL_MAX = 400;

/** Optional link label: empty strings clear it. */
const announcementLinkLabel = z
  .string()
  .trim()
  .max(ANNOUNCEMENT_LINK_LABEL_MAX, `Link labels are capped at ${ANNOUNCEMENT_LINK_LABEL_MAX} characters`)
  .transform((value) => value || null)
  .nullable()
  .optional();

/** Optional link URL: bare domains get an https:// prefix. */
const announcementLinkUrl = z
  .string()
  .trim()
  .max(ANNOUNCEMENT_LINK_URL_MAX, `Links are capped at ${ANNOUNCEMENT_LINK_URL_MAX} characters`)
  .transform((value) =>
    value ? (/^https?:\/\//i.test(value) ? value : `https://${value}`) : null,
  )
  .refine((value) => value === null || /^https?:\/\/[^\s]+$/i.test(value), "Enter a valid link")
  .nullable()
  .optional();

/** Optional hex colour: empty strings clear it, invalid values fail. */
const announcementHex = z
  .string()
  .trim()
  .refine(
    (value) => value === "" || /^#?([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.test(value),
    "Use a hex colour like #f97316",
  )
  .transform((value) => (value ? normalizeCommunityHex(value) : null))
  .nullable()
  .optional();

export const announcementFieldsSchema = z.object({
  title: z.string().trim().min(2, "Add a title").max(140, "Titles are capped at 140 characters"),
  linkLabel: announcementLinkLabel,
  linkUrl: announcementLinkUrl,
  titleColor: announcementHex,
  linkColor: announcementHex,
  surfaces: z
    .array(z.enum(ANNOUNCEMENT_SURFACES))
    .min(1, "Pick at least one place to show it")
    .optional(),
  emailMembers: z.boolean().optional(),
});

export const announcementInputSchema = announcementFieldsSchema.refine(
  (value) => Boolean(value.linkLabel) === Boolean(value.linkUrl),
  { message: "Add both a link label and URL, or neither", path: ["linkUrl"] },
);

export const projectMembers = pgTable("project_members", {
  id: uuid("id").primaryKey().defaultRandom(),
  projectId: uuid("project_id").notNull(),
  userId: uuid("user_id"),
  email: text("email").notNull(),
  role: text("role").notNull().default("editor"),
  inviteToken: text("invite_token"),
  inviteExpiry: timestamp("invite_expiry"),
  status: text("status").notNull().default("pending"),
  displayName: text("display_name"),
  avatarUrl: text("avatar_url"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (t) => [
  uniqueIndex("project_member_email_idx").on(t.projectId, t.email),
  index("project_members_user_status_idx").on(t.userId, t.status),
  index("project_members_lower_email_idx").on(sql`lower(${t.email})`),
]);

export type ProjectMember = typeof projectMembers.$inferSelect;

/** Absolute URL or an app-relative blob URL from the upload endpoint. */
const logoUrlSchema = z
  .string()
  .max(1000)
  .refine(
    (value) => /^https?:\/\//.test(value) || value.startsWith("/api/objects/"),
    "Logo must be a valid URL",
  );

/**
 * Optional company domain (e.g. "acme.com"). Accepts a bare hostname or a
 * URL and is normalized to a lowercase hostname; empty strings are dropped.
 */
const projectDomainSchema = z
  .string()
  .max(300, "Domain is too long")
  .transform((value) => value.trim().toLowerCase().replace(/^https?:\/\//, "").replace(/\/.*$/, "").replace(/^www\./, ""))
  .refine((value) => value === "" || /^(?!-)[a-z0-9-]{1,63}(?<!-)(\.(?!-)[a-z0-9-]{1,63}(?<!-))+$/.test(value), "Enter a valid domain, like acme.com")
  .transform((value) => (value === "" ? undefined : value));

const projectBrandColorSchema = z
  .string()
  .trim()
  .transform((value) => normalizeHexColor(value))
  .refine((value): value is string => Boolean(value), "Enter a valid hex colour");

export const createProjectSchema = z.object({
  name: z.string().min(2, "Workspace name is required").max(80),
  logoUrl: logoUrlSchema.optional(),
  tagline: z.string().trim().max(120).nullable().optional(),
  description: z.string().trim().max(600).nullable().optional(),
  domain: projectDomainSchema.optional(),
  brandColor: projectBrandColorSchema.optional(),
});

export const updateProjectSchema = z.object({
  name: z.string().min(2).max(80).optional(),
  logoUrl: logoUrlSchema.optional(),
  tagline: z.string().trim().max(120).nullable().optional(),
  description: z.string().trim().max(600).nullable().optional(),
  domain: projectDomainSchema.nullable().optional(),
  brandColor: projectBrandColorSchema.optional(),
  hideBranding: z.boolean().optional(),
});

export const updateProjectStageSchema = z.object({
  stage: z.enum(PROJECT_STAGES),
});

export const inviteProjectMemberSchema = z.object({
  email: z.string().email("Enter a valid email address"),
  role: z.enum(["admin", "editor", "viewer"]).default("editor"),
});

export const updateProjectMemberSchema = z.object({
  role: z.enum(["admin", "editor", "viewer"]).optional(),
  displayName: z.string().min(1).max(200).optional(),
});

export const bulkInviteMemberSchema = z.object({
  emails: z.array(z.string().email()).min(1).max(50),
  role: z.enum(["admin", "editor", "viewer"]).default("editor"),
});

// ── Subscriptions & Plans ─────────────────────────────────────────────────

// Billing is per workspace: every project owns its own Stripe customer and
// subscription. `user_id` is the owner at purchase time and survives without a
// project so orphaned rows can still be reconciled by webhooks and cancelled
// when the account is deleted.
export const subscriptions = pgTable("subscriptions", {
  id: uuid("id").primaryKey().defaultRandom(),
  projectId: uuid("project_id").unique().references(() => projects.id, { onDelete: "cascade" }),
  userId: uuid("user_id").references(() => users.id, { onDelete: "cascade" }),
  plan: text("plan").notNull().default("free"),
  subscriptionStatus: text("subscription_status"),
  planRenewsAt: timestamp("plan_renews_at"),
  cancelAtPeriodEnd: boolean("cancel_at_period_end").notNull().default(false),
  billingPeriod: text("billing_period").notNull().default("monthly"),
  stripeCustomerId: text("stripe_customer_id"),
  stripeSubscriptionId: text("stripe_subscription_id"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
}, (t) => [
  index("subscriptions_stripe_customer_idx")
    .on(t.stripeCustomerId)
    .where(sql`${t.stripeCustomerId} is not null`),
  index("subscriptions_stripe_subscription_idx")
    .on(t.stripeSubscriptionId)
    .where(sql`${t.stripeSubscriptionId} is not null`),
]);

export type Subscription = typeof subscriptions.$inferSelect;

export const PLAN_TIERS = ["free", "pro", "team"] as const;
export type PlanTier = (typeof PLAN_TIERS)[number];

export type PlanLimits = {
  label: string;
  prices: { monthly: number };
  /** Waitlists allowed per plan. */
  waitlists: number | "unlimited";
  /** Arc Triage requests allowed per community per day. */
  autoTriageRequests: number;
  /** Confirmed + pending subscribers allowed per workspace. Unlimited on every plan. */
  subscribers: number | "unlimited";
  designFiles: number | "unlimited";
  editors: number | "unlimited";
  viewers: number | "unlimited";
  storage: number;
  versionHistory: number;
  components: number;
  customFonts: boolean;
  exportPresets: boolean;
  advancedPrototyping: boolean;
  apiAccess: boolean;
  ssO: boolean;
  prioritySupport: boolean;
  /** Custom domains a workspace can connect per surface. */
  customWaitlistDomains: number | "unlimited";
  customCommunityDomains: number | "unlimited";
  /** Business can remove the Rocko attribution from public surfaces. */
  hideBranding: boolean;
  /** Boards in the workspace. Active boards count against the limit. */
  boards: number | "unlimited";
  /** Private boards the workspace can run. */
  privateBoards: number | "unlimited";
  /** Stacks (filters) allowed per board. */
  stacksPerBoard: number;
  /** File attachments on community posts and comments. */
  attachments: boolean;
  /** Community members can post; the workspace team always can. */
  memberPosts: boolean;
  /** Member analytics dashboards and CSV export. */
  memberAnalytics: boolean;
  /** Use the workspace name as the email sender name. */
  customSenderName: boolean;
};

// Tier keys map to the plan lineup:
//   free → Free ($0/mo, 1 waitlist + 1 community, unlimited members),
//   pro  → Basic ($10/mo, 5 waitlists + 1 community, API and MCP),
//   team → Business ($30/mo, unlimited waitlists, custom domain, no branding).
// Members are unlimited on every plan, including Free: owners never pay for
// more signups or feedback. Paid plans add capacity elsewhere — more waitlists,
// API/MCP, custom domains, branding removal, team seats and support.
// Custom domains and branding removal are Business (team) features only.
export const PLAN_LIMITS: Record<PlanTier, PlanLimits> = {
  free: {
    label: "Free", prices: { monthly: 0 },
    waitlists: 1, autoTriageRequests: 100, subscribers: "unlimited", designFiles: 10, editors: 1, viewers: 50, storage: 100,
    versionHistory: 7, components: 10, customFonts: false,
    exportPresets: false, advancedPrototyping: false, apiAccess: false, ssO: false,
    prioritySupport: false,
    customWaitlistDomains: 0, customCommunityDomains: 0, hideBranding: false,
    boards: 1, privateBoards: 0, stacksPerBoard: 4,
    attachments: false, memberPosts: false, memberAnalytics: false, customSenderName: false,
  },
  pro: {
    label: "Basic", prices: { monthly: 10 },
    waitlists: 5, autoTriageRequests: 500, subscribers: "unlimited", designFiles: 100, editors: 1, viewers: 1000, storage: 2048,
    versionHistory: 30, components: 300, customFonts: true,
    exportPresets: true, advancedPrototyping: true, apiAccess: true, ssO: false,
    prioritySupport: false,
    customWaitlistDomains: 0, customCommunityDomains: 0, hideBranding: false,
    boards: 3, privateBoards: 3, stacksPerBoard: 8,
    attachments: true, memberPosts: true, memberAnalytics: true, customSenderName: true,
  },
  team: {
    label: "Business", prices: { monthly: 30 },
    waitlists: "unlimited", autoTriageRequests: 1500, subscribers: "unlimited", designFiles: 500, editors: 5, viewers: 10000, storage: 10240,
    versionHistory: 90, components: 1000, customFonts: true,
    exportPresets: true, advancedPrototyping: true, apiAccess: true, ssO: false,
    prioritySupport: true,
    customWaitlistDomains: "unlimited", customCommunityDomains: "unlimited", hideBranding: true,
    boards: "unlimited", privateBoards: "unlimited", stacksPerBoard: 16,
    attachments: true, memberPosts: true, memberAnalytics: true, customSenderName: true,
  },
};

// ── Usage Tracking ────────────────────────────────────────────────────────

export const usage = pgTable("usage", {
  id: uuid("id").primaryKey().defaultRandom(),
  userId: uuid("user_id").notNull(),
  storageUsed: integer("storage_used").notNull().default(0),
  designFilesCount: integer("design_files_count").notNull().default(0),
  versionCount: integer("version_count").notNull().default(0),
  componentCount: integer("component_count").notNull().default(0),
  periodStart: timestamp("period_start").notNull(),
  periodEnd: timestamp("period_end").notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

export type Usage = typeof usage.$inferSelect;

// ── API Integrations ───────────────────────────────────────────────────────


// ── Notifications ─────────────────────────────────────────────────────────
// In-app feed behind the sidebar bell. Rows are per-user; `read_at` is null
// until the user opens the feed (or clicks the row). `href` deep-links into
// the relevant page and `type` drives the icon shown in the feed.

export const notifications = pgTable("notifications", {
  id: uuid("id").primaryKey().defaultRandom(),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  type: text("type").notNull(),
  title: text("title").notNull(),
  body: text("body"),
  href: text("href"),
  readAt: timestamp("read_at"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (t) => [
  index("notifications_user_created_idx").on(t.userId, t.createdAt.desc()),
  index("notifications_user_unread_idx").on(t.userId, t.readAt),
]);

export type Notification = typeof notifications.$inferSelect;
export type NewNotification = typeof notifications.$inferInsert;

// ── Onboarding ────────────────────────────────────────────────────────────

export const ONBOARDING_STEPS = [
  "signup",
  "email_verification",
  "profile_name",
  "project",
  "finalizing",
  "complete",
] as const;
export type OnboardingStep = (typeof ONBOARDING_STEPS)[number];

export const ONBOARDING_SESSION_STATUSES = ["active", "complete", "abandoned"] as const;
export type OnboardingSessionStatus = (typeof ONBOARDING_SESSION_STATUSES)[number];

export const ONBOARDING_TASK_STATUSES = ["not_started", "pending", "complete", "skipped", "failed"] as const;
export type OnboardingTaskStatus = (typeof ONBOARDING_TASK_STATUSES)[number];

export const onboardingSessions = pgTable("onboarding_sessions", {
  id: uuid("id").primaryKey().defaultRandom(),
  userId: uuid("user_id").notNull(),
  status: text("status").notNull().default("active"),
  currentStep: text("current_step").notNull().default("signup"),
  emailVerificationStatus: text("email_verification_status").notNull().default("pending"),
  displayNameStatus: text("display_name_status").notNull().default("not_started"),
  projectStatus: text("project_status").notNull().default("not_started"),
  projectId: uuid("project_id"),
  projectName: text("project_name"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
  completedAt: timestamp("completed_at"),
}, (t) => [
  uniqueIndex("onboarding_sessions_user_id_idx").on(t.userId),
]);

export type OnboardingSession = typeof onboardingSessions.$inferSelect;
export const ONBOARDING_TOTAL_STEPS = ONBOARDING_STEPS.length;

// ── Rocko chats ────────────────────────────────────────────────────────────

/** Server-side copy of a Rocko conversation. `data` is the full client chat. */
export const rockoChats = pgTable(
  "rocko_chats",
  {
    id: text("id").notNull(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    pinned: boolean("pinned").notNull().default(false),
    data: jsonb("data").$type<Record<string, unknown>>().notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.userId, t.id] }),
    index("rocko_chats_user_updated_idx").on(t.userId, t.updatedAt),
  ],
);

export type RockoChat = typeof rockoChats.$inferSelect;

/** Durable journal for RockBot turns, including background runs. */
export const rockbotRuns = pgTable(
  "rockbot_runs",
  {
    id: text("id").primaryKey(),
    ownerKey: text("owner_key").notNull(),
    chatId: text("chat_id").notNull(),
    messageId: text("message_id").notNull(),
    turnId: text("turn_id"),
    status: text("status").notNull().default("running"),
    events: jsonb("events").$type<unknown[]>().notNull().default([]),
    error: text("error"),
    startedAt: timestamp("started_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
    completedAt: timestamp("completed_at", { withTimezone: true }),
  },
  (t) => [
    index("rockbot_runs_owner_chat_idx").on(t.ownerKey, t.chatId, t.updatedAt),
    index("rockbot_runs_status_idx").on(t.status, t.updatedAt),
  ],
);

export type RockbotRunRow = typeof rockbotRuns.$inferSelect;

/** Extracted writing-style signals. Raw prompts are never stored here. */
export const userStyleSamples = pgTable(
  "user_style_samples",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    source: text("source").notNull().default("prompt"),
    signals: jsonb("signals").$type<Record<string, unknown>>().notNull(),
    confidence: text("confidence"),
    promptHash: text("prompt_hash"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    index("user_style_samples_user_idx").on(t.userId, t.createdAt),
    index("user_style_samples_source_idx").on(t.userId, t.source),
  ],
);

export type UserStyleSample = typeof userStyleSamples.$inferSelect;

// ── Rocko Code ────────────────────────────────────────────────────────────

/** GitHub App installations connected to a Rocko user. */
export const githubInstallations = pgTable(
  "github_installations",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    installationId: text("installation_id").notNull(),
    accountLogin: text("account_login").notNull(),
    accountType: text("account_type").notNull().default("User"),
    avatarUrl: text("avatar_url"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    uniqueIndex("github_installations_user_installation_idx").on(
      t.userId,
      t.installationId,
    ),
    index("github_installations_user_idx").on(t.userId, t.updatedAt),
  ],
);

export type GitHubInstallationRow = typeof githubInstallations.$inferSelect;

/** A GitHub repo checked out into an isolated Rocko Code sandbox. */
export const codeWorkspaces = pgTable(
  "code_workspaces",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    installationId: text("installation_id").notNull(),
    repoOwner: text("repo_owner").notNull(),
    repoName: text("repo_name").notNull(),
    repoFullName: text("repo_full_name").notNull(),
    defaultBranch: text("default_branch").notNull().default("main"),
    branch: text("branch").notNull().default("main"),
    sandboxId: text("sandbox_id"),
    activeSessionId: text("active_session_id"),
    previewUrl: text("preview_url"),
    previewPort: integer("preview_port"),
    runStatus: text("run_status").notNull().default("stopped"),
    runCommand: text("run_command"),
    status: text("status").notNull().default("creating"),
    statusDetail: text("status_detail"),
    lastError: text("last_error"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
    lastOpenedAt: timestamp("last_opened_at", { withTimezone: true }),
  },
  (t) => [
    uniqueIndex("code_workspaces_user_repo_branch_idx").on(
      t.userId,
      t.repoFullName,
      t.branch,
    ),
    index("code_workspaces_user_updated_idx").on(t.userId, t.updatedAt),
  ],
);

export type CodeWorkspaceRow = typeof codeWorkspaces.$inferSelect;

/**
 * Durable copy of an opencode session, exported from the sandbox after each
 * turn. `data` is the exact `opencode export` payload (`{ info, messages }`),
 * so it can be re-imported into a fresh sandbox without losing the thread.
 */
export const codeWorkspaceSessions = pgTable(
  "code_workspace_sessions",
  {
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => codeWorkspaces.id, { onDelete: "cascade" }),
    id: text("id").notNull(),
    title: text("title").notNull(),
    data: jsonb("data").$type<Record<string, unknown>>().notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
    syncedAt: timestamp("synced_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.workspaceId, t.id] }),
    index("code_workspace_sessions_updated_idx").on(t.workspaceId, t.updatedAt),
  ],
);

export type CodeWorkspaceSessionRow = typeof codeWorkspaceSessions.$inferSelect;

/**
 * Durable mirror of a workspace's source files. Daytona remains the execution
 * surface, but files survive sandbox pause/destroy so the file browser and
 * editor work even while no sandbox is running.
 */
export const codeWorkspaceFiles = pgTable(
  "code_workspace_files",
  {
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => codeWorkspaces.id, { onDelete: "cascade" }),
    path: text("path").notNull(),
    content: text("content").notNull(),
    encoding: text("encoding").notNull().default("utf8"),
    kind: text("kind").notNull().default("file"),
    sizeBytes: integer("size_bytes").notNull().default(0),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
    syncedAt: timestamp("synced_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.workspaceId, t.path] }),
    index("code_workspace_files_updated_idx").on(t.workspaceId, t.updatedAt),
  ],
);

export type CodeWorkspaceFileRow = typeof codeWorkspaceFiles.$inferSelect;

/**
 * A run is one start → stop interval for a workspace's dev server. Each run
 * owns its own log file in the sandbox so past output survives (and can be
 * cleared) across restarts, unlike the old single truncated `dev.log`.
 */
export const codeWorkspaceRuns = pgTable(
  "code_workspace_runs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => codeWorkspaces.id, { onDelete: "cascade" }),
    status: text("status").notNull().default("starting"),
    logPath: text("log_path"),
    startedAt: timestamp("started_at", { withTimezone: true }).defaultNow().notNull(),
    readyAt: timestamp("ready_at", { withTimezone: true }),
    stoppedAt: timestamp("stopped_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [index("code_workspace_runs_workspace_idx").on(t.workspaceId, t.startedAt)],
);

export type CodeWorkspaceRunRow = typeof codeWorkspaceRuns.$inferSelect;

// ── Account overview ───────────────────────────────────────────────────────

export const dashboardEmailHighlights = pgTable(
  "dashboard_email_highlights",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    gmailMessageId: text("gmail_message_id").notNull(),
    threadId: text("thread_id"),
    fromName: text("from_name"),
    fromEmail: text("from_email"),
    subject: text("subject"),
    snippet: text("snippet"),
    receivedAt: timestamp("received_at", { withTimezone: true }),
    importanceScore: integer("importance_score").notNull().default(0),
    needsReview: boolean("needs_review").notNull().default(true),
    category: text("category"),
    reason: text("reason"),
    suggestedAction: text("suggested_action"),
    status: text("status").notNull().default("new"),
    lastSeenAt: timestamp("last_seen_at", { withTimezone: true }).defaultNow().notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    uniqueIndex("dashboard_email_highlights_user_message_idx").on(
      t.userId,
      t.gmailMessageId,
    ),
    index("dashboard_email_highlights_review_idx").on(
      t.userId,
      t.status,
      t.importanceScore,
      t.receivedAt,
    ),
  ],
);

export type DashboardEmailHighlight = typeof dashboardEmailHighlights.$inferSelect;

export const dashboardSyncState = pgTable("dashboard_sync_state", {
  userId: uuid("user_id")
    .primaryKey()
    .references(() => users.id, { onDelete: "cascade" }),
  gmailLastScanAt: timestamp("gmail_last_scan_at", { withTimezone: true }),
  gmailBackfillDone: boolean("gmail_backfill_done").notNull().default(false),
  calendarLastRefreshAt: timestamp("calendar_last_refresh_at", { withTimezone: true }),
  calendarEvents: jsonb("calendar_events").$type<unknown[]>().notNull().default([]),
  suggestions: jsonb("suggestions").$type<unknown[]>().notNull().default([]),
  suggestionsUpdatedAt: timestamp("suggestions_updated_at", { withTimezone: true }),
  dashboardLastSeenAt: timestamp("dashboard_last_seen_at", { withTimezone: true }),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
});

export type DashboardSyncState = typeof dashboardSyncState.$inferSelect;

// ── Communities ────────────────────────────────────────────────────────────

export const COMMUNITY_STATUSES = ["draft", "published"] as const;
export type CommunityStatus = (typeof COMMUNITY_STATUSES)[number];

/** One community per workspace; `config` mirrors `shared/community.ts`. */
export const communities = pgTable("communities", {
  id: uuid("id").primaryKey().defaultRandom(),
  projectId: uuid("project_id").notNull().references(() => projects.id, { onDelete: "cascade" }),
  createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
  name: text("name").notNull(),
  slug: text("slug").notNull(),
  status: text("status").notNull().default("published"),
  config: jsonb("config").$type<CommunityConfig>().notNull().default({} as CommunityConfig),
  /** ISO timestamps of owner-initiated URL changes (max 2 per rolling year). */
  slugChanges: jsonb("slug_changes").$type<string[]>().notNull().default([]),
  publishedAt: timestamp("published_at"),
  /** When the owner opened the community to waitlist members. */
  launchedAt: timestamp("launched_at"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
}, (t) => [
  uniqueIndex("communities_project_idx").on(t.projectId),
  uniqueIndex("communities_slug_idx").on(t.slug),
]);

export type Community = typeof communities.$inferSelect;
export type NewCommunity = typeof communities.$inferInsert;

// ── Boards ─────────────────────────────────────────────────────────────────
// A workspace can have many boards. Main is the default board; stacks and
// threads are scoped to one board. See docs/boards-design.md.

export const BOARD_VISIBILITIES = ["public", "private"] as const;
export type BoardVisibility = (typeof BOARD_VISIBILITIES)[number];

export const BOARD_POSTINGS = ["team", "members"] as const;
export type BoardPosting = (typeof BOARD_POSTINGS)[number];

export const BOARD_JOIN_POLICIES = ["open", "request", "invite"] as const;
export type BoardJoinPolicy = (typeof BOARD_JOIN_POLICIES)[number];

export const BOARD_STATUSES = ["draft", "active", "quiet", "archived"] as const;
export type BoardStatus = (typeof BOARD_STATUSES)[number];

export const BOARD_MEMBER_ROLES = ["member", "moderator"] as const;
export type BoardMemberRole = (typeof BOARD_MEMBER_ROLES)[number];

export const BOARD_MEMBER_STATUSES = [
  "invited",
  "requested",
  "active",
  "left",
  "removed",
  "declined",
  "blocked",
] as const;
export type BoardMemberStatus = (typeof BOARD_MEMBER_STATUSES)[number];

export const BOARD_MEMBER_SOURCES = [
  "waitlist",
  "invite",
  "request",
  "link",
  "import",
  "api",
] as const;
export type BoardMemberSource = (typeof BOARD_MEMBER_SOURCES)[number];

export const BOARD_TEMPLATES = ["feedback", "beta", "blank"] as const;
export type BoardTemplate = (typeof BOARD_TEMPLATES)[number];

export const boards = pgTable("boards", {
  id: uuid("id").primaryKey().defaultRandom(),
  projectId: uuid("project_id").notNull().references(() => projects.id, { onDelete: "cascade" }),
  createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
  name: text("name").notNull(),
  slug: text("slug").notNull(),
  description: text("description").notNull().default(""),
  /** Presentation only; the board name remains the accessible label. */
  icon: text("icon"),
  color: text("color"),
  visibility: text("visibility").$type<BoardVisibility>().notNull().default("public"),
  posting: text("posting").$type<BoardPosting>().notNull().default("members"),
  joinPolicy: text("join_policy").$type<BoardJoinPolicy>().notNull().default("open"),
  status: text("status").$type<BoardStatus>().notNull().default("draft"),
  /** The Main board receives legacy /feedback traffic and cannot be deleted. */
  isDefault: boolean("is_default").notNull().default(false),
  lastActivityAt: timestamp("last_activity_at"),
  /** Optional list preserved from groups for beta boards. */
  features: jsonb("features").$type<string[]>().notNull().default([]),
  /** Legacy public-page config, kept while boards move to thread-native surfaces. */
  config: jsonb("config").$type<CommunityConfig>().notNull().default({} as CommunityConfig),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
}, (t) => [
  uniqueIndex("boards_project_slug_idx").on(t.projectId, t.slug),
  index("boards_project_status_idx").on(t.projectId, t.status, t.createdAt.desc()),
  uniqueIndex("boards_project_default_idx").on(t.projectId).where(sql`${t.isDefault}`),
]);

export type Board = typeof boards.$inferSelect;
export type NewBoard = typeof boards.$inferInsert;

export const boardStacks = pgTable("board_stacks", {
  id: uuid("id").primaryKey().defaultRandom(),
  boardId: uuid("board_id").notNull().references(() => boards.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  slug: text("slug").notNull(),
  color: text("color"),
  description: text("description").notNull().default(""),
  position: integer("position").notNull().default(0),
  /** Fallback stack; cannot be archived while threads still use it. */
  isDefault: boolean("is_default").notNull().default(false),
  archivedAt: timestamp("archived_at"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
}, (t) => [
  uniqueIndex("board_stacks_board_slug_idx").on(t.boardId, t.slug),
  index("board_stacks_board_position_idx").on(t.boardId, t.position),
]);

export type BoardStack = typeof boardStacks.$inferSelect;
export type NewBoardStack = typeof boardStacks.$inferInsert;

// ── Waitlists ──────────────────────────────────────────────────────────────

export const WAITLIST_STATUSES = ["draft", "published", "paused", "closed"] as const;
export type WaitlistStatus = (typeof WAITLIST_STATUSES)[number];

export const waitlists = pgTable("waitlists", {
  id: uuid("id").primaryKey().defaultRandom(),
  projectId: uuid("project_id").notNull().references(() => projects.id, { onDelete: "cascade" }),
  createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
  /** Waitlists linked to a community feed their confirmed members into it. */
  communityId: uuid("community_id").references(() => communities.id, { onDelete: "set null" }),
  name: text("name").notNull(),
  slug: text("slug").notNull(),
  template: text("template").notNull().default("round"),
  status: text("status").notNull().default("draft"),
  /** Hard cap shared with the WaitBase launch goal. Null means no cap. */
  maxSignups: integer("max_signups"),
  config: jsonb("config").$type<WaitlistConfig>().notNull().default({} as WaitlistConfig),
  publishedAt: timestamp("published_at"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
}, (t) => [
  index("waitlists_project_idx").on(t.projectId),
  uniqueIndex("waitlists_project_slug_idx").on(t.projectId, t.slug),
  index("waitlists_community_idx").on(t.communityId),
]);

export type Waitlist = typeof waitlists.$inferSelect;
export type NewWaitlist = typeof waitlists.$inferInsert;

/** Automatic board access: every confirmed member or one waitlist. */
export const boardJoinRules = pgTable("board_join_rules", {
  id: uuid("id").primaryKey().defaultRandom(),
  boardId: uuid("board_id").notNull().references(() => boards.id, { onDelete: "cascade" }),
  source: text("source").$type<"all_members" | "waitlist">().notNull(),
  waitlistId: uuid("waitlist_id").references(() => waitlists.id, { onDelete: "cascade" }),
  createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (t) => [
  index("board_join_rules_board_idx").on(t.boardId),
  uniqueIndex("board_join_rules_board_source_waitlist_idx")
    .on(t.boardId, t.source, t.waitlistId),
]);

export type BoardJoinRule = typeof boardJoinRules.$inferSelect;
export type NewBoardJoinRule = typeof boardJoinRules.$inferInsert;

// ── Featured launches ──────────────────────────────────────────────────────

/** Per-workspace switch for the public Rocko Featured page. */
export const featuredSettings = pgTable("featured_settings", {
  projectId: uuid("project_id").primaryKey().references(() => projects.id, { onDelete: "cascade" }),
  enabled: boolean("enabled").notNull().default(false),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

/** One launch card per selected waitlist. */
export const featuredLaunches = pgTable("featured_launches", {
  id: uuid("id").primaryKey().defaultRandom(),
  projectId: uuid("project_id").notNull().references(() => projects.id, { onDelete: "cascade" }),
  waitlistId: uuid("waitlist_id").notNull().references(() => waitlists.id, { onDelete: "cascade" }),
  createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
  title: text("title").notNull(),
  description: text("description").notNull().default(""),
  /** 0 means the launch has no fixed audience goal. */
  usersNeeded: integer("users_needed").notNull().default(100),
  imageUrls: jsonb("image_urls").$type<string[]>().notNull().default([]),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
}, (t) => [
  uniqueIndex("featured_launches_waitlist_idx").on(t.waitlistId),
  index("featured_launches_project_idx").on(t.projectId, t.createdAt.desc()),
  index("featured_launches_created_idx").on(t.createdAt.desc()),
]);

/** One upvote per signed-in user per WaitBase launch. */
export const featuredLaunchVotes = pgTable("featured_launch_votes", {
  id: uuid("id").primaryKey().defaultRandom(),
  launchId: uuid("launch_id").notNull().references(() => featuredLaunches.id, { onDelete: "cascade" }),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (t) => [
  uniqueIndex("featured_launch_votes_launch_user_idx").on(t.launchId, t.userId),
  index("featured_launch_votes_launch_idx").on(t.launchId),
]);

/** Public comments on a WaitBase launch. */
export const featuredLaunchComments = pgTable("featured_launch_comments", {
  id: uuid("id").primaryKey().defaultRandom(),
  launchId: uuid("launch_id").notNull().references(() => featuredLaunches.id, { onDelete: "cascade" }),
  userId: uuid("user_id").references(() => users.id, { onDelete: "set null" }),
  authorName: text("author_name").notNull(),
  authorAvatarUrl: text("author_avatar_url"),
  body: text("body").notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (t) => [
  index("featured_launch_comments_launch_idx").on(t.launchId, t.createdAt),
]);

export type FeaturedSettings = typeof featuredSettings.$inferSelect;
export type FeaturedLaunch = typeof featuredLaunches.$inferSelect;
export type FeaturedLaunchVote = typeof featuredLaunchVotes.$inferSelect;
export type FeaturedLaunchComment = typeof featuredLaunchComments.$inferSelect;

// ── MCP API keys ───────────────────────────────────────────────────────────

/** One rotating API key per user for the remote MCP server. */
export const mcpApiKeys = pgTable("mcp_api_keys", {
  id: uuid("id").primaryKey().defaultRandom(),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  keyHash: text("key_hash").notNull(),
  keyPrefix: text("key_prefix").notNull(),
  encryptedKey: text("encrypted_key").notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  rotatedAt: timestamp("rotated_at"),
  lastUsedAt: timestamp("last_used_at"),
}, (t) => [
  uniqueIndex("mcp_api_keys_user_idx").on(t.userId),
  uniqueIndex("mcp_api_keys_hash_idx").on(t.keyHash),
]);

export type McpApiKey = typeof mcpApiKeys.$inferSelect;
export type NewMcpApiKey = typeof mcpApiKeys.$inferInsert;

/** Short-lived authorization codes for the ChatGPT OAuth flow. */
export const mcpOauthCodes = pgTable("mcp_oauth_codes", {
  id: uuid("id").primaryKey().defaultRandom(),
  codeHash: text("code_hash").notNull(),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  clientId: text("client_id").notNull(),
  redirectUri: text("redirect_uri").notNull(),
  scope: text("scope").notNull().default(""),
  codeChallenge: text("code_challenge"),
  codeChallengeMethod: text("code_challenge_method"),
  expiresAt: timestamp("expires_at").notNull(),
  usedAt: timestamp("used_at"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (t) => [
  uniqueIndex("mcp_oauth_codes_hash_idx").on(t.codeHash),
  index("mcp_oauth_codes_user_idx").on(t.userId),
]);

export type McpOauthCode = typeof mcpOauthCodes.$inferSelect;

/** Access and refresh tokens issued to the ChatGPT plugin. */
export const mcpOauthTokens = pgTable("mcp_oauth_tokens", {
  id: uuid("id").primaryKey().defaultRandom(),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  clientId: text("client_id").notNull(),
  accessTokenHash: text("access_token_hash").notNull(),
  refreshTokenHash: text("refresh_token_hash").notNull(),
  scope: text("scope").notNull().default(""),
  accessExpiresAt: timestamp("access_expires_at").notNull(),
  refreshExpiresAt: timestamp("refresh_expires_at").notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  lastUsedAt: timestamp("last_used_at"),
  revokedAt: timestamp("revoked_at"),
}, (t) => [
  uniqueIndex("mcp_oauth_tokens_access_idx").on(t.accessTokenHash),
  uniqueIndex("mcp_oauth_tokens_refresh_idx").on(t.refreshTokenHash),
  index("mcp_oauth_tokens_user_idx").on(t.userId),
]);

export type McpOauthToken = typeof mcpOauthTokens.$inferSelect;

/** Per-user pre-authorization for a trusted OAuth client such as ChatGPT. */
export const mcpOauthGrants = pgTable("mcp_oauth_grants", {
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  clientId: text("client_id").notNull(),
  allowed: boolean("allowed").notNull().default(false),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
}, (t) => [
  uniqueIndex("mcp_oauth_grants_user_client_idx").on(t.userId, t.clientId),
]);

export type McpOauthGrant = typeof mcpOauthGrants.$inferSelect;




export const WAITLIST_SUBSCRIBER_STATUSES = ["pending", "confirmed", "unsubscribed"] as const;
export type WaitlistSubscriberStatus = (typeof WAITLIST_SUBSCRIBER_STATUSES)[number];

/** Membership in the workspace community once the email is confirmed. */
export const COMMUNITY_MEMBERSHIP_STATUSES = ["none", "pending", "approved", "rejected"] as const;
export type CommunityMembershipStatus = (typeof COMMUNITY_MEMBERSHIP_STATUSES)[number];

export const waitlistSubscribers = pgTable("members", {
  id: uuid("id").primaryKey().defaultRandom(),
  waitlistId: uuid("waitlist_id").notNull().references(() => waitlists.id, { onDelete: "cascade" }),
  email: text("email").notNull(),
  name: text("name"),
  fields: jsonb("fields").$type<Record<string, string>>().notNull().default({}),
  position: integer("position").notNull().default(0),
  /** Immutable join order; `position` is the live queue rank after boosts. */
  joinOrder: integer("join_order").notNull().default(0),
  referralCode: text("referral_code").notNull().unique(),
  referredBy: text("referred_by"),
  source: text("source"),
  status: text("status").notNull().default("pending"),
  confirmToken: text("confirm_token"),
  confirmTokenExpiresAt: timestamp("confirm_token_expires_at"),
  confirmedAt: timestamp("confirmed_at"),
  unsubscribedAt: timestamp("unsubscribed_at"),
  unsubscribeToken: text("unsubscribe_token").notNull(),
  ipAddress: text("ip_address"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  // Community membership (see communities table; one community per workspace)
  communityStatus: text("community_status").notNull().default("none"),
  communityRejectionReason: text("community_rejection_reason"),
  communityReviewedAt: timestamp("community_reviewed_at"),
  communityReviewedBy: uuid("community_reviewed_by").references(() => users.id, { onDelete: "set null" }),
  communityJoinedAt: timestamp("community_joined_at"),
  /** Silent email intelligence, filled after the member verifies their OTP. */
  emailHealth: text("email_health").$type<EmailHealth>().notNull().default("unknown"),
  emailHealthReason: text("email_health_reason"),
  emailHealthScore: integer("email_health_score"),
  emailHealthCheckedAt: timestamp("email_health_checked_at"),
  emailEnrichment: jsonb("email_enrichment").$type<EmailEnrichment>(),
  emailEnrichedAt: timestamp("email_enriched_at"),
}, (t) => [
  uniqueIndex("members_email_idx").on(t.waitlistId, t.email),
  index("members_waitlist_idx").on(t.waitlistId, t.createdAt.desc()),
  index("members_referral_idx").on(t.referralCode),
  index("members_status_idx").on(t.waitlistId, t.status, t.createdAt.desc()),
  index("members_referred_by_idx").on(t.referredBy),
  index("members_community_idx").on(t.communityStatus, t.createdAt.desc()),
  index("members_lower_email_idx").on(sql`lower(${t.email})`),
]);

export type WaitlistSubscriber = typeof waitlistSubscribers.$inferSelect;

// ── Workspace members and waitlist entries (2.0 identity) ──────────────────

export const WORKSPACE_MEMBER_SOURCES = [
  "waitlist",
  "direct",
  "import",
  "api",
] as const;
export type WorkspaceMemberSource = (typeof WORKSPACE_MEMBER_SOURCES)[number];

/**
 * One member identity per normalized email per workspace. Waitlist entries,
 * member accounts and direct signups all resolve to this row.
 */
export const workspaceMembers = pgTable("workspace_members", {
  id: uuid("id").primaryKey().defaultRandom(),
  workspaceId: uuid("workspace_id").notNull().references(() => projects.id, { onDelete: "cascade" }),
  /** Always stored lower-cased and trimmed. */
  email: text("email").notNull(),
  name: text("name"),
  avatarUrl: text("avatar_url"),
  source: text("source").$type<WorkspaceMemberSource>().notNull().default("waitlist"),
  utmSource: text("utm_source"),
  utmMedium: text("utm_medium"),
  utmCampaign: text("utm_campaign"),
  utmContent: text("utm_content"),
  utmTerm: text("utm_term"),
  metadata: jsonb("metadata").$type<Record<string, unknown>>().notNull().default({}),
  emailHealth: text("email_health").$type<EmailHealth>().notNull().default("unknown"),
  notifyStatusChanges: boolean("notify_status_changes").notNull().default(true),
  notifyReleases: boolean("notify_releases").notNull().default(true),
  emailOptedOutAt: timestamp("email_opted_out_at"),
  firstSeenAt: timestamp("first_seen_at").defaultNow().notNull(),
  lastSeenAt: timestamp("last_seen_at"),
  deletedAt: timestamp("deleted_at"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
}, (t) => [
  uniqueIndex("workspace_members_workspace_email_idx")
    .on(t.workspaceId, t.email)
    .where(sql`${t.deletedAt} is null`),
  index("workspace_members_workspace_created_idx").on(t.workspaceId, t.createdAt.desc()),
]);

export type WorkspaceMember = typeof workspaceMembers.$inferSelect;
export type NewWorkspaceMember = typeof workspaceMembers.$inferInsert;

/** Board membership joins one workspace member to one board. */
export const boardMembers = pgTable("board_members", {
  id: uuid("id").primaryKey().defaultRandom(),
  boardId: uuid("board_id").notNull().references(() => boards.id, { onDelete: "cascade" }),
  workspaceMemberId: uuid("workspace_member_id")
    .notNull()
    .references(() => workspaceMembers.id, { onDelete: "cascade" }),
  role: text("role").$type<BoardMemberRole>().notNull().default("member"),
  status: text("status").$type<BoardMemberStatus>().notNull().default("active"),
  source: text("source").$type<BoardMemberSource>().notNull().default("import"),
  /** Single-use invite; cleared when the member accepts. */
  inviteToken: text("invite_token"),
  inviteExpiresAt: timestamp("invite_expires_at"),
  requestedAt: timestamp("requested_at"),
  decidedBy: uuid("decided_by").references(() => users.id, { onDelete: "set null" }),
  decidedAt: timestamp("decided_at"),
  invitedBy: uuid("invited_by").references(() => users.id, { onDelete: "set null" }),
  joinedAt: timestamp("joined_at"),
  removedAt: timestamp("removed_at"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
}, (t) => [
  uniqueIndex("board_members_board_member_idx").on(t.boardId, t.workspaceMemberId),
  index("board_members_member_status_idx").on(t.workspaceMemberId, t.status),
  index("board_members_board_status_idx").on(t.boardId, t.status),
]);

export type BoardMember = typeof boardMembers.$inferSelect;
export type NewBoardMember = typeof boardMembers.$inferInsert;

/** Waitlist membership linked to the workspace-level member identity. */
export const waitlistEntries = pgTable("waitlist_entries", {
  id: uuid("id").primaryKey().defaultRandom(),
  waitlistId: uuid("waitlist_id").notNull().references(() => waitlists.id, { onDelete: "cascade" }),
  workspaceMemberId: uuid("workspace_member_id").notNull().references(() => workspaceMembers.id, { onDelete: "cascade" }),
  status: text("status").$type<WaitlistSubscriberStatus>().notNull().default("pending"),
  position: integer("position").notNull().default(0),
  referralCode: text("referral_code").notNull().unique(),
  /** Referral code of the member who referred this entry. */
  referredBy: text("referred_by"),
  source: text("source"),
  fields: jsonb("fields").$type<Record<string, string>>().notNull().default({}),
  confirmToken: text("confirm_token"),
  confirmTokenExpiresAt: timestamp("confirm_token_expires_at"),
  unsubscribeToken: text("unsubscribe_token").notNull(),
  confirmedAt: timestamp("confirmed_at"),
  unsubscribedAt: timestamp("unsubscribed_at"),
  ipAddress: text("ip_address"),
  /** Original `members.id`, kept for idempotent backfills. */
  legacyMemberId: uuid("legacy_member_id").unique(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
}, (t) => [
  uniqueIndex("waitlist_entries_waitlist_member_idx").on(t.waitlistId, t.workspaceMemberId),
  index("waitlist_entries_member_idx").on(t.workspaceMemberId),
  index("waitlist_entries_waitlist_created_idx").on(t.waitlistId, t.createdAt.desc()),
]);

export type WaitlistEntry = typeof waitlistEntries.$inferSelect;
export type NewWaitlistEntry = typeof waitlistEntries.$inferInsert;

// ── Broadcasts ─────────────────────────────────────────────────────────────

export const broadcasts = pgTable("broadcasts", {
  id: uuid("id").primaryKey().defaultRandom(),
  projectId: uuid("project_id").notNull().references(() => projects.id, { onDelete: "cascade" }),
  createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
  subject: text("subject").notNull().default(""),
  preheader: text("preheader").notNull().default(""),
  headline: text("headline").notNull().default(""),
  bodyHtml: text("body_html").notNull().default(""),
  ctaLabel: text("cta_label").notNull().default(""),
  ctaUrl: text("cta_url").notNull().default(""),
  audience: jsonb("audience").$type<BroadcastAudience>().notNull().default({ kind: "all" }),
  status: text("status").notNull().default("draft"),
  scheduledFor: timestamp("scheduled_for"),
  sentAt: timestamp("sent_at"),
  recipientCount: integer("recipient_count").notNull().default(0),
  openCount: integer("open_count").notNull().default(0),
  clickCount: integer("click_count").notNull().default(0),
  lastError: text("last_error"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
}, (t) => [
  index("broadcasts_project_idx").on(t.projectId, t.updatedAt.desc()),
  index("broadcasts_due_idx").on(t.status, t.scheduledFor),
]);

export type Broadcast = typeof broadcasts.$inferSelect;
export type NewBroadcast = typeof broadcasts.$inferInsert;

export const broadcastRecipients = pgTable("broadcast_recipients", {
  id: uuid("id").primaryKey().defaultRandom(),
  broadcastId: uuid("broadcast_id").notNull().references(() => broadcasts.id, { onDelete: "cascade" }),
  subscriberId: uuid("member_id").notNull().references(() => waitlistSubscribers.id, { onDelete: "cascade" }),
  email: text("email").notNull(),
  name: text("name"),
  status: text("status").notNull().default("pending"),
  error: text("error"),
  trackingToken: text("tracking_token"),
  openedAt: timestamp("opened_at"),
  clickedAt: timestamp("clicked_at"),
  sentAt: timestamp("sent_at"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (t) => [
  uniqueIndex("broadcast_recipients_member_idx").on(t.broadcastId, t.subscriberId),
  uniqueIndex("broadcast_recipients_tracking_idx").on(t.trackingToken),
  index("broadcast_recipients_broadcast_idx").on(t.broadcastId, t.createdAt.desc()),
]);

export type BroadcastRecipient = typeof broadcastRecipients.$inferSelect;
export type NewBroadcastRecipient = typeof broadcastRecipients.$inferInsert;
export type NewWaitlistSubscriber = typeof waitlistSubscribers.$inferInsert;

// ── Community member accounts ──────────────────────────────────────────────

export const SUBSCRIBER_ACCOUNT_STATUSES = ["active", "disabled"] as const;
export type SubscriberAccountStatus = (typeof SUBSCRIBER_ACCOUNT_STATUSES)[number];

/**
 * Lightweight accounts for waitlist subscribers, deliberately separate from
 * product `users`. An account is scoped to one community: the same email in
 * two communities is two accounts with their own password, so a member signs
 * in to each board separately. Multiple waitlists that feed the same community
 * share one account.
 */
export const subscriberAccounts = pgTable("member_accounts", {
  id: uuid("id").primaryKey().defaultRandom(),
  /** Community this login belongs to. */
  communityId: uuid("community_id").references(() => communities.id, { onDelete: "cascade" }),
  /** Workspace-level identity this login authenticates. */
  workspaceMemberId: uuid("workspace_member_id").references(() => workspaceMembers.id, { onDelete: "cascade" }),
  /** Always stored lower-cased. */
  email: text("email").notNull(),
  name: text("name"),
  avatarUrl: text("avatar_url"),
  password: text("password").notNull(),
  status: text("status").notNull().default("active"),
  emailVerifiedAt: timestamp("email_verified_at").defaultNow().notNull(),
  /** When the sign-in details were last emailed to the subscriber. */
  credentialsSentAt: timestamp("credentials_sent_at"),
  /**
   * True while the account still holds the emailed temporary password. Every
   * first sign-in (password or magic link) must set a real password before the
   * community opens.
   */
  mustChangePassword: boolean("must_change_password").notNull().default(false),
  /** When the member last set their own password. */
  passwordChangedAt: timestamp("password_changed_at"),
  /** Single-use forgot-password token, cleared on reset. */
  passwordResetToken: text("password_reset_token"),
  passwordResetExpiresAt: timestamp("password_reset_expires_at"),
  /** Bumped on every password set/reset so older sessions stop resolving. */
  sessionVersion: integer("session_version").notNull().default(0),
  magicToken: text("magic_token"),
  magicTokenExpiresAt: timestamp("magic_token_expires_at"),
  oauthHandoffToken: text("oauth_handoff_token"),
  oauthHandoffExpiresAt: timestamp("oauth_handoff_expires_at"),
  lastLoginAt: timestamp("last_login_at"),
  /**
   * True when the account was created through the member auth page instead of
   * a waitlist signup. Launched communities auto-approve these accounts.
   */
  directMember: boolean("direct_member").notNull().default(false),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
}, (t) => [
  uniqueIndex("member_accounts_community_email_idx").on(t.communityId, t.email),
  index("member_accounts_email_idx").on(t.email),
  index("member_accounts_lower_email_idx").on(sql`lower(${t.email})`),
  index("member_accounts_password_reset_token_idx")
    .on(t.passwordResetToken)
    .where(sql`${t.passwordResetToken} is not null`),
  index("member_accounts_magic_token_idx")
    .on(t.magicToken)
    .where(sql`${t.magicToken} is not null`),
  index("member_accounts_oauth_handoff_token_idx")
    .on(t.oauthHandoffToken)
    .where(sql`${t.oauthHandoffToken} is not null`),
  uniqueIndex("member_accounts_workspace_member_idx")
    .on(t.workspaceMemberId)
    .where(sql`${t.workspaceMemberId} is not null`),
]);

export type SubscriberAccount = typeof subscriberAccounts.$inferSelect;
export type NewSubscriberAccount = typeof subscriberAccounts.$inferInsert;

// ── Feedback loop (2.0) ────────────────────────────────────────────────────

export const FEEDBACK_KINDS = ["idea", "bug", "question"] as const;
export type FeedbackKind = (typeof FEEDBACK_KINDS)[number];

export const FEEDBACK_STATUSES = [
  "under_review",
  "planned",
  "in_progress",
  "shipped",
  "closed",
] as const;
export type FeedbackStatus = (typeof FEEDBACK_STATUSES)[number];

export const FEEDBACK_VISIBILITIES = ["public", "internal"] as const;
export type FeedbackVisibility = (typeof FEEDBACK_VISIBILITIES)[number];

export const FEEDBACK_SOURCES = [
  "member",
  "owner",
  "widget",
  "stream",
  "legacy_roadmap",
  "api",
] as const;
export type FeedbackSource = (typeof FEEDBACK_SOURCES)[number];

/** Replaces free-text tags / "Stacks". */
export const feedbackTopics = pgTable("feedback_topics", {
  id: uuid("id").primaryKey().defaultRandom(),
  workspaceId: uuid("workspace_id").notNull().references(() => projects.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  slug: text("slug").notNull(),
  color: text("color"),
  position: integer("position").notNull().default(0),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
}, (t) => [
  uniqueIndex("feedback_topics_workspace_slug_idx").on(t.workspaceId, t.slug),
  index("feedback_topics_workspace_position_idx").on(t.workspaceId, t.position),
]);

export type FeedbackTopic = typeof feedbackTopics.$inferSelect;
export type NewFeedbackTopic = typeof feedbackTopics.$inferInsert;

/** A changelog entry that can mark linked feedback shipped and notify voters. */
export const releases = pgTable("releases", {
  id: uuid("id").primaryKey().defaultRandom(),
  workspaceId: uuid("workspace_id").notNull().references(() => projects.id, { onDelete: "cascade" }),
  createdByUserId: uuid("created_by_user_id").references(() => users.id, { onDelete: "set null" }),
  title: text("title").notNull(),
  body: text("body").notNull().default(""),
  /** YYYY-MM-DD, shown on the public changelog. */
  date: text("date").notNull(),
  tags: jsonb("tags").$type<string[]>().notNull().default([]),
  points: jsonb("points").$type<string[]>().notNull().default([]),
  published: boolean("published").notNull().default(false),
  publishedAt: timestamp("published_at"),
  scheduledAt: timestamp("scheduled_at"),
  /** Original `community_changelog_entries.id`. */
  legacyChangelogEntryId: uuid("legacy_changelog_entry_id").unique(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
}, (t) => [
  index("releases_workspace_date_idx").on(t.workspaceId, t.date.desc()),
  index("releases_workspace_published_idx").on(t.workspaceId, t.published, t.scheduledAt),
]);

export type Release = typeof releases.$inferSelect;
export type NewRelease = typeof releases.$inferInsert;

/** The one feedback object: status is truth, roadmap is a view. */
export const feedbackItems = pgTable("feedback_items", {
  id: uuid("id").primaryKey().defaultRandom(),
  workspaceId: uuid("workspace_id").notNull().references(() => projects.id, { onDelete: "cascade" }),
  /** The access boundary. Backfilled to the workspace Main board. */
  boardId: uuid("board_id").references(() => boards.id, { onDelete: "cascade" }),
  /** The thread's board-scoped stack; legacy rows also keep topicId. */
  stackId: uuid("stack_id").references(() => boardStacks.id, { onDelete: "set null" }),
  authorMemberId: uuid("author_member_id").references(() => workspaceMembers.id, { onDelete: "set null" }),
  authorUserId: uuid("author_user_id").references(() => users.id, { onDelete: "set null" }),
  /** Snapshot for anonymous, guest and deleted authors. */
  authorName: text("author_name"),
  anonymous: boolean("anonymous").notNull().default(false),
  kind: text("kind").$type<FeedbackKind>().notNull().default("idea"),
  title: text("title").notNull(),
  body: text("body").notNull().default(""),
  status: text("status").$type<FeedbackStatus>().notNull().default("under_review"),
  visibility: text("visibility").$type<FeedbackVisibility>().notNull().default("public"),
  topicId: uuid("topic_id").references(() => feedbackTopics.id, { onDelete: "set null" }),
  votesCount: integer("votes_count").notNull().default(0),
  commentsCount: integer("comments_count").notNull().default(0),
  /** First release that shipped this item; `release_feedback` keeps history. */
  releaseId: uuid("release_id").references(() => releases.id, { onDelete: "set null" }),
  pinned: boolean("pinned").notNull().default(false),
  scheduledAt: timestamp("scheduled_at"),
  hiddenAt: timestamp("hidden_at"),
  hiddenByUserId: uuid("hidden_by_user_id").references(() => users.id, { onDelete: "set null" }),
  attachments: jsonb("attachments").$type<CommunityAttachment[]>().notNull().default([]),
  source: text("source").$type<FeedbackSource>().notNull().default("member"),
  legacyPostId: uuid("legacy_post_id").unique(),
  legacyFeedbackItemId: uuid("legacy_feedback_item_id").unique(),
  legacyRoadmapItemId: uuid("legacy_roadmap_item_id").unique(),
  legacyWidgetSubmissionId: uuid("legacy_widget_submission_id").unique(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
}, (t) => [
  index("feedback_items_workspace_status_idx").on(t.workspaceId, t.status, t.createdAt.desc()),
  index("feedback_items_workspace_created_idx").on(t.workspaceId, t.createdAt.desc()),
  index("feedback_items_workspace_visibility_created_idx").on(
    t.workspaceId,
    t.visibility,
    t.createdAt.desc(),
  ),
  index("feedback_items_author_member_idx").on(t.authorMemberId),
  index("feedback_items_author_user_idx").on(t.authorUserId),
  index("feedback_items_topic_idx").on(t.topicId),
  index("feedback_items_board_status_created_idx").on(t.boardId, t.status, t.createdAt.desc()),
  index("feedback_items_stack_idx").on(t.stackId),
]);

export type FeedbackItem = typeof feedbackItems.$inferSelect;
export type NewFeedbackItem = typeof feedbackItems.$inferInsert;

/** One vote per member or product user per item. */
export const feedbackVotes = pgTable("feedback_votes", {
  id: uuid("id").primaryKey().defaultRandom(),
  feedbackId: uuid("feedback_id").notNull().references(() => feedbackItems.id, { onDelete: "cascade" }),
  workspaceMemberId: uuid("workspace_member_id").references(() => workspaceMembers.id, { onDelete: "cascade" }),
  userId: uuid("user_id").references(() => users.id, { onDelete: "cascade" }),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (t) => [
  uniqueIndex("feedback_votes_feedback_member_idx").on(t.feedbackId, t.workspaceMemberId),
  uniqueIndex("feedback_votes_feedback_user_idx").on(t.feedbackId, t.userId),
  index("feedback_votes_member_idx").on(t.workspaceMemberId),
  index("feedback_votes_user_idx").on(t.userId),
]);

export type FeedbackVote = typeof feedbackVotes.$inferSelect;
export type NewFeedbackVote = typeof feedbackVotes.$inferInsert;

/** Threaded comments on a feedback item. */
export const feedbackComments = pgTable("feedback_comments", {
  id: uuid("id").primaryKey().defaultRandom(),
  feedbackId: uuid("feedback_id").notNull().references(() => feedbackItems.id, { onDelete: "cascade" }),
  parentId: uuid("parent_id"),
  workspaceMemberId: uuid("workspace_member_id").references(() => workspaceMembers.id, { onDelete: "set null" }),
  authorUserId: uuid("author_user_id").references(() => users.id, { onDelete: "set null" }),
  authorName: text("author_name").notNull(),
  authorAvatarUrl: text("author_avatar_url"),
  anonymous: boolean("anonymous").notNull().default(false),
  body: text("body").notNull().default(""),
  attachments: jsonb("attachments").$type<CommunityAttachment[]>().notNull().default([]),
  hiddenAt: timestamp("hidden_at"),
  /** Owner-only note, never returned by public reads. */
  internal: boolean("internal").notNull().default(false),
  legacyCommentId: uuid("legacy_comment_id").unique(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (t) => [
  index("feedback_comments_feedback_idx").on(t.feedbackId, t.createdAt.asc()),
  index("feedback_comments_parent_idx").on(t.parentId),
  foreignKey({
    columns: [t.parentId],
    foreignColumns: [t.id],
    name: "feedback_comments_parent_id_feedback_comments_id",
  }).onDelete("cascade"),
]);

export type FeedbackComment = typeof feedbackComments.$inferSelect;
export type NewFeedbackComment = typeof feedbackComments.$inferInsert;

/** Many-to-many link between releases and the feedback they ship. */
export const releaseFeedback = pgTable("release_feedback", {
  releaseId: uuid("release_id").notNull().references(() => releases.id, { onDelete: "cascade" }),
  feedbackId: uuid("feedback_id").notNull().references(() => feedbackItems.id, { onDelete: "cascade" }),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (t) => [
  primaryKey({ columns: [t.releaseId, t.feedbackId] }),
  index("release_feedback_feedback_idx").on(t.feedbackId),
]);

export type ReleaseFeedback = typeof releaseFeedback.$inferSelect;
export type NewReleaseFeedback = typeof releaseFeedback.$inferInsert;

/** Members who asked to be notified when this item ships. */
export const feedbackFollowers = pgTable("feedback_followers", {
  id: uuid("id").primaryKey().defaultRandom(),
  feedbackId: uuid("feedback_id").notNull().references(() => feedbackItems.id, { onDelete: "cascade" }),
  workspaceMemberId: uuid("workspace_member_id").references(() => workspaceMembers.id, { onDelete: "cascade" }),
  userId: uuid("user_id").references(() => users.id, { onDelete: "cascade" }),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (t) => [
  uniqueIndex("feedback_followers_feedback_member_idx").on(t.feedbackId, t.workspaceMemberId),
  uniqueIndex("feedback_followers_feedback_user_idx").on(t.feedbackId, t.userId),
  index("feedback_followers_feedback_idx").on(t.feedbackId),
]);

export type FeedbackFollower = typeof feedbackFollowers.$inferSelect;
export type NewFeedbackFollower = typeof feedbackFollowers.$inferInsert;

/** In-app notifications for workspace members (separate from team users). */
export const memberNotifications = pgTable("member_notifications", {
  id: uuid("id").primaryKey().defaultRandom(),
  workspaceId: uuid("workspace_id").notNull().references(() => projects.id, { onDelete: "cascade" }),
  memberId: uuid("member_id").notNull().references(() => workspaceMembers.id, { onDelete: "cascade" }),
  type: text("type").notNull(),
  title: text("title").notNull(),
  body: text("body"),
  href: text("href"),
  readAt: timestamp("read_at"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (t) => [
  index("member_notifications_member_created_idx").on(t.memberId, t.createdAt.desc()),
  index("member_notifications_member_unread_idx").on(t.memberId, t.readAt),
]);

export type MemberNotification = typeof memberNotifications.$inferSelect;
export type NewMemberNotification = typeof memberNotifications.$inferInsert;

/** Loop timeline: submitted, status changed, shipped, notified. */
export const activityEvents = pgTable("activity_events", {
  id: uuid("id").primaryKey().defaultRandom(),
  workspaceId: uuid("workspace_id").notNull().references(() => projects.id, { onDelete: "cascade" }),
  memberId: uuid("member_id").references(() => workspaceMembers.id, { onDelete: "set null" }),
  actorUserId: uuid("actor_user_id").references(() => users.id, { onDelete: "set null" }),
  type: text("type").notNull(),
  subjectType: text("subject_type"),
  subjectId: uuid("subject_id"),
  payload: jsonb("payload").$type<Record<string, unknown>>().notNull().default({}),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (t) => [
  index("activity_events_workspace_created_idx").on(t.workspaceId, t.createdAt.desc()),
  index("activity_events_subject_idx").on(t.subjectType, t.subjectId),
]);

export type ActivityEvent = typeof activityEvents.$inferSelect;
export type NewActivityEvent = typeof activityEvents.$inferInsert;

// ── Email delivery log and suppressions ────────────────────────────────────

export const emailDeliveries = pgTable("email_deliveries", {
  id: uuid("id").primaryKey().defaultRandom(),
  workspaceId: uuid("workspace_id").notNull().references(() => projects.id, { onDelete: "cascade" }),
  memberId: uuid("member_id").references(() => workspaceMembers.id, { onDelete: "set null" }),
  type: text("type").notNull(),
  provider: text("provider").notNull().default("resend"),
  providerMessageId: text("provider_message_id"),
  status: text("status").notNull().default("queued"),
  error: text("error"),
  sentAt: timestamp("sent_at"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
}, (t) => [
  uniqueIndex("email_deliveries_provider_message_idx").on(t.provider, t.providerMessageId),
  index("email_deliveries_workspace_created_idx").on(t.workspaceId, t.createdAt.desc()),
  index("email_deliveries_member_idx").on(t.memberId),
]);

export type EmailDelivery = typeof emailDeliveries.$inferSelect;
export type NewEmailDelivery = typeof emailDeliveries.$inferInsert;

export const emailSuppressions = pgTable("email_suppressions", {
  id: uuid("id").primaryKey().defaultRandom(),
  /** Normalized address or domain; unique globally for deliverability. */
  email: text("email").notNull().unique(),
  reason: text("reason").notNull(),
  source: text("source"),
  workspaceId: uuid("workspace_id").references(() => projects.id, { onDelete: "set null" }),
  metadata: jsonb("metadata").$type<Record<string, unknown>>().notNull().default({}),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (t) => [
  index("email_suppressions_workspace_idx").on(t.workspaceId),
]);

export type EmailSuppression = typeof emailSuppressions.$inferSelect;
export type NewEmailSuppression = typeof emailSuppressions.$inferInsert;

// ── Developer platform: API keys, webhooks, jobs ───────────────────────────

export const apiKeys = pgTable("api_keys", {
  id: uuid("id").primaryKey().defaultRandom(),
  workspaceId: uuid("workspace_id").notNull().references(() => projects.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  /** SHA-256 of the full key; the key itself is shown once at creation. */
  keyHash: text("key_hash").notNull().unique(),
  keyPrefix: text("key_prefix").notNull(),
  scopes: text("scopes").array().$type<string[]>().notNull().default([]),
  createdByUserId: uuid("created_by_user_id").references(() => users.id, { onDelete: "set null" }),
  lastUsedAt: timestamp("last_used_at"),
  expiresAt: timestamp("expires_at"),
  revokedAt: timestamp("revoked_at"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (t) => [
  index("api_keys_workspace_idx").on(t.workspaceId),
]);

export type ApiKey = typeof apiKeys.$inferSelect;
export type NewApiKey = typeof apiKeys.$inferInsert;

export const webhooks = pgTable("webhooks", {
  id: uuid("id").primaryKey().defaultRandom(),
  workspaceId: uuid("workspace_id").notNull().references(() => projects.id, { onDelete: "cascade" }),
  url: text("url").notNull(),
  /** Encrypted at rest; used to sign payloads. */
  secret: text("secret").notNull(),
  events: text("events").array().$type<string[]>().notNull().default([]),
  active: boolean("active").notNull().default(true),
  createdByUserId: uuid("created_by_user_id").references(() => users.id, { onDelete: "set null" }),
  lastSuccessAt: timestamp("last_success_at"),
  lastFailureAt: timestamp("last_failure_at"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
}, (t) => [
  index("webhooks_workspace_active_idx").on(t.workspaceId, t.active),
]);

export type Webhook = typeof webhooks.$inferSelect;
export type NewWebhook = typeof webhooks.$inferInsert;

export const webhookDeliveries = pgTable("webhook_deliveries", {
  id: uuid("id").primaryKey().defaultRandom(),
  webhookId: uuid("webhook_id").notNull().references(() => webhooks.id, { onDelete: "cascade" }),
  eventId: uuid("event_id").notNull(),
  eventType: text("event_type").notNull(),
  payload: jsonb("payload").$type<Record<string, unknown>>().notNull(),
  status: text("status").notNull().default("pending"),
  responseStatus: integer("response_status"),
  responseBody: text("response_body"),
  attempts: integer("attempts").notNull().default(0),
  lastError: text("last_error"),
  nextAttemptAt: timestamp("next_attempt_at"),
  deliveredAt: timestamp("delivered_at"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (t) => [
  index("webhook_deliveries_webhook_created_idx").on(t.webhookId, t.createdAt.desc()),
  index("webhook_deliveries_due_idx").on(t.status, t.nextAttemptAt),
]);

export type WebhookDelivery = typeof webhookDeliveries.$inferSelect;
export type NewWebhookDelivery = typeof webhookDeliveries.$inferInsert;

export const jobs = pgTable("jobs", {
  id: uuid("id").primaryKey().defaultRandom(),
  type: text("type").notNull(),
  payload: jsonb("payload").$type<Record<string, unknown>>().notNull().default({}),
  status: text("status").notNull().default("pending"),
  runAt: timestamp("run_at").defaultNow().notNull(),
  attempts: integer("attempts").notNull().default(0),
  maxAttempts: integer("max_attempts").notNull().default(5),
  lockedAt: timestamp("locked_at"),
  lockedBy: text("locked_by"),
  lastError: text("last_error"),
  completedAt: timestamp("completed_at"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (t) => [
  index("jobs_due_idx").on(t.status, t.runAt),
  index("jobs_type_status_idx").on(t.type, t.status),
]);

export type Job = typeof jobs.$inferSelect;
export type NewJob = typeof jobs.$inferInsert;

// ── Community insights: changelog entries + roadmap items ──────────────────

export const CHANGELOG_TAGS = ["New", "Improved", "Fixed"] as const;
export type ChangelogTag = (typeof CHANGELOG_TAGS)[number];

export const communityChangelogEntries = pgTable("community_changelog_entries", {
  id: uuid("id").primaryKey().defaultRandom(),
  communityId: uuid("community_id").notNull().references(() => communities.id, { onDelete: "cascade" }),
  createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
  /** YYYY-MM-DD, shown on the public changelog. */
  date: text("date").notNull(),
  /** When set in the future, the entry stays hidden until this moment. */
  scheduledAt: timestamp("scheduled_at"),
  tag: text("tag").notNull().default("New"),
  title: text("title").notNull(),
  body: text("body").notNull().default(""),
  points: jsonb("points").$type<string[]>().notNull().default([]),
  published: boolean("published").notNull().default(true),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
}, (t) => [
  index("community_changelog_community_idx").on(t.communityId, t.date.desc(), t.createdAt.desc()),
]);

export type CommunityChangelogEntry = typeof communityChangelogEntries.$inferSelect;
export type NewCommunityChangelogEntry = typeof communityChangelogEntries.$inferInsert;

export const ROADMAP_STAGES = ["planned", "in_progress", "complete"] as const;
export type RoadmapStage = (typeof ROADMAP_STAGES)[number];

export const communityRoadmapItems = pgTable("community_roadmap_items", {
  id: uuid("id").primaryKey().defaultRandom(),
  communityId: uuid("community_id").notNull().references(() => communities.id, { onDelete: "cascade" }),
  createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
  title: text("title").notNull(),
  body: text("body").notNull().default(""),
  tag: text("tag").notNull().default("General"),
  stage: text("stage").notNull().default("planned"),
  /** Sort order inside a stage; lower comes first. */
  position: integer("position").notNull().default(0),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
}, (t) => [
  index("community_roadmap_community_idx").on(t.communityId, t.stage, t.position),
]);

export type CommunityRoadmapItem = typeof communityRoadmapItems.$inferSelect;
export type NewCommunityRoadmapItem = typeof communityRoadmapItems.$inferInsert;

// ── Community feed posts (feedback board is the owner view of these) ───────

export const COMMUNITY_POST_STATUSES = ["pending", "in_review", "planned", "in_progress", "shipped"] as const;
export type CommunityPostStatus = (typeof COMMUNITY_POST_STATUSES)[number];

export const communityPosts = pgTable("community_posts", {
  id: uuid("id").primaryKey().defaultRandom(),
  communityId: uuid("community_id").notNull().references(() => communities.id, { onDelete: "cascade" }),
  /** Product-user author. NULL when a community member (subscriber) wrote it. */
  createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
  /** Community-member author. Exactly one of createdBy/subscriberId is set. */
  subscriberId: uuid("member_id").references(() => subscriberAccounts.id, { onDelete: "set null" }),
  authorName: text("author_name").notNull(),
  authorAvatarUrl: text("author_avatar_url"),
  /**
   * Posted with the identity picker set to "Anonymous". The author FKs above are
   * still kept so the author can delete their own post, but every read path
   * must replace `authorName`/`authorAvatarUrl` with the Anonymous placeholder.
   */
  anonymous: boolean("anonymous").notNull().default(false),
  title: text("title").notNull(),
  body: text("body").notNull().default(""),
  tag: text("tag").notNull().default("Feedback"),
  attachments: jsonb("attachments").$type<CommunityAttachment[]>().notNull().default([]),
  pinned: boolean("pinned").notNull().default(false),
  /** Triage status shown on the owner's feedback board. */
  status: text("status").notNull().default("pending"),
  /** Denormalised count of rows in `community_post_likes`, kept for the owner's board. */
  votes: integer("votes").notNull().default(0),
  /** Hidden from every feed until this moment; NULL publishes immediately. */
  scheduledAt: timestamp("scheduled_at"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
}, (t) => [
  index("community_posts_community_idx").on(t.communityId, t.createdAt.desc()),
]);

export type CommunityPost = typeof communityPosts.$inferSelect;
export type NewCommunityPost = typeof communityPosts.$inferInsert;

/** Likes on a community feed post. One of userId/subscriberId is always set. */
export const communityPostLikes = pgTable("community_post_likes", {
  id: uuid("id").primaryKey().defaultRandom(),
  postId: uuid("post_id").notNull().references(() => communityPosts.id, { onDelete: "cascade" }),
  userId: uuid("user_id").references(() => users.id, { onDelete: "cascade" }),
  subscriberId: uuid("member_id").references(() => subscriberAccounts.id, { onDelete: "cascade" }),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (t) => [
  uniqueIndex("community_post_likes_post_user_idx").on(t.postId, t.userId),
  uniqueIndex("community_post_likes_post_member_idx").on(t.postId, t.subscriberId),
]);

export type CommunityPostLike = typeof communityPostLikes.$inferSelect;

/**
 * Comments on a community feed post, threaded via `parentId`. `parentId` points
 * at the comment being replied to (not always the root), so replies can nest.
 */
export const communityPostComments = pgTable("community_post_comments", {
  id: uuid("id").primaryKey().defaultRandom(),
  postId: uuid("post_id").notNull().references(() => communityPosts.id, { onDelete: "cascade" }),
  parentId: uuid("parent_id"),
  authorUserId: uuid("author_user_id").references(() => users.id, { onDelete: "set null" }),
  subscriberId: uuid("member_id").references(() => subscriberAccounts.id, { onDelete: "set null" }),
  authorName: text("author_name").notNull(),
  authorAvatarUrl: text("author_avatar_url"),
  anonymous: boolean("anonymous").notNull().default(false),
  body: text("body").notNull().default(""),
  attachments: jsonb("attachments").$type<CommunityAttachment[]>().notNull().default([]),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (t) => [
  index("community_post_comments_post_idx").on(t.postId, t.createdAt.asc()),
  index("community_post_comments_parent_idx").on(t.parentId),
  foreignKey({
    columns: [t.parentId],
    foreignColumns: [t.id],
    name: "community_post_comments_parent_id_community_post_comments_id",
  }).onDelete("cascade"),
]);

export type CommunityPostComment = typeof communityPostComments.$inferSelect;
export type NewCommunityPostComment = typeof communityPostComments.$inferInsert;

/** Likes on a community feed comment. One of userId/subscriberId is always set. */

// ── Feedback items (auto-classified + manual) ──────────────────────────────

/**
 * Feedback kinds. Every item is feedback internally; the kind is the chip the
 * owner sees. A post that is both a bug and a feature request becomes two
 * items, each linked back to the source post.
 */
export const COMMUNITY_FEEDBACK_KINDS = ["feedback", "bug", "feature_request"] as const;
export type CommunityFeedbackKind = (typeof COMMUNITY_FEEDBACK_KINDS)[number];

export const communityFeedbackItems = pgTable("community_feedback_items", {
  id: uuid("id").primaryKey().defaultRandom(),
  communityId: uuid("community_id").notNull().references(() => communities.id, { onDelete: "cascade" }),
  /** The feed post this item was derived from; null for owner-added items. */
  sourcePostId: uuid("source_post_id").references(() => communityPosts.id, { onDelete: "set null" }),
  kind: text("kind").notNull().default("feedback"),
  title: text("title").notNull().default(""),
  body: text("body").notNull().default(""),
  authorName: text("author_name").notNull().default(""),
  /** Triage status shown on the owner's feedback board. */
  status: text("status").notNull().default("pending"),
  votes: integer("votes").notNull().default(0),
  /** "auto" for classifier-derived items, "manual" for owner-added ones. */
  origin: text("origin").notNull().default("manual"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
}, (t) => [
  index("community_feedback_community_idx").on(t.communityId, t.createdAt.desc()),
  index("community_feedback_source_idx").on(t.sourcePostId),
]);

export type CommunityFeedbackRow = typeof communityFeedbackItems.$inferSelect;

/**
 * Daily Arc Triage classification counter per community. Each plan has a daily cap
 * (`autoTriageRequests`); past it, posts fall back to manual triage.
 */
export const communityAiUsage = pgTable("community_ai_usage", {
  communityId: uuid("community_id").notNull().references(() => communities.id, { onDelete: "cascade" }),
  day: date("day").notNull(),
  count: integer("count").notNull().default(0),
}, (t) => [
  primaryKey({ columns: [t.communityId, t.day] }),
]);

export type CommunityAiUsageRow = typeof communityAiUsage.$inferSelect;

// ── Custom domains ─────────────────────────────────────────────────────────

export const CUSTOM_DOMAIN_STATUSES = ["pending", "active", "error"] as const;
export type CustomDomainStatus = (typeof CUSTOM_DOMAIN_STATUSES)[number];

/**
 * A hostname a workspace connected to one of its waitlists or communities.
 * Provisioning/verification is handled by the hosting provider (Cloudflare
 * Pages); this row is the source of truth for routing and plan limits.
 */
export const customDomains = pgTable("custom_domains", {
  id: uuid("id").primaryKey().defaultRandom(),
  projectId: uuid("project_id").notNull().references(() => projects.id, { onDelete: "cascade" }),
  waitlistId: uuid("waitlist_id").references(() => waitlists.id, { onDelete: "cascade" }),
  communityId: uuid("community_id").references(() => communities.id, { onDelete: "cascade" }),
  hostname: text("hostname").notNull(),
  status: text("status").notNull().default("pending"),
  /** DNS record users must point at the app (CNAME). */
  cnameTarget: text("cname_target"),
  /** Optional TXT record the provider asks for (apex domains). */
  verificationName: text("verification_name"),
  verificationValue: text("verification_value"),
  errorMessage: text("error_message"),
  lastCheckedAt: timestamp("last_checked_at"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
}, (t) => [
  uniqueIndex("custom_domains_hostname_idx").on(t.hostname),
  index("custom_domains_project_idx").on(t.projectId),
  index("custom_domains_waitlist_idx").on(t.waitlistId),
  index("custom_domains_community_idx").on(t.communityId),
]);

export type CustomDomain = typeof customDomains.$inferSelect;
export type NewCustomDomain = typeof customDomains.$inferInsert;

// ── Widget ─────────────────────────────────────────────────────────────────

/**
 * A project's embeddable feedback widget. One per workspace, off until the
 * owner enables it. `embedKey` is the public identifier baked into the embed
 * snippet; `status` goes `disabled` → `pending` (enabled, snippet handed out)
 * → `connected` the first time the widget is opened on the customer's site
 * (the public open beacon stamps `firstOpenedAt`). The embed refuses to
 * render while `disabled`.
 */
export const WIDGET_STATUSES = ["disabled", "pending", "connected"] as const;
export type WidgetStatus = (typeof WIDGET_STATUSES)[number];

export const widgets = pgTable("widgets", {
  id: uuid("id").primaryKey().defaultRandom(),
  projectId: uuid("project_id").notNull().references(() => projects.id, { onDelete: "cascade" }),
  embedKey: text("embed_key").notNull(),
  status: text("status").$type<WidgetStatus>().notNull().default("disabled"),
  config: jsonb("config").$type<WidgetConfig>().notNull().default({} as WidgetConfig),
  openCount: integer("open_count").notNull().default(0),
  submissionCount: integer("submission_count").notNull().default(0),
  firstOpenedAt: timestamp("first_opened_at"),
  lastOpenedAt: timestamp("last_opened_at"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
}, (t) => [
  uniqueIndex("widgets_project_idx").on(t.projectId),
  uniqueIndex("widgets_embed_key_idx").on(t.embedKey),
]);

export type Widget = typeof widgets.$inferSelect;

/** Triage state of a widget note: fresh out of the composer, or reviewed. */
export const WIDGET_SUBMISSION_STATUSES = ["new", "triaged"] as const;
export type WidgetSubmissionStatus = (typeof WIDGET_SUBMISSION_STATUSES)[number];

/**
 * Feedback sent through the embed. Kept separate from the community feed so
 * widget traffic can be triaged on its own surface.
 */
export const widgetSubmissions = pgTable("widget_submissions", {
  id: uuid("id").primaryKey().defaultRandom(),
  widgetId: uuid("widget_id").notNull().references(() => widgets.id, { onDelete: "cascade" }),
  /** Composer stack chip: Feature / Bug / Improvement, or "" when skipped. */
  stack: text("stack").notNull().default(""),
  message: text("message").notNull(),
  status: text("status").$type<WidgetSubmissionStatus>().notNull().default("new"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (t) => [
  index("widget_submissions_widget_idx").on(t.widgetId, t.createdAt.desc()),
  index("widget_submissions_widget_status_idx").on(t.widgetId, t.status),
]);

export type WidgetSubmission = typeof widgetSubmissions.$inferSelect;

export const WIDGET_MAX_STACK = 40;
export const WIDGET_MAX_TITLE = 140;
export const WIDGET_MAX_MESSAGE = 4000;

export const updateWidgetSchema = z.object({
  projectId: z.string().trim().min(1).optional(),
  config: z.object({
    title: z.string().trim().min(1, "Title is required").max(WIDGET_TITLE_MAX, `Title is capped at ${WIDGET_TITLE_MAX} characters`),
    subtitle: z.string().trim().max(WIDGET_SUBTITLE_MAX, `Subtitle is capped at ${WIDGET_SUBTITLE_MAX} characters`),
    placeholder: z.string().trim().max(WIDGET_PLACEHOLDER_MAX, `Placeholder is capped at ${WIDGET_PLACEHOLDER_MAX} characters`),
    accentColor: z
      .string()
      .trim()
      .transform((value) => normalizeWidgetHex(value))
      .nullable()
      .optional()
      .default(null),
    position: z.enum(WIDGET_POSITIONS),
    launcherMode: z.enum(WIDGET_LAUNCHER_MODES).optional().default("icon"),
    launcherIcon: z.enum(WIDGET_LAUNCHER_ICON_KEYS).optional().default("chat"),
    hideBranding: z.boolean().optional(),
    joinEnabled: z.boolean().optional(),
    joinWaitlistIds: z.array(z.string().uuid()).max(WIDGET_JOIN_MAX_WAITLISTS).optional(),
  }),
});

export const widgetSubmissionSchema = z.object({
  stack: z.string().trim().max(WIDGET_MAX_STACK).optional().default(""),
  /** Optional post title; when blank the first line of the message is used. */
  title: z
    .string()
    .trim()
    .max(WIDGET_MAX_TITLE, `Titles are capped at ${WIDGET_MAX_TITLE} characters`)
    .optional()
    .default(""),
  message: z
    .string()
    .trim()
    .min(1, "Message is required")
    .max(WIDGET_MAX_MESSAGE, `Messages are capped at ${WIDGET_MAX_MESSAGE} characters`),
  /** Post as Anonymous instead of the signed-in member's name. */
  anonymous: z.boolean().optional().default(false),
  /** Optional bearer token when the embed is on a customer's own origin. */
  authToken: z.string().trim().max(2000).optional(),
});

export const updateWidgetSubmissionSchema = z.object({
  projectId: z.string().trim().min(1).optional(),
  status: z.enum(WIDGET_SUBMISSION_STATUSES, {
    errorMap: () => ({ message: "Status must be new or triaged" }),
  }),
});

// ── Audit Log ──────────────────────────────────────────────────────────────

export const auditLogs = pgTable("audit_logs", {
  id: uuid("id").primaryKey().defaultRandom(),
  userId: uuid("user_id").notNull(),
  action: text("action").notNull(),
  details: text("details"),
  ipAddress: text("ip_address"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

export type AuditLog = typeof auditLogs.$inferSelect;

// ── Session Tables ─────────────────────────────────────────────────────────

export const sessionTable = pgTable("session", {
  sid: text("sid").primaryKey(),
  sess: json("sess").notNull(),
  expire: timestamp("expire", { precision: 6 }).notNull(),
}, (t) => ({
  expireIndex: index("IDX_session_expire").on(t.expire),
}));

export const userSessions = pgTable("user_sessions", {
  id: uuid("id").primaryKey().defaultRandom(),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  sessionId: text("session_id").notNull().unique(),
  userAgent: text("user_agent"),
  browser: text("browser"),
  os: text("os"),
  device: text("device"),
  ipAddress: text("ip_address"),
  location: text("location"),
  isCurrent: boolean("is_current").notNull().default(false),
  lastActiveAt: timestamp("last_active_at").defaultNow().notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (t) => ({
  userSessionsUserIdIdx: index("user_sessions_user_id_idx").on(t.userId),
  userSessionsSessionIdIdx: uniqueIndex("user_sessions_session_id_idx").on(t.sessionId),
}));

export type UserSession = typeof userSessions.$inferSelect;
export type NewUserSession = typeof userSessions.$inferInsert;

// ── Recent pages ───────────────────────────────────────────────────────────
// Per-user in-app visit history powering the home dashboard's Recent column.
// One row per (user, path): revisiting refreshes label + visited_at.

export const userRecentPages = pgTable("user_recent_pages", {
  id: uuid("id").primaryKey().defaultRandom(),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  path: text("path").notNull(),
  label: text("label").notNull(),
  visitedAt: timestamp("visited_at").defaultNow().notNull(),
}, (t) => ({
  userRecentPagesUserPathIdx: uniqueIndex("user_recent_pages_user_path_idx").on(t.userId, t.path),
  userRecentPagesVisitedIdx: index("user_recent_pages_visited_idx").on(t.userId, t.visitedAt),
}));

export type UserRecentPage = typeof userRecentPages.$inferSelect;
export type NewUserRecentPage = typeof userRecentPages.$inferInsert;

// ── Internal Ops ───────────────────────────────────────────────────────────
// The operator credential is a singleton row. The CHECK constraint makes a
// second row impossible, so admin access can't be granted by inserting rows.
// The credential never lives on `users`; the linked user row is only a session
// handle with an unusable password.

export const platformAdmin = pgTable("platform_admin", {
  id: integer("id").primaryKey().default(1),
  email: text("email"),
  passwordHash: text("password_hash").notNull(),
  passwordEnc: text("password_enc"),
  userId: uuid("user_id").references(() => users.id, { onDelete: "set null" }),
  label: text("label"),
  lastLoginAt: timestamp("last_login_at"),
  lastVerifiedAt: timestamp("last_verified_at"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
}, (t) => ({
  singleton: check("platform_admin_singleton", sql`${t.id} = 1`),
}));

export type PlatformAdmin = typeof platformAdmin.$inferSelect;

/**
 * Code-first access. A person receives a one-time code; redeeming it mints a
 * normal user session and unlocks the browser. The welcome screen greets them
 * by `name`. Codes are created by `npm run access:code` (the admin UI is gone).
 */
export const accessCodes = pgTable("access_codes", {
  id: uuid("id").primaryKey().defaultRandom(),
  code: text("code").notNull().unique(),
  name: text("name").notNull(),
  email: text("email"),
  userId: uuid("user_id").references(() => users.id, { onDelete: "set null" }),
  note: text("note"),
  redeemedAt: timestamp("redeemed_at"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (t) => ({
  accessCodesRedeemedIdx: index("access_codes_redeemed_idx").on(t.redeemedAt),
}));

export type AccessCode = typeof accessCodes.$inferSelect;
export type NewAccessCode = typeof accessCodes.$inferInsert;

export const adminLoginChallenges = pgTable("admin_login_challenges", {
  id: uuid("id").primaryKey().defaultRandom(),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  codeHash: text("code_hash").notNull(),
  expiresAt: timestamp("expires_at").notNull(),
  attempts: integer("attempts").notNull().default(0),
  maxAttempts: integer("max_attempts").notNull().default(5),
  consumedAt: timestamp("consumed_at"),
  ipAddress: text("ip_address"),
  userAgent: text("user_agent"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (t) => ({
  adminChallengesUserIdx: index("admin_login_challenges_user_idx").on(t.userId),
  adminChallengesExpiryIdx: index("admin_login_challenges_expiry_idx").on(t.expiresAt),
}));

export type AdminLoginChallenge = typeof adminLoginChallenges.$inferSelect;

export const adminLoginEvents = pgTable("admin_login_events", {
  id: uuid("id").primaryKey().defaultRandom(),
  userId: uuid("user_id").references(() => users.id, { onDelete: "set null" }),
  success: boolean("success").notNull().default(true),
  failureReason: text("failure_reason"),
  browser: text("browser"),
  os: text("os"),
  device: text("device"),
  ipAddress: text("ip_address"),
  location: text("location"),
  userAgent: text("user_agent"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (t) => ({
  adminLoginEventsCreatedIdx: index("admin_login_events_created_idx").on(t.createdAt),
}));

export type AdminLoginEvent = typeof adminLoginEvents.$inferSelect;

// ── Rocko Browser access ───────────────────────────────────────────────────
// An operator issues a join code for a named person with a usage budget and an
// active window. A signed-in user redeems it once; the grant is what lets them
// start a browser. Revoking a code (lock/expiry/usage) cuts access on the next
// request because grants are validated against the code row every time.

export const browserAccessCodes = pgTable("browser_access_codes", {
  id: uuid("id").primaryKey().defaultRandom(),
  code: text("code").notNull(),
  holderName: text("holder_name").notNull(),
  maxUses: integer("max_uses").notNull().default(1),
  uses: integer("uses").notNull().default(0),
  validFrom: timestamp("valid_from", { withTimezone: true }).defaultNow().notNull(),
  validUntil: timestamp("valid_until", { withTimezone: true }),
  locked: boolean("locked").notNull().default(false),
  createdBy: text("created_by"),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
}, (t) => ({
  browserAccessCodesCodeIdx: uniqueIndex("browser_access_codes_code_idx").on(t.code),
  browserAccessCodesCreatedIdx: index("browser_access_codes_created_idx").on(t.createdAt),
}));

export type BrowserAccessCode = typeof browserAccessCodes.$inferSelect;
export type NewBrowserAccessCode = typeof browserAccessCodes.$inferInsert;

export const browserAccessGrants = pgTable("browser_access_grants", {
  id: uuid("id").primaryKey().defaultRandom(),
  codeId: uuid("code_id").notNull().references(() => browserAccessCodes.id, { onDelete: "cascade" }),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  holderName: text("holder_name").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  lastSeenAt: timestamp("last_seen_at", { withTimezone: true }).defaultNow().notNull(),
}, (t) => ({
  browserAccessGrantsUserIdx: uniqueIndex("browser_access_grants_user_idx").on(t.userId),
  browserAccessGrantsCodeIdx: index("browser_access_grants_code_idx").on(t.codeId),
}));

export type BrowserAccessGrant = typeof browserAccessGrants.$inferSelect;
