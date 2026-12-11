/**
 * /api/auth/v2 — the in-house credential flow.
 *
 * Credentials live in `users.password` as scrypt hashes (server/password.ts).
 * Sessions are the app's existing Express + Postgres sessions, keyed by user id
 * (server/auth.ts). There is no external identity provider.
 *
 * The product owns email verification (6-digit PIN), password reset, TOTP
 * two-factor and the internal-ops email challenge. Browser pages under
 * /auth/* are served by the SPA; this module only exposes the JSON API.
 */
import type { Express, Request, Response } from "express";
import { z } from "zod";
import { randomBytes, randomInt } from "crypto";
import { storage } from "../storage";
import { hashPassword, comparePasswords, verifyPasswordForUser, isUsablePasswordHash } from "../password";
import { verifyTotp } from "../totp";
import { sendEmailVerificationEmail, sendPasswordResetEmail, sendPasswordChangeCodeEmail, sendSignInCodeEmail } from "../email";
import { addToProductUpdatesAudience } from "../resend";
import { isSignupBlockedError } from "../lib/account/abuse";
import { BLOCKED_SIGNUP_CODE } from "@shared/account-safety";
import {
  signupSchema,
  loginSchema,
  verifyEmailSchema,
  resendVerificationSchema,
  forgotPasswordSchema,
  resetPasswordSchema,
  changePasswordSchema,
  type User,
} from "@shared/schema";
import { buildOnboardingSession } from "../onboarding-session";
import { getPendingFirstMemberCelebration } from "../lib/milestones";
import { isAuthEnabled } from "../auth-gate";
import {
  establishSession,
  destroySession,
  SESSION_COOKIE,
  sessionCookieClearOptions,
} from "../auth";
import {
  requireAuth,
  requireSessionAuth,
  authRateLimiter,
  apiRateLimiter,
  audit,
  safeUserPayload,
  createLoginChallenge,
  getActiveChallenge,
  bindLoginChallengeToSession,
  deleteLoginChallenge,
  checkAndNotifyNewDevice,
  trackUserSession,
  trackVerificationAttempt,
  clearVerificationAttempts,
  getPublicUrl,
  getAuthPublicUrl,
} from "./helpers";
import {
  ADMIN_IDLE_MS,
  createAdminChallenge,
  ensureAdminAnchorUser,
  getAdminAccount,
  getAdminChallenge,
  recordAdminLoginEvent,
  revokeOtherAdminSessions,
  verifyAdminChallenge,
  verifyAdminPassword,
} from "../staff";

const VERIFICATION_CODE_TTL_MS = 10 * 60 * 1000;
const PASSWORD_RESET_TTL_MS = 60 * 60 * 1000;

function normalizeEmail(email: string): string {
  return email.toLowerCase().trim();
}

const USERNAME_MAX = 24;

/**
 * Email-first signup creates the account before the user picks a handle. Give
 * it a valid placeholder that the profile step can replace.
 */
