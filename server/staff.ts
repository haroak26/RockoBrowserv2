import { createHmac, randomBytes, randomInt, timingSafeEqual } from "crypto";
import type { Request, Response, NextFunction } from "express";
import { desc, eq } from "drizzle-orm";
import { db } from "./db";
import { adminLoginChallenges, adminLoginEvents, platformAdmin, type PlatformAdmin, type User } from "@shared/schema";
import { storage } from "./storage";
import { comparePasswords } from "./password";
import { extractClientIp, getPublicUrl, parseUserAgent } from "./routes/helpers";

// Internal ops identity. The credential lives in a singleton table (enforced
// by a CHECK constraint), never on `users`. Access requires a verified admin
// session flag plus the linked anchor user, is idle-limited, and is re-checked
// against the database on every request.

const CODE_LENGTH = 10;
const CODE_TTL_MS = 10 * 60 * 1000;
const MAX_ATTEMPTS = 5;

/** Admin sessions are signed out after this much inactivity (sliding). */
export const ADMIN_IDLE_MS = 5 * 60 * 1000;

function codeSigningKey(): string {
  const secret = process.env.SESSION_SECRET || process.env.ENCRYPTION_KEY;
  if (!secret) throw new Error("SESSION_SECRET environment variable not set");
  return secret;
}

/** Codes are stored keyed-hashed, never in plaintext, so a database read cannot reveal them. */
export function hashAdminCode(code: string): string {
  return createHmac("sha256", codeSigningKey()).update(`waitimo:ops-code:v2:${code}`).digest("hex");
}

function constantTimeEqualHex(a: string, b: string): boolean {
  const bufA = Buffer.from(a, "hex");
  const bufB = Buffer.from(b, "hex");
  if (bufA.length === 0 || bufA.length !== bufB.length) return false;
  return timingSafeEqual(bufA, bufB);
}

export async function getAdminAccount(): Promise<PlatformAdmin | undefined> {
  const [row] = await db.select().from(platformAdmin).where(eq(platformAdmin.id, 1));
  return row;
}

export async function isAdminUserId(userId: string): Promise<boolean> {
  const admin = await getAdminAccount();
  return Boolean(admin?.userId && admin.userId === userId);
}

export async function verifyAdminPassword(password: string): Promise<boolean> {
  const admin = await getAdminAccount();
  if (!admin) return false;
  return comparePasswords(password, admin.passwordHash);
}

/** Creates (or reuses) the user row that anchors the admin's session. It has an
 *  unusable password, so it can never authenticate through the normal login path. */
export async function ensureAdminAnchorUser(admin: PlatformAdmin): Promise<User | undefined> {
  if (admin.userId) {
    const existing = await storage.getUserById(admin.userId);
    if (existing) return existing;
  }
  if (!admin.email) return undefined;
  const email = admin.email.toLowerCase().trim();

  const existingByEmail = await storage.getUserByEmail(email);
  if (existingByEmail) {
    await db.update(platformAdmin).set({ userId: existingByEmail.id, updatedAt: new Date() }).where(eq(platformAdmin.id, 1));
    return existingByEmail;
  }

  const base = email.split("@")[0].replace(/[^a-z0-9]/g, "").slice(0, 24) || "operator";
  let username = `${base}_${Date.now().toString(36)}`;
  let counter = 1;
  while (await storage.getUserByUsername(username)) {
    username = `${base}_${Date.now().toString(36)}_${counter}`.slice(0, 32);
    counter += 1;
  }

  const user = await storage.createUser({
    username,
    email,
    password: `admin_${randomBytes(32).toString("hex")}`,
    displayName: admin.label || "Operator",
    emailVerified: true,
    onboardingStep: 5,
  });
  await db.update(platformAdmin).set({ userId: user.id, updatedAt: new Date() }).where(eq(platformAdmin.id, 1));
  return user;
}

export type AdminChallenge = { id: string; code: string; expiresAt: Date };

export async function createAdminChallenge(user: User, req: Request): Promise<AdminChallenge> {
  const code = String(randomInt(0, 10_000_000_000)).padStart(CODE_LENGTH, "0");
  const expiresAt = new Date(Date.now() + CODE_TTL_MS);
  await db.delete(adminLoginChallenges).where(eq(adminLoginChallenges.userId, user.id));
  const [challenge] = await db
    .insert(adminLoginChallenges)
    .values({
      userId: user.id,
      codeHash: hashAdminCode(code),
      expiresAt,
      maxAttempts: MAX_ATTEMPTS,
      ipAddress: extractClientIp(req) || null,
      userAgent: String(req.headers["user-agent"] || "").slice(0, 500) || null,
    })
    .returning();
  return { id: challenge.id, code, expiresAt };
}

