import assert from "node:assert/strict";
import test from "node:test";
import {
  compileStyleInstructions,
  mergeStyleSamples,
  parseStyleSignals,
  styleAxisEntries,
} from "../lib/rocko/user-style/style";

test("style parsing ignores unknown axes, clamps values and keeps spelling", () => {
  const parsed = parseStyleSignals(
    JSON.stringify({
      spelling_region: "UK",
      confidence: 2,
      axes: {
        formality: 0.1,
        warmth: 1.4,
        made_up_axis: 0.9,
      },
    }),
  );
  assert.ok(parsed);
  assert.equal(parsed?.spellingRegion, "uk");
  assert.equal(parsed?.confidence, 1);
  assert.equal(parsed?.axes.formality, 0.1);
  assert.equal(parsed?.axes.warmth, 1);
  assert.equal("made_up_axis" in (parsed?.axes ?? {}), false);
});

test("merged style compiles into a safe user_style skill", () => {
  const merged = mergeStyleSamples([
    {
      axes: { formality: 0.2, warmth: 0.9, contractions: 0.9, sentence_length: 0.2 },
      spellingRegion: "uk",
      confidence: 0.9,
    },
    {
      axes: { formality: 0.3, warmth: 0.8, contractions: 0.8, sentence_length: 0.3 },
      spellingRegion: "uk",
      confidence: 0.8,
    },
  ]);
  const instructions = compileStyleInstructions(merged);
  assert.match(instructions, /User style|USER STYLE/i);
  assert.match(instructions, /UK English/);
  assert.match(instructions, /Do not copy the user's typos/i);
  assert.match(instructions, /Never use em dashes/i);
  assert.doesNotMatch(instructions, /—/);
  assert.match(instructions, /Never use it for RockBot's own chat answer/);

  const entries = styleAxisEntries(merged);
  const formality = entries.find((entry) => entry.key === "formality");
  assert.equal(formality?.label, "Formality");
  assert.ok(Math.abs((formality?.value ?? 0) - 0.2471) < 0.001);
  assert.equal(formality?.low, "casual");
  assert.equal(formality?.high, "formal");
  assert.equal(
    styleAxisEntries(null).every((entry) => entry.value === null),
    true,
  );
});
