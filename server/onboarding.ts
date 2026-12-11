import { and, eq, sql } from "drizzle-orm";
import { db } from "./db";
import { sendWelcomeEmail } from "./email";
import { generateUniqueSupportCode, generateUniqueProjectSlug } from "./lib/project-slug";
import { findProjectNameConflict, projectNameConflictMessage } from "./lib/project-name-conflict";
import { deriveProjectLogo, normalizeDomain } from "./lib/project-logo";
import {
  onboardingSessions,
  users,
  projects,
  type OnboardingSession,
  type User,
  type Project,
} from "@shared/schema";
import { DEFAULT_BRAND_COLOR, normalizeHexColor } from "@shared/color";

const LEGACY_COMPLETE_STEP = 5;
const LEGACY_FINALIZING_STEP = 2;

export type OnboardingErrorCode =
  | "USER_NOT_FOUND"
  | "PROJECT_NOT_FOUND"
  | "PROJECT_NAME_CONFLICT"
  | "USERNAME_TAKEN";

export class OnboardingError extends Error {
  code: OnboardingErrorCode;
  status: number;
  details?: Record<string, unknown>;

  constructor(code: OnboardingErrorCode, message: string, status = 400, details?: Record<string, unknown>) {
    super(message);
    this.name = "OnboardingError";
    this.code = code;
    this.status = status;
    this.details = details;
  }
}

const ONBOARDING_PROGRESS_ORDER = [
  "signup",
  "email_verification",
  "profile_name",
  "project",
  "finalizing",
  "complete",
] as const;

function stepRank(step: string | null | undefined) {
  const index = ONBOARDING_PROGRESS_ORDER.indexOf(step as (typeof ONBOARDING_PROGRESS_ORDER)[number]);
  return index === -1 ? 0 : index;
}

function maxOnboardingStep(current: string | null | undefined, next: string | null | undefined) {
  return stepRank(next) >= stepRank(current) ? next : current;
}

function monotonicSessionPatch(existing: OnboardingSession | undefined, data: Partial<OnboardingSession>): Partial<OnboardingSession> {
  if (!data.currentStep) return data;
  return {
    ...data,
    currentStep: maxOnboardingStep(existing?.currentStep, data.currentStep) as OnboardingSession["currentStep"],
  };
}

async function requireUser(userId: string, tx: any = db): Promise<User> {
  const [user] = await tx.select().from(users).where(eq(users.id, userId));
  if (!user) throw new OnboardingError("USER_NOT_FOUND", "User not found", 404);
  return user;
}

async function getSession(userId: string, tx: any = db): Promise<OnboardingSession | undefined> {
  const [session] = await tx.select().from(onboardingSessions).where(eq(onboardingSessions.userId, userId));
  return session;
}

async function upsertSession(userId: string, data: Partial<OnboardingSession>, tx: any = db): Promise<OnboardingSession> {
  const existing = await getSession(userId, tx);
  const patch = monotonicSessionPatch(existing, data);
  const [session] = await tx.insert(onboardingSessions).values({
    userId,
    ...patch,
    updatedAt: new Date(),
  }).onConflictDoUpdate({
    target: onboardingSessions.userId,
    set: {
      ...patch,
      updatedAt: new Date(),
    },
  }).returning();
  return session;
}

async function updateUserStep(userId: string, currentStep: number | null | undefined, nextStep: number, tx: any = db): Promise<User> {
  const [user] = await tx.update(users)
    .set({ onboardingStep: Math.max(currentStep ?? 0, nextStep) })
    .where(eq(users.id, userId))
    .returning();
  if (!user) throw new OnboardingError("USER_NOT_FOUND", "User not found", 404);
  return user;
}

