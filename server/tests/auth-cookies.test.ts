import test from "node:test";
import assert from "node:assert/strict";
import express from "express";
import cookieParser from "cookie-parser";
import session from "express-session";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import {
  hostScopedCookieDomain,
  preferNewestAuthCookie,
  preferNewestAuthCookies,
} from "../lib/auth-cookies";

test("the newest duplicate session/CSRF cookie wins", () => {
  assert.equal(
    preferNewestAuthCookie(
      "connect.sid=host-only; XSRF-TOKEN=host-only; theme=dark; connect.sid=domain; XSRF-TOKEN=domain",
    ),
    "theme=dark; connect.sid=domain; XSRF-TOKEN=domain",
  );
});

test("a single cookie and unrelated duplicates are left alone", () => {
  assert.equal(
    preferNewestAuthCookie("connect.sid=only; theme=dark; theme=light"),
    "connect.sid=only; theme=dark; theme=light",
  );
});

function listen(app: express.Express): Promise<{ server: Server; base: string }> {
  const server: Server = app.listen(0);
  return new Promise((resolve) => {
    server.once("listening", () =>
      resolve({ server, base: `http://127.0.0.1:${(server.address() as AddressInfo).port}` }),
    );
  });
}

function close(server: Server): Promise<void> {
  return new Promise((resolve, reject) =>
    server.close((err) => (err ? reject(err) : resolve())),
  );
}

test("express cookie parsing sees the newest auth cookie", async () => {
  const app = express();
  app.use(preferNewestAuthCookies);
  app.use(cookieParser());
  app.get("/", (req, res) => res.json(req.cookies));

  const { server, base } = await listen(app);
  try {
    const res = await fetch(`${base}/`, {
      headers: {
        cookie:
          "connect.sid=s%3Alegacy; XSRF-TOKEN=legacy; connect.sid=s%3Alive; XSRF-TOKEN=live",
      },
    });
    assert.deepEqual(await res.json(), {
      "connect.sid": "s:live",
      "XSRF-TOKEN": "live",
    });
  } finally {
    await close(server);
  }
});

test("a stale host-only session cookie does not shadow the live session", async () => {
  const app = express();
  app.use(preferNewestAuthCookies);
  app.use(
    session({
      secret: "auth-cookies-test",
      resave: false,
      saveUninitialized: false,
      store: new session.MemoryStore(),
    }),
  );
  app.get("/login", (req, res) => {
    req.session.user = "member-1";
    req.session.save(() => res.json({ ok: true }));
  });
  app.get("/me", (req, res) => res.json({ user: req.session.user ?? null }));

  const { server, base } = await listen(app);
  try {
    const login = await fetch(`${base}/login`);
    const live = login.headers
      .getSetCookie()
      .find((cookie) => cookie.startsWith("connect.sid="))
      ?.split(";")[0];
    assert.ok(live, "login sets a session cookie");

    const me = await fetch(`${base}/me`, {
      headers: { cookie: `connect.sid=s%3Alegacyhostonly.abcdef; ${live}` },
    });
    assert.deepEqual(await me.json(), { user: "member-1" });
  } finally {
    await close(server);
  }
});

test("the shared auth cookie domain only applies to askrocko.com hosts", () => {
  assert.equal(hostScopedCookieDomain(".askrocko.com", "askrocko.com"), ".askrocko.com");
  assert.equal(hostScopedCookieDomain(".askrocko.com", "auth.askrocko.com"), ".askrocko.com");
  assert.equal(hostScopedCookieDomain(".askrocko.com", "deep.auth.askrocko.com"), ".askrocko.com");
  assert.equal(hostScopedCookieDomain(".askrocko.com", "acme.askrocko.site"), undefined);
  assert.equal(hostScopedCookieDomain(".askrocko.com", "community.example.com"), undefined);
  assert.equal(hostScopedCookieDomain(undefined, "askrocko.com"), undefined);
});

test("a askrocko.site host keeps host-only session and CSRF cookies", async () => {
  const app = express();
  app.use((req, _res, next) => {
    req.headers["x-forwarded-host"] = req.headers["x-test-host"];
    next();
  });
  app.use(preferNewestAuthCookies);
  app.use(
    session({
      secret: "tenant-cookie-test",
      resave: false,
      saveUninitialized: false,
      store: new session.MemoryStore(),
      cookie: (req) => ({ domain: hostScopedCookieDomain(".askrocko.com", String(req.headers["x-test-host"] ?? "")), path: "/" }),
    }),
  );
  app.get("/login", (req, res) => {
    req.session.user = "member-1";
    req.session.save(() => res.json({ ok: true }));
  });

  const { server, base } = await listen(app);
  try {
    const tenant = await fetch(`${base}/login`, {
      headers: { "x-test-host": "acme.askrocko.site" },
    });
    const tenantCookie = tenant.headers
      .getSetCookie()
      .find((cookie) => cookie.startsWith("connect.sid="));
    assert.ok(tenantCookie);
    assert.equal(/;\s*domain=/i.test(tenantCookie), false, "tenant hosts cannot receive .askrocko.com");

    const appRes = await fetch(`${base}/login`, {
      headers: { "x-test-host": "askrocko.com" },
    });
    const appCookie = appRes.headers
      .getSetCookie()
      .find((cookie) => cookie.startsWith("connect.sid="));
    assert.ok(appCookie);
    assert.match(appCookie, /;\s*domain=\.waitimo\.com/i);
  } finally {
    await close(server);
  }
});
