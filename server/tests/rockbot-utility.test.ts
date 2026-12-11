import assert from "node:assert/strict";
import test from "node:test";
import {
  assessRockbotUtility,
  ROCKBOT_GREETING_REPLY,
  ROCKBOT_THANKS_REPLY,
} from "../lib/rocko/rockbot/utility";
import { UTILITY_PROTOCOL_REPLY } from "../../shared/protocols";

function utility(message: string, extra: Parameters<typeof assessRockbotUtility>[0] = { message }) {
  return assessRockbotUtility({ message, ...extra });
}

test("greetings and thanks get friendly mock replies", () => {
  assert.deepEqual(utility("hi"), { kind: "greeting", reply: ROCKBOT_GREETING_REPLY });
  assert.deepEqual(utility("Hey there!"), { kind: "greeting", reply: ROCKBOT_GREETING_REPLY });
  assert.deepEqual(utility("good morning"), { kind: "greeting", reply: ROCKBOT_GREETING_REPLY });
  assert.deepEqual(utility("thank you so much"), { kind: "thanks", reply: ROCKBOT_THANKS_REPLY });
  assert.deepEqual(utility("cheers!"), { kind: "thanks", reply: ROCKBOT_THANKS_REPLY });
});

test("greetings and thanks with real work continue", () => {
  assert.equal(utility("hi, write a haiku about autumn").kind, "continue");
  assert.equal(utility("thanks, now summarise this email: hi there").kind, "continue");
});

test("pure noise returns the old utility protocol answer", () => {
  for (const prompt of ["123", "???", "...", "asdf", "test", "ok"]) {
    const verdict = utility(prompt);
    assert.equal(verdict.kind, "utility", prompt);
    if (verdict.kind === "utility") {
      assert.equal(verdict.reply, UTILITY_PROTOCOL_REPLY);
      assert.equal(verdict.reason, "noise");
    }
  }
});

test("short real work is never blocked", () => {
  for (const prompt of ["2+2", "inflation", "fix this", "write a haiku", "translate hello to French"]) {
    assert.equal(utility(prompt).kind, "continue", prompt);
  }
});

test("missing document context returns the utility protocol answer", () => {
  const missing = utility("summarise an article");
  assert.equal(missing.kind, "utility");
  if (missing.kind === "utility") assert.equal(missing.reason, "missing-context");

  assert.equal(utility("summarise this article: Here is the full text.").kind, "continue");
  assert.equal(
    utility("summarise the attached file", {
      message: "summarise the attached file",
      attachments: [{ name: "notes.md" }],
    }).kind,
    "continue",
  );
  assert.equal(
    utility("summarise the article I sent earlier", {
      message: "summarise the article I sent earlier",
      history: [{ role: "user", content: "article", attachments: [{ name: "a.md" }] }],
    }).kind,
    "continue",
  );
  assert.equal(utility("summarise my email").kind, "continue");
});

test("research mode is never utility-blocked", () => {
  assert.equal(utility("hi", { message: "hi", researchMode: true }).kind, "continue");
});
