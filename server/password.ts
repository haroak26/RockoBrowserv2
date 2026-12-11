import { scrypt, randomBytes, timingSafeEqual } from "crypto";
import { promisify } from "util";
import type { User } from "@shared/schema";

const scryptAsync = promisify(scrypt);

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16).toString("hex");
  const buf = (await scryptAsync(password, salt, 64)) as Buffer;
  return `${buf.toString("hex")}.${salt}`;
}

export async function comparePasswords(supplied: string, stored: string): Promise<boolean> {
  if (!stored || !stored.includes(".")) return false;
  const [hashedPart, salt] = stored.split(".");
  if (!hashedPart || !salt) return false;
  const hashedBuf = Buffer.from(hashedPart, "hex");
  const suppliedBuf = (await scryptAsync(supplied, salt, 64)) as Buffer;
  return timingSafeEqual(hashedBuf, suppliedBuf);
}

const UNUSABLE_PASSWORD_PREFIXES = ["oauth_", "admin_"];

/** True when the row holds a real local password rather than a marker. */
export function isUsablePasswordHash(stored: string | null | undefined): boolean {
  if (!stored || !stored.includes(".")) return false;
  return !UNUSABLE_PASSWORD_PREFIXES.some((prefix) => stored.startsWith(prefix));
}

export async function verifyPasswordForUser(user: User, password: string): Promise<boolean> {
  if (!isUsablePasswordHash(user.password)) return false;
  return comparePasswords(password, user.password);
}
