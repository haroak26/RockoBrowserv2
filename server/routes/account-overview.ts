import type { Express } from "express";
import type { User } from "@shared/schema";
import {
  dismissHighlight,
  getAccountOverview,
  refreshAccountOverview,
} from "../lib/rocko/dashboard/service";
import { apiRateLimiter, requireSessionAuth } from "./helpers";

export function registerAccountOverviewRoutes(app: Express): void {
  app.get(
    "/api/account/overview",
    apiRateLimiter,
    requireSessionAuth,
    async (req, res) => {
      try {
        const user = req.user as User;
        const overview = await getAccountOverview(user.id);
        return res.json({ overview });
      } catch (error) {
        console.error("[account-overview] load failed:", error);
        return res.status(500).json({ message: "Could not load your overview." });
      }
    },
  );

  app.post(
    "/api/account/overview/refresh",
    apiRateLimiter,
    requireSessionAuth,
    async (req, res) => {
      try {
        const user = req.user as User;
        const overview = await refreshAccountOverview(user.id);
        return res.json({ overview });
      } catch (error) {
        console.error("[account-overview] refresh failed:", error);
        return res.status(500).json({ message: "Could not refresh your overview." });
      }
    },
  );

  app.post(
    "/api/account/overview/emails/:id/dismiss",
    apiRateLimiter,
    requireSessionAuth,
    async (req, res) => {
      try {
        const user = req.user as User;
        await dismissHighlight(user.id, String(req.params.id ?? ""));
        return res.json({ ok: true });
      } catch (error) {
        console.error("[account-overview] dismiss failed:", error);
        return res.status(500).json({ message: "Could not dismiss that email." });
      }
    },
  );
}
