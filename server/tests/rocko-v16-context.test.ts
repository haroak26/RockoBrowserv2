import assert from "node:assert/strict";
import test from "node:test";
import { classifyTurn } from "../lib/rocko/v16/classify";
import {
  hasRecentAppContext,
  isContextualFollowUp,
  parseRouterReply,
  recentConversationText,
  shouldRouteWithModel,
} from "../lib/rocko/v16/context";
import { detectContextToolkits } from "../lib/composio";
import type { ChatTurnInput } from "../lib/rocko/shared/types";

function conversation(latest: string, prior: string[] = []): ChatTurnInput {
  return {
    messages: [
      ...prior.map((content, index) => ({
        role: index % 2 === 0 ? ("user" as const) : ("assistant" as const),
        content,
      })),
      { role: "user", content: latest },
    ],
    clientKey: "test",
    connectors: ["Gmail", "Google Calendar"],
  };
}

const invited = [
  "Create the pitch deck meeting on my calendar",
  "The Pitch Deck Meeting is on your calendar. The guest invite is awaiting their response.",
];

test("contextual follow-ups route to work instead of the direct lane", () => {
  for (const prompt of [
    "did they respond",
    "any reply?",
    "what did they say",
    "is it still on?",
    "any update?",
    "did Maya answer?",
    "what time is the meeting?",
  ]) {
    const input = conversation(prompt, invited);
    assert.equal(isContextualFollowUp(prompt), true, prompt);
    assert.equal(hasRecentAppContext(input), true, prompt);
    assert.equal(classifyTurn(input, prompt).lane, "work", prompt);
  }
});

test("follow-ups without app context stay direct", () => {
  const input = conversation("did they respond", [
    "Tell me about the history of jazz",
    "Jazz began in the early twentieth century.",
  ]);
  assert.equal(hasRecentAppContext(input), false);
  assert.equal(classifyTurn(input, "did they respond").lane, "direct");
});

test("the router only runs for contextual follow-ups with connected apps", () => {
  assert.equal(shouldRouteWithModel(conversation("did they respond", invited), "did they respond"), true);
  assert.equal(shouldRouteWithModel(conversation("write a haiku", invited), "write a haiku"), false);
  assert.equal(
    shouldRouteWithModel(
      { messages: [{ role: "user", content: "did they respond" }], clientKey: "test" },
      "did they respond",
    ),
    false,
  );
});

test("router replies parse defensively", () => {
  assert.deepEqual(parseRouterReply('{"lane":"work","apps":["Gmail"]}'), {
    lane: "work",
    apps: ["Gmail"],
  });
  assert.deepEqual(parseRouterReply('```json\n{"lane":"direct","apps":[]}\n```'), {
    lane: "direct",
    apps: [],
  });
  assert.equal(parseRouterReply("not json"), null);
  assert.equal(parseRouterReply('{"lane":"maybe"}'), null);
});

test("conversation context feeds app discovery for follow-ups", () => {
  const input = conversation("did they respond", invited);
  const text = recentConversationText(input, 6);
  assert.match(text, /Pitch Deck Meeting/);
  const apps = detectContextToolkits(text);
  assert.ok(apps.includes("googlecalendar"), apps.join(","));

  const slack = conversation("did they reply?", [
    "Post the question in the #launch Slack channel.",
    "I posted the question in Slack.",
  ]);
  const slackApps = detectContextToolkits(recentConversationText(slack, 6));
  assert.ok(slackApps.includes("slack"), slackApps.join(","));
  assert.equal(slackApps.includes("gmail"), false, slackApps.join(","));
});
