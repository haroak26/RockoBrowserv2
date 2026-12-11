import assert from "node:assert/strict";
import test from "node:test";
import { classifyTurn } from "../lib/rocko/v16/classify";
import { detectRequiredComposioToolkits } from "../lib/composio";
import type { ChatTurnInput } from "../lib/rocko/shared/types";

function turn(prompt: string): ChatTurnInput {
  return { messages: [{ role: "user", content: prompt }], clientKey: "test" };
}

function expectWork(prompt: string, apps: string[]): void {
  assert.equal(classifyTurn(turn(prompt), prompt).lane, "work", prompt);
  assert.deepEqual(detectRequiredComposioToolkits(prompt), apps, prompt);
}

test("content words do not select unrelated app tools", () => {
  expectWork("Create an event for the presentation", ["googlecalendar"]);
  expectWork("Put the presentation event on my calendar", ["googlecalendar"]);
  expectWork("Add the presentation to my calendar", ["googlecalendar"]);
  expectWork("Email the presentation to Sam", ["gmail"]);
  expectWork("Send the slides to the team on Slack", ["slack"]);
});

test("app requests still select their app", () => {
  expectWork("Create a presentation from these notes", ["magicslides"]);
  expectWork("Make me a slide deck about AI", ["magicslides"]);
  expectWork("Turn this report into a deck", ["magicslides"]);
  expectWork("Put the team meeting on my calendar", ["googlecalendar"]);
  expectWork("Draft an email to Sam", ["gmail"]);
  expectWork("Remind me to submit the report", ["googletasks"]);
  expectWork("Summarize my unread email", ["gmail"]);
  expectWork("Search Notion and Slack for the policy", ["notion", "slack"]);
  expectWork("Forward the invoice to Sam", ["gmail"]);
  expectWork("Reply to Sam confirming", ["gmail"]);
  expectWork("Cancel my 9am meeting", ["googlecalendar"]);
  expectWork("What events do I have today?", ["googlecalendar"]);
  expectWork("Email Sam the event details", ["gmail", "googlecalendar"]);
});

test("multi-app requests name both apps", () => {
  expectWork("Create an event and email the details to Sam", [
    "gmail",
    "googlecalendar",
  ]);
  expectWork("Make a deck and email it to the team", ["gmail", "magicslides"]);
  expectWork("Read the latest email and add a task", ["gmail", "googletasks"]);
});

test("general advice stays direct", () => {
  for (const prompt of [
    "Explain quantum computing",
    "Write a haiku about the ocean",
    "Summarize this paragraph",
    "Compare React and Vue",
    "Help me plan a birthday party",
    "Translate this into Spanish",
    "What is the capital of France?",
  ]) {
    assert.equal(classifyTurn(turn(prompt), prompt).lane, "direct", prompt);
    assert.deepEqual(detectRequiredComposioToolkits(prompt), [], prompt);
  }
});
