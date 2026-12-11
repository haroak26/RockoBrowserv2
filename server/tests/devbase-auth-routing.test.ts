import test from "node:test";
import assert from "node:assert/strict";
import {
  authFlowFromPath,
  authPagePath,
  postAuthDestination,
} from "../../client/src/lib/auth-hosts";
import { signupSchema } from "@shared/schema";

test("WaitBase auth uses a distinct URL structure", () => {
  assert.equal(authFlowFromPath("/auth/devbase/signup"), "devbase");
  assert.equal(authFlowFromPath("/auth/devbase/login"), "devbase");
  assert.equal(authFlowFromPath("/auth/signup"), "waitimo");
  assert.equal(authPagePath("signup", "devbase"), "/auth/devbase/signup");
  assert.equal(authPagePath("login", "devbase"), "/auth/devbase/login");
  assert.equal(authPagePath("signup", "waitimo"), "/auth/signup");
});

test("signup accepts WaitBase and Rocko account kinds", () => {
  const base = { email: "ada@example.com", password: "correct horse battery" };
  assert.equal(signupSchema.parse({ ...base, accountKind: "devbase" }).accountKind, "devbase");
  assert.equal(signupSchema.parse({ ...base, accountKind: "waitimo" }).accountKind, "waitimo");
  assert.equal(signupSchema.parse(base).accountKind, undefined);
});

test("WaitBase accounts return to the board; Rocko accounts onboard first", () => {
  assert.equal(
    postAuthDestination({ accountKind: "devbase", onboardingStep: 0 }, "/launch/1", "devbase"),
    "https://devbase.askrocko.com/launch/1",
  );
  assert.equal(
    postAuthDestination({ accountKind: "devbase", onboardingStep: 0 }, null, "devbase"),
    "https://devbase.askrocko.com/home",
  );
  assert.equal(
    postAuthDestination({ accountKind: "waitimo", onboardingStep: 0 }, "/launch/1", "devbase"),
    "/auth/onboarding",
  );
  assert.equal(
    postAuthDestination({ accountKind: "waitimo", onboardingStep: 5 }, "/top", "devbase"),
    "https://devbase.askrocko.com/top",
  );
  assert.equal(
    postAuthDestination({ accountKind: "waitimo", onboardingStep: 5 }, "/workspaces/home", "waitimo"),
    "/workspaces/home",
  );
});
