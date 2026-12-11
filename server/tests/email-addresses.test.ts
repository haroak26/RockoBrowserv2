import test from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_SYSTEM_MAIL_ADDRESS,
  DEFAULT_SYSTEM_MAIL_DOMAIN,
  DEFAULT_WAITLISTS_MAIL_DOMAIN,
  projectMailAddress,
  projectMailFromName,
  projectMailLocalPart,
} from "@shared/email-addresses";
import { projectMailFrom } from "../lib/project-mail";

test("project addresses use the workspace slug", () => {
  assert.equal(projectMailAddress("acme-beta"), `acme-beta@${DEFAULT_WAITLISTS_MAIL_DOMAIN}`);
  assert.equal(projectMailAddress("Acme Beta!"), `acme-beta@${DEFAULT_WAITLISTS_MAIL_DOMAIN}`);
  assert.equal(projectMailAddress("  --Acme-- "), "acme@askrocko.site");
});

test("project addresses fall back to null when they cannot be built", () => {
  assert.equal(projectMailAddress(""), null);
  assert.equal(projectMailAddress(null), null);
  assert.equal(projectMailAddress(undefined), null);
  assert.equal(projectMailAddress("acme", ""), null);
});

test("project addresses honour a custom domain and cap the local part", () => {
  assert.equal(projectMailAddress("acme", "Rocko.Site"), "acme@askrocko.site");
  assert.equal(projectMailLocalPart("a".repeat(100)).length, 63);
});

test("sender names append the mail kind", () => {
  assert.equal(projectMailFromName("Acme Beta", "waitlist"), "Acme Beta Waitlist");
  assert.equal(projectMailFromName("Acme Beta", "community"), "Acme Beta Community");
  assert.equal(projectMailFromName("   ", "waitlist"), "Rocko Waitlist");
});

test("system mail defaults to the system subdomain", () => {
  assert.equal(DEFAULT_SYSTEM_MAIL_DOMAIN, "systems.askrocko.com");
  assert.equal(DEFAULT_SYSTEM_MAIL_ADDRESS, "noreply@systems.askrocko.com");
});

test("every project sends as its own slug address without extra configuration", () => {
  const previous = process.env.WAITLISTS_MAIL_DOMAIN;
  delete process.env.WAITLISTS_MAIL_DOMAIN;
  try {
    const project = { name: "Acme Beta", slug: "acme-beta" };
    assert.deepEqual(projectMailFrom(project, "waitlist"), {
      email: "acme-beta@askrocko.site",
      name: "Acme Beta Waitlist",
    });
    assert.deepEqual(projectMailFrom(project, "community"), {
      email: "acme-beta@askrocko.site",
      name: "Acme Beta Community",
    });
    assert.equal(projectMailFrom(null, "waitlist"), null);
  } finally {
    if (previous === undefined) delete process.env.WAITLISTS_MAIL_DOMAIN;
    else process.env.WAITLISTS_MAIL_DOMAIN = previous;
  }
});

test("a deployment can move project mail to another domain", () => {
  const previous = process.env.WAITLISTS_MAIL_DOMAIN;
  process.env.WAITLISTS_MAIL_DOMAIN = "Mail.Acme.dev";
  try {
    const from = projectMailFrom({ name: "Acme", slug: "acme" }, "community");
    assert.equal(from?.email, "acme@mail.acme.dev");
  } finally {
    if (previous === undefined) delete process.env.WAITLISTS_MAIL_DOMAIN;
    else process.env.WAITLISTS_MAIL_DOMAIN = previous;
  }
});
