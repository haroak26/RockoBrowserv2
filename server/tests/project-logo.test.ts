import test from "node:test";
import assert from "node:assert/strict";
import {
  buildInitialsAvatarSvg,
  isStoredProjectLogoUrl,
  normalizeDomain,
  projectInitials,
} from "../lib/project-logo";

test("normalizeDomain accepts bare domains and URLs", () => {
  assert.equal(normalizeDomain("acme.com"), "acme.com");
  assert.equal(normalizeDomain(" Acme.COM "), "acme.com");
  assert.equal(normalizeDomain("https://acme.com/path?x=1"), "acme.com");
  assert.equal(normalizeDomain("http://www.acme.com/"), "acme.com");
  assert.equal(normalizeDomain("sub.acme.co.uk"), "sub.acme.co.uk");
});

test("normalizeDomain rejects empty, single-label and malformed values", () => {
  assert.equal(normalizeDomain(""), null);
  assert.equal(normalizeDomain(null), null);
  assert.equal(normalizeDomain(undefined), null);
  assert.equal(normalizeDomain("localhost"), null);
  assert.equal(normalizeDomain("https://"), null);
  assert.equal(normalizeDomain("acme"), null);
  assert.equal(normalizeDomain("-acme.com"), null);
  assert.equal(normalizeDomain("acme..com"), null);
  assert.equal(normalizeDomain("acme.com:8080"), null);
});

test("projectInitials takes up to two word initials", () => {
  assert.equal(projectInitials("Acme Corp"), "AC");
  assert.equal(projectInitials("acme"), "A");
  assert.equal(projectInitials("  North   Star  Labs "), "NS");
  assert.equal(projectInitials(""), "W");
  assert.equal(projectInitials("42 rocks"), "4R");
});

test("buildInitialsAvatarSvg is deterministic per name", () => {
  const first = buildInitialsAvatarSvg("Acme Corp");
  assert.equal(first, buildInitialsAvatarSvg("Acme Corp"));
  assert.match(first, /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg"/);
  assert.match(first, />AC<\/text>/);
  assert.match(first, /<rect width="128" height="128" fill="#[0-9A-F]{6}"\/>/);
  assert.notEqual(first, buildInitialsAvatarSvg("Other Corp"));
});

test("stored logo detection only accepts object-storage URLs", () => {
  assert.equal(isStoredProjectLogoUrl("/api/objects/project-logos/acme.png"), true);
  assert.equal(
    isStoredProjectLogoUrl("https://askrocko.com/api/objects/project-logos/acme.png"),
    true,
  );
  assert.equal(isStoredProjectLogoUrl("https://acme.com/favicon.ico"), false);
  assert.equal(isStoredProjectLogoUrl(null), false);
});
