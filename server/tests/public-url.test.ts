import test from "node:test";
import assert from "node:assert/strict";

const keys = [
  "PUBLIC_URL",
  "REPLIT_DEV_DOMAIN",
  "REPLIT_DOMAINS",
  "REPLIT_DEPLOYMENT_ID",
  "REPL_SLUG",
  "REPL_OWNER",
] as const;

function mockRequest(host: string) {
  return {
    headers: {
      "x-forwarded-proto": "https",
      "x-forwarded-host": host,
    },
    protocol: "http",
    hostname: host,
    get: (name: string) => (name.toLowerCase() === "host" ? host : undefined),
  } as any;
}

test("dev links stay on the live Replit host instead of a stale PUBLIC_URL", async () => {
  const { getPublicUrl } = await import("../routes/helpers");
  const saved = Object.fromEntries(keys.map((key) => [key, process.env[key]]));
  const stale = "old-repl-00-abc.kirk.replit.dev";
  const live = "live-repl-00-xyz.kirk.replit.dev";

  try {
    process.env.PUBLIC_URL = `https://${stale}`;
    process.env.REPLIT_DEV_DOMAIN = live;
    delete process.env.REPLIT_DOMAINS;
    delete process.env.REPLIT_DEPLOYMENT_ID;

    assert.equal(getPublicUrl(mockRequest(live)), `https://${live}`);
    assert.equal(getPublicUrl(mockRequest("localhost:5000")), `https://${live}`);

    process.env.PUBLIC_URL = "https://askrocko.com";
    assert.equal(getPublicUrl(mockRequest("askrocko.com")), "https://askrocko.com");
  } finally {
    for (const key of keys) {
      if (saved[key] === undefined) delete process.env[key];
      else process.env[key] = saved[key];
    }
  }
});
