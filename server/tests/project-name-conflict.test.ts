import test from "node:test";
import assert from "node:assert/strict";
import {
  detectProjectNameConflict,
  distinctiveProjectWords,
  sharedProjectWords,
} from "../lib/project-name-conflict";

const project = (id: string, name: string) => ({ id, name });

test("drops launch-stage words like beta and waitlist", () => {
  assert.deepEqual(distinctiveProjectWords("Cortardo Beta"), ["cortardo"]);
  assert.deepEqual(distinctiveProjectWords("Waitlist App Beta"), []);
  assert.deepEqual(distinctiveProjectWords("Cortardo Waitlist App"), ["cortardo"]);
});

test("allows names that only share generic words", () => {
  assert.deepEqual(sharedProjectWords("Rocko Beta", "Cortardo Beta"), []);
  assert.equal(
    detectProjectNameConflict("Rocko Beta", [project("p1", "Cortardo Beta")]),
    null,
  );
});

test("blocks a new project that reuses a distinctive word", () => {
  assert.deepEqual(sharedProjectWords("Cortardo", "Cortardo Beta"), ["cortardo"]);
  assert.deepEqual(
    detectProjectNameConflict("Cortardo", [project("p1", "Cortardo Beta")]),
    { projectId: "p1", projectName: "Cortardo Beta", words: ["cortardo"] },
  );
});

test("matches words case-insensitively and across punctuation", () => {
  assert.deepEqual(sharedProjectWords("cortardo", "CORTARDO"), ["cortardo"]);
  assert.deepEqual(sharedProjectWords("Cortardo", "Cortardo.io"), ["cortardo"]);
  assert.deepEqual(sharedProjectWords("Cortardo's List", "Cortardo Beta"), ["cortardo"]);
});

test("ignores numbering so Cortardo 2 still conflicts with Cortardo", () => {
  assert.deepEqual(sharedProjectWords("Cortardo2", "Cortardo"), ["cortardo"]);
  assert.deepEqual(sharedProjectWords("Cortardo 2", "Cortardo"), ["cortardo"]);
});

test("ignores fragments shorter than three characters", () => {
  assert.deepEqual(sharedProjectWords("Acme Ai", "Acme Io"), ["acme"]);
  assert.deepEqual(distinctiveProjectWords("Ai Io"), []);
});

test("a generic-only name never conflicts", () => {
  assert.equal(detectProjectNameConflict("Beta", [project("p1", "Alpha")]), null);
  assert.equal(detectProjectNameConflict("", [project("p1", "Cortardo")]), null);
});

test("reports every shared distinctive word", () => {
  assert.deepEqual(
    sharedProjectWords("Cortardo Rocko Beta", "Rocko Cortardo"),
    ["cortardo", "waitimo"],
  );
});

test("excludes the workspace being renamed", () => {
  assert.equal(
    detectProjectNameConflict("Cortardo", [project("p1", "Cortardo Beta")], "p1"),
    null,
  );
  assert.deepEqual(
    detectProjectNameConflict("Cortardo", [project("p1", "Cortardo Beta"), project("p2", "Cortardo")], "p2"),
    { projectId: "p1", projectName: "Cortardo Beta", words: ["cortardo"] },
  );
});

test("deduplicates repeated words", () => {
  assert.deepEqual(distinctiveProjectWords("Cortardo cortardo CORTARDO"), ["cortardo"]);
});
