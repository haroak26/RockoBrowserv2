import test from "node:test";
import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { hashPassword, comparePasswords, isUsablePasswordHash, verifyPasswordForUser } from "../password";
import type { User } from "@shared/schema";

// Never hit a real mail provider from tests, and keep the dev fallbacks
// (codes logged to the console) active even when the shell exports
// NODE_ENV=production.
process.env.NODE_ENV = "test";
process.env.RESEND_API_KEY = "";
process.env.ROCKO_LOCAL_USER = "off";

const hasDb = Boolean(process.env.DATABASE_URL);

test("password hashing round-trips and rejects unusable markers", async () => {
  const hash = await hashPassword("correct horse battery staple");
  assert.notEqual(hash, "correct horse battery staple");
  assert.equal(await comparePasswords("correct horse battery staple", hash), true);
  assert.equal(await comparePasswords("wrong password", hash), false);
  assert.equal(await comparePasswords("anything", "not-a-hash"), false);
  assert.equal(await comparePasswords("anything", ""), false);

  assert.equal(isUsablePasswordHash(hash), true);
  assert.equal(isUsablePasswordHash(`oauth_${hash}`), false);
  assert.equal(isUsablePasswordHash(`admin_${hash}`), false);
  assert.equal(isUsablePasswordHash(null), false);

  const unusable = { password: `oauth_${hash}` } as User;
  assert.equal(await verifyPasswordForUser(unusable, "correct horse battery staple"), false);
});

