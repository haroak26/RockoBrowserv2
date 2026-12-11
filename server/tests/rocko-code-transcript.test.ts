import assert from "node:assert/strict";
import test from "node:test";
import type {
  CodeMessageInfo,
  CodePart,
  CodeReasoningPart,
  CodeToolPart,
  CodeUserMessage,
} from "@shared/rocko-code/types";
import { createCodeView } from "../../client/src/pages/chat/code/code-turn-machine";
import {
  buildCodeAssistantBlocks,
  codeMessageHasContent,
  codePartIsRunning,
  codeTranscriptHasVisibleContent,
  codeTranscriptItems,
  isCodeStagePrompt,
} from "../../client/src/pages/chat/code/code-transcript";

function user(id: string, text: string, created = 1_000): {
  info: CodeUserMessage;
  parts: CodePart[];
} {
  return {
    info: { id, sessionID: "ses_1", role: "user", time: { created } },
    parts: [
      { id: `${id}-text`, sessionID: "ses_1", messageID: id, type: "text", text },
    ],
  };
}

function assistant(
  id: string,
  parts: CodePart[],
  options: { created?: number; completed?: number; error?: { message?: string } } = {},
): { info: CodeMessageInfo; parts: CodePart[] } {
  return {
    info: {
      id,
      sessionID: "ses_1",
      role: "assistant",
      time: { created: options.created ?? 2_000, completed: options.completed },
      ...(options.error ? { error: options.error } : {}),
    },
    parts,
  };
}

function toolPart(
  id: string,
  tool: string,
  status: CodeToolPart["state"]["status"] = "completed",
): CodeToolPart {
  return {
    id,
    sessionID: "ses_1",
    messageID: "msg_a",
    type: "tool",
    callID: `call-${id}`,
    tool,
    state: {
      status,
      input: { filePath: "src/index.ts" },
      output: "done",
      time: { start: 1_000, end: 2_000 },
    },
  };
}

const STAGE_PROMPT = [
  'You are building "Relay" with Rocko Code.',
  "Read ROCKO.md and .rocko/app-spec.json before changing code.",
  "",
  "Stage: data layer.",
  "Implement the product entities from the spec in lib/db.",
].join("\n");

test("stage prompts are hidden without hiding real prompts", () => {
  assert.equal(isCodeStagePrompt(STAGE_PROMPT), true);
  assert.equal(
    isCodeStagePrompt("The quality gate failed. Fix only the failures below."),
    true,
  );
  assert.equal(isCodeStagePrompt("Add a settings page with a dark mode toggle."), false);
  assert.equal(isCodeStagePrompt("  Stage: data layer."), false);
});

test("flat transcript keeps the brief and real prompts but drops stage prompts", () => {
  const view = createCodeView({
    messages: [
      user("msg_stage", STAGE_PROMPT, 1_000),
      assistant("msg_a", [
        {
          id: "part_text",
          sessionID: "ses_1",
          messageID: "msg_a",
          type: "text",
          text: "I found the schema and am adding the tasks table.",
        },
        toolPart("part_tool", "read"),
      ], { created: 2_000, completed: 3_000 }),
      user("msg_user", "Now add a members page.", 4_000),
      assistant("msg_b", [
        {
          id: "part_b_text",
          sessionID: "ses_1",
          messageID: "msg_b",
          type: "text",
          text: "Adding the members page.",
        },
      ], { created: 5_000, completed: 6_000 }),
    ],
  });

  const items = codeTranscriptItems(view, {
    brief: "Build a team task tracker.",
    hideStagePrompts: true,
  });

  assert.deepEqual(
    items.map((item) =>
      item.kind === "user" ? `user:${item.text}` : `assistant:${item.id}`,
    ),
    [
      "user:Build a team task tracker.",
      "assistant:msg_a",
      "user:Now add a members page.",
      "assistant:msg_b",
    ],
  );
  assert.equal(codeTranscriptHasVisibleContent(items), true);
});

test("assistant blocks keep text, reasoning, tools and patches in order", () => {
  const reasoning: CodeReasoningPart = {
    id: "part_reasoning",
    sessionID: "ses_1",
    messageID: "msg_a",
    type: "reasoning",
    text: "The table already exists.",
    time: { start: 1_000, end: 1_500 },
  };
  const parts: CodePart[] = [
    {
      id: "part_synthetic",
      sessionID: "ses_1",
      messageID: "msg_a",
      type: "text",
      text: "hidden",
      synthetic: true,
    },
    {
      id: "part_text",
      sessionID: "ses_1",
      messageID: "msg_a",
      type: "text",
      text: "Checking the schema.",
    },
    reasoning,
    toolPart("part_read", "read"),
    {
      id: "part_step",
      sessionID: "ses_1",
      messageID: "msg_a",
      type: "step-start",
    },
    toolPart("part_edit", "edit"),
    {
      id: "part_patch",
      sessionID: "ses_1",
      messageID: "msg_a",
      type: "patch",
      hash: "abc",
      files: ["src/index.ts"],
    },
  ];

  const blocks = buildCodeAssistantBlocks(parts, false);
  assert.deepEqual(
    blocks.map((block) => (block.kind === "tool" ? `${block.kind}:${block.part.tool}` : block.kind)),
    ["text", "reasoning", "tool:read", "tool:edit", "patch"],
  );
  assert.equal(blocks[0]?.kind, "text");
  if (blocks[0]?.kind === "text") assert.equal(blocks[0].text, "Checking the schema.");
});

test("adjacent text parts merge and empty assistant messages are skipped", () => {
  const merged = buildCodeAssistantBlocks(
    [
      { id: "a", sessionID: "s", messageID: "m", type: "text", text: "One" },
      { id: "b", sessionID: "s", messageID: "m", type: "text", text: "Two" },
    ],
    false,
  );
  assert.equal(merged.length, 1);
  if (merged[0]?.kind === "text") assert.equal(merged[0].text, "One\n\nTwo");

  const empty = createCodeView({
    messages: [assistant("msg_empty", [], { created: 1_000, completed: 2_000 })],
  });
  assert.equal(codeMessageHasContent(empty.messages[0]!), false);
  assert.deepEqual(codeTranscriptItems(empty), []);
});

test("a live empty reasoning part still gives the transcript a thinking row", () => {
  const view = createCodeView({
    messages: [
      assistant("msg_thinking", [
        {
          id: "part_thinking",
          sessionID: "ses_1",
          messageID: "msg_thinking",
          type: "reasoning",
          text: "",
          time: { start: 1_000 },
        },
      ], { created: 1_000 }),
    ],
  });
  assert.equal(codeMessageHasContent(view.messages[0]!), true);
  const items = codeTranscriptItems(view);
  assert.equal(items.length, 1);
  if (items[0]?.kind === "assistant") {
    const blocks = buildCodeAssistantBlocks(items[0].message.parts, true);
    assert.equal(blocks[0]?.kind, "reasoning");
  }
});

test("running tools and reasoning are marked active", () => {
  const tool = toolPart("part_tool", "bash", "running");
  assert.equal(codePartIsRunning(tool), true);
  assert.equal(
    codePartIsRunning({
      id: "part_reasoning",
      sessionID: "ses_1",
      messageID: "msg_a",
      type: "reasoning",
      text: "Thinking",
      time: { start: 1_000 },
    }),
    true,
  );
});
