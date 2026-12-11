import { createHmac, timingSafeEqual } from "node:crypto";
import { codeTokenSecret } from "./config";

const TICKET_TTL_MS = 10 * 60_000;

export interface CodeTerminalTicket {
  workspaceId: string;
  userId: string;
  expiresAt: number;
}

function secret(): string {
  return codeTokenSecret();
}

function sign(value: string): string {
  return createHmac("sha256", secret()).update(value).digest("base64url");
}

/**
 * Short-lived ticket that authorises one terminal socket. The socket cannot
 * carry a session cookie, so the ticket proves "this user owns this
 * workspace" without exposing the browser session.
 */
export function issueCodeTerminalTicket(
  workspaceId: string,
  userId: string,
  ttlMs = TICKET_TTL_MS,
): { ticket: string; expiresAt: number } {
  const expiresAt = Date.now() + ttlMs;
  const body = `v1.${workspaceId}.${userId}.${expiresAt}`;
  return { ticket: `${body}.${sign(`terminal:${body}`)}`, expiresAt };
}

export function verifyCodeTerminalTicket(
  ticket: string,
): CodeTerminalTicket | null {
  const parts = ticket.split(".");
  if (parts.length !== 5 || parts[0] !== "v1") return null;
  const [, workspaceId, userId, expiresAtText, signature] = parts;
  const expiresAt = Number.parseInt(expiresAtText, 10);
  if (!workspaceId || !userId || !Number.isFinite(expiresAt)) return null;
  if (expiresAt < Date.now()) return null;
  const body = `v1.${workspaceId}.${userId}.${expiresAtText}`;
  const expected = sign(`terminal:${body}`);
  const left = Buffer.from(signature);
  const right = Buffer.from(expected);
  if (left.length !== right.length) return null;
  if (!timingSafeEqual(left, right)) return null;
  return { workspaceId, userId, expiresAt };
}
