import type { Express } from "express";
import { z } from "zod";
import type { User } from "@shared/schema";
import { apiRateLimiter, extractClientIp, requireSessionAuth } from "./helpers";
import {
  getMcpKeyForUser,
  revokeMcpKeyForUser,
  rotateMcpKeyForUser,
} from "../lib/mcp/keys";
import { storage } from "../storage";
import {
  createUserMcpServer,
  deleteUserMcpServer,
  listUserMcpServers,
  testUserMcpServer,
  updateUserMcpServer,
} from "../lib/mcp/user-servers";

const mcpServerInput = z.object({
  name: z.string().trim().max(60).optional(),
  url: z.string().trim().min(4).max(1_000),
  headers: z.record(z.string().max(2_000)).optional(),
  enabled: z.boolean().optional(),
});

const mcpServerPatch = z.object({
  name: z.string().trim().max(60).optional(),
  url: z.string().trim().min(4).max(1_000).optional(),
  headers: z.record(z.string().max(2_000)).optional(),
  enabled: z.boolean().optional(),
});

/**
 * Account-facing MCP credential management. The full key is returned only to
 * the signed-in owner; the MCP server itself receives it as a bearer token.
 */
export function registerMcpRoutes(app: Express): void {
  // ── External MCP servers Rocko can use ────────────────────────────────────
  app.get("/api/account/mcp-servers", apiRateLimiter, requireSessionAuth, async (req, res) => {
    try {
      res.set("Cache-Control", "no-store");
      const servers = await listUserMcpServers((req.user as User).id);
      return res.json({ servers });
    } catch (error) {
      console.error("[mcp] server list failed:", error);
      return res.status(500).json({ message: "Failed to load MCP servers" });
    }
  });

  app.post("/api/account/mcp-servers", apiRateLimiter, requireSessionAuth, async (req, res) => {
    const parsed = mcpServerInput.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ message: "Enter a name and a valid MCP server URL." });
    }
    try {
      const user = req.user as User;
      const server = await createUserMcpServer(user.id, parsed.data);
      void storage
        .createAuditLog(user.id, "mcp.server.create", `Added MCP server ${server.name}`, extractClientIp(req))
        .catch((error) => console.error("[mcp] audit log failed:", error));
      return res.status(201).json({ server });
    } catch (error) {
      return res.status(400).json({
        message: error instanceof Error ? error.message : "Failed to add MCP server",
      });
    }
  });

  app.put("/api/account/mcp-servers/:id", apiRateLimiter, requireSessionAuth, async (req, res) => {
    const parsed = mcpServerPatch.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ message: "Invalid MCP server update." });
    }
    try {
      const user = req.user as User;
      const server = await updateUserMcpServer(user.id, String(req.params.id), parsed.data);
      return res.json({ server });
    } catch (error) {
      return res.status(400).json({
        message: error instanceof Error ? error.message : "Failed to update MCP server",
      });
    }
  });

  app.delete("/api/account/mcp-servers/:id", apiRateLimiter, requireSessionAuth, async (req, res) => {
    try {
      const user = req.user as User;
      await deleteUserMcpServer(user.id, String(req.params.id));
      void storage
        .createAuditLog(user.id, "mcp.server.delete", "Removed an MCP server", extractClientIp(req))
        .catch((error) => console.error("[mcp] audit log failed:", error));
      return res.json({ ok: true });
    } catch (error) {
      return res.status(400).json({
        message: error instanceof Error ? error.message : "Failed to delete MCP server",
      });
    }
  });

  app.post(
    "/api/account/mcp-servers/:id/test",
    apiRateLimiter,
    requireSessionAuth,
    async (req, res) => {
      try {
        const user = req.user as User;
        const result = await testUserMcpServer(
          user.id,
          String(req.params.id),
          AbortSignal.timeout(15_000),
        );
        return res.json(result);
      } catch (error) {
        return res.status(400).json({
          message: error instanceof Error ? error.message : "Could not connect to this MCP server",
        });
      }
    },
  );

  // ── Rocko MCP key (for opencode and other clients) ─────────────────────
  app.get("/api/mcp/key", apiRateLimiter, requireSessionAuth, async (req, res) => {
    try {
      res.set("Cache-Control", "no-store");
      return res.json(await getMcpKeyForUser((req.user as User).id));
    } catch (err) {
      console.error("[mcp] key load failed:", err);
      return res.status(500).json({ message: "Failed to load MCP key" });
    }
  });

  app.post("/api/mcp/key", apiRateLimiter, requireSessionAuth, async (req, res) => {
    try {
      res.set("Cache-Control", "no-store");
      const user = req.user as User;
      const state = await rotateMcpKeyForUser(user.id);
      void storage
        .createAuditLog(
          user.id,
          "mcp.key.rotate",
          "Generated a new MCP API key",
          extractClientIp(req),
        )
        .catch((error) => console.error("[mcp] audit log failed:", error));
      return res.json(state);
    } catch (err) {
      console.error("[mcp] key rotate failed:", err);
      return res.status(500).json({ message: "Failed to generate MCP key" });
    }
  });

  app.delete("/api/mcp/key", apiRateLimiter, requireSessionAuth, async (req, res) => {
    try {
      res.set("Cache-Control", "no-store");
      const user = req.user as User;
      await revokeMcpKeyForUser(user.id);
      void storage
        .createAuditLog(
          user.id,
          "mcp.key.revoke",
          "Revoked the MCP API key",
          extractClientIp(req),
        )
        .catch((error) => console.error("[mcp] audit log failed:", error));
      return res.json({
        generated: false,
        key: null,
        prefix: null,
        url: null,
        createdAt: null,
        rotatedAt: null,
        lastUsedAt: null,
      });
    } catch (err) {
      console.error("[mcp] key revoke failed:", err);
      return res.status(500).json({ message: "Failed to revoke MCP key" });
    }
  });
}
