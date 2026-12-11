import type { Express } from "express";
import { z } from "zod";
import type { User } from "@shared/schema";
import { storage } from "../storage";
import { apiRateLimiter, requireAuth } from "./helpers";

/**
 * In-app notifications behind the sidebar bell. The feed is per-user and
 * read-state is global across sessions; the client polls the GET while the
 * app is open and marks everything read when the feed is opened.
 */
export function registerNotificationRoutes(app: Express): void {
  app.get("/api/notifications", apiRateLimiter, requireAuth, async (req, res) => {
    try {
      const user = req.user as User;
      const [list, unreadCount] = await Promise.all([
        storage.listNotifications(user.id, 20),
        storage.countUnreadNotifications(user.id),
      ]);
      return res.json({ notifications: list, unreadCount });
    } catch (error) {
      console.error("[notifications] load failed:", error);
      return res.status(500).json({ message: "Failed to load notifications" });
    }
  });

  app.post("/api/notifications/read", apiRateLimiter, requireAuth, async (req, res) => {
    try {
      const user = req.user as User;
      const { id } = z.object({ id: z.string().uuid().optional() }).parse(req.body ?? {});
      await storage.markNotificationsRead(user.id, id);
      const unreadCount = await storage.countUnreadNotifications(user.id);
      return res.json({ ok: true, unreadCount });
    } catch (error) {
      if (error instanceof z.ZodError) return res.status(400).json({ message: error.errors[0].message });
      console.error("[notifications] mark-read failed:", error);
      return res.status(500).json({ message: "Failed to update notifications" });
    }
  });
}
