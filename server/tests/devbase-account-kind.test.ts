import test from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_ACCOUNT_KIND,
  WAITIMO_REQUIRED_CODE,
  accountKindFromSignupIntent,
  isDevbaseAccount,
  isRockoAccount,
  normalizeAccountKind,
} from "@shared/accounts";
import { requireRockoAccount } from "../lib/account/access";

function runGuard(user: unknown) {
  const req = { user } as Parameters<typeof requireRockoAccount>[0];
  let status = 0;
  let body: Record<string, unknown> | null = null;
  let next = false;
  const res = {
    status(code: number) {
      status = code;
      return this;
    },
    json(payload: Record<string, unknown>) {
      body = payload;
      return this;
    },
  } as unknown as Parameters<typeof requireRockoAccount>[1];
  requireRockoAccount(req, res, () => {
    next = true;
  });
  return { status, body, next };
}

test("account kind defaults to full Rocko access", () => {
  assert.equal(DEFAULT_ACCOUNT_KIND, "waitimo");
  assert.equal(normalizeAccountKind(undefined), "waitimo");
  assert.equal(normalizeAccountKind("nonsense"), "waitimo");
  assert.equal(normalizeAccountKind("devbase"), "devbase");
  assert.equal(isDevbaseAccount({ accountKind: "devbase" }), true);
  assert.equal(isRockoAccount({ accountKind: "devbase" }), false);
  assert.equal(isRockoAccount({ accountKind: "waitimo" }), true);
  assert.equal(isRockoAccount({}), true);
  assert.equal(accountKindFromSignupIntent("devbase"), "devbase");
  assert.equal(accountKindFromSignupIntent(" DEVBASE "), "devbase");
  assert.equal(accountKindFromSignupIntent("waitimo"), "waitimo");
  assert.equal(accountKindFromSignupIntent(undefined), "waitimo");
});

test("Rocko-only routes reject WaitBase accounts with an upgrade code", () => {
  const unauthenticated = runGuard(undefined);
  assert.equal(unauthenticated.next, false);
  assert.equal(unauthenticated.status, 401);

  const devbase = runGuard({ id: "u1", accountKind: "devbase" });
  assert.equal(devbase.next, false);
  assert.equal(devbase.status, 403);
  assert.equal(devbase.body?.code, WAITIMO_REQUIRED_CODE);

  const waitimo = runGuard({ id: "u2", accountKind: "waitimo" });
  assert.equal(waitimo.next, true);
  assert.equal(waitimo.status, 0);

  const legacy = runGuard({ id: "u3" });
  assert.equal(legacy.next, true);
});
