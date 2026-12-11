/**
 * In-house auth client (/api/auth/v2).
 *
 * Passwords are verified against the local credential store; sessions are the
 * same httpOnly session cookie as the rest of the API.
 *
 * The global fetch wrapper (lib/fetch.ts) injects the CSRF header, so every
 * mutation below is protected.
 */

import type { FirstMemberCelebration } from "@shared/milestones";
import type { AccountKind } from "@shared/accounts";

const V2_BASE = "/api/auth/v2";

export type AuthV2User = {
  id: string;
  publicUserId: string;
  username: string;
  email: string;
  displayName: string | null;
  avatarUrl: string | null;
  emailVerified: boolean;
  onboardingStep: number;
  accountKind?: AccountKind;
  hasPassword: boolean;
  authProvider: "local";
  firstMemberCelebration?: FirstMemberCelebration | null;
  [key: string]: unknown;
};

export type AuthV2LoginResult =
  | { kind: "success"; user: AuthV2User }
  | { kind: "totp"; challengeId: string; expiresInSeconds: number }
  | {
      kind: "email-verification";
      challengeId: string;
      email: string;
      expiresInSeconds: number;
    }
  | { kind: "staff"; challengeId: string; expiresInSeconds: number };

export class AuthV2Error extends Error {
  status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = "AuthV2Error";
    this.status = status;
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${V2_BASE}${path}`, {
    ...init,
    credentials: "include",
    headers: {
      ...(init?.body ? { "content-type": "application/json" } : {}),
      ...(init?.headers as Record<string, string> | undefined),
    },
  });
  const text = await res.text();
  let payload: unknown = null;
  if (text) {
    try {
      payload = JSON.parse(text);
    } catch {
      payload = null;
    }
  }
  if (!res.ok) {
    let message = res.statusText || "Request failed";
    if (payload && typeof payload === "object" && "message" in payload) {
      const raw = (payload as { message?: unknown }).message;
      if (raw != null) message = String(raw);
    }
    throw new AuthV2Error(res.status, message);
  }
  return payload as T;
}

function post<T>(path: string, body?: unknown): Promise<T> {
  return request<T>(path, { method: "POST", body: body === undefined ? undefined : JSON.stringify(body) });
}

export function v2Signup(input: {
  name?: string;
  username?: string;
  email: string;
  password: string;
  accountKind?: AccountKind;
}) {
  return post<{ ok: true; email: string; emailSent: boolean; accountKind?: AccountKind; session: unknown }>("/signup", {
    ...(input.name?.trim() ? { name: input.name.trim() } : {}),
    ...(input.username?.trim() ? { username: input.username.trim().toLowerCase() } : {}),
    email: input.email.trim().toLowerCase(),
    password: input.password,
    ...(input.accountKind ? { accountKind: input.accountKind } : {}),
  });
}

export function v2VerifyEmail(email: string, code: string) {
  return post<Record<string, unknown>>("/verify-email", { email, code });
}

export function v2ResendVerification(email: string) {
  return post<{ ok: true; emailSent: boolean }>("/resend-verification", { email });
}

export function v2GetVerificationSession(email: string) {
  return request<{ email: string; currentStep: string; emailVerificationStatus: string }>(
    `/verification-session?email=${encodeURIComponent(email)}`,
  );
}

export async function v2Login(email: string, password: string): Promise<AuthV2LoginResult> {
  const res = await fetch(`${V2_BASE}/login`, {
    method: "POST",
    credentials: "include",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email, password }),
  });
  const payload = (await res.json().catch(() => null)) as Record<string, unknown> | null;
  if (res.status === 200 && payload) {
    return { kind: "success", user: payload as AuthV2User };
  }
  if (res.status === 202 && payload?.requiresStaffVerification) {
    return {
      kind: "staff",
      challengeId: String(payload.challengeId),
      expiresInSeconds: Number(payload.expiresInSeconds ?? 600),
    };
  }
  if (res.status === 202 && payload?.requiresTwoFactor) {
    if (payload.totpChallenge) {
      return {
        kind: "totp",
        challengeId: String(payload.challengeId),
        expiresInSeconds: Number(payload.expiresInSeconds ?? 300),
      };
    }
    return {
      kind: "email-verification",
      challengeId: String(payload.challengeId),
      email: String(payload.email ?? email),
      expiresInSeconds: Number(payload.expiresInSeconds ?? 600),
    };
  }
  throw new AuthV2Error(res.status, String(payload?.message ?? "Invalid email or password"));
}

/** Internal ops challenge (10-digit emailed code), separate from user 2FA. */
export function v2VerifyStaffChallenge(challengeId: string, code: string) {
  return post<{ verified: true; user: AuthV2User; redirect: string }>("/login/staff/verify", {
    challengeId,
    code,
  });
}

export function v2ResendStaffChallenge(challengeId: string) {
  return post<{ challengeId: string; expiresInSeconds: number }>("/login/staff/resend", { challengeId });
}

export function v2VerifyEmailChallenge(challengeId: string, code: string) {
  return post<{ verified: true }>("/login/2fa/verify", { challengeId, code });
}

export function v2ResendEmailChallenge(challengeId: string) {
  return post<{ challengeId: string }>("/login/2fa/resend", { challengeId });
}

export function v2VerifyTotp(challengeId: string, code: string) {
  return post<{ verified: true }>("/login/2fa/totp", { challengeId, code });
}

export function v2GetChallengeStatus(challengeId: string) {
  return post<{ verified: boolean; user?: AuthV2User }>("/login/2fa/status", { challengeId });
}

export function v2Logout() {
  return post<{ message: string }>("/logout");
}

export function v2ForgotPassword(email: string) {
  return post<{ message: string }>("/forgot-password", { email });
}

export function v2ResetPassword(token: string, password: string) {
  return post<{ message: string }>("/reset-password", { token, password });
}

export function v2Me() {
  return request<AuthV2User>("/me");
}

/** Emails a 4-digit code that confirms a password change from account settings. */
export function v2RequestPasswordChangeCode() {
  return post<{ challengeId: string; email: string; expiresInSeconds: number }>(
    "/me/password/code",
  );
}

/** Verifies the emailed code and sets the new password in one step. */
export function v2VerifyPasswordChangeCode(challengeId: string, code: string, newPassword: string) {
  return post<{ message: string }>("/me/password/verify", { challengeId, code, newPassword });
}

/** Emails a reset link so the user can set a new password without the old one. */
export function v2RequestPasswordReset() {
  return post<{ message: string }>("/me/password/reset");
}

export function v2DisableTotp(password: string) {
  return post<{ success: true }>("/me/2fa/totp/disable", { password });
}

export function v2LinkPassword(password: string) {
  return post<{ message: string }>("/me/link-password", { password });
}
