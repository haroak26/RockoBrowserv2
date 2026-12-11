import { createHmac, randomBytes, timingSafeEqual } from "crypto";
import type { SubscriberAccount } from "@shared/schema";
import { getMemberAccountById } from "./member/accounts";

/**
 * Compact, signed tokens for widget sessions.
 *
 * The embed usually runs on a customer's own origin, where the community
 * session cookie is not available. After an in-widget sign-in we hand the
 * browser a token it can send on the widget's public API calls, without
 * exposing raw account ids or relying on third-party cookies.
 */

const TOKEN_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const FALLBACK_SECRET = randomBytes(32).toString("hex");

type TokenPayload = {
  /** subscriber account id */
  aid: string;
  /** community id */
  cid: string;
  /** session version at issue time */
  sv: number;
  /** expiry, milliseconds since epoch */
  exp: number;
};

function secret(): string {
  return (
    process.env.WIDGET_AUTH_SECRET?.trim() ||
    process.env.SESSION_SECRET?.trim() ||
    FALLBACK_SECRET
  );
}

function sign(value: string): string {
  return createHmac("sha256", secret()).update(value).digest("base64url");
}

function encode(payload: TokenPayload): string {
  const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
  return `${body}.${sign(body)}`;
}

function decode(token: string): TokenPayload | null {
  const [body, signature] = token.split(".");
  if (!body || !signature) return null;
  const expected = sign(body);
  const left = Buffer.from(signature);
  const right = Buffer.from(expected);
  if (left.length !== right.length || !timingSafeEqual(left, right)) return null;
  try {
    const payload = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as TokenPayload;
    if (
      typeof payload.aid !== "string" ||
      typeof payload.cid !== "string" ||
      typeof payload.exp !== "number" ||
      payload.exp < Date.now()
    ) {
      return null;
    }
    return payload;
  } catch {
    return null;
  }
}

export function signWidgetAuthToken(account: SubscriberAccount, communityId: string): string {
  return encode({
    aid: account.id,
    cid: communityId,
    sv: account.sessionVersion ?? 0,
    exp: Date.now() + TOKEN_TTL_MS,
  });
}

/** Resolves a widget token to a live account for the expected community. */
export async function resolveWidgetAuthToken(
  token: string | null | undefined,
  communityId: string,
): Promise<SubscriberAccount | null> {
  if (!token) return null;
  const payload = decode(token);
  if (!payload || payload.cid !== communityId) return null;
  const account = await getMemberAccountById(payload.aid);
  if (!account || account.status !== "active" || account.communityId !== communityId) return null;
  if ((account.sessionVersion ?? 0) !== payload.sv) return null;
  return account;
}

/** Reads `Authorization: Bearer …` from a request. */
export function readWidgetBearer(header: string | undefined): string | null {
  const raw = String(header ?? "").trim();
  if (!/^bearer\s+/i.test(raw)) return null;
  return raw.replace(/^bearer\s+/i, "").trim() || null;
}
