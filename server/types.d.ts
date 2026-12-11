import "express-session";

declare global {
  namespace Express {
    interface User {
      id: string;
      [key: string]: unknown;
    }
  }
}

declare module "express-serve-static-core" {
  interface Request {
    user?: Express.User;
    /** Community member identity, separate from product users. */
    subscriber?: import("@shared/schema").SubscriberAccount;
    /** Set when the request authenticated with an MCP API key or OAuth token. */
    mcpAuthType?: "api_key" | "oauth";
    mcpScope?: string;
    mcpAuthId?: string;
    /** Set when the request authenticated with a workspace REST API key. */
    workspaceApiKey?: {
      id: string;
      workspaceId: string;
      scopes: string[];
      createdByUserId: string | null;
    };
  }
}

declare module "express-session" {
  interface SessionData {
    /** Signed-in user id; resolved to `req.user` by attachSessionUser. */
    userId?: string;
    /** Account version at sign-in; a bumped account version signs the session out. */
    userVersion?: number;
    /** Signed-in community member account id; resolved by attachSessionSubscriber. */
    subscriberId?: string;
    /** Account version at sign-in; a bumped account version signs the session out. */
    subscriberSessionVersion?: number;
    /** Double-submit CSRF token minted by the server middleware. */
    csrfToken?: string;
    /** Live login challenge started by this browser session. */
    loginChallengeId?: string;
    /** Set only after the admin email code is verified; required by requireStaff. */
    adminVerifiedAt?: number;
    /** Sliding idle timestamp for the 5-minute admin timeout. */
    adminLastSeenAt?: number;
    /** Single-use GitHub App install state for Rocko Code. */
    codeGithubState?: { value: string; expiresAt: number };
  }
}

declare module "qrcode" {
  export function toDataURL(text: string, options?: { width?: number; margin?: number }): Promise<string>;
}
