import type { Express, Request } from "express";
import type { User } from "@shared/schema";
import { apiRateLimiter, requireSessionAuth } from "./helpers";
import {
  authorizeOAuthClient,
  createOAuthAuthorizationCode,
  exchangeOAuthCode,
  getOAuthGrant,
  isAllowedOAuthRedirect,
  isKnownOAuthClient,
  isPublicOAuthClient,
  listOAuthConnections,
  normalizeOAuthScope,
  oauthClientId,
  oauthClientLabel,
  oauthIssuer,
  refreshOAuthTokens,
  revokeOAuthConnection,
  setOAuthGrant,
} from "../lib/mcp/oauth";
import { isPkceCodeChallenge } from "../lib/mcp/oauth-clients";

function bodyString(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function basicCredentials(req: Request): { clientId: string; clientSecret: string } {
  const authorization = req.headers.authorization;
  if (!authorization || !authorization.toLowerCase().startsWith("basic ")) {
    return { clientId: "", clientSecret: "" };
  }
  try {
    const decoded = Buffer.from(authorization.slice(6).trim(), "base64").toString("utf8");
    const separator = decoded.indexOf(":");
    if (separator < 0) return { clientId: "", clientSecret: "" };
    return {
      clientId: decoded.slice(0, separator),
      clientSecret: decoded.slice(separator + 1),
    };
  } catch {
    return { clientId: "", clientSecret: "" };
  }
}

function redirectWithParams(
  redirectUri: string,
  params: Record<string, string | null | undefined>,
): string {
  const url = new URL(redirectUri);
  for (const [key, value] of Object.entries(params)) {
    if (value) url.searchParams.set(key, value);
  }
  return url.toString();
}

/**
 * OAuth 2.0 provider for the ChatGPT plugin. The user signs in to Rocko,
 * approves the request, and ChatGPT exchanges the code for a bearer token.
 */
export function registerOAuthRoutes(app: Express): void {
  app.get("/api/oauth/grants", apiRateLimiter, requireSessionAuth, async (req, res) => {
    try {
      const user = req.user as User;
      const clientId = bodyString(req.query.clientId) || oauthClientId();
      if (!isKnownOAuthClient(clientId)) {
        return res.status(404).json({ message: "Unknown OAuth client" });
      }
      return res.json({
        clientId,
        client: oauthClientLabel(clientId),
        allowed: await getOAuthGrant(user.id, clientId),
      });
    } catch (err) {
      console.error("[oauth] grant load failed:", err);
      return res.status(500).json({ message: "Failed to load integration" });
    }
  });

  app.put("/api/oauth/grants", apiRateLimiter, requireSessionAuth, async (req, res) => {
    try {
      const user = req.user as User;
      const clientId = bodyString(req.body?.clientId) || oauthClientId();
      const allowed = Boolean(req.body?.allowed);
      if (!isKnownOAuthClient(clientId)) {
        return res.status(404).json({ message: "Unknown OAuth client" });
      }
      await setOAuthGrant(user.id, clientId, allowed);
      return res.json({ clientId, client: oauthClientLabel(clientId), allowed });
    } catch (err) {
      console.error("[oauth] grant save failed:", err);
      return res.status(500).json({ message: "Failed to update integration" });
    }
  });

  app.get("/api/oauth/connections", apiRateLimiter, requireSessionAuth, async (req, res) => {
    try {
      const user = req.user as User;
      return res.json({ connections: await listOAuthConnections(user.id) });
    } catch (err) {
      console.error("[oauth] connections load failed:", err);
      return res.status(500).json({ message: "Failed to load connections" });
    }
  });

  app.delete(
    "/api/oauth/connections/:id",
    apiRateLimiter,
    requireSessionAuth,
    async (req, res) => {
      try {
        const user = req.user as User;
        const revoked = await revokeOAuthConnection(user.id, String(req.params.id));
        if (!revoked) return res.status(404).json({ message: "Connection not found" });
        return res.json({ ok: true });
      } catch (err) {
        console.error("[oauth] connection revoke failed:", err);
        return res.status(500).json({ message: "Failed to revoke connection" });
      }
    },
  );

  app.post("/api/oauth/authorize", apiRateLimiter, requireSessionAuth, async (req, res) => {
    try {
      const user = req.user as User;
      const responseType = bodyString(req.body?.response_type);
      const clientId = bodyString(req.body?.client_id);
      const redirectUri = bodyString(req.body?.redirect_uri);
      const state = bodyString(req.body?.state).slice(0, 500);
      const scope = normalizeOAuthScope(bodyString(req.body?.scope) || undefined);
      const codeChallenge = bodyString(req.body?.code_challenge);
      const codeChallengeMethod = bodyString(req.body?.code_challenge_method).toUpperCase();

      if (responseType !== "code") {
        return res.status(400).json({ error: "unsupported_response_type" });
      }
      if (!isKnownOAuthClient(clientId)) {
        return res.status(400).json({ error: "invalid_client" });
      }
      if (!isAllowedOAuthRedirect(redirectUri)) {
        return res.status(400).json({ error: "invalid_redirect_uri" });
      }
      if (!scope) {
        return res.status(400).json({ error: "invalid_scope" });
      }
      if (codeChallenge) {
        if (codeChallengeMethod !== "S256" || !isPkceCodeChallenge(codeChallenge)) {
          return res.status(400).json({ error: "invalid_request" });
        }
      } else if (isPublicOAuthClient(clientId)) {
        return res.status(400).json({ error: "invalid_request" });
      }

      const code = await createOAuthAuthorizationCode({
        userId: user.id,
        clientId,
        redirectUri,
        scope,
        codeChallenge: codeChallenge || undefined,
        codeChallengeMethod: codeChallenge ? "S256" : undefined,
      });
      await setOAuthGrant(user.id, clientId, true);
      return res.json({
        redirectUrl: redirectWithParams(redirectUri, {
          code,
          state,
          iss: oauthIssuer(),
        }),
      });
    } catch (err) {
      console.error("[oauth] authorize failed:", err);
      return res.status(500).json({ error: "server_error" });
    }
  });

  app.post("/api/oauth/deny", apiRateLimiter, requireSessionAuth, async (req, res) => {
    try {
      const clientId = bodyString(req.body?.client_id);
      const redirectUri = bodyString(req.body?.redirect_uri);
      const state = bodyString(req.body?.state).slice(0, 500);
      if (!isKnownOAuthClient(clientId) || !isAllowedOAuthRedirect(redirectUri)) {
        return res.status(400).json({ error: "invalid_request" });
      }
      return res.json({
        redirectUrl: redirectWithParams(redirectUri, {
          error: "access_denied",
          state,
          iss: oauthIssuer(),
        }),
      });
    } catch (err) {
      console.error("[oauth] deny failed:", err);
      return res.status(500).json({ error: "server_error" });
    }
  });

  app.post("/api/oauth/token", apiRateLimiter, async (req, res) => {
    res.set("Cache-Control", "no-store");
    res.set("Pragma", "no-cache");
    try {
      const basic = basicCredentials(req);
      const grantType = bodyString(req.body?.grant_type);
      const clientId = bodyString(req.body?.client_id) || basic.clientId;
      const clientSecret = bodyString(req.body?.client_secret) || basic.clientSecret;

      if (!authorizeOAuthClient(clientId, clientSecret)) {
        return res.status(401).json({ error: "invalid_client" });
      }

      if (grantType === "authorization_code") {
        const code = bodyString(req.body?.code);
        const redirectUri = bodyString(req.body?.redirect_uri);
        const codeVerifier = bodyString(req.body?.code_verifier);
        if (!code || !redirectUri) {
          return res.status(400).json({ error: "invalid_request" });
        }
        const tokens = await exchangeOAuthCode({
          code,
          clientId,
          clientSecret,
          redirectUri,
          codeVerifier: codeVerifier || undefined,
        });
        if (!tokens) return res.status(400).json({ error: "invalid_grant" });
        return res.json(tokens);
      }

      if (grantType === "refresh_token") {
        const refreshToken = bodyString(req.body?.refresh_token);
        if (!refreshToken) return res.status(400).json({ error: "invalid_request" });
        const tokens = await refreshOAuthTokens({
          refreshToken,
          clientId,
          clientSecret,
        });
        if (!tokens) return res.status(400).json({ error: "invalid_grant" });
        return res.json(tokens);
      }

      return res.status(400).json({ error: "unsupported_grant_type" });
    } catch (err) {
      console.error("[oauth] token exchange failed:", err);
      return res.status(500).json({ error: "server_error" });
    }
  });
}