test("signup → verify → login → 2FA → reset → logout", async (t) => {
  if (!hasDb) return t.skip("DATABASE_URL not set");

  const [{ default: express }, { default: session }, { attachSessionUser }, { registerAuthV2Routes }, { storage }] =
    await Promise.all([
      import("express"),
      import("express-session"),
      import("../auth"),
      import("../routes/auth-v2"),
      import("../storage"),
    ]);

  const app = express();
  app.use(express.json());
  app.use(
    session({
      secret: "auth-test-secret",
      resave: false,
      saveUninitialized: false,
      store: new session.MemoryStore(),
    }),
  );
  app.use(attachSessionUser);
  registerAuthV2Routes(app);

  const server: Server = app.listen(0);
  await new Promise<void>((resolve) => server.once("listening", resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  const email = `auth-test-${Date.now()}-${Math.random().toString(36).slice(2, 8)}@example.com`;
  const username = email.split("@")[0].replace(/[^a-z0-9]/g, "").slice(0, 24);
  const password = "correct horse battery staple";
  const newPassword = "a completely different passphrase";
  let userId: string | undefined;

  const post = (path: string, body: unknown, cookie?: string) =>
    fetch(`${base}${path}`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...(cookie ? { cookie } : {}),
      },
      body: JSON.stringify(body),
      redirect: "manual",
    });

  const sessionCookieOf = (res: Response): string | null => {
    const cookies = res.headers.getSetCookie();
    for (const cookie of cookies) {
      if (cookie.startsWith("connect.sid=")) return cookie.split(";")[0];
    }
    return null;
  };

  try {
    // Signup → unverified account with a 6-digit PIN.
    const signup = await post("/api/auth/v2/signup", {
      name: "Test User",
      username,
      email,
      password,
    });
    assert.equal(signup.status, 201);
    const created = await storage.getUserByEmail(email);
    assert.ok(created, "user row created");
    userId = created!.id;
    assert.equal(created!.emailVerified, false);
    assert.equal(created!.username, username);
    assert.equal(created!.displayName, "Test User");
    const code = created!.emailVerificationToken;
    assert.match(code ?? "", /^\d{6}$/);

    // Duplicate signup is rejected.
    const duplicate = await post("/api/auth/v2/signup", {
      name: "Test User",
      username,
      email,
      password,
    });
    assert.equal(duplicate.status, 409);

    // Password login before verification yields an email challenge, not a session.
    const earlyLogin = await post("/api/auth/v2/login", { email, password });
    assert.equal(earlyLogin.status, 202);
    const earlyBody = (await earlyLogin.json()) as Record<string, unknown>;
    assert.equal(earlyBody.requiresTwoFactor, true);
    assert.equal(earlyBody.requiresEmailVerification, true);
    const earlyCookie = sessionCookieOf(earlyLogin);
    assert.ok(earlyCookie, "starting a challenge binds it to this browser session");
    assert.equal(
      sessionCookieOf(await post("/api/auth/v2/login/2fa/resend", {
        challengeId: earlyBody.challengeId,
      })),
      null,
      "a challenge id from another browser cannot be resent",
    );

    const resendChallenge = await post(
      "/api/auth/v2/login/2fa/resend",
      { challengeId: earlyBody.challengeId },
      earlyCookie!,
    );
    assert.equal(resendChallenge.status, 200);
    const resendBody = (await resendChallenge.json()) as { challengeId: string };
    assert.notEqual(resendBody.challengeId, earlyBody.challengeId);

    // Wrong PIN fails, right PIN verifies and mints the session.
    const wrong = code === "000000" ? "111111" : "000000";
    const badVerify = await post("/api/auth/v2/verify-email", { email, code: wrong });
    assert.equal(badVerify.status, 400);

    const verify = await post("/api/auth/v2/verify-email", { email, code });
    assert.equal(verify.status, 200);
    const cookie = sessionCookieOf(verify);
    assert.ok(cookie, "verify-email sets a session cookie");

    // A verified email must never mint a session from an arbitrary code.
    const replay = await post("/api/auth/v2/verify-email", { email, code: "999999" });
    assert.equal(replay.status, 409);
    assert.equal(sessionCookieOf(replay), null, "verified emails need a real sign-in");

    const me = await fetch(`${base}/api/auth/v2/me`, { headers: { cookie: cookie! } });
    assert.equal(me.status, 200);
    const meBody = (await me.json()) as Record<string, unknown>;
    assert.equal(meBody.email, email);
    assert.equal(meBody.emailVerified, true);
    assert.equal(meBody.authProvider, "local");
    assert.equal("password" in meBody, false, "password never leaves the server");

    const anonymous = await fetch(`${base}/api/auth/v2/me`);
    assert.equal(anonymous.status, 401);

    // Logout destroys the session.
    const logout = await post("/api/auth/v2/logout", {}, cookie!);
    assert.equal(logout.status, 200);
    const afterLogout = await fetch(`${base}/api/auth/v2/me`, { headers: { cookie: cookie! } });
    assert.equal(afterLogout.status, 401);

    // Enabled TOTP gates the next login.
    const { generateTotp, generateTotpSecret } = await import("../totp");
    const secret = generateTotpSecret();
    await storage.updateUser(userId!, { totpSecret: secret, totpEnabled: true });
    const totpLogin = await post("/api/auth/v2/login", { email, password });
    assert.equal(totpLogin.status, 202);
    const totpBody = (await totpLogin.json()) as Record<string, unknown>;
    assert.equal(totpBody.totpChallenge, true);
    const challengeId = String(totpBody.challengeId);
    const totpCookie = sessionCookieOf(totpLogin);
    assert.ok(totpCookie, "the TOTP challenge is bound to this browser session");

    const foreignTotp = await post("/api/auth/v2/login/2fa/totp", {
      challengeId,
      code: generateTotp(secret),
    });
    assert.equal(foreignTotp.status, 400, "another browser cannot finish the challenge");

    const badTotp = await post(
      "/api/auth/v2/login/2fa/totp",
      { challengeId, code: "000000" },
      totpCookie!,
    );
    assert.equal(badTotp.status, 400);

    const totp = await post(
      "/api/auth/v2/login/2fa/totp",
      { challengeId, code: generateTotp(secret) },
      totpCookie!,
    );
    assert.equal(totp.status, 200);

    const status = await post(
      "/api/auth/v2/login/2fa/status",
      { challengeId },
      totpCookie!,
    );
    assert.equal(status.status, 200);
    const statusBody = (await status.json()) as Record<string, unknown>;
    assert.equal(statusBody.verified, true);
    assert.ok(statusBody.user, "challenge status returns the signed-in user");

    // Password change from account settings: email a 4-digit code, then rotate.
    const changeCookie = sessionCookieOf(status);
    assert.ok(changeCookie, "2FA status sets a session cookie");

    const originalLog = console.log;
    const logged: string[] = [];
    console.log = (...args: unknown[]) => {
      logged.push(args.map((arg) => String(arg)).join(" "));
    };
    let codeRequest: Response;
    try {
      codeRequest = await post("/api/auth/v2/me/password/code", {}, changeCookie!);
    } finally {
      console.log = originalLog;
    }
    assert.equal(codeRequest!.status, 200);
    const codeBody = (await codeRequest!.json()) as Record<string, unknown>;
    assert.match(String(codeBody.challengeId), /^[a-f0-9]{32}$/);
    assert.equal(codeBody.email, email);

    // Without a mail provider the route logs the code so the flow stays testable.
    const marker = `Password change code for ${email}: `;
    const codeLine = logged.find((entry) => entry.includes(marker));
    const emailedCode = codeLine?.slice(codeLine.indexOf(marker) + marker.length).trim();
    assert.match(emailedCode ?? "", /^\d{4}$/);

    const wrongCode = await post(
      "/api/auth/v2/me/password/verify",
      {
        challengeId: codeBody.challengeId,
        code: emailedCode === "0000" ? "1111" : "0000",
        newPassword: "a rotated passphrase",
      },
      changeCookie!,
    );
    assert.equal(wrongCode.status, 400);

    const change = await post(
      "/api/auth/v2/me/password/verify",
      {
        challengeId: codeBody.challengeId,
        code: emailedCode!,
        newPassword,
      },
      changeCookie!,
    );
    assert.equal(change.status, 200);

    // Password reset rotates the credential and revokes sessions.
    const forgot = await post("/api/auth/v2/forgot-password", { email });
    assert.equal(forgot.status, 200);
    const resettable = await storage.getUserByEmail(email);
    assert.match(resettable?.passwordResetToken ?? "", /^[a-f0-9]{64}$/);

    const reset = await post("/api/auth/v2/reset-password", {
      token: resettable!.passwordResetToken,
      password: newPassword,
    });
    assert.equal(reset.status, 200);

    const afterReset = await fetch(`${base}/api/auth/v2/me`, {
      headers: { cookie: changeCookie! },
    });
    assert.equal(afterReset.status, 401, "password reset revokes older sessions");

    const oldPassword = await post("/api/auth/v2/login", { email, password });
    assert.equal(oldPassword.status, 401);
    // TOTP is still enabled, so the new password lands on the 2FA challenge.
    const newLogin = await post("/api/auth/v2/login", { email, password: newPassword });
    assert.equal(newLogin.status, 202);
    const newLoginBody = (await newLogin.json()) as Record<string, unknown>;
    assert.equal(newLoginBody.totpChallenge, true);
  } finally {
    if (userId) await storage.deleteUser(userId).catch(() => {});
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
