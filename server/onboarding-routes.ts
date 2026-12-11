import type { Express, RequestHandler, Response } from "express";
import { z } from "zod";
import { storage } from "./storage";
import {
  OnboardingError,
  completeOnboarding,
  createOrUpdateProject,
  saveProfile,
} from "./onboarding";
import {
  createProjectSchema,
  onboardingProfileSchema,
  onboardingStepSchema,
  updateProjectSchema,
  type OnboardingSession,
  type User,
} from "@shared/schema";
import {
  buildOnboardingSession,
  legacyStepToOnboardingStep,
  maxLegacyStep,
  maxOnboardingStep,
} from "./onboarding-session";
import { sendWelcomeEmail } from "./email";
import { requireRockoAccount } from "./lib/account/access";

type RegisterOnboardingRoutesOptions = {
  requireAuth: RequestHandler;
};

/** One request for the account details and the first workspace. */
const onboardingWorkspaceSchema = onboardingProfileSchema.extend({
  project: createProjectSchema,
});

function sendOnboardingError(res: Response, err: unknown, fallbackMessage: string) {
  if (err instanceof OnboardingError) {
    return res.status(err.status).json({
      message: err.message,
      code: err.code,
      details: err.details,
    });
  }
  console.error(`[onboarding] Unhandled error: ${fallbackMessage}`, err);
  return res.status(500).json({ message: fallbackMessage, code: "ONBOARDING_MUTATION_FAILED" });
}

async function getFreshUserSession(userId: string) {
  const updated = await storage.getUserById(userId);
  if (!updated) throw new OnboardingError("USER_NOT_FOUND", "User not found", 404);
  return buildOnboardingSession(updated);
}

