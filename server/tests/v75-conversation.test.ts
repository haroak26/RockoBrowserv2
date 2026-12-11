import assert from "node:assert/strict";
import test from "node:test";
import { writerConversation } from "../lib/rocko/v7_5/brief";

const message = (role: "user" | "assistant", content: string) => ({
  role,
  content,
});

test("writer conversation keeps whole prior turns and the current request", () => {
  const conversation = writerConversation([
    message("user", "First question"),
    message("assistant", "First answer"),
    message("user", "Second question"),
    message("assistant", "Second answer"),
    message("user", "Current question"),
  ]);

  assert.deepEqual(conversation, [
    message("user", "First question"),
    message("assistant", "First answer"),
    message("user", "Second question"),
    message("assistant", "Second answer"),
    message("user", "Current question"),
  ]);
  assert.equal(conversation[0].role, "user");
});

test("writer conversation drops an orphan assistant and never starts on one", () => {
  const conversation = writerConversation([
    message("assistant", "Orphan reply"),
    message("user", "First question"),
    message("assistant", "First answer"),
    message("user", "Current question"),
  ]);

  assert.deepEqual(conversation, [
    message("user", "First question"),
    message("assistant", "First answer"),
    message("user", "Current question"),
  ]);
});

test("writer conversation keeps the current request when history is over budget", () => {
  process.env.ROCKO_V75_HISTORY_CHARS = "2000";
  try {
    const conversation = writerConversation([
      message("user", "A previous question. ".repeat(150)),
      message("assistant", "A previous answer. ".repeat(150)),
      message("user", "Now?"),
    ]);

    assert.deepEqual(conversation, [message("user", "Now?")]);
  } finally {
    process.env.ROCKO_V75_HISTORY_CHARS = "8000";
  }
});
