import type { NextFunction, Request, Response } from "express";
import { lookupMcpKey, touchMcpKey } from "./lib/mcp/keys";
import { lookupOAuthAccessToken } from "./lib/mcp/oauth";
import { storage } from "./storage";

/**
 * The ChatGPT connector only needs workspace reads and creation plus waitlist
 * creation and status changes. OAuth tokens are rejected everywhere else, so a
 * leaked token cannot read the account API key, billing, sessions, or
 * close/delete records.
 */
const OAUTH_ALLOWED: { method: string; pattern: RegExp }[] = [
  { method: "GET", pattern: /^\/api\/projects$/ },
  { method: "POST", pattern: /^\/api\/projects$/ },
  { method: "GET", pattern: /^\/api\/waitlists$/ },
  { method: "GET", pattern: /^\/api\/waitlists\/[^/]+\/subscribers$/ },
  { method: "GET", pattern: /^\/api\/projects\/waitlist-stats$/ },
  { method: "POST", pattern: /^\/api\/waitlists$/ },
  { method: "PATCH", pattern: /^\/api\/waitlists\/[^/]+\/status$/ },
];

/** OAuth routes that change data and therefore need the `write` scope. */
const OAUTH_WRITE_ALLOWED: { method: string; pattern: RegExp }[] = [
  { method: "POST", pattern: /^\/api\/projects$/ },
  { method: "POST", pattern: /^\/api\/waitlists$/ },
  { method: "PATCH", pattern: /^\/api\/waitlists\/[^/]+\/status$/ },
];

function isOAuthAllowed(req: Request): boolean {
  const method = req.method.toUpperCase();
  return OAUTH_ALLOWED.some(
    (rule) => rule.method === method && rule.pattern.test(req.path),
  );
}

function isOAuthWrite(req: Request): boolean {
  const method = req.method.toUpperCase();
  return OAUTH_WRITE_ALLOWED.some(
    (rule) => rule.method === method && rule.pattern.test(req.path),
  );
}

/**
 * The MCP server's tools only need these workspace reads and writes, waitlist
 * writes and Stack launch writes. An API key must not become a full-account
 * bearer token if it leaks.
 */
const API_KEY_ALLOWED: { method: string; pattern: RegExp }[] = [
  ...OAUTH_ALLOWED,
  { method: "GET", pattern: /^\/api\/featured\/choices$/ },
  { method: "POST", pattern: /^\/api\/featured\/launches$/ },
  { method: "GET", pattern: /^\/api\/featured\/mine\/[^/]+$/ },
  { method: "PUT", pattern: /^\/api\/featured\/mine\/[^/]+$/ },
  { method: "DELETE", pattern: /^\/api\/featured\/mine\/[^/]+$/ },
];

function isApiKeyAllowed(req: Request): boolean {
  const method = req.method.toUpperCase();
  return API_KEY_ALLOWED.some(
    (rule) => rule.method === method && rule.pattern.test(req.path),
  );
}

function bearerToken(req: Request): string {
  const authorization = req.headers.authorization;
  return typeof authorization === "string" &&
    authorization.toLowerCase().startsWith("bearer ")
    ? authorization.slice(7).trim()
    : "";
}

/**
 * Resolves an MCP API key or ChatGPT OAuth access token into `req.user` for API
 * requests made by remote clients. Session auth wins when both are present.
 */
export async function attachApiKeyUser(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  if (req.user) return next();

  const bearer = bearerToken(req);
  const headerKey = req.headers["x-api-key"];
  const queryKey = typeof req.query.key === "string" ? req.query.key.trim() : "";
  const key = bearer || (typeof headerKey === "string" ? headerKey.trim() : "") || queryKey;
  if (!key) return next();

  try {
    if (key.startsWith("wmcp_oat_")) {
      const token = await lookupOAuthAccessToken(key);
      if (!token) return next();
      if (!isOAuthAllowed(req)) {
        res.status(403).json({
          message: "This OAuth connection is limited to the ChatGPT plugin endpoints",
        });
        return;
      }
      if (isOAuthWrite(req)) {
        const scopes = token.scope.split(/\s+/).filter(Boolean);
        if (!scopes.includes("write")) {
          res.status(403).json({
            message: "This connection only has read access. Reconnect to allow waitlist changes.",
          });
          return;
        }
      }
      const user = await storage.getUserById(token.userId);
      if (!user || user.accountStatus !== "active") return next();
      req.user = user as unknown as Express.User;
      req.mcpAuthType = "oauth";
      req.mcpAuthId = token.id;
      req.mcpScope = token.scope;
      return next();
    }

    const record = await lookupMcpKey(key);
    if (!record) return next();
    if (!isApiKeyAllowed(req)) {
      res.status(403).json({
        message: "This API key is limited to the MCP tool endpoints",
      });
      return;
    }
    const user = await storage.getUserById(record.userId);
    if (!user || user.accountStatus !== "active") return next();
    req.user = user as unknown as Express.User;
    req.mcpAuthType = "api_key";
    req.mcpAuthId = record.id;
    req.mcpScope = "read write";
    touchMcpKey(record.id);
  } catch (error) {
    console.error("[mcp-auth] credential lookup failed:", error);
  }
  next();
}
