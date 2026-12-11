import { createHmac, timingSafeEqual } from "node:crypto";
import type { ComputerControl } from "../../../../shared/rockbot/events";

const TOKEN_TTL_MS = 30 * 60_000;

interface ComputerTokenPayload {
  chatId: string;
  sessionId: string;
  ownerKey: string;
  control: ComputerControl;
  exp: number;
}

function secret(): string {
  return (
    process.env.ROCKO_COMPUTER_TOKEN_SECRET ||
    process.env.SESSION_SECRET ||
    process.env.ENCRYPTION_KEY ||
    "rocko-computer-dev-secret"
  ).trim();
}

function sign(payload: string): string {
  return createHmac("sha256", secret())
    .update(`rocko-computer:${payload}`)
    .digest("base64url");
}

export function signComputerToken(input: {
  chatId: string;
  sessionId: string;
  ownerKey: string;
  control?: ComputerControl;
  ttlMs?: number;
}): string {
  const payload: ComputerTokenPayload = {
    chatId: input.chatId,
    sessionId: input.sessionId,
    ownerKey: input.ownerKey,
    control: input.control === "user" ? "user" : "agent",
    exp: Date.now() + (input.ttlMs ?? TOKEN_TTL_MS),
  };
  const body = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  return `${body}.${sign(body)}`;
}

export function verifyComputerToken(
  token: string,
): Omit<ComputerTokenPayload, "exp"> | null {
  const parts = token.split(".");
  if (parts.length !== 2) return null;
  const [body, signature] = parts;
  if (!body || !signature) return null;
  const expected = sign(body);
  const left = Buffer.from(signature);
  const right = Buffer.from(expected);
  if (left.length !== right.length) return null;
  if (!timingSafeEqual(left, right)) return null;
  try {
    const parsed = JSON.parse(
      Buffer.from(body, "base64url").toString("utf8"),
    ) as Partial<ComputerTokenPayload>;
    if (
      typeof parsed.chatId !== "string" ||
      typeof parsed.sessionId !== "string" ||
      typeof parsed.ownerKey !== "string" ||
      (parsed.control !== "agent" && parsed.control !== "user") ||
      typeof parsed.exp !== "number" ||
      parsed.exp < Date.now()
    ) {
      return null;
    }
    return {
      chatId: parsed.chatId,
      sessionId: parsed.sessionId,
      ownerKey: parsed.ownerKey,
      control: parsed.control === "user" ? "user" : "agent",
    };
  } catch {
    return null;
  }
}
