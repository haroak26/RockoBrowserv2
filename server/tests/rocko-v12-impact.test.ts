import assert from "node:assert/strict";
import test from "node:test";
import { estimateAnswerImpact } from "../lib/rocko/v12/impact";

test("v12.5 estimates cost, energy, water and frontier comparisons", () => {
  const impact = estimateAnswerImpact({
    promptTokens: 2_000,
    completionTokens: 1_000,
    costUsd: 0.001,
    model: "mistral-small-2603",
  });
  assert.equal(impact.model, "mistral-small-2603");
  assert.equal(impact.costUsd, 0.001);
  assert.ok(Math.abs(impact.energyWh - 1.05) < 0.001);
  assert.ok(Math.abs(impact.waterMl - 2.1) < 0.001);
  assert.equal(impact.comparisons.length, 3);
  assert.deepEqual(
    impact.comparisons.map((entry) => entry.id),
    ["chatgpt", "claude", "gemini"],
  );
  for (const entry of impact.comparisons) {
    assert.ok(entry.costMultiple > 0);
    assert.ok(entry.energyWh > impact.energyWh);
  }
});

test("v12.5 falls back to token prices when the provider cost is missing", () => {
  const impact = estimateAnswerImpact({
    promptTokens: 1_000,
    completionTokens: 1_000,
    costUsd: 0,
    model: "test",
  });
  assert.ok(impact.costUsd > 0);
  assert.ok(impact.energyWh > 0);
  assert.ok(impact.waterMl > 0);
});
