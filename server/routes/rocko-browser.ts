import type { Express, Request, Response } from "express";
import { apiRateLimiter, requireAuth } from "./helpers";
import {
  browserConfigured,
  browserFrame,
  browserView,
  startBrowser,
  stopBrowser,
  type BrowserSessionView,
} from "../lib/rocko/browser/session";
import { signComputerToken } from "../lib/rocko/computer/token";

function ownerKey(req: Request): string | null {
  const id = (req.user as { id?: string } | undefined)?.id;
  return id ? String(id) : null;
}

function withStreamPath(
  view: BrowserSessionView,
  owner: string,
): BrowserSessionView {
  if (view.status !== "live") return view;
  const token = signComputerToken({
    chatId: "__browser__",
    sessionId: view.sessionId,
    ownerKey: owner,
    ttlMs: 12 * 60 * 60_000,
  });
  return {
    ...view,
    path: `/api/browser/vnc?sessionId=${encodeURIComponent(view.sessionId)}&token=${encodeURIComponent(token)}`,
  };
}

export function registerRockoBrowserRoutes(app: Express): void {
  app.get(
    "/api/browser/session",
    apiRateLimiter,
    requireAuth,
    (req: Request, res: Response) => {
      const owner = ownerKey(req);
      if (!owner) return res.status(401).json({ message: "Not authenticated" });
      const view = browserView(owner);
      return res.json({
        configured: browserConfigured(),
        session: view ? withStreamPath(view, owner) : null,
      });
    },
  );

  app.post(
    "/api/browser/session",
    apiRateLimiter,
    requireAuth,
    async (req: Request, res: Response) => {
      const owner = ownerKey(req);
      if (!owner) return res.status(401).json({ message: "Not authenticated" });
      try {
        const session = await startBrowser(owner);
        return res.json({ session: withStreamPath(session, owner) });
      } catch (error) {
        return res.status(503).json({
          message:
            error instanceof Error
              ? error.message.slice(0, 300)
              : "The browser could not start.",
        });
      }
    },
  );

  app.delete(
    "/api/browser/session",
    apiRateLimiter,
    requireAuth,
    async (req: Request, res: Response) => {
      const owner = ownerKey(req);
      if (!owner) return res.status(401).json({ message: "Not authenticated" });
      const stopped = await stopBrowser(owner).catch(() => false);
      return res.json({ stopped });
    },
  );

  app.get(
    "/api/browser/frame",
    apiRateLimiter,
    requireAuth,
    async (req: Request, res: Response) => {
      const owner = ownerKey(req);
      if (!owner) return res.status(401).json({ message: "Not authenticated" });
      try {
        const frame = await browserFrame(owner);
        if (!frame) {
          return res.status(404).json({ message: "No live browser." });
        }
        res.setHeader("Content-Type", "image/png");
        res.setHeader("Cache-Control", "no-store");
        return res.end(Buffer.from(frame));
      } catch (error) {
        return res.status(503).json({
          message:
            error instanceof Error
              ? error.message.slice(0, 300)
              : "The browser frame is unavailable.",
        });
      }
    },
  );
}
