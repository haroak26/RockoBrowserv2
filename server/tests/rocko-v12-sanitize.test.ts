import assert from "node:assert/strict";
import test from "node:test";
import { sanitizeFinalAnswer } from "../lib/rocko/v12/sanitize";

test("v12.5 strips stage goals, commentary, evidence matrices and next-step lines", () => {
  const goals = [
    "Establish the facts for every side of this comparison: What was the latest models released by OpenAI and how do they compare to the older generation. Gather the current/latest lineup and the baseline or older generation",
    "Fill the comparison gaps for: What was the latest models released by OpenAI and how do they compare to the older generation. Identify every axis the user needs",
    "Write the complete final answer for: What was the latest models released by OpenAI and how do they compare to the older generation.",
  ];
  const commentary = [
    "The latest releases are GPT-6.2 Astra and GPT-6.2 Sol, launched 17/11/26 for ChatGPT Work, Codex, and the API. The September 2026 GPT-6 Astra, Sol, and Luna family are the immediate predecessors. Next, I will compare capabilities, specs, price, performance, and release timing across these generations.",
  ];
  const leaked = [
    goals[0],
    commentary[0],
    goals[1],
    "COMPARISON AXES & EVIDENCE MATRIX",
    "| Axis | Latest (GPT-6.2 Astra, GPT-6.2 Sol) | Older (GPT-6 Astra) | Evidence |",
    "|---|---|---|---|",
    "| Release timing | 17/11/26 | Sep 2026 | OpenAI |",
    "Next, I'll write the complete final answer for the request.",
    "Latest OpenAI models and how they compare to the older generation",
    "Direct answer: GPT-6.2 Astra and Sol are the newest models and use fewer output tokens ( see leaked reasoning: COMPARISON AXES",
    "This line should not survive either.",
  ].join("\n");
  const cleaned = sanitizeFinalAnswer(leaked, { goals, commentary });
  assert.equal(cleaned.includes("Establish the facts"), false);
  assert.equal(cleaned.includes("Fill the comparison gaps"), false);
  assert.equal(cleaned.includes("COMPARISON AXES"), false);
  assert.equal(cleaned.includes("EVIDENCE MATRIX"), false);
  assert.equal(cleaned.includes("Next, I'll write"), false);
  assert.equal(cleaned.includes("see leaked reasoning"), false);
  assert.match(cleaned, /Latest OpenAI models/);
  assert.match(cleaned, /Direct answer: GPT-6\.2 Astra and Sol/);
  assert.equal(cleaned.includes("This line should not survive either."), false);
});

test("v12.5 keeps a normal answer and its legitimate comparison table", () => {
  const text = [
    "## Latest models",
    "",
    "GPT-6.2 Astra and Sol are the newest OpenAI models [1].",
    "",
    "| Feature | GPT-6.2 | GPT-6 |",
    "|---|---|---|",
    "| Context | Larger | Smaller |",
  ].join("\n");
  const cleaned = sanitizeFinalAnswer(text, { goals: [], commentary: [] });
  assert.equal(cleaned, text);
});