export async function getAdminChallenge(challengeId: string) {
  const [row] = await db
    .select()
    .from(adminLoginChallenges)
    .where(eq(adminLoginChallenges.id, challengeId));
  if (!row || row.consumedAt || row.expiresAt.getTime() < Date.now()) return null;
  return row;
}

export type AdminChallengeResult =
  | { ok: true; userId: string }
  | { ok: false; reason: "not_found" | "expired" | "locked" | "invalid" };

export async function verifyAdminChallenge(challengeId: string, code: string): Promise<AdminChallengeResult> {
  const [challenge] = await db
    .select()
    .from(adminLoginChallenges)
    .where(eq(adminLoginChallenges.id, challengeId));
  if (!challenge || challenge.consumedAt) return { ok: false, reason: "not_found" };
  if (challenge.expiresAt.getTime() < Date.now()) return { ok: false, reason: "expired" };
  if (challenge.attempts >= challenge.maxAttempts) return { ok: false, reason: "locked" };

  const matches = constantTimeEqualHex(hashAdminCode(code), challenge.codeHash);
  const attempts = challenge.attempts + 1;
  if (!matches) {
    await db.update(adminLoginChallenges).set({ attempts }).where(eq(adminLoginChallenges.id, challenge.id));
    return { ok: false, reason: "invalid" };
  }

  await db.update(adminLoginChallenges).set({ attempts, consumedAt: new Date() }).where(eq(adminLoginChallenges.id, challenge.id));
  await db.update(platformAdmin).set({ lastVerifiedAt: new Date(), lastLoginAt: new Date(), updatedAt: new Date() }).where(eq(platformAdmin.id, 1));
  return { ok: true, userId: challenge.userId };
}

/** Revokes every admin session except the current one, enforcing one device. */
export async function revokeOtherAdminSessions(userId: string, currentSessionId?: string): Promise<void> {
  const sessions = await storage.listUserSessions(userId);
  const sids = sessions
    .map((s) => s.sessionId)
    .filter((sid): sid is string => Boolean(sid) && sid !== currentSessionId);
  await storage.deleteExpressSessionsBySids(sids);
  await storage.deleteUserSessionsByUserId(userId, currentSessionId);
}

export async function recordAdminLoginEvent(
  req: Request,
  data: { userId?: string | null; success: boolean; reason?: string },
): Promise<void> {
  try {
    const ua = String(req.headers["user-agent"] || "");
    const { browser, os, device } = parseUserAgent(ua);
    const ip = extractClientIp(req) || req.socket.remoteAddress || "Unknown";
    const hostname = getPublicUrl(req).replace(/^https?:\/\//, "").split("/")[0] || null;
    await db.insert(adminLoginEvents).values({
      userId: data.userId ?? null,
      success: data.success,
      failureReason: data.reason ?? null,
      browser,
      os,
      device,
      ipAddress: ip,
      location: hostname,
      userAgent: ua.slice(0, 500),
    });
  } catch (err) {
    console.error("[admin] failed to record login event:", err);
  }
}

export async function listAdminSignIns(limit = 50) {
  return db.select().from(adminLoginEvents).orderBy(desc(adminLoginEvents.createdAt)).limit(limit);
}

/** Server-side gate for internal routes. Requires a verified admin session,
 *  enforces the idle timeout, and re-checks the singleton row. Non-admin users
 *  get a bare 404 so the endpoints aren't distinguishable from missing routes. */
export async function requireStaff(req: Request, res: Response, next: NextFunction) {
  if (!req.user) {
    return res.status(401).json({ message: "Not authenticated" });
  }
  const verifiedAt = req.session.adminVerifiedAt;
  const lastSeen = req.session.adminLastSeenAt ?? verifiedAt;
  if (!verifiedAt || !lastSeen || Date.now() - lastSeen > ADMIN_IDLE_MS) {
    return req.session.destroy(() => res.status(401).json({ message: "Session expired" }));
  }
  try {
    const admin = await getAdminAccount();
    if (!admin?.userId || admin.userId !== (req.user as User).id) {
      return res.status(404).json({ message: "Not found" });
    }
    req.session.adminLastSeenAt = Date.now();
    req.session.cookie.maxAge = ADMIN_IDLE_MS;
    (req as Request & { admin?: PlatformAdmin }).admin = admin;
    next();
  } catch (err) {
    next(err);
  }
}
