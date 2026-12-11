import assert from "node:assert/strict";
import test from "node:test";
import { stripEmDashes } from "../lib/rocko/shared/text";
import { cleanAnswer } from "../lib/rocko/v11/engine/hygiene";

test("em dashes never survive the output boundary", () => {
  assert.equal(stripEmDashes("fast — reliable"), "fast - reliable");
  assert.equal(stripEmDashes("one―two"), "one-two");
  assert.equal(
    cleanAnswer("Fast — but reliable.\n\nSecond — line."),
    "Fast - but reliable.\n\nSecond - line.",
  );
});
