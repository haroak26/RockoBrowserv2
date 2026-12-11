import type { Express, Request, Response } from "express";
import { z } from "zod";
import { storage } from "../storage";
import type { User } from "@shared/schema";
import {
  API_KEY_SCOPES,
  DEFAULT_API_KEY_EXPIRY_DAYS,
  MAX_API_KEY_EXPIRY_DAYS,
  createApiKey,
  getWorkspacePlan,
  listApiKeysForWorkspace,
  planAllowsApiAccess,
  revokeApiKey,
  type ApiKeyScope,
} from "../lib/api-keys";
import { apiRateLimiter, audit, requireSessionAuth } from "./helpers";

const createKeySchema = z.object({
  name: z.string().trim().min(1, "Add a name").max(60),
  scopes: z.array(z.enum(API_KEY_SCOPES)).min(1).default(["read"]),
  expiresInDays: z
    .number()
    .int()
    .min(7)
    .max(MAX_API_KEY_EXPIRY_DAYS)
    .default(DEFAULT_API_KEY_EXPIRY_DAYS),
});

function normalizeScopes(scopes: ApiKeyScope[]): ApiKeyScope[] {
  const set = new Set<ApiKeyScope>(scopes);
  if (set.has("write")) set.add("read");
  return API_KEY_SCOPES.filter((scope) => set.has(scope));
}

async function requireKeyManager(req: Request, res: Response): Promise<{
  projectId: string;
  userId: string;
} | null> {
  const user = req.user as User | undefined;
  if (!user) {
    res.status(401).json({ message: "Sign in to continue" });
    return null;
  }
  const projectId = String(req.params.projectId ?? "");
  const access = await storage.canAccessProject(user.id, projectId);
  if (!access.allowed) {
    res.status(403).json({ message: "Access denied" });
    return null;
  }
  if (!access.role || !["owner", "admin"].includes(access.role)) {
    res.status(403).json({ message: "Only workspace owners and admins can manage API keys" });
    return null;
  }
  return { projectId, userId: user.id };
}

export function registerApiKeyRoutes(app: Express): void {
  app.get(
    "/api/workspaces/:projectId/api-keys",
    apiRateLimiter,
    requireSessionAuth,
    async (req, res) => {
      try {
        const manager = await requireKeyManager(req, res);
        if (!manager) return;
        const plan = await getWorkspacePlan(manager.projectId);
        return res.json({
          keys: await listApiKeysForWorkspace(manager.projectId),
          plan,
          apiAccess: planAllowsApiAccess(plan),
        });
      } catch (error) {
        console.error("[api-keys] list failed:", error);
        return res.status(500).json({ message: "Could not load API keys" });
      }
    },
  );

  app.post(
    "/api/workspaces/:projectId/api-keys",
    apiRateLimiter,
    requireSessionAuth,
    async (req, res) => {
      try {
        const manager = await requireKeyManager(req, res);
        if (!manager) return;
        const parsed = createKeySchema.safeParse(req.body);
        if (!parsed.success) {
          return res.status(400).json({ message: parsed.error.errors[0].message });
        }
        const plan = await getWorkspacePlan(manager.projectId);
        if (!planAllowsApiAccess(plan)) {
          return res.status(403).json({
            code: "plan_required",
            message: "API access is available on the Basic and Business plans.",
          });
        }
        const result = await createApiKey({
          workspaceId: manager.projectId,
          name: parsed.data.name,
          scopes: normalizeScopes(parsed.data.scopes),
          expiresInDays: parsed.data.expiresInDays,
          createdByUserId: manager.userId,
        });
        audit(req, "api_key.created", `Created API key "${parsed.data.name}"`);
        return res.status(201).json({ key: result.key, apiKey: result.record });
      } catch (error) {
        console.error("[api-keys] create failed:", error);
        return res.status(500).json({ message: "Could not create the API key" });
      }
    },
  );

  app.delete(
    "/api/workspaces/:projectId/api-keys/:keyId",
    apiRateLimiter,
    requireSessionAuth,
    async (req, res) => {
      try {
        const manager = await requireKeyManager(req, res);
        if (!manager) return;
        const revoked = await revokeApiKey(manager.projectId, String(req.params.keyId));
        if (!revoked) {
          return res.status(404).json({ message: "API key not found or already revoked" });
        }
        audit(req, "api_key.revoked", "Revoked an API key");
        return res.json({ ok: true });
      } catch (error) {
        console.error("[api-keys] revoke failed:", error);
        return res.status(500).json({ message: "Could not revoke the API key" });
      }
    },
  );
}