export function registerOnboardingRoutes(app: Express, { requireAuth }: RegisterOnboardingRoutesOptions) {
  app.get("/api/onboarding/session", requireAuth, async (req, res) => {
    try {
      const user = req.user as User;
      return res.json(await getFreshUserSession(user.id));
    } catch (err) {
      console.error("[onboarding/session]", err);
      return sendOnboardingError(res, err, "Failed to get onboarding session");
    }
  });

  app.get("/api/me/onboarding", requireAuth, async (req, res) => {
    try {
      const user = req.user as User;
      const session = await getFreshUserSession(user.id);
      return res.json({ step: session.legacyStep, total: session.total, session });
    } catch (err) {
      console.error("[onboarding/get]", err);
      return sendOnboardingError(res, err, "Failed to get onboarding status");
    }
  });

  app.post("/api/me/onboarding", requireAuth, requireRockoAccount, async (req, res) => {
    try {
      const { step } = onboardingStepSchema.parse(req.body);
      const user = req.user as User;
      const fullUser = await storage.getUserById(user.id);
      if (!fullUser) return res.status(404).json({ message: "User not found" });
      const existingSession = await storage.getOnboardingSession(user.id);
      const requestedLegacyStep = step;
      const acceptedLegacyStep = maxLegacyStep(fullUser.onboardingStep, requestedLegacyStep);
      const requestedStep = legacyStepToOnboardingStep(requestedLegacyStep);
      const currentStep = maxOnboardingStep(existingSession?.currentStep, requestedStep);
      const patch: Partial<OnboardingSession> = {
        currentStep,
        status: currentStep === "complete" ? "complete" : existingSession?.status ?? "active",
        completedAt: currentStep === "complete" ? new Date() : existingSession?.completedAt ?? null,
      };
      if (currentStep === "complete") {
        patch.emailVerificationStatus = "verified";
        patch.displayNameStatus = "complete";
        patch.projectStatus = "complete";
        if ((fullUser.onboardingStep ?? 0) < 5) {
          sendWelcomeEmail(fullUser.email, fullUser.displayName || fullUser.email, {
            projectName: existingSession?.projectName || undefined,
          }).catch((err) => console.error("[onboarding] failed to send welcome email:", err));
        }
      }
      await storage.upsertOnboardingSession(user.id, patch);
      const updated = await storage.updateUser(user.id, { onboardingStep: acceptedLegacyStep });
      const session = await buildOnboardingSession(updated);
      return res.json({ ok: true, step: session.legacyStep, total: session.total, ignored: acceptedLegacyStep !== requestedLegacyStep, session });
    } catch (err) {
      if (err instanceof z.ZodError) return res.status(400).json({ message: err.errors[0].message });
      console.error("[onboarding/set]", err);
      return sendOnboardingError(res, err, "Failed to save onboarding step");
    }
  });

  app.post("/api/onboarding/profile", requireAuth, requireRockoAccount, async (req, res) => {
    try {
      const user = req.user as User;
      const input = onboardingProfileSchema.parse(req.body);
      const updated = await saveProfile(user.id, input);
      return res.json(await buildOnboardingSession(updated));
    } catch (err) {
      if (err instanceof z.ZodError) return res.status(400).json({ message: err.errors[0].message, code: "INVALID_PROFILE" });
      if ((err as { code?: string })?.code === "23505" || (err as { cause?: { code?: string } })?.cause?.code === "23505") {
        return res.status(409).json({
          message: "That username is already taken. Try another one.",
          code: "USERNAME_TAKEN",
        });
      }
      console.error("[onboarding/profile]", err);
      return sendOnboardingError(res, err, "Failed to save profile");
    }
  });

  app.post("/api/onboarding/workspace", requireAuth, requireRockoAccount, async (req, res) => {
    try {
      const user = req.user as User;
      const input = onboardingWorkspaceSchema.parse(req.body);
      await saveProfile(user.id, {
        displayName: input.displayName,
        username: input.username,
      });
      await createOrUpdateProject(user.id, {
        name: input.project.name,
        domain: input.project.domain ?? null,
        logoUrl: input.project.logoUrl ?? null,
        tagline: input.project.tagline ?? null,
        description: input.project.description ?? null,
        brandColor: input.project.brandColor ?? null,
      });
      return res.json(await getFreshUserSession(user.id));
    } catch (err) {
      if (err instanceof z.ZodError) {
        return res.status(400).json({
          message: err.errors[0].message,
          code: "INVALID_WORKSPACE",
        });
      }
      if ((err as { code?: string })?.code === "23505" || (err as { cause?: { code?: string } })?.cause?.code === "23505") {
        return res.status(409).json({
          message: "That username is already taken. Try another one.",
          code: "USERNAME_TAKEN",
        });
      }
      console.error("[onboarding/workspace]", err);
      return sendOnboardingError(res, err, "Failed to save your workspace");
    }
  });

  app.post("/api/onboarding/project", requireAuth, requireRockoAccount, async (req, res) => {
    try {
      const user = req.user as User;
      const input = createProjectSchema.parse(req.body);
      await createOrUpdateProject(user.id, {
        name: input.name,
        domain: input.domain ?? null,
        logoUrl: input.logoUrl ?? null,
        tagline: input.tagline ?? null,
        description: input.description ?? null,
        brandColor: input.brandColor ?? null,
      });
      // Do not complete onboarding here: publish-first onboarding still needs
      // the waitlist page and the share step. The user stays on finalizing
      // until /api/onboarding/complete runs.
      return res.json(await getFreshUserSession(user.id));
    } catch (err) {
      if (err instanceof z.ZodError) return res.status(400).json({ message: err.errors[0].message, code: "INVALID_PROJECT" });
      console.error("[onboarding/project]", err);
      return sendOnboardingError(res, err, "Failed to save project");
    }
  });

  app.post("/api/onboarding/complete", requireAuth, requireRockoAccount, async (req, res) => {
    try {
      const user = req.user as User;
      const updated = await completeOnboarding(user.id);
      return res.json(await buildOnboardingSession(updated));
    } catch (err) {
      console.error("[onboarding/complete]", err);
      return sendOnboardingError(res, err, "Failed to complete onboarding");
    }
  });
}
