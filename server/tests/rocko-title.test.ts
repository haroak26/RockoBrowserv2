import assert from "node:assert/strict";
import test from "node:test";
import { cleanMarcoTitle } from "../lib/rocko/v1/marco";

test("title cleaning drops model planning text", () => {
  assert.equal(cleanMarcoTitle("We need to parse user message"), "");
  assert.equal(cleanMarcoTitle("I'll write the title now"), "");
});

test("title cleaning keeps a real title", () => {
  assert.equal(cleanMarcoTitle("Title: Pitch deck follow-up"), "Pitch deck follow-up");
});

import { isGenericChatTitle, sanitizeChatTitle } from "@shared/title";

test("chat titles drop hashtags, markdown and thought labels", () => {
  assert.equal(
    sanitizeChatTitle("## Thought: #Latest Google AI Models and Comparison"),
    "Latest Google AI Models",
  );
  assert.equal(sanitizeChatTitle("**OpenAI model comparison**"), "OpenAI model comparison");
  assert.equal(sanitizeChatTitle("C# concurrency guide"), "C# concurrency guide");
});

test("generic image titles are rejected", () => {
  assert.equal(isGenericChatTitle("image"), true);
  assert.equal(isGenericChatTitle("attached files logo"), true);
  assert.equal(isGenericChatTitle("Sample brand logo"), false);
});
