import type { Express } from "express";
import { z } from "zod";
import type { User } from "@shared/schema";
import { apiRateLimiter, getPublicUrl, requireSessionAuth } from "./helpers";
import {
  COMPOSIO_TOOLKITS,
  composioConnections,
  composioMode,
  disconnectComposioToolkit,
  isComposioConfigured,
  startComposioConnection,
} from "../lib/composio";

const connectRequest = z.object({
  toolkit: z.string().trim().min(1).max(40),
});

/** App connectors powered by Composio. */
export function registerIntegrationRoutes(app: Express): void {
  app.get("/api/integrations/composio", apiRateLimiter, requireSessionAuth, async (req, res) => {
    res.set("Cache-Control", "no-store");
    if (!isComposioConfigured()) {
      return res.json({
        configured: false,
        mode: null,
        toolkits: COMPOSIO_TOOLKITS,
        connections: [],
      });
    }
    try {
      const user = req.user as User;
      const connections = await composioConnections(user.id, AbortSignal.timeout(15_000));
      return res.json({
        configured: true,
        mode: composioMode(),
        toolkits: COMPOSIO_TOOLKITS,
        connections,
      });
    } catch (error) {
      const message =
        error instanceof Error && error.message.trim()
          ? error.message.slice(0, 300)
          : "Could not load app connections.";
      console.error("[composio] status failed:", message);
      return res.status(502).json({
        configured: true,
        mode: composioMode(),
        toolkits: COMPOSIO_TOOLKITS,
        connections: [],
        message,
      });
    }
  });

  app.post(
    "/api/integrations/composio/connect",
    apiRateLimiter,
    requireSessionAuth,
    async (req, res) => {
      const parsed = connectRequest.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ message: "Choose an app to connect." });
      }
      if (!isComposioConfigured()) {
        return res.status(503).json({ message: "App connections are not configured yet." });
      }
      try {
        const user = req.user as User;
        const toolkit = COMPOSIO_TOOLKITS.find(
          (entry) => entry.id === parsed.data.toolkit,
        );
        if (!toolkit) {
          return res.status(400).json({ message: "That app is not supported." });
        }
        const callbackUrl = `${getPublicUrl(req)}/build/connectors?connected=${encodeURIComponent(
          toolkit.id,
        )}`;
        const link = await startComposioConnection(
          user.id,
          toolkit.id,
          callbackUrl,
          AbortSignal.timeout(25_000),
        );
        return res.json(link);
      } catch (error) {
        console.error(
          "[composio] connect failed:",
          error instanceof Error ? error.message : error,
        );
        return res.status(502).json({
          message:
            error instanceof Error && error.message.trim()
              ? error.message
              : "Could not start the app connection.",
        });
      }
    },
  );

  app.delete(
    "/api/integrations/composio/:toolkit",
    apiRateLimiter,
    requireSessionAuth,
    async (req, res) => {
      if (!isComposioConfigured()) {
        return res.status(503).json({ message: "App connections are not configured yet." });
      }
      const toolkit = String(req.params.toolkit ?? "").trim();
      try {
        const user = req.user as User;
        await disconnectComposioToolkit(
          user.id,
          toolkit,
          AbortSignal.timeout(20_000),
        );
        return res.json({ ok: true });
      } catch (error) {
        return res.status(400).json({
          message:
            error instanceof Error && error.message.trim()
              ? error.message
              : "Could not disconnect that app.",
        });
      }
    },
  );
}
