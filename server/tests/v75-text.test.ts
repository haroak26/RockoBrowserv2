import assert from "node:assert/strict";
import test from "node:test";
import {
  cleanAnswerText,
  normalizeHeadingLevels,
  normalizeTableBlocks,
  stripFillerClosers,
  stripFillerOpeners,
  stripHorizontalRules,
  stripQuestionEcho,
  tableDominates,
  tableToBullets,
} from "../lib/rocko/v7_5/text";

test("filler openers and closers are removed", () => {
  assert.equal(
    stripFillerOpeners("Sure, here's the answer: A waitlist is a queue."),
    "A waitlist is a queue.",
  );
  assert.equal(
    stripFillerOpeners("Here's the answer: A waitlist is a queue."),
    "A waitlist is a queue.",
  );
  assert.equal(
    stripFillerClosers("A waitlist is a queue.\n\nI hope this helps!"),
    "A waitlist is a queue.",
  );
  assert.equal(
    stripFillerClosers("A waitlist is a queue.\n\nLet me know if you need anything else."),
    "A waitlist is a queue.",
  );
});

test("horizontal rules are removed outside code fences", () => {
  const text = "One\n\n---\n\nTwo\n\n```\n---\n```";
  assert.equal(stripHorizontalRules(text), "One\n\nTwo\n\n```\n---\n```");
});

test("tables get consistent spacing, cells and placeholders", () => {
  const text = "Lead.\n|Item|Detail|\n|---|---|\n| Price | $10 |\n| Note | Not specified in provided sources |\n\nEnd.";
  assert.equal(
    normalizeTableBlocks(text),
    "Lead.\n\n| Item | Detail |\n| --- | --- |\n| Price | $10 |\n| Note | — |\n\nEnd.",
  );
});

test("headings are demoted outside fact files and code fences stay intact", () => {
  assert.equal(
    normalizeHeadingLevels("# Title\n\n## Section", "answer"),
    "## Title\n\n### Section",
  );
  assert.equal(
    normalizeHeadingLevels("# Title\n\n## Section", "fact-file"),
    "# Title\n\n## Section",
  );
  assert.equal(
    normalizeHeadingLevels("# Title\n\n```\n# code\n```", "answer"),
    "## Title\n\n```\n# code\n```",
  );
});

test("key-value tables become bullets when a table is not the right format", () => {
  assert.equal(
    tableToBullets(
      "| Item | Detail |\n| --- | --- |\n| Price | $10 |\n| Note | Not specified |",
    ),
    "- **Price:** $10\n- **Note**",
  );
  assert.equal(
    tableToBullets("| A | B | C |\n| --- | --- | --- |\n| 1 | 2 | 3 |", {
      onlyTwoColumn: true,
    }),
    "| A | B | C |\n| --- | --- | --- |\n| 1 | 2 | 3 |",
  );
});

test("a repeated question or title is removed from the answer", () => {
  assert.equal(
    stripQuestionEcho(
      "What is a waitlist?\n\nA waitlist is a queue of people who want early access.",
      "What is a waitlist?",
    ),
    "A waitlist is a queue of people who want early access.",
  );
  assert.equal(
    stripQuestionEcho("A waitlist is a queue of people who want early access.", "What is a waitlist?"),
    "A waitlist is a queue of people who want early access.",
  );
  assert.equal(
    stripQuestionEcho(
      "# Two Week Road Trip Across America\n\nDay 1: New York.",
      "Plan a two week road trip across America.",
    ),
    "# Two Week Road Trip Across America\n\nDay 1: New York.",
  );
});

test("table dominance decides when research tables become bullets", () => {
  const tableOnly = [
    "| Development | Detail | Source |",
    "| --- | --- | --- |",
    "| One | Detail one | [1] |",
    "| Two | Detail two | [2] |",
    "| Three | Detail three | [3] |",
  ].join("\n");
  assert.equal(tableDominates(tableOnly), true);
  assert.equal(
    tableDominates(`${tableOnly}\n\n${"This paragraph explains the table in enough detail. ".repeat(5)}`),
    false,
  );
  assert.equal(
    tableToBullets(tableOnly),
    "- **One:** Detail one · [1]\n- **Two:** Detail two · [2]\n- **Three:** Detail three · [3]",
  );
});

test("cleanAnswerText produces one consistent answer shape", () => {
  const text = [
    "Sure, here's the answer:",
    "",
    "# Waitlist",
    "",
    "A waitlist is a queue of people who want early access.",
    "",
    "---",
    "",
    "| Item | Detail |",
    "|---|---|",
    "| Price | $10 |",
    "| Note | Not specified |",
    "",
    "I hope this helps!",
  ].join("\n");

  const cleaned = cleanAnswerText(text, {
    skillId: "answer",
    shapeId: "direct",
  });

  assert.match(cleaned, /^## Waitlist/);
  assert.doesNotMatch(cleaned, /Sure|here's the answer|I hope this helps/);
  assert.doesNotMatch(cleaned, /(?:^|\n)\s*---\s*(?:\n|$)/);
  assert.match(cleaned, /\| Item \| Detail \|/);
  assert.match(cleaned, /\| Note \| — \|/);
});