async function lockOnboardingForUser(userId: string, tx: any = db): Promise<void> {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${userId}))`);
}

export type SaveProfileInput = {
  displayName: string;
  username?: string;
};

export async function saveProfile(userId: string, input: SaveProfileInput): Promise<User> {
  return db.transaction(async (tx) => {
    await lockOnboardingForUser(userId, tx);
    const user = await requireUser(userId, tx);
    const displayName = input.displayName.trim();
    const username = input.username?.trim().toLowerCase();

    const patch: Partial<User> = {
      displayName,
      onboardingStep: Math.max(user.onboardingStep, 1),
    };

    if (username && username !== user.username) {
      const [taken] = await tx.select().from(users).where(eq(users.username, username));
      if (taken && taken.id !== userId) {
        throw new OnboardingError("USERNAME_TAKEN", "That username is already taken. Try another one.", 409);
      }
      patch.username = username;
    }

    const [updated] = await tx.update(users)
      .set(patch)
      .where(eq(users.id, userId))
      .returning();
    await upsertSession(userId, { currentStep: "project", displayNameStatus: "complete" }, tx);
    return updated;
  });
}

export type CreateProjectInput = {
  name: string;
  domain?: string | null;
  logoUrl?: string | null;
  tagline?: string | null;
  description?: string | null;
  brandColor?: string | null;
};

/**
 * Creates (or renames) the user's project and parks onboarding on the
 * `finalizing` step. The welcome email and the final `complete` transition
 * live in `completeOnboarding`.
 */
export async function createOrUpdateProject(userId: string, input: CreateProjectInput): Promise<Project> {
  const trimmedName = input.name.trim();
  const domain = normalizeDomain(input.domain ?? null);
  const tagline = input.tagline?.trim() || null;
  const description = input.description?.trim() || null;
  const brandColor = normalizeHexColor(input.brandColor);

  const project = await db.transaction(async (tx) => {
    await lockOnboardingForUser(userId, tx);
    await requireUser(userId, tx);
    const existingSession = await getSession(userId, tx);
    const existingProject = existingSession?.projectId
      ? (
          await tx
            .select()
            .from(projects)
            .where(and(eq(projects.id, existingSession.projectId), eq(projects.ownerId, userId)))
        )[0]
      : undefined;

    // Free-tier abuse guard: a workspace may not reuse the distinctive words of
    // another project on the same account. Renames exclude the workspace itself.
    const nameConflict = await findProjectNameConflict(userId, trimmedName, existingProject?.id, tx);
    if (nameConflict) {
      throw new OnboardingError("PROJECT_NAME_CONFLICT", projectNameConflictMessage(nameConflict), 409, {
        projectId: nameConflict.projectId,
        words: nameConflict.words,
      });
    }

    let project: Project;
    if (existingProject) {
      const patch: Partial<Project> = { name: trimmedName, domain, tagline, description };
      if (input.logoUrl) patch.logoUrl = input.logoUrl;
      if (brandColor) patch.brandColor = brandColor;
      const [updated] = await tx.update(projects).set(patch).where(eq(projects.id, existingProject.id)).returning();
      project = updated;
    } else {
      const [created] = await tx.insert(projects).values({
        ownerId: userId,
        name: trimmedName,
        tagline,
        description,
        domain,
        brandColor: brandColor ?? DEFAULT_BRAND_COLOR,
        logoUrl: input.logoUrl ?? null,
        slug: await generateUniqueProjectSlug(trimmedName, undefined, tx),
        supportCode: await generateUniqueSupportCode(tx),
      }).returning();
      project = created;
    }

    await tx.update(users).set({ lastProjectId: project.id }).where(eq(users.id, userId));
    await upsertSession(userId, {
      currentStep: "finalizing",
      projectStatus: "complete",
      projectId: project.id,
      projectName: project.name,
    }, tx);
    await updateUserStep(userId, 0, LEGACY_FINALIZING_STEP, tx);

    return project;
  });

  // Favicon (or initials tile) is derived in the background so project
  // creation stays instant. If it lands after the app prefetched projects,
  // the next fetch picks it up.
  if (!project.logoUrl) {
    void deriveProjectLogo({
      projectId: project.id,
      name: project.name,
      domain: project.domain,
    })
      .then(async (logoUrl) => {
        if (!logoUrl) return;
        await db.update(projects).set({ logoUrl }).where(eq(projects.id, project.id));
      })
      .catch((err) => console.error("[onboarding] workspace logo derivation failed:", err));
  }

  return project;
}

/**
 * Finishes onboarding once the workspace exists. Sends the welcome email once
 * (previous flows sent it on project creation).
 */
export async function completeOnboarding(userId: string): Promise<User> {
  let sendWelcome = false;
  let userEmail = "";
  let userDisplayName = "";
  let projectName: string | null = null;

  const user = await db.transaction(async (tx) => {
    await lockOnboardingForUser(userId, tx);
    const current = await requireUser(userId, tx);
    const existing = await getSession(userId, tx);
    if (!existing?.projectId) {
      throw new OnboardingError("PROJECT_NOT_FOUND", "Create a workspace before finishing onboarding", 409);
    }

    const [project] = await tx.select().from(projects).where(eq(projects.id, existing.projectId));
    projectName = project?.name ?? existing.projectName ?? null;

    await upsertSession(userId, {
      currentStep: "complete",
      status: "complete",
      emailVerificationStatus: current.emailVerified ? "verified" : existing.emailVerificationStatus,
      displayNameStatus: current.displayName?.trim() ? "complete" : existing.displayNameStatus,
      projectStatus: "complete",
      completedAt: new Date(),
    }, tx);

    const [updated] = await tx.update(users)
      .set({ onboardingStep: Math.max(current.onboardingStep ?? 0, LEGACY_COMPLETE_STEP) })
      .where(eq(users.id, userId))
      .returning();

    if ((current.onboardingStep ?? 0) < LEGACY_COMPLETE_STEP) {
      sendWelcome = true;
      userEmail = current.email;
      userDisplayName = current.displayName || current.email;
    }

    return updated;
  });

  if (sendWelcome) {
    sendWelcomeEmail(userEmail, userDisplayName, { projectName: projectName ?? undefined })
      .catch((err) => console.error("[onboarding] failed to send welcome email:", err));
  }

  return user;
}
