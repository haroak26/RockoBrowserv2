import assert from "node:assert/strict";
import test from "node:test";
import { fixTypos, normalizeTerms } from "@shared/typos";

test("typo normalization fixes prompt misspellings", () => {
  assert.equal(
    fixTypos("Write about our putch deck for the investor."),
    "Write about our pitch deck for the investor.",
  );
  assert.equal(
    fixTypos("Send the outch deck to Sam."),
    "Send the pitch deck to Sam.",
  );
  assert.equal(fixTypos("We definately recieve it."), "We definitely receive it.");
  assert.equal(fixTypos("Check the wait list."), "Check the waitlist.");
  assert.equal(fixTypos("This is is the the plan."), "This is the plan.");
  assert.equal(fixTypos("It was very very clear."), "It was very very clear.");
  assert.equal(
    fixTypos("i dont think it isnt clear."),
    "I don't think it isn't clear.",
  );
});

test("typo normalization preserves case, code and links", () => {
  assert.equal(fixTypos("Putch Deck draft"), "Pitch Deck draft");
  assert.equal(fixTypos("Outch Deck draft"), "Pitch Deck draft");
  assert.equal(
    fixTypos("Run `putch deck` from https://example.com/putch?x=1"),
    "Run `putch deck` from https://example.com/putch?x=1",
  );
  assert.equal(
    fixTypos("Mail sam@putch.com about the putch deck."),
    "Mail sam@putch.com about the pitch deck.",
  );
  assert.equal(
    fixTypos("Run `the the` on https://example.com/the/the"),
    "Run `the the` on https://example.com/the/the",
  );
});

test("normalizeTerms reports the corrections it made", () => {
  const result = normalizeTerms("Our putch deck is noticable.");
  assert.equal(result.text, "Our pitch deck is noticeable.");
  assert.deepEqual(result.corrections, [
    { from: "putch", to: "pitch" },
    { from: "noticable", to: "noticeable" },
  ]);
});
