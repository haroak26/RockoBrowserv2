import assert from "node:assert/strict";
import test from "node:test";
import {
  classifyRockbotLaneLocally,
  decideRockbotLane,
  type RockbotLaneDecision,
} from "../lib/rocko/rockbot/lane";

function lane(message: string, extra: Partial<Parameters<typeof classifyRockbotLaneLocally>[0]> = {}) {
  return classifyRockbotLaneLocally({ message, ...extra }).lane;
}

test("creative writing, drafts and ordinary questions are quick", () => {
  assert.equal(lane("write a story about a lighthouse"), "quick");
  assert.equal(lane("write a screenplay about the founding of OpenAI"), "quick");
  assert.equal(lane("draft an email to Sam about the launch"), "quick");
  assert.equal(lane("explain how transformers work"), "quick");
  assert.equal(lane("write a poem about the sea"), "quick");
});

test("tool, app, current-fact and file requests are agentic", () => {
  assert.equal(lane("send an email to Sam about the launch"), "agentic");
  assert.equal(lane("check my calendar for tomorrow"), "agentic");
  assert.equal(lane("what is the latest news on OpenAI?"), "agentic");
  assert.equal(lane("write the story to a file called story.md"), "agentic");
  assert.equal(lane("fix the tests and run them"), "agentic");
  assert.equal(lane("connect to the waitimo mcp"), "agentic");
  assert.equal(lane("research EV battery trends", { researchMode: true }), "agentic");
  assert.equal(lane("use the computer to book a table"), "agentic");
  assert.equal(lane("fill the form in the browser"), "agentic");
  assert.equal(lane("add a note", { computerMode: true }), "agentic");
});

test("mailbox questions need tools even without an action verb", () => {
  assert.equal(lane("any important mail?"), "agentic");
  assert.equal(lane("any unread emails?"), "agentic");
  assert.equal(lane("what's in my inbox?"), "agentic");
  assert.equal(lane("any important messages?"), "agentic");
  assert.equal(lane("write a story about important mail"), "quick");
  assert.equal(lane("draft an email about the launch"), "quick");
  assert.equal(lane("draft an important email to Sam"), "quick");
  assert.equal(lane("draft an email about my receipts"), "quick");
  assert.equal(lane("what is the message of Hamlet?"), "quick");
  assert.equal(lane("the message is clear"), "quick");
});

test("personal records and live domain status need tools", () => {
  assert.equal(
    lane("did i recntly purchase any domains? i may have deleted the emails"),
    "agentic",
  );
  assert.equal(lane("is askrocko.com registared"), "agentic");
  assert.equal(lane("what did i pay for last month?"), "agentic");
  assert.equal(lane("summarise my receipts"), "agentic");
});

test("short continuations and connector follow-ups inherit the previous lane", () => {
  assert.equal(
    lane("make it shorter", {
      history: [{ role: "user", content: "write a story about a lighthouse" }],
    }),
    "quick",
  );
  assert.equal(
    lane("continue", {
      history: [{ role: "user", content: "send the email to Sam" }],
    }),
    "agentic",
  );
  assert.equal(
    lane("but it is already conncted", {
      history: [
        {
          role: "user",
          content:
            "did i recntly purchase any domains? i may have deleted the emails use gmail connector",
        },
      ],
    }),
    "agentic",
  );
});

test("d1 arbitrates ambiguous turns and invalid choices fall back safely", async () => {
  const agentic = await decideRockbotLane(
    { message: "what is the message of Hamlet?" },
    {
      decide: async () => ({
        lane: "agentic",
        source: "d1",
        reason: "model-decision",
        confidence: 0.9,
        latencyMs: 3,
      } satisfies RockbotLaneDecision),
    },
  );
  assert.equal(agentic.lane, "agentic");
  assert.equal(agentic.source, "d1");

  const fallback = await decideRockbotLane(
    { message: "what is the message of Hamlet?" },
    {
      decide: async () => ({
        lane: "quick",
        source: "d1",
        reason: "model-decision",
        confidence: 0.1,
        latencyMs: 3,
      }),
    },
  );
  assert.equal(fallback.lane, "agentic");
  assert.equal(fallback.source, "local");
});

test("confident local turns skip the decision model", async () => {
  let calls = 0;
  const decision = await decideRockbotLane(
    { message: "write a story about the sea" },
    {
      decide: async () => {
        calls += 1;
        return null;
      },
    },
  );
  assert.equal(decision.lane, "quick");
  assert.equal(decision.source, "local");
  assert.equal(calls, 0);
});

test("a slow d1 call fails ambiguous turns over to the agentic lane", async () => {
  const started = Date.now();
  const decision = await decideRockbotLane(
    { message: "what is the message of Hamlet?" },
    {
      timeoutMs: 20,
      decide: () =>
        new Promise<RockbotLaneDecision>((resolve) => {
          setTimeout(
            () =>
              resolve({
                lane: "quick",
                source: "d1",
                reason: "late",
                confidence: 0.9,
                latencyMs: 200,
              }),
            200,
          );
        }),
    },
  );
  assert.equal(decision.lane, "agentic");
  assert.equal(decision.source, "local");
  assert.ok(Date.now() - started < 150);
});
