import test from "node:test";
import assert from "node:assert/strict";
import { createProjectSchema, updateProjectSchema } from "@shared/schema";

test("manual project creation accepts no website or brand colour", () => {
  const parsed = createProjectSchema.parse({ name: "Acme" });
  assert.equal(parsed.name, "Acme");
  assert.equal(parsed.brandColor, undefined);
});

test("project creation normalises a brand colour", () => {
  const parsed = createProjectSchema.parse({ name: "Acme", brandColor: "#ABC" });
  assert.equal(parsed.brandColor, "#aabbcc");
});

test("project updates accept a brand colour", () => {
  const parsed = updateProjectSchema.parse({ brandColor: "#E71D36" });
  assert.equal(parsed.brandColor, "#e71d36");
});

test("invalid brand colours are rejected", () => {
  assert.equal(createProjectSchema.safeParse({ name: "Acme", brandColor: "green" }).success, false);
  assert.equal(updateProjectSchema.safeParse({ brandColor: "#12345" }).success, false);
});
