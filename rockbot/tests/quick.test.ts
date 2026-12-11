import assert from "node:assert/strict";
import test from "node:test";
import { streamQuickAnswer } from "../core/quick";
import { FakeModelClient } from "../models/fake";

test("quick answers keep history and make the latest request the final user turn", async () => {
  const latest = "did i recently purchase any domains?";
  const client = new FakeModelClient([{ text: "No domain purchase came up." }]);
  await streamQuickAnswer({
    client,
    history: [
      { role: "user", content: "any new mail?" },
      { role: "assistant", content: "There is a Spaceship login alert." },
    ],
    latest,
    signal: new AbortController().signal,
    onDelta: async () => {},
  });

  const messages = client.seen[0]?.messages ?? [];
  assert.deepEqual(
    messages.map((message) => message.role),
    ["system", "user", "assistant", "user"],
  );
  assert.equal(messages.at(-1)?.content, latest);
  assert.match(String(messages[0]?.content), /final user message is the request/i);
  assert.equal(messages[2]?.content, "There is a Spaceship login alert.");
});
