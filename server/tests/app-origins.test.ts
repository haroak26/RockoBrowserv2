import test from "node:test";
import assert from "node:assert/strict";
import { allowedAppOrigins } from "../lib/app-origins";

test("a published Replit deployment and its domains can call product auth", () => {
  const origins = allowedAppOrigins({
    PUBLIC_URL: "https://stale-repl-00-abc.kirk.replit.dev",
    REPLIT_DOMAINS: "rocko.haroak.replit.app, haroak.com",
    REPLIT_DEV_DOMAIN: "live-repl-00-xyz.kirk.replit.dev",
  } as NodeJS.ProcessEnv);

  assert.ok(origins.has("https://rocko.haroak.replit.app"));
  assert.ok(origins.has("https://haroak.com"));
  assert.ok(origins.has("https://www.haroak.com"));
  assert.ok(origins.has("https://live-repl-00-xyz.kirk.replit.dev"));
  assert.ok(!origins.has("https://customer.example.net"));
});

test("the fixed app allowlist keeps working off Replit", () => {
  const origins = allowedAppOrigins({
    PUBLIC_URL: "https://askrocko.com",
    APP_ORIGINS: "https://extra.example.com, https://haroak.com",
  } as NodeJS.ProcessEnv);

  assert.ok(origins.has("https://askrocko.com"));
  assert.ok(origins.has("https://www.askrocko.com"));
  assert.ok(origins.has("https://auth.askrocko.com"));
  assert.ok(origins.has("https://extra.example.com"));
  assert.ok(origins.has("https://haroak.com"));
  assert.ok(!origins.has("https://rocko.haroak.replit.app"));
});
