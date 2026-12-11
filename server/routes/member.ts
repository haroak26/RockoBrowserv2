import type { Express, Request, Response } from "express";
import { and, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { db } from "../db";
import { storage } from "../storage";
import {
  communities,
  projects,
  subscriberAccounts,
  waitlists,
  waitlistSubscribers,
  type Community,
  type SubscriberAccount,
  type User,
} from "@shared/schema";
import {
  type CommunityMemberSession,
  type MemberCommunity,
} from "@shared/member";
import {
  publicCommunityAuthPath,
  publicCommunityPath,
} from "@shared/public-urls";
import {
  communityAllowsDirectSignup,
  effectiveCommunityConfig,
  normalizeCommunityConfig,
} from "@shared/community";
import { comparePasswords, hashPassword, isUsablePasswordHash, verifyPasswordForUser } from "../password";
import { establishSubscriberSession } from "../auth";
import { apiRateLimiter, authRateLimiter, getPublicUrl, requireSubscriber, upload } from "./helpers";
import { deleteOwnedBlob, isObjectStorageConfigured, uploadBlob } from "../blob-storage";
import { validateImageUpload } from "../lib/uploads";
import {
  MAGIC_LINK_TTL_MINUTES,
  PASSWORD_RESET_TTL_MINUTES,
  consumeMagicToken,
  consumeOauthHandoffToken,
  ensureMemberCredentials,
  ensurePasswordlessMemberAccount,
  ensureDirectMemberAccount,
  clearDirectMember,
  findAccountByMagicToken,
  findAccountByOauthHandoffToken,
  findAccountByPasswordResetToken,
  findMemberAccount,
  getMemberMembership,
  hasApprovedCommunityMembership,
  hasConfirmedMembershipInCommunity,
  hasWaitlistMembershipInCommunity,
  issueMagicToken,
  issuePasswordResetToken,
  loadMemberCommunity,
  markCredentialsSent,
  memberAccountDto,
  memberCanViewCommunity,
  normalizeMemberEmail,
  setMemberPassword,
  toMemberCommunity,
  touchMemberLogin,
  updateMemberAvatar,
  updateMemberName,
} from "../lib/member/accounts";
import {
  buildMemberCredentialsEmail,
  buildMemberMagicLinkEmail,
  buildMemberPasswordResetEmail,
} from "../lib/member/emails";
import { sendSystemEmail } from "../email";
import { ensureMemberSchema } from "../lib/member/schema";
import { ensureCommunitySchema } from "../lib/community/schema";
import { communityBaseUrl } from "../lib/member/urls";

const credentialsSchema = z.object({
  email: z.string().trim().email().max(320),
  password: z.string().min(1).max(200),
});

const emailSchema = z.object({
  email: z.string().trim().email().max(320),
});

const passwordChangeSchema = z.object({
  currentPassword: z.string().min(1).max(200),
  newPassword: z.string().min(8).max(200),
});

const firstPasswordSchema = z.object({
  newPassword: z.string().min(8).max(200),
});

const resetPasswordSchema = z.object({
  token: z.string().trim().min(10).max(200),
  newPassword: z.string().min(8).max(200),
});

const deleteMemberAccountSchema = z.object({
  confirm: z.string().trim().min(1, "Type your email address to confirm deletion"),
});

type CommunityRow = {
  id: string;
  projectId: string;
  name: string;
  slug: string;
  workspaceSlug: string;
  config: unknown;
  logoUrl: string | null;
  hideBranding: boolean;
  launchedAt: Date | null;
  stage: string;
};

/** Presentational brand of a community, resolved from its slug. */
async function loadCommunityBySlug(slug: string): Promise<CommunityRow | null> {
  await ensureCommunitySchema();
  const [row] = await db
    .select({
      id: communities.id,
      projectId: communities.projectId,
      name: communities.name,
      slug: communities.slug,
      config: communities.config,
      workspaceSlug: projects.slug,
      logoUrl: projects.logoUrl,
      hideBranding: projects.hideBranding,
      launchedAt: communities.launchedAt,
      stage: projects.stage,
    })
    .from(communities)
    .innerJoin(projects, eq(projects.id, communities.projectId))
    .where(eq(communities.slug, slug.toLowerCase()))
    .limit(1);
  return row ?? null;
}

function memberCommunity(row: CommunityRow): MemberCommunity {
  return toMemberCommunity(
    {
      id: row.id,
      slug: row.slug,
      name: row.name,
      config: row.config,
      workspaceSlug: row.workspaceSlug,
    },
    row.logoUrl,
  );
}

/**
 * Workspace owners and team members are members of their own community by
 * default. This bridges the product account into the member auth surface
 * without asking them to join their own waitlist.
 */
async function communityTeamUser(row: CommunityRow, email: string): Promise<User | null> {
  const user = await storage.getUserByEmail(email);
  if (!user || user.accountStatus !== "active") return null;
  const access = await storage.canAccessProject(user.id, row.projectId);
  return access.allowed ? user : null;
}

/** Only same-origin paths may be used as redirect targets. */
function safeNext(value: unknown): string | null {
  const next = String(value ?? "").trim();
  if (!next.startsWith("/") || next.startsWith("//") || next.includes("\\")) return null;
  return next;
}

function communitySignInUrl(base: string, slug: string): string {
  return `${base}${publicCommunityAuthPath(slug)}`;
}

let dummyHash: string | undefined;
async function getDummyHash(): Promise<string> {
  dummyHash ??= await hashPassword("not-a-real-password");
  return dummyHash;
}

async function memberSessionFor(
  account: SubscriberAccount,
  community: MemberCommunity,
): Promise<CommunityMemberSession> {
  const membership = await getMemberMembership(account);
  return {
    kind: "member",
    signedIn: true,
    account: memberAccountDto(account),
    community,
    member: await memberCanViewCommunity(account, community.id),
    membership,
  };
}

function userSessionFor(
  req: Request,
  community: MemberCommunity,
  hasProjectAccess: boolean,
): CommunityMemberSession {
  const user = req.user as User;
  return {
    kind: "user",
    signedIn: true,
    account: {
      id: user.id,
      email: user.email,
      name:
        user.displayName?.trim() ||
        user.username?.trim() ||
        user.email.split("@")[0],
      avatarUrl: user.avatarUrl ?? null,
      createdAt: user.createdAt ? user.createdAt.toISOString() : null,
      mustChangePassword: false,
    },
    community,
    member: hasProjectAccess,
  };
}

/**
 * A Rocko user only has a usable identity here when the board is public or
 * they have project access. Otherwise a private board would redirect them from
 * sign-in to the board and straight back again.
 */
async function sessionForRequest(
  req: Request,
  row: CommunityRow,
  community: MemberCommunity,
): Promise<CommunityMemberSession | null> {
  if (req.subscriber && req.subscriber.communityId === row.id) {
    const memberSession = await memberSessionFor(req.subscriber, community);
    // A pending member account in the same browser must not shadow the
    // workspace team. Approved members keep their member identity.
    if (!memberSession.member && req.user) {
      const access = await storage.canAccessProject(req.user.id, row.projectId);
      if (access.allowed) return userSessionFor(req, community, true);
    }
    return memberSession;
  }
  if (req.user) {
    const access = await storage.canAccessProject(req.user.id, row.projectId);
    // A Rocko/Google sign-in can also belong to an approved waitlist member.
    const approvedMember = await hasApprovedCommunityMembership(
      row.id,
      String(req.user.email ?? ""),
    );
    const visibility = normalizeCommunityConfig(row.config, row.name).visibility;
    if (access.allowed || approvedMember || visibility !== "private") {
      return userSessionFor(req, community, access.allowed || approvedMember);
    }
  }
  return null;
}

/**
 * Sends the community's sign-in details + magic link for a member account.
 * Creates the account when missing and rotates a fresh temporary password
 * whenever the previous details were never delivered.
 */
export async function sendMemberCredentialsEmail(
  req: Request,
  community: Pick<Community, "id"> | null,
  email: string,
  options?: { name?: string | null },
): Promise<boolean> {
  if (!community) return false;
  const brand = await loadMemberCommunity(community.id);
  if (!brand) return false;

  const { account, password, pendingPasswordHash } = await ensureMemberCredentials(
    community.id,
    email,
    options?.name,
  );
  if (!password) return false;

  const base = await communityBaseUrl(community.id, brand.workspaceSlug);
  const token = await issueMagicToken(account);
  const magicUrl = `${base}/api/communities/${encodeURIComponent(brand.slug)}/member/magic?${new URLSearchParams(
    { token },
  ).toString()}`;
  const mail = buildMemberCredentialsEmail({
    communityName: brand.name,
    signInUrl: communitySignInUrl(base, brand.slug),
    email: account.email,
    password,
    magicUrl,
    expiresMinutes: MAGIC_LINK_TTL_MINUTES,
    accent: brand.accent,
    hideBranding: brand.hideBranding,
  });
  const sent = await sendSystemEmail(account.email, mail.subject, mail.text, mail.html);
  if (sent) await markCredentialsSent(account.id, pendingPasswordHash);
  return sent;
}

export function registerMemberRoutes(app: Express): void {
  /** Email + password sign-in for one community's members. */
  app.post("/api/communities/:slug/member/login", authRateLimiter, async (req, res) => {
    try {
      await ensureMemberSchema();
      const row = await loadCommunityBySlug(String(req.params.slug ?? ""));
      if (!row) return res.status(404).json({ message: "Community not found" });

      const parsed = credentialsSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ message: "Enter your email and password" });
      }
      const email = normalizeMemberEmail(parsed.data.email);
      let account = await findMemberAccount(row.id, email);
      const storedHash = account?.password ?? (await getDummyHash());
      let ok = await comparePasswords(parsed.data.password, storedHash);

      // Owners and workspace team members can use their Rocko password on
      // their own community's member sign-in. They become direct members the
      // first time they do, so the board treats them as one of the community.
      if (!account || !ok || account.status !== "active") {
        const teamUser = await communityTeamUser(row, email);
        if (teamUser && (await verifyPasswordForUser(teamUser, parsed.data.password))) {
          const memberAccount = await ensureDirectMemberAccount(
            row.id,
            email,
            teamUser.displayName?.trim() || teamUser.username || null,
          );
          if (memberAccount.status === "active") {
            account = memberAccount;
            ok = true;
            if (!isUsablePasswordHash(account.password)) {
              const updated = await setMemberPassword(account.id, parsed.data.password);
              if (updated) account = updated;
            }
          }
        }
      }

      if (!account || !ok || account.status !== "active") {
        return res
          .status(401)
          .json({ message: "Invalid email or password for this community" });
      }

      await establishSubscriberSession(req, account.id, account.sessionVersion ?? 0);
      await touchMemberLogin(account.id);
      return res.json(await memberSessionFor(account, memberCommunity(row)));
    } catch (err) {
      console.error("[member] login failed:", err);
      return res.status(500).json({ message: "Failed to sign in" });
    }
  });

  app.post("/api/communities/:slug/member/logout", async (req, res) => {
    try {
      await new Promise<void>((resolve, reject) => {
        delete req.session.subscriberId;
        delete req.session.subscriberSessionVersion;
        req.session.save((err) => (err ? reject(err) : resolve()));
      });
      return res.json({ ok: true });
    } catch (err) {
      console.error("[member] logout failed:", err);
      return res.status(500).json({ message: "Failed to sign out" });
    }
  });

  /** Leaves the community without deleting the waitlist signup or account. */
  app.post(
    "/api/communities/:slug/member/leave",
    apiRateLimiter,
    requireSubscriber,
    async (req, res) => {
      try {
        const row = await loadCommunityBySlug(String(req.params.slug ?? ""));
        if (!row) return res.status(404).json({ message: "Community not found" });
        const account = req.subscriber;
        if (!account || account.communityId !== row.id) {
          return res
            .status(401)
            .json({ code: "community-auth", message: "Sign in to this community first" });
        }

        await db
          .update(waitlistSubscribers)
          .set({ communityStatus: "left", communityReviewedAt: new Date() })
          .where(
            and(
              sql`${waitlistSubscribers.waitlistId} in (
                select ${waitlists.id} from ${waitlists} where ${waitlists.communityId} = ${row.id}
              )`,
              sql`lower(${waitlistSubscribers.email}) = ${account.email}`,
            ),
          );
        // Self-signed-up members have no waitlist row to mark as left.
        if (account.directMember) await clearDirectMember(account.id);

        await new Promise<void>((resolve, reject) => {
          delete req.session.subscriberId;
          delete req.session.subscriberSessionVersion;
          req.session.save((err) => (err ? reject(err) : resolve()));
        });
        return res.json({ ok: true });
      } catch (err) {
        console.error("[member] leave community failed:", err);
        return res.status(500).json({ message: "Failed to leave the community" });
      }
    },
  );

  /**
   * Deletes this community member's account and membership, including the
   * waitlist signups that share the same address. Other
   * communities are untouched.
   */
  app.delete(
    "/api/communities/:slug/member/account",
    authRateLimiter,
    requireSubscriber,
    async (req, res) => {
      try {
        const row = await loadCommunityBySlug(String(req.params.slug ?? ""));
        if (!row) return res.status(404).json({ message: "Community not found" });
        const account = req.subscriber;
        if (!account || account.communityId !== row.id) {
          return res
            .status(401)
            .json({ code: "community-auth", message: "Sign in to this community first" });
        }
        const parsed = deleteMemberAccountSchema.safeParse(req.body);
        if (!parsed.success) {
          return res.status(400).json({ message: parsed.error.errors[0].message });
        }
        if (normalizeMemberEmail(parsed.data.confirm) !== account.email) {
          return res
            .status(400)
            .json({ message: "Type your email address to confirm deletion" });
        }

        // The account is linked to waitlist signups by email, so remove those
        // rows too; otherwise the same address would recover membership on the
        // next sign-in.
        await db.delete(waitlistSubscribers).where(
          and(
            sql`${waitlistSubscribers.waitlistId} in (
              select ${waitlists.id} from ${waitlists} where ${waitlists.communityId} = ${row.id}
            )`,
            sql`lower(${waitlistSubscribers.email}) = ${account.email}`,
          ),
        );
        await db.delete(subscriberAccounts).where(eq(subscriberAccounts.id, account.id));
        if (account.avatarUrl) {
          const safeId = account.id.replace(/[^a-f0-9-]/gi, "");
          await deleteOwnedBlob(account.avatarUrl, `avatars/members/${safeId}-`).catch(() => {});
        }

        await new Promise<void>((resolve, reject) => {
          delete req.session.subscriberId;
          delete req.session.subscriberSessionVersion;
          req.session.save((err) => (err ? reject(err) : resolve()));
        });
        return res.json({ ok: true });
      } catch (err) {
        console.error("[member] account deletion failed:", err);
        return res.status(500).json({ message: "Failed to delete your account" });
      }
    },
  );

  /**
   * Requests a magic sign-in link for this community. Always reports success
   * for a well-formed address so the endpoint cannot be used to probe accounts.
   */
  app.post("/api/communities/:slug/member/magic", authRateLimiter, async (req, res) => {
    try {
      await ensureMemberSchema();
      const row = await loadCommunityBySlug(String(req.params.slug ?? ""));
      if (!row) return res.status(404).json({ message: "Community not found" });
      const parsed = emailSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ message: "Enter a valid email address" });
      }
      const email = normalizeMemberEmail(parsed.data.email);
      const brand = memberCommunity(row);
      const config = effectiveCommunityConfig(
        normalizeCommunityConfig(row.config, row.name),
        row.launchedAt,
      );
      const directSignupsOpen =
        Boolean(row.launchedAt) &&
        communityAllowsDirectSignup(config, { launchedAt: row.launchedAt, stage: row.stage });

      let account = await findMemberAccount(row.id, email);
      let provisionedPassword: string | undefined;
      let pendingPasswordHash: string | undefined;

      if (!account) {
        if (await communityTeamUser(row, email)) {
          // The workspace team already has an account; give them a member
          // identity directly instead of a waitlist application.
          account = await ensureDirectMemberAccount(row.id, email);
        } else if (await hasConfirmedMembershipInCommunity(row.id, email)) {
          const provisioned = await ensureMemberCredentials(row.id, email);
          account = provisioned.account;
          provisionedPassword = provisioned.password;
          pendingPasswordHash = provisioned.pendingPasswordHash;
        } else if (directSignupsOpen) {
          // Public communities take signups straight from the member auth
          // page; proving the email with the magic link is the whole signup.
          account = await ensureDirectMemberAccount(row.id, email);
        }
      } else if (
        account.status === "active" &&
        !account.directMember &&
        !(await memberCanViewCommunity(account, row.id)) &&
        (await communityTeamUser(row, email))
      ) {
        // A workspace team account predates its member identity; promote it
        // directly rather than sending the owner through a waitlist.
        account = await ensureDirectMemberAccount(row.id, email);
      } else if (
        directSignupsOpen &&
        account.status === "active" &&
        !account.directMember &&
        !(await hasWaitlistMembershipInCommunity(row.id, email))
      ) {
        // A direct member who left can rejoin the same way.
        account = await ensureDirectMemberAccount(row.id, email);
      }

      if (account && account.status === "active" && !account.directMember && !account.credentialsSentAt) {
        const provisioned = await ensureMemberCredentials(row.id, email);
        account = provisioned.account;
        provisionedPassword = provisioned.password;
        pendingPasswordHash = provisioned.pendingPasswordHash;
      }

      if (account && account.status === "active") {
        const base = await communityBaseUrl(row.id, row.workspaceSlug);
        if (provisionedPassword) {
          // First contact: send the credentials mail, which carries its own
          // magic link, so the two emails can't invalidate each other's token.
          const token = await issueMagicToken(account);
          const magicUrl = `${base}/api/communities/${encodeURIComponent(brand.slug)}/member/magic?${new URLSearchParams(
            { token },
          ).toString()}`;
          const mail = buildMemberCredentialsEmail({
            communityName: brand.name,
            signInUrl: communitySignInUrl(base, brand.slug),
            email: account.email,
            password: provisionedPassword,
            magicUrl,
            expiresMinutes: MAGIC_LINK_TTL_MINUTES,
            accent: brand.accent,
            hideBranding: brand.hideBranding,
          });
          const sent = await sendSystemEmail(account.email, mail.subject, mail.text, mail.html);
          if (sent) await markCredentialsSent(account.id, pendingPasswordHash);
        } else {
          const token = await issueMagicToken(account);
          const magicUrl = `${base}/api/communities/${encodeURIComponent(brand.slug)}/member/magic?${new URLSearchParams(
            { token },
          ).toString()}`;
          const mail = buildMemberMagicLinkEmail({
            communityName: brand.name,
            email,
            magicUrl,
            expiresMinutes: MAGIC_LINK_TTL_MINUTES,
            accent: brand.accent,
            hideBranding: brand.hideBranding,
          });
          await sendSystemEmail(email, mail.subject, mail.text, mail.html);
        }
      }

      return res.json({ ok: true });
    } catch (err) {
      console.error("[member] magic link request failed:", err);
      return res.status(500).json({ message: "Failed to send the link" });
    }
  });

  /** Consumes a magic link and drops the member onto their community. */
  app.get("/api/communities/:slug/member/magic", async (req, res) => {
    const slug = String(req.params.slug ?? "").toLowerCase();
    let base = getPublicUrl(req);
    const next = safeNext(req.query.next);
    let workspaceSlug = "";
    const authError = (code: string) =>
      workspaceSlug
        ? `${communitySignInUrl(base, slug)}?error=${encodeURIComponent(code)}`
        : `${base}/`;
    try {
      const row = await loadCommunityBySlug(slug);
      if (!row) return res.redirect(302, `${base}/`);
      base = await communityBaseUrl(row.id, row.workspaceSlug);
      workspaceSlug = row.workspaceSlug;
      const token = String(req.query.token ?? "").trim();
      if (!token) return res.redirect(302, authError("invalid"));
      const account = await findAccountByMagicToken(token);
      if (!account || account.status !== "active" || account.communityId !== row.id) {
        return res.redirect(302, authError("expired"));
      }
      await consumeMagicToken(account);
      await establishSubscriberSession(req, account.id, account.sessionVersion ?? 0);
      await touchMemberLogin(account.id);
      // Magic links are the primary sign-in. Members are never forced through
      // a temporary-password screen; a password can be set later via reset.
      return res.redirect(
        302,
        `${base}${next ?? publicCommunityPath(row.slug)}`,
      );
    } catch (err) {
      console.error("[member] magic link sign-in failed:", err);
      return res.redirect(302, authError("failed"));
    }
  });

  /**
   * Completes a Google sign-in that started on the app domain so the member
   * session cookie is minted on the origin that serves this community.
   */
  app.get("/api/communities/:slug/member/google", async (req, res) => {
    const slug = String(req.params.slug ?? "").toLowerCase();
    const next = safeNext(req.query.next);
    const authError = (code: string) =>
      `${publicCommunityAuthPath(slug)}?error=${encodeURIComponent(code)}`;
    try {
      const row = await loadCommunityBySlug(slug);
      if (!row) return res.redirect(302, "/");
      const token = String(req.query.token ?? "").trim();
      if (!token) return res.redirect(302, authError("google_failed"));
      const account = await findAccountByOauthHandoffToken(token);
      if (!account || account.status !== "active" || account.communityId !== row.id) {
        return res.redirect(302, authError("google_failed"));
      }
      await establishSubscriberSession(req, account.id, account.sessionVersion ?? 0);
      await consumeOauthHandoffToken(account);
      await touchMemberLogin(account.id);
      return res.redirect(302, next ?? publicCommunityPath(row.slug));
    } catch (err) {
      console.error("[member] google handoff failed:", err);
      return res.redirect(302, authError("google_failed"));
    }
  });

  /**
   * The signed-in identity for this board: a member account for this
   * community, or the Rocko user session when the owner/team is signed in.
   */
  app.get("/api/communities/:slug/member", async (req, res) => {
    try {
      const row = await loadCommunityBySlug(String(req.params.slug ?? ""));
      if (!row) return res.status(404).json({ message: "Community not found" });
      const session = await sessionForRequest(req, row, memberCommunity(row));
      if (!session) {
        return res.status(401).json({ code: "community-auth", message: "Sign in to continue" });
      }
      return res.json(session);
    } catch (err) {
      console.error("[member] failed to load session:", err);
      return res.status(500).json({ message: "Failed to load your account" });
    }
  });

  /** Updates the member's community display name. */
  app.put(
    "/api/communities/:slug/member",
    apiRateLimiter,
    requireSubscriber,
    async (req, res) => {
      try {
        const row = await loadCommunityBySlug(String(req.params.slug ?? ""));
        if (!row) return res.status(404).json({ message: "Community not found" });
        const account = req.subscriber;
        if (!account || account.communityId !== row.id) {
          return res
            .status(401)
            .json({ code: "community-auth", message: "Sign in to this community first" });
        }
        const name = typeof req.body?.name === "string" ? req.body.name.trim().slice(0, 80) : "";
        const updated = await updateMemberName(account.id, name || null);
        if (!updated) return res.status(404).json({ message: "Account not found" });
        return res.json(await memberSessionFor(updated, memberCommunity(row)));
      } catch (err) {
        console.error("[member] failed to update account:", err);
        return res.status(500).json({ message: "Failed to update your account" });
      }
    },
  );

  const MAX_AVATAR_BYTES = 8 * 1024 * 1024;

  /** Uploads the member's profile picture, used on this community's board. */
  app.post(
    "/api/communities/:slug/member/avatar",
    apiRateLimiter,
    requireSubscriber,
    upload.single("avatar"),
    async (req, res) => {
      try {
        const row = await loadCommunityBySlug(String(req.params.slug ?? ""));
        if (!row) return res.status(404).json({ message: "Community not found" });
        const account = req.subscriber;
        if (!account || account.communityId !== row.id) {
          return res
            .status(401)
            .json({ code: "community-auth", message: "Sign in to this community first" });
        }
        if (!req.file) return res.status(400).json({ message: "Choose an image to upload" });
        const image = validateImageUpload(req.file);
        if (!image) return res.status(400).json({ message: "Use a PNG, JPG, WEBP, GIF or AVIF image" });
        if (req.file.size > MAX_AVATAR_BYTES) {
          return res.status(400).json({ message: "Keep profile pictures under 8 MB" });
        }
        if (!isObjectStorageConfigured()) {
          return res
            .status(503)
            .json({ message: "Profile picture uploads are unavailable right now" });
        }
        const safeId = account.id.replace(/[^a-f0-9-]/gi, "");
        const { url } = await uploadBlob({
          pathname: `avatars/members/${safeId}-${Date.now()}${image.ext}`,
          body: req.file.buffer,
          contentType: image.contentType,
        });
        const updated = await updateMemberAvatar(account.id, url);
        if (account.avatarUrl) await deleteOwnedBlob(account.avatarUrl, `avatars/members/${safeId}-`).catch(() => {});
        return res.json(await memberSessionFor(updated ?? account, memberCommunity(row)));
      } catch (err) {
        console.error("[member] avatar upload failed:", err);
        return res.status(500).json({ message: "Failed to upload your profile picture" });
      }
    },
  );

  /** Removes the member's profile picture. */
  app.delete(
    "/api/communities/:slug/member/avatar",
    apiRateLimiter,
    requireSubscriber,
    async (req, res) => {
      try {
        const row = await loadCommunityBySlug(String(req.params.slug ?? ""));
        if (!row) return res.status(404).json({ message: "Community not found" });
        const account = req.subscriber;
        if (!account || account.communityId !== row.id) {
          return res
            .status(401)
            .json({ code: "community-auth", message: "Sign in to this community first" });
        }
        const updated = await updateMemberAvatar(account.id, null);
        if (account.avatarUrl) {
          const safeId = account.id.replace(/[^a-f0-9-]/gi, "");
          await deleteOwnedBlob(account.avatarUrl, `avatars/members/${safeId}-`).catch(() => {});
        }
        return res.json(await memberSessionFor(updated ?? account, memberCommunity(row)));
      } catch (err) {
        console.error("[member] avatar removal failed:", err);
        return res.status(500).json({ message: "Failed to remove your profile picture" });
      }
    },
  );

  app.post(
    "/api/communities/:slug/member/password",
    authRateLimiter,
    requireSubscriber,
    async (req, res) => {
      try {
        const row = await loadCommunityBySlug(String(req.params.slug ?? ""));
        if (!row) return res.status(404).json({ message: "Community not found" });
        const parsed = passwordChangeSchema.safeParse(req.body);
        if (!parsed.success) {
          return res.status(400).json({ message: "New passwords need at least 8 characters" });
        }
        const account = req.subscriber;
        if (!account || account.communityId !== row.id) {
          return res
            .status(401)
            .json({ code: "community-auth", message: "Sign in to this community first" });
        }
        const ok = await comparePasswords(parsed.data.currentPassword, account.password);
        if (!ok) return res.status(401).json({ message: "Current password is incorrect" });
        const updated = await setMemberPassword(account.id, parsed.data.newPassword);
        if (!updated) return res.status(404).json({ message: "Account not found" });
        // This device stays signed in; every other session is now invalid.
        req.session.subscriberSessionVersion = updated.sessionVersion ?? 0;
        return res.json({ ok: true });
      } catch (err) {
        console.error("[member] password change failed:", err);
        return res.status(500).json({ message: "Failed to update your password" });
      }
    },
  );

  /**
   * First sign-in password set. The member authenticated moments ago (password
   * or magic link), so the temporary password is not asked for again — the
   * account flag is the gate.
   */
  app.post(
    "/api/communities/:slug/member/password/first",
    authRateLimiter,
    requireSubscriber,
    async (req, res) => {
      try {
        const row = await loadCommunityBySlug(String(req.params.slug ?? ""));
        if (!row) return res.status(404).json({ message: "Community not found" });
        const parsed = firstPasswordSchema.safeParse(req.body);
        if (!parsed.success) {
          return res.status(400).json({ message: "New passwords need at least 8 characters" });
        }
        const account = req.subscriber;
        if (!account || account.communityId !== row.id) {
          return res
            .status(401)
            .json({ code: "community-auth", message: "Sign in to this community first" });
        }
        if (!account.mustChangePassword) {
          return res.status(400).json({ message: "Your password has already been set" });
        }
        const updated = await setMemberPassword(account.id, parsed.data.newPassword);
        if (!updated) return res.status(404).json({ message: "Account not found" });
        req.session.subscriberSessionVersion = updated.sessionVersion ?? 0;
        return res.json(await memberSessionFor(updated, memberCommunity(row)));
      } catch (err) {
        console.error("[member] first password set failed:", err);
        return res.status(500).json({ message: "Failed to update your password" });
      }
    },
  );

  /**
   * Emails a single-use reset link for this community's account. Always
   * reports success for a well-formed address so the endpoint cannot be used
   * to probe accounts.
   */
  app.post(
    "/api/communities/:slug/member/forgot-password",
    authRateLimiter,
    async (req, res) => {
      try {
        await ensureMemberSchema();
        const row = await loadCommunityBySlug(String(req.params.slug ?? ""));
        if (!row) return res.status(404).json({ message: "Community not found" });
        const parsed = emailSchema.safeParse(req.body);
        if (!parsed.success) {
          return res.status(400).json({ message: "Enter a valid email address" });
        }
        const email = normalizeMemberEmail(parsed.data.email);
        const account = await findMemberAccount(row.id, email);
        const brand = memberCommunity(row);

        if (account && account.status === "active") {
          const base = await communityBaseUrl(row.id, row.workspaceSlug);
          const token = await issuePasswordResetToken(account);
          const resetUrl = `${communitySignInUrl(base, row.slug)}?${new URLSearchParams({
            reset: token,
          }).toString()}`;
          const mail = buildMemberPasswordResetEmail({
            communityName: brand.name,
            email,
            resetUrl,
            expiresMinutes: PASSWORD_RESET_TTL_MINUTES,
            accent: brand.accent,
            hideBranding: brand.hideBranding,
          });
          await sendSystemEmail(email, mail.subject, mail.text, mail.html);
        } else if (!account && (await hasConfirmedMembershipInCommunity(row.id, email))) {
          // A verified member without a password gets a one-click sign-in link.
          const created = await ensurePasswordlessMemberAccount(row.id, email);
          const base = await communityBaseUrl(row.id, row.workspaceSlug);
          const token = await issueMagicToken(created);
          const magicUrl = `${base}/api/communities/${encodeURIComponent(
            row.slug,
          )}/member/magic?${new URLSearchParams({ token }).toString()}`;
          const mail = buildMemberMagicLinkEmail({
            communityName: brand.name,
            email,
            magicUrl,
            expiresMinutes: MAGIC_LINK_TTL_MINUTES,
            accent: brand.accent,
            hideBranding: brand.hideBranding,
          });
          await sendSystemEmail(email, mail.subject, mail.text, mail.html);
        }

        return res.json({ ok: true });
      } catch (err) {
        console.error("[member] forgot password failed:", err);
        return res.status(500).json({ message: "Failed to send the reset link" });
      }
    },
  );

  /** Consumes a reset link, stores the new password and signs the member in. */
  app.post(
    "/api/communities/:slug/member/reset-password",
    authRateLimiter,
    async (req, res) => {
      try {
        await ensureMemberSchema();
        const row = await loadCommunityBySlug(String(req.params.slug ?? ""));
        if (!row) return res.status(404).json({ message: "Community not found" });
        const parsed = resetPasswordSchema.safeParse(req.body);
        if (!parsed.success) {
          return res.status(400).json({ message: "New passwords need at least 8 characters" });
        }
        const account = await findAccountByPasswordResetToken(parsed.data.token);
        if (
          !account ||
          account.status !== "active" ||
          account.communityId !== row.id
        ) {
          return res
            .status(410)
            .json({ message: "That reset link has expired. Request a new one." });
        }
        const updated = await setMemberPassword(account.id, parsed.data.newPassword);
        if (!updated) return res.status(404).json({ message: "Account not found" });
        await establishSubscriberSession(req, updated.id, updated.sessionVersion ?? 0);
        await touchMemberLogin(updated.id);
        return res.json(await memberSessionFor(updated, memberCommunity(row)));
      } catch (err) {
        console.error("[member] password reset failed:", err);
        return res.status(500).json({ message: "Failed to reset your password" });
      }
    },
  );
}
