import type { NextFunction, Request, Response } from "express";
import { WAITIMO_REQUIRED_CODE, isRockoAccount } from "@shared/accounts";

/**
 * Blocks WaitBase-only accounts from Rocko surfaces: workspaces, workspace
 * onboarding, launch submission and events. Upvoting and commenting stay on
 * `requireAuth` because both account kinds can do those.
 */
export function requireRockoAccount(req: Request, res: Response, next: NextFunction): void {
  if (!req.user) {
    res.status(401).json({ message: "Not authenticated" });
    return;
  }
  if (!isRockoAccount(req.user as { accountKind?: string | null })) {
    res.status(403).json({
      code: WAITIMO_REQUIRED_CODE,
      message: "A Rocko account is required to do that. Upgrade your WaitBase account to continue.",
    });
    return;
  }
  next();
}