async function generatePlaceholderUsername(email: string): Promise<string> {
  const clean = (email.split("@")[0] ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
  let base = (clean || "user").slice(0, USERNAME_MAX);
  if (base.length < 3) base = `${base}user`.slice(0, USERNAME_MAX);

  if (!(await storage.getUserByUsername(base))) return base;
  for (let suffix = 2; suffix < 100; suffix++) {
    const tail = String(suffix);
    const candidate = `${base.slice(0, USERNAME_MAX - tail.length)}${tail}`;
    if (!(await storage.getUserByUsername(candidate))) return candidate;
  }
  return `user_${randomBytes(4).toString("hex")}`;
}

function zodMessage(err: unknown): string | null {
  return err instanceof z.ZodError ? err.errors[0]?.message ?? "Invalid request" : null;
}

/**
 * When no mail provider is configured (local development), verification codes
 * are printed to the server console so the flow stays testable. Production
 * never logs credentials.
 */
function logDevCode(label: string, to: string, code: string): void {
  if (process.env.NODE_ENV !== "production") {
    console.log(`[auth/dev] ${label} for ${to}: ${code}`);
  }
}

/** Public shape returned by login/me: safe user plus account-level flags. */
async function authUserPayload(user: User) {
  const firstMemberCelebration = await getPendingFirstMemberCelebration(user.id).catch(
    () => null,
  );
  return {
    ...safeUserPayload(user),
    hasPassword: isUsablePasswordHash(user.password),
    authProvider: "local" as const,
    onboardingStep: user.onboardingStep ?? 0,
    firstMemberCelebration,
  };
}

/** Starts the signed-in session and returns the public user payload. */
async function signIn(req: Request, res: Response, user: User, action = "login") {
  await establishSession(req, user);
  req.user = user as unknown as Express.User;
  audit(req, action, "Successful sign-in");
  checkAndNotifyNewDevice(req, user).catch(() => {});
  void trackUserSession(req, user);
  return res.status(200).json(await authUserPayload(user));
}

/**
 * Revokes every stored session for the account, optionally keeping the
 * caller's current session alive after a deliberate password change.
 */
async function revokeUserSessions(userId: string, excludeSessionId?: string): Promise<void> {
  const sessions = await storage.listUserSessions(userId);
  const sids = sessions
    .map((s) => s.sessionId)
    .filter((sid): sid is string => Boolean(sid) && sid !== excludeSessionId);
  await storage.deleteExpressSessionsBySids(sids);
  await storage.deleteUserSessionsByUserId(userId, excludeSessionId);
}

// ─── Per-account login throttling (in-memory) ─────────────────────────────
// Rate limiting keys on IP; this adds an account lock so a distributed attack
// cannot keep guessing one password.

const MAX_LOGIN_FAILURES = 10;
const LOGIN_FAILURE_WINDOW_MS = 15 * 60 * 1000;
const LOGIN_LOCK_MS = 15 * 60 * 1000;

const loginFailures = new Map<string, { count: number; firstAt: number; lockedUntil: number }>();

function loginLockRemainingMs(email: string): number {
  const entry = loginFailures.get(email);
  if (!entry) return 0;
  const now = Date.now();
  if (now - entry.firstAt > LOGIN_FAILURE_WINDOW_MS) {
    loginFailures.delete(email);
    return 0;
  }
  return Math.max(0, entry.lockedUntil - now);
}

function recordLoginFailure(email: string): void {
  const now = Date.now();
  const entry = loginFailures.get(email);
  if (!entry || now - entry.firstAt > LOGIN_FAILURE_WINDOW_MS) {
    loginFailures.set(email, { count: 1, firstAt: now, lockedUntil: 0 });
    return;
  }
  entry.count += 1;
  if (entry.count >= MAX_LOGIN_FAILURES) entry.lockedUntil = now + LOGIN_LOCK_MS;
}

function clearLoginFailures(email: string): void {
  loginFailures.delete(email);
}

setInterval(() => {
  const now = Date.now();
  loginFailures.forEach((entry, email) => {
    if (now - entry.firstAt > LOGIN_FAILURE_WINDOW_MS) loginFailures.delete(email);
  });
}, 60_000).unref();

// ─── Challenge attempt cap (in-memory) ────────────────────────────────────

const MAX_CHALLENGE_ATTEMPTS = 5;
const challengeFailures = new Map<string, number>();

/** Returns false once the challenge is burned out. */
function registerChallengeFailure(challengeId: string, req: Request): boolean {
  const attempts = (challengeFailures.get(challengeId) ?? 0) + 1;
  challengeFailures.set(challengeId, attempts);
  if (attempts >= MAX_CHALLENGE_ATTEMPTS) {
    challengeFailures.delete(challengeId);
    const challenge = getActiveChallenge(challengeId, req);
    if (challenge) challenge.expiresAt = 0;
    return false;
  }
  return true;
}

function clearChallengeFailures(challengeId: string): void {
  challengeFailures.delete(challengeId);
}

// ─── Password change codes (in-memory) ────────────────────────────────────
// Changing a password from account settings proves mailbox control with a
// 4-digit code instead of asking for the old password. Codes are single-use,
// expire quickly, and burn out after a handful of wrong guesses.

const PASSWORD_CHANGE_CODE_TTL_MS = 10 * 60 * 1000;
const MAX_PASSWORD_CHANGE_ATTEMPTS = 5;

type PasswordChangeChallenge = {
  id: string;
  userId: string;
  email: string;
  code: string;
  expiresAt: number;
  attempts: number;
};

const passwordChangeChallenges = new Map<string, PasswordChangeChallenge>();

function createPasswordChangeChallenge(user: User): PasswordChangeChallenge {
  // One live code per account: requesting a new one invalidates the old.
  for (const [key, existing] of passwordChangeChallenges) {
    if (existing.userId === user.id) passwordChangeChallenges.delete(key);
  }
  const challenge: PasswordChangeChallenge = {
    id: randomBytes(16).toString("hex"),
    userId: user.id,
    email: user.email,
    code: String(randomInt(1000, 10000)),
    expiresAt: Date.now() + PASSWORD_CHANGE_CODE_TTL_MS,
    attempts: 0,
  };
  passwordChangeChallenges.set(challenge.id, challenge);
  return challenge;
}

function getPasswordChangeChallenge(challengeId: string): PasswordChangeChallenge | null {
  const challenge = passwordChangeChallenges.get(challengeId);
  if (!challenge) return null;
  if (challenge.expiresAt < Date.now()) {
    passwordChangeChallenges.delete(challengeId);
    return null;
  }
  return challenge;
}

setInterval(() => {
  const now = Date.now();
  passwordChangeChallenges.forEach((challenge, id) => {
    if (challenge.expiresAt < now) passwordChangeChallenges.delete(id);
  });
}, 60_000).unref();

/**
 * Dummy scrypt compare for unknown emails so the login response time does not
 * reveal whether an account exists.
 */
const DUMMY_PASSWORD_HASH = `${"0".repeat(128)}.0000000000000000`;

export function registerAuthV2Routes(app: Express): void {
  // ── Provider status ───────────────────────────────────────────────────────
  app.get("/api/auth/v2/status", (_req, res) => {
    return res.json({ provider: "local", authEnabled: isAuthEnabled() });
  });

  // ── Sign up ───────────────────────────────────────────────────────────────
  app.post("/api/auth/v2/signup", authRateLimiter, async (req, res) => {
    try {
      const { name, username, email, password, accountKind } = signupSchema.parse(req.body);
      const normalized = normalizeEmail(email);
      const existing = await storage.getUserByEmail(normalized);
      if (existing) {
        return res.status(409).json({
          message: "An account with this email already exists. Please sign in or reset your password.",
        });
      }

      const desiredUsername = username?.toLowerCase() ?? await generatePlaceholderUsername(normalized);
      const usernameTaken = await storage.getUserByUsername(desiredUsername);
      if (usernameTaken) {
        return res.status(409).json({ message: "That username is already taken. Try another one." });
      }

      const code = String(randomInt(100000, 1000000));
      const user = await storage.createUser({
        username: desiredUsername,
        displayName: name?.trim() || undefined,
        email: normalized,
        password: await hashPassword(password),
        emailVerificationToken: code,
        emailVerificationExpiry: new Date(Date.now() + VERIFICATION_CODE_TTL_MS),
        onboardingStep: 0,
        accountKind,
      });
      await storage.upsertOnboardingSession(user.id, {
        status: "active",
        currentStep: "email_verification",
        emailVerificationStatus: "sent",
      });
      clearVerificationAttempts(normalized);
      clearLoginFailures(normalized);

      // Product updates default to on, so new signups join the Resend segment
      // right away. Fire and forget — signup must not depend on Resend.
      void addToProductUpdatesAudience(normalized, { firstName: name?.trim() });

      const emailSent = await sendEmailVerificationEmail(normalized, code).catch((err) => {
        console.error("[auth/v2/signup] failed to send verification code:", err);
        return false;
      });
      if (!emailSent) logDevCode("Signup verification code", normalized, code);

      return res.status(201).json({
        ok: true,
        email: normalized,
        emailSent,
        accountKind: user.accountKind,
        session: await buildOnboardingSession(user),
      });
    } catch (err) {
      if (isSignupBlockedError(err)) {
        return res.status(403).json({ message: err.message, code: BLOCKED_SIGNUP_CODE });
      }
      const message = zodMessage(err);
      if (message) return res.status(400).json({ message });
      if ((err as { code?: string })?.code === "23505" || (err as { cause?: { code?: string } })?.cause?.code === "23505") {
        return res.status(409).json({ message: "That username or email is already taken." });
      }
      console.error("[auth/v2/signup]", err);
      return res.status(500).json({ message: "Failed to create account" });
    }
  });

  // ── Email verification (6-digit PIN, sets the session on success) ─────────
  app.post("/api/auth/v2/verify-email", authRateLimiter, async (req, res) => {
    try {
      const { email, code } = verifyEmailSchema.parse(req.body);
      const normalized = normalizeEmail(email);
      if (!trackVerificationAttempt(normalized)) {
        return res.status(429).json({ message: "Too many attempts. Please request a new code." });
      }
      const user = await storage.getUserByEmail(normalized);
      if (!user) return res.status(400).json({ message: "No account found for this email." });

      if (user.emailVerified) {
        clearVerificationAttempts(normalized);
        // Never mint a session without a live code: this endpoint accepts a
        // six-digit string, so auto-signing in a verified email would let
        // anyone with the address bypass the password and 2FA.
        return res.status(409).json({
          message: "This email is already verified. Sign in instead.",
          code: "already_verified",
        });
      }
      if (!user.emailVerificationToken || !user.emailVerificationExpiry) {
        return res.status(400).json({ message: "No verification pending. Please sign up again." });
      }
      if (new Date() > user.emailVerificationExpiry) {
        await storage.updateUser(user.id, { emailVerificationToken: null, emailVerificationExpiry: null });
        await storage.upsertOnboardingSession(user.id, {
          currentStep: "email_verification",
          emailVerificationStatus: "expired",
        });
        return res.status(400).json({ message: "Verification code expired. Please request a new one." });
      }
      if (user.emailVerificationToken !== code.trim()) {
        return res.status(400).json({ message: "Incorrect verification code." });
      }

      const updated = await storage.updateUser(user.id, {
        emailVerified: true,
        emailVerificationToken: null,
        emailVerificationExpiry: null,
      });
      clearVerificationAttempts(normalized);
      await storage.upsertOnboardingSession(user.id, {
        status: "active",
        currentStep: updated.displayName?.trim() ? "project" : "profile_name",
        emailVerificationStatus: "verified",
        displayNameStatus: updated.displayName?.trim() ? "complete" : "not_started",
      });

      const session = await buildOnboardingSession(updated);
      await establishSession(req, updated);
      req.user = updated as unknown as Express.User;
      audit(req, "verify_email", "Email verified");
      void trackUserSession(req, updated);
      return res.status(200).json({ ...session, accountKind: updated.accountKind });
    } catch (err) {
      const message = zodMessage(err);
      if (message) return res.status(400).json({ message });
      console.error("[auth/v2/verify-email]", err);
      return res.status(500).json({ message: "Failed to verify email" });
    }
  });

  app.post("/api/auth/v2/resend-verification", authRateLimiter, async (req, res) => {
    try {
      const { email } = resendVerificationSchema.parse(req.body);
      const normalized = normalizeEmail(email);
      const user = await storage.getUserByEmail(normalized);
      if (!user) return res.status(400).json({ message: "No account found for this email." });
      if (user.emailVerified) return res.status(400).json({ message: "Email is already verified." });

      const code = String(randomInt(100000, 1000000));
      await storage.updateUser(user.id, {
        emailVerificationToken: code,
        emailVerificationExpiry: new Date(Date.now() + VERIFICATION_CODE_TTL_MS),
      });
      await storage.upsertOnboardingSession(user.id, {
        status: "active",
        currentStep: "email_verification",
        emailVerificationStatus: "sent",
      });
      clearVerificationAttempts(normalized);
      const emailSent = await sendEmailVerificationEmail(normalized, code).catch((err) => {
        console.error("[auth/v2/resend-verification] failed to send verification code:", err);
        return false;
      });
      if (!emailSent) logDevCode("Signup verification code", normalized, code);
      return res.json({ ok: true, emailSent });
    } catch (err) {
      const message = zodMessage(err);
      if (message) return res.status(400).json({ message });
      console.error("[auth/v2/resend-verification]", err);
      return res.status(500).json({ message: "Failed to resend code" });
    }
  });

  app.get("/api/auth/v2/verification-session", authRateLimiter, async (req, res) => {
    try {
      const email = z.string().email().parse(req.query.email);
      const normalized = normalizeEmail(email);
      const user = await storage.getUserByEmail(normalized);
      if (!user) return res.status(404).json({ message: "No verification session found for this email." });
      if (user.emailVerified) {
        return res.status(409).json({
          message: "Email is already verified.",
          email: normalized,
          emailVerificationStatus: "verified",
        });
      }
      const session = await buildOnboardingSession(user);
      return res.json({
        email: normalized,
        currentStep: session.currentStep,
        emailVerificationStatus: session.emailVerificationStatus,
      });
    } catch (err) {
      const message = zodMessage(err);
      if (message) return res.status(400).json({ message });
      console.error("[auth/v2/verification-session]", err);
      return res.status(500).json({ message: "Failed to get verification session" });
    }
  });

  // ── Login ─────────────────────────────────────────────────────────────────
  app.post("/api/auth/v2/login", authRateLimiter, async (req, res) => {
    let credentials: { email: string; password: string };
    try {
      credentials = loginSchema.parse(req.body);
    } catch (err) {
      const message = zodMessage(err);
      if (message) return res.status(400).json({ message });
      throw err;
    }
    const email = normalizeEmail(credentials.email);
    const { password } = credentials;

    const lockMs = loginLockRemainingMs(email);
    if (lockMs > 0) {
      return res.status(429).json({
        message: `Too many failed attempts. Try again in ${Math.ceil(lockMs / 60000)} minute(s).`,
      });
    }

    // Internal ops sign-in is checked before the user table. The anchor user
    // holds an unusable password, so this challenge is its only way in.
    try {
      const admin = await getAdminAccount();
      if (admin?.email && email === admin.email.toLowerCase().trim()) {
        const valid = await verifyAdminPassword(password);
        if (!valid) {
          recordLoginFailure(email);
          await recordAdminLoginEvent(req, { userId: admin.userId, success: false, reason: "invalid_password" });
          return res.status(401).json({ message: "Invalid email or password" });
        }
        const adminUser = await ensureAdminAnchorUser(admin);
        if (!adminUser) {
          return res.status(500).json({ message: "Unable to start verification. Please try again." });
        }
        const challenge = await createAdminChallenge(adminUser, req);
        await sendSignInCodeEmail(admin.email, challenge.code);
        logDevCode("Staff sign-in code", admin.email, challenge.code);
        clearLoginFailures(email);
        return res.status(202).json({ requiresStaffVerification: true, challengeId: challenge.id, expiresInSeconds: 600 });
      }
    } catch (adminErr) {
      console.error("[auth/v2/login] failed to start admin verification:", adminErr);
      return res.status(500).json({ message: "Unable to start verification. Please try again." });
    }

    const user = await storage.getUserByEmail(email);
    if (!user) {
      await comparePasswords(password, DUMMY_PASSWORD_HASH);
      recordLoginFailure(email);
      return res.status(401).json({ message: "Invalid email or password" });
    }
    if (user.accountStatus !== "active") {
      return res.status(403).json({
        message: "This account is suspended. Contact support if you believe this is a mistake.",
      });
    }
    if (!(await verifyPasswordForUser(user, password))) {
      recordLoginFailure(email);
      return res.status(401).json({ message: "Invalid email or password" });
    }
    clearLoginFailures(email);

    // Product-owned TOTP stays in front of the session.
    if (user.totpEnabled) {
      const challenge = createLoginChallenge(user, req);
      return res.status(202).json({
        requiresTwoFactor: true,
        totpChallenge: true,
        challengeId: challenge.id,
        expiresInSeconds: 300,
      });
    }
    // Unverified email: email a verification code before minting the session.
    if (!user.emailVerified) {
      const challenge = createLoginChallenge(user, req);
      sendEmailVerificationEmail(user.email, challenge.code)
        .then((sent) => {
          if (!sent) logDevCode("Login verification code", user.email, challenge.code);
        })
        .catch((e) => console.error("[auth/v2/login] failed to send verification email:", e));
      return res.status(202).json({
        requiresTwoFactor: true,
        requiresEmailVerification: true,
        email: user.email,
        challengeId: challenge.id,
        expiresInSeconds: 600,
      });
    }

    return signIn(req, res, user);
  });

  // ── Login challenges (email PIN / TOTP) ───────────────────────────────────
  app.post("/api/auth/v2/login/2fa/verify", authRateLimiter, async (req, res) => {
    const body = z.object({ challengeId: z.string().min(1), code: z.string().length(6) }).safeParse(req.body);
    if (!body.success) return res.status(400).json({ message: "Invalid code" });
    const challenge = getActiveChallenge(body.data.challengeId, req);
    if (!challenge) return res.status(400).json({ message: "Verification session expired. Please sign in again." });
    if (challenge.code !== body.data.code) {
      if (!registerChallengeFailure(challenge.id, req)) {
        return res.status(429).json({ message: "Too many attempts. Please sign in again." });
      }
      return res.status(400).json({ message: "Incorrect verification code" });
    }
    challenge.verifiedAt = Date.now();
    clearChallengeFailures(challenge.id);
    return res.status(200).json({ verified: true });
  });

  app.post("/api/auth/v2/login/2fa/totp", authRateLimiter, async (req, res) => {
    const body = z.object({ challengeId: z.string().min(1), code: z.string().length(6) }).safeParse(req.body);
    if (!body.success) return res.status(400).json({ message: "Invalid code" });
    const challenge = getActiveChallenge(body.data.challengeId, req);
    if (!challenge) return res.status(400).json({ message: "Verification session expired. Please sign in again." });
    const user = await storage.getUserById(challenge.userId);
    if (!user || !user.totpSecret) return res.status(400).json({ message: "TOTP not configured" });
    if (!verifyTotp(user.totpSecret, body.data.code)) {
      if (!registerChallengeFailure(challenge.id, req)) {
        return res.status(429).json({ message: "Too many attempts. Please sign in again." });
      }
      return res.status(400).json({ message: "Incorrect verification code" });
    }
    challenge.verifiedAt = Date.now();
    clearChallengeFailures(challenge.id);
    return res.status(200).json({ verified: true });
  });

  /** Re-issues the email code for a live login challenge. */
  app.post("/api/auth/v2/login/2fa/resend", authRateLimiter, async (req, res) => {
    const body = z.object({ challengeId: z.string().min(1) }).safeParse(req.body);
    if (!body.success) return res.status(400).json({ message: "Missing challenge id" });
    const challenge = getActiveChallenge(body.data.challengeId, req);
    if (!challenge) {
      return res.status(400).json({ message: "Verification session expired. Please sign in again." });
    }
    if (challenge.verifiedAt) {
      return res.status(409).json({ message: "This challenge is already verified." });
    }
    const user = await storage.getUserById(challenge.userId);
    if (!user || user.accountStatus !== "active") {
      return res.status(403).json({ message: "This account is unavailable." });
    }
    if (user.totpEnabled) {
      return res.status(400).json({ message: "Use your authenticator app for this account." });
    }
    const next = createLoginChallenge(user, req);
    deleteLoginChallenge(challenge.id);
    const sent = await sendEmailVerificationEmail(user.email, next.code).catch((err) => {
      console.error("[auth/v2/login/2fa/resend] failed to send:", err);
      return false;
    });
    if (!sent) logDevCode("Login verification code", user.email, next.code);
    return res.status(200).json({ challengeId: next.id });
  });

  app.post("/api/auth/v2/login/2fa/status", apiRateLimiter, async (req, res) => {
    const challengeId = String(req.body?.challengeId ?? "");
    const challenge = getActiveChallenge(challengeId, req);
    if (!challenge) return res.status(400).json({ message: "Verification session expired." });
    if (!challenge.verifiedAt) return res.status(200).json({ verified: false });
    let user = await storage.getUserById(challenge.userId);
    if (!user) return res.status(404).json({ message: "User not found" });
    if (user.accountStatus !== "active") {
      return res.status(403).json({ message: "This account is suspended." });
    }
    if (!user.emailVerified) {
      user = await storage.updateUser(user.id, {
        emailVerified: true,
        emailVerificationToken: null,
        emailVerificationExpiry: null,
      });
    }
    // Burn the challenge before the session write so parallel polls cannot
    // mint a second session from the same verification.
    deleteLoginChallenge(challengeId);
    await establishSession(req, user);
    req.user = user as unknown as Express.User;
    audit(req, "login", "Successful login with 2FA");
    checkAndNotifyNewDevice(req, user).catch(() => {});
    void trackUserSession(req, user);
    return res.status(200).json({ verified: true, user: await authUserPayload(user) });
  });

  // Magic link inside the challenge email.
  app.get("/api/auth/v2/login/verify-link", authRateLimiter, async (req, res) => {
    const challengeId = String(req.query.challengeId ?? "");
    const token = String(req.query.token ?? "");
    const challenge = getActiveChallenge(challengeId);
    if (!challenge || challenge.token !== token) return res.status(400).send("Invalid or expired verification link.");
    challenge.verifiedAt = Date.now();
    bindLoginChallengeToSession(challenge, req);
    return res.redirect(`/auth/loading-verification?challenge=${encodeURIComponent(challengeId)}`);
  });

  // ── Staff challenge (internal ops) ───────────────────────────────────────
  app.post("/api/auth/v2/login/staff/verify", authRateLimiter, async (req, res) => {
    const body = z
      .object({ challengeId: z.string().uuid(), code: z.string().regex(/^\d{10}$/) })
      .safeParse(req.body);
    if (!body.success) return res.status(400).json({ message: "Invalid code" });
    try {
      const result = await verifyAdminChallenge(body.data.challengeId, body.data.code);
      if (!result.ok) {
        await recordAdminLoginEvent(req, { userId: null, success: false, reason: result.reason });
        const message =
          result.reason === "locked"
            ? "Too many attempts. Please sign in again."
            : result.reason === "expired" || result.reason === "not_found"
              ? "Verification session expired. Please sign in again."
              : "Incorrect verification code";
        return res.status(400).json({ message });
      }
      const user = await storage.getUserById(result.userId);
      const admin = await getAdminAccount();
      if (!user || !admin?.userId || admin.userId !== user.id || user.accountStatus !== "active") {
        return res.status(404).json({ message: "Not found" });
      }
      await establishSession(req, user);
      req.user = user as unknown as Express.User;
      // Set after the session is minted: establishSession regenerates it.
      req.session.adminVerifiedAt = Date.now();
      req.session.adminLastSeenAt = Date.now();
      req.session.cookie.maxAge = ADMIN_IDLE_MS;
      revokeOtherAdminSessions(user.id, req.sessionID).catch((e) =>
        console.error("[auth/v2/admin] revoke others failed:", e),
      );
      await recordAdminLoginEvent(req, { userId: user.id, success: true });
      audit(req, "login.admin", "Successful internal sign-in");
      void trackUserSession(req, user);
      return res.status(200).json({
        verified: true,
        user: await authUserPayload(user),
        redirect: "/browser",
      });
    } catch (err) {
      console.error("[auth/v2/admin-verify]", err);
      return res.status(500).json({ message: "Verification failed" });
    }
  });

  app.post("/api/auth/v2/login/staff/resend", authRateLimiter, async (req, res) => {
    const body = z.object({ challengeId: z.string().uuid() }).safeParse(req.body);
    if (!body.success) return res.status(400).json({ message: "Missing challenge id" });
    try {
      const existing = await getAdminChallenge(body.data.challengeId);
      if (!existing) return res.status(400).json({ message: "Verification session expired. Please sign in again." });
      const admin = await getAdminAccount();
      const user = await storage.getUserById(existing.userId);
      if (!admin?.email || !user || admin.userId !== user.id || user.accountStatus !== "active") {
        return res.status(400).json({ message: "Verification session expired. Please sign in again." });
      }
      const challenge = await createAdminChallenge(user, req);
      await sendSignInCodeEmail(admin.email, challenge.code);
      logDevCode("Staff sign-in code", admin.email, challenge.code);
      return res.status(200).json({ challengeId: challenge.id, expiresInSeconds: 600 });
    } catch (err) {
      console.error("[auth/v2/admin-resend]", err);
      return res.status(500).json({ message: "Failed to resend code" });
    }
  });

  // ── Logout ────────────────────────────────────────────────────────────────
  app.post("/api/auth/v2/logout", async (req, res) => {
    const sessionId = req.sessionID;
    const userId = (req.user as User | undefined)?.id;
    if (req.user) audit(req, "logout", "User logged out");
    try {
      await destroySession(req);
    } catch (err) {
      console.error("[auth/v2/logout]", err);
      return res.status(500).json({ message: "Logout failed" });
    }
    res.clearCookie(SESSION_COOKIE, sessionCookieClearOptions(req));
    res.clearCookie("XSRF-TOKEN", { ...sessionCookieClearOptions(req), httpOnly: false });
    if (sessionId && userId) {
      storage
        .getUserSessionBySessionId(sessionId)
        .then((existing) => {
          if (existing) storage.updateUserSession(existing.id, { isCurrent: false, lastActiveAt: new Date() });
        })
        .catch((e) => console.error("[auth/v2/logout] failed to update session:", e));
    }
    return res.status(200).json({ message: "Logged out" });
  });

  // ── Password reset ────────────────────────────────────────────────────────
  app.post("/api/auth/v2/forgot-password", authRateLimiter, async (req, res) => {
    try {
      const parsed = forgotPasswordSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ message: parsed.error.errors[0]?.message ?? "Invalid email address" });
      }
      const normalized = normalizeEmail(parsed.data.email);
      const user = await storage.getUserByEmail(normalized);
      if (user) {
        const baseUrl = getAuthPublicUrl(req);
        if (!baseUrl) {
          return res.status(503).json({
            message: "Password reset is unavailable right now. Please contact support.",
          });
        }
        const token = randomBytes(32).toString("hex");
        await storage.updateUser(user.id, {
          passwordResetToken: token,
          passwordResetExpiry: new Date(Date.now() + PASSWORD_RESET_TTL_MS),
        });
        sendPasswordResetEmail(user.email, token, baseUrl).catch((e) =>
          console.error("[auth/v2/forgot-password] failed to send reset email:", e),
        );
      }
      return res.status(200).json({ message: "If that email exists, a reset link has been sent." });
    } catch (err) {
      console.error("[auth/v2/forgot-password]", err);
      return res.status(500).json({ message: "Internal error" });
    }
  });

  app.post("/api/auth/v2/reset-password", authRateLimiter, async (req, res) => {
    try {
      const parsed = resetPasswordSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ message: parsed.error.errors[0]?.message ?? "Invalid request" });
      }
      const user = await storage.getUserByPasswordResetToken(parsed.data.token);
      if (!user || !user.passwordResetExpiry || user.passwordResetExpiry < new Date()) {
        return res.status(400).json({ message: "This reset link is invalid or has expired." });
      }
      await storage.updateUser(user.id, {
        password: await hashPassword(parsed.data.password),
        passwordResetToken: null,
        passwordResetExpiry: null,
      });
      await storage.bumpUserSessionVersion(user.id);
      clearLoginFailures(user.email.toLowerCase());
      // A reset proves the old password may be compromised; drop every session
      // before returning, so a raced login cannot survive the rotation.
      await revokeUserSessions(user.id);
      audit(req, "password_reset", "Password reset completed");
      return res.status(200).json({ message: "Password updated successfully." });
    } catch (err) {
      console.error("[auth/v2/reset-password]", err);
      return res.status(500).json({ message: "Internal error" });
    }
  });

  // ── Session / profile ─────────────────────────────────────────────────────
  app.get("/api/auth/v2/me", apiRateLimiter, requireAuth, async (req, res) => {
    const user = await storage.getUserById((req.user as User).id);
    if (!user) return res.status(401).json({ message: "Not authenticated" });
    if (req.sessionID) {
      storage
        .getUserSessionBySessionId(req.sessionID)
        .then((s) => {
          if (s) storage.updateUserSession(s.id, { lastActiveAt: new Date() }).catch(() => {});
        })
        .catch(() => {});
    }
    return res.status(200).json(await authUserPayload(user));
  });

  app.put("/api/auth/v2/me/password", authRateLimiter, requireSessionAuth, async (req, res) => {
    const parsed = changePasswordSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ message: parsed.error.errors[0]?.message ?? "Invalid request" });
    }
    try {
      const fullUser = await storage.getUserById((req.user as User).id);
      if (!fullUser) return res.status(404).json({ message: "User not found" });
      if (!(await verifyPasswordForUser(fullUser, parsed.data.currentPassword))) {
        return res.status(400).json({ message: "Incorrect current password" });
      }
      await storage.updateUser(fullUser.id, {
        password: await hashPassword(parsed.data.newPassword),
        passwordResetToken: null,
        passwordResetExpiry: null,
      });
      const bumped = await storage.bumpUserSessionVersion(fullUser.id);
      await revokeUserSessions(fullUser.id, req.sessionID);
      req.session.userVersion = bumped.sessionVersion ?? 0;
      await new Promise<void>((resolve, reject) =>
        req.session.save((err) => (err ? reject(err) : resolve())),
      );
      audit(req, "password_changed", "Password changed");
      return res.status(200).json({ message: "Password updated successfully." });
    } catch (err) {
      console.error("[auth/v2/me/password]", err);
      return res.status(500).json({ message: "Failed to update password" });
    }
  });

  /** Emails a reset link so the account owner can rotate the password. */
  app.post("/api/auth/v2/me/password/reset", authRateLimiter, requireSessionAuth, async (req, res) => {
    try {
      const fullUser = await storage.getUserById((req.user as User).id);
      if (!fullUser) return res.status(404).json({ message: "User not found" });
      const token = randomBytes(32).toString("hex");
      await storage.updateUser(fullUser.id, {
        passwordResetToken: token,
        passwordResetExpiry: new Date(Date.now() + PASSWORD_RESET_TTL_MS),
      });
      const baseUrl = getAuthPublicUrl(req);
      if (!baseUrl) {
        return res.status(503).json({
          message: "Password reset is unavailable right now. Please contact support.",
        });
      }
      const sent = await sendPasswordResetEmail(fullUser.email, token, baseUrl);
      if (!sent) {
        if (process.env.NODE_ENV === "production") {
          return res.status(502).json({ message: "Couldn't send the reset email. Please try again." });
        }
        logDevCode("Password reset link", fullUser.email, `${baseUrl}/auth/reset-password?token=${token}`);
      }
      audit(req, "password_reset_requested", "Password reset email requested from account settings");
      return res.status(200).json({ message: "Password reset email sent" });
    } catch (err) {
      console.error("[auth/v2/me/password/reset]", err);
      return res.status(502).json({ message: "Couldn't send the reset email. Please try again." });
    }
  });

  /**
   * Emails a 4-digit code that proves mailbox control before a password
   * change. Sent to the signed-in account's own address only.
   */
  app.post("/api/auth/v2/me/password/code", authRateLimiter, requireSessionAuth, async (req, res) => {
    try {
      const fullUser = await storage.getUserById((req.user as User).id);
      if (!fullUser) return res.status(404).json({ message: "User not found" });
      const challenge = createPasswordChangeChallenge(fullUser);
      const sent = await sendPasswordChangeCodeEmail(fullUser.email, challenge.code);
      if (!sent) {
        if (process.env.NODE_ENV === "production") {
          passwordChangeChallenges.delete(challenge.id);
          return res.status(502).json({ message: "Couldn't send the code email. Please try again." });
        }
        logDevCode("Password change code", fullUser.email, challenge.code);
      }
      audit(req, "password_change_code_requested", "Password change code emailed");
      return res.status(200).json({
        challengeId: challenge.id,
        email: fullUser.email,
        expiresInSeconds: Math.floor(PASSWORD_CHANGE_CODE_TTL_MS / 1000),
      });
    } catch (err) {
      console.error("[auth/v2/me/password/code]", err);
      return res.status(502).json({ message: "Couldn't send the code email. Please try again." });
    }
  });

  /** Verifies the emailed 4-digit code and rotates the password in one step. */
  app.post("/api/auth/v2/me/password/verify", authRateLimiter, requireSessionAuth, async (req, res) => {
    const parsed = z
      .object({
        challengeId: z.string().min(1),
        code: z.string().regex(/^\d{4}$/, "Enter the 4-digit code"),
        newPassword: z.string().min(8, "Password must be at least 8 characters").max(200),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ message: parsed.error.errors[0]?.message ?? "Invalid request" });
    }
    try {
      const fullUser = await storage.getUserById((req.user as User).id);
      if (!fullUser) return res.status(404).json({ message: "User not found" });
      const challenge = getPasswordChangeChallenge(parsed.data.challengeId);
      if (!challenge || challenge.userId !== fullUser.id) {
        return res.status(400).json({ message: "That code has expired. Request a new one." });
      }
      if (challenge.code !== parsed.data.code) {
        challenge.attempts += 1;
        if (challenge.attempts >= MAX_PASSWORD_CHANGE_ATTEMPTS) {
          passwordChangeChallenges.delete(challenge.id);
          return res.status(400).json({ message: "Too many attempts. Request a new code." });
        }
        return res.status(400).json({ message: "That code doesn't match. Try again." });
      }
      passwordChangeChallenges.delete(challenge.id);
      await storage.updateUser(fullUser.id, {
        password: await hashPassword(parsed.data.newPassword),
        passwordResetToken: null,
        passwordResetExpiry: null,
      });
      const bumped = await storage.bumpUserSessionVersion(fullUser.id);
      await revokeUserSessions(fullUser.id, req.sessionID);
      req.session.userVersion = bumped.sessionVersion ?? 0;
      await new Promise<void>((resolve, reject) =>
        req.session.save((err) => (err ? reject(err) : resolve())),
      );
      clearLoginFailures(fullUser.email.toLowerCase());
      audit(req, "password_changed", "Password changed with an emailed code");
      return res.status(200).json({ message: "Password updated successfully." });
    } catch (err) {
      console.error("[auth/v2/me/password/verify]", err);
      return res.status(500).json({ message: "Failed to update password" });
    }
  });

  /** Attaches a password to an account that only has an unusable marker. */
  app.post("/api/auth/v2/me/link-password", authRateLimiter, requireSessionAuth, async (req, res) => {
    const parsed = z.object({ password: z.string().min(8, "Password must be at least 8 characters") }).safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ message: parsed.error.errors[0]?.message ?? "Invalid password" });
    }
    try {
      const fullUser = await storage.getUserById((req.user as User).id);
      if (!fullUser) return res.status(404).json({ message: "User not found" });
      if (isUsablePasswordHash(fullUser.password)) {
        return res.status(400).json({ message: "A password is already set for this account." });
      }
      await storage.updateUser(fullUser.id, {
        password: await hashPassword(parsed.data.password),
        passwordResetToken: null,
        passwordResetExpiry: null,
      });
      const bumped = await storage.bumpUserSessionVersion(fullUser.id);
      await revokeUserSessions(fullUser.id, req.sessionID);
      req.session.userVersion = bumped.sessionVersion ?? 0;
      await new Promise<void>((resolve, reject) =>
        req.session.save((err) => (err ? reject(err) : resolve())),
      );
      audit(req, "password_linked", "Password set on account");
      return res.status(200).json({ message: "Password linked successfully." });
    } catch (err) {
      console.error("[auth/v2/me/link-password]", err);
      return res.status(500).json({ message: "Failed to link password" });
    }
  });

  app.post("/api/auth/v2/me/2fa/totp/disable", authRateLimiter, requireSessionAuth, async (req, res) => {
    const body = z.object({ password: z.string().min(1) }).safeParse(req.body);
    if (!body.success) return res.status(400).json({ message: "Password is required" });
    try {
      const fullUser = await storage.getUserById((req.user as User).id);
      if (!fullUser) return res.status(404).json({ message: "User not found" });
      if (!(await verifyPasswordForUser(fullUser, body.data.password))) {
        return res.status(400).json({ message: "Incorrect password" });
      }
      await storage.updateUser(fullUser.id, { totpSecret: null, totpEnabled: false });
      audit(req, "2fa_disabled", "Two-factor authentication disabled");
      return res.status(200).json({ success: true });
    } catch (err) {
      console.error("[auth/v2/me/2fa/totp/disable]", err);
      return res.status(500).json({ message: "Failed to disable 2FA" });
    }
  });
}
