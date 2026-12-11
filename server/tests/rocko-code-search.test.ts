import assert from "node:assert/strict";
import test from "node:test";
import { parseSearchOutput } from "../lib/rocko-code/search";

test("search output parses paths, lines and text", () => {
  const output = [
    "./artifacts/web/src/App.tsx:12:import { Board } from \"./pages/board\"",
    "artifacts/api-server/src/routes/index.ts:3:app.get(\"/api/health\", health)",
    "",
    "not a match",
  ].join("\n");
  assert.deepEqual(parseSearchOutput(output), [
    {
      path: "artifacts/web/src/App.tsx",
      line: 12,
      text: 'import { Board } from "./pages/board"',
    },
    {
      path: "artifacts/api-server/src/routes/index.ts",
      line: 3,
      text: 'app.get("/api/health", health)',
    },
  ]);
});

test("search output keeps paths that contain colons and respects the limit", () => {
  const output = [
    "src/odd:name/file.ts:7:const value = 1",
    "src/a.ts:1:one",
    "src/a.ts:2:two",
  ].join("\n");
  assert.deepEqual(parseSearchOutput(output, 2), [
    { path: "src/odd:name/file.ts", line: 7, text: "const value = 1" },
    { path: "src/a.ts", line: 1, text: "one" },
  ]);
});
