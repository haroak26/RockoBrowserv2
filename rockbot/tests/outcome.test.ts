import assert from "node:assert/strict";
import test from "node:test";
import { cleanOutcomeLine, clipOnWord } from "../core/outcome";

test("outcome lines drop internal harness labels", () => {
  assert.equal(
    cleanOutcomeLine(
      "Task 1 complete: Waitimo's MCP server config is confirmed.",
    ),
    "Waitimo's MCP server config is confirmed.",
  );
  assert.equal(
    cleanOutcomeLine("**Step 2 done:** The report is ready."),
    "The report is ready.",
  );
  assert.equal(
    cleanOutcomeLine("Outcome: Three sources were checked."),
    "Three sources were checked.",
  );
});

test("outcome lines truncate on a word boundary instead of mid-word", () => {
  const value = `${"word ".repeat(60)}Waiti`;
  const clipped = clipOnWord(value, 240);
  assert.ok(clipped.endsWith("…"));
  assert.doesNotMatch(clipped, /Waiti/);
  assert.doesNotMatch(clipped, /wor…$/);
});
