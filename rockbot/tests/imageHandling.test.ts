import assert from "node:assert/strict";
import test from "node:test";
import { normalizeImageTask } from "../core/router";
import { globFindArgs } from "../tools/builtin/shell";
import { viewImageTool } from "../tools/builtin/image";
import { builtinTools } from "../tools/builtin/index";
import { ConnectorRegistry } from "../connectors/registry";
import { contextBlock, type PromptContext } from "../prompts/index";
import { titleFromPromptAndAttachments } from "../../client/src/pages/chat/chat-data";
import { isGenericChatTitle } from "../../shared/title";
import { classifyRockbotLaneLocally } from "../../server/lib/rocko/rockbot/lane";

test("image inspection tasks are normalised to view_image", () => {
  const task = normalizeImageTask({
    id: "t1",
    title: "Inspect the attached image and describe its contents",
    depends_on: [],
    tools_hint: ["read", "bash"],
    difficulty: "easy",
  });
  assert.deepEqual(task.tools_hint, ["view_image"]);
  assert.equal(task.difficulty, "easy");

  const edit = normalizeImageTask({
    id: "t2",
    title: "Crop the attached image",
    depends_on: [],
    tools_hint: ["bash"],
    difficulty: "normal",
  });
  assert.deepEqual(edit.tools_hint, ["bash"]);
});

test("glob translates recursive patterns into a find-safe form", () => {
  assert.equal(globFindArgs("**/*.png"), "-name '*.png'");
  assert.equal(globFindArgs("*.png"), "-name '*.png'");
  assert.equal(globFindArgs("files/**/*.png"), "-path '*/files/*/*.png'");
});

test("view_image is registered only when the turn has images", () => {
  const connectors = new ConnectorRegistry();
  const without = builtinTools({ connectors });
  assert.equal(without.some((tool) => tool.spec.name === "view_image"), false);
  const withImages = builtinTools({
    connectors,
    images: [{ id: "a1", name: "sample.png" }],
    readImage: async () => "notes",
  });
  assert.equal(withImages.some((tool) => tool.spec.name === "view_image"), true);
});

test("view_image returns cached notes and can read a focused detail", async () => {
  let reads = 0;
  const tool = viewImageTool({
    images: [
      {
        id: "a1",
        name: "sample-brand.png",
        notes: "A green circle.",
      },
    ],
    readImage: async (_image, focus) => {
      reads += 1;
      assert.equal(focus, "what text is visible?");
      return "No visible text.";
    },
  });
  const result = await tool.run(
    { file: "sample-brand.png" },
    { signal: new AbortController().signal } as never,
  );
  assert.equal(result.ok, true);
  assert.match(result.output, /green circle/i);

  const focused = await tool.run(
    { file: "sample-brand.png", focus: "what text is visible?" },
    { signal: new AbortController().signal } as never,
  );
  assert.equal(focused.ok, true);
  assert.match(focused.output, /No visible text/);
  assert.equal(reads, 1);

  const missing = await tool.run(
    { file: "missing.png" },
    { signal: new AbortController().signal } as never,
  );
  assert.equal(missing.ok, false);
});

test("attachment context is present in every prompt context", () => {
  const context: PromptContext = {
    files: [],
    skills: [],
    connectors: [],
    workspace: "/workspace",
    attachmentContext:
      "CONVERSATION FILES\n1. sample-brand.png (image, turn 1)\nA green circle.",
  };
  const block = contextBlock(context);
  assert.match(block, /sample-brand\.png/);
  assert.match(block, /A green circle/);
});

test("image follow-ups route agentic from history attachments", () => {
  const decision = classifyRockbotLaneLocally({
    message: "how did you know that",
    history: [
      {
        role: "user",
        content: "what is this",
        attachments: [{ name: "sample-brand.png", kind: "image" }],
      },
      { role: "assistant", content: "It looks like a logo." },
    ],
  });
  assert.equal(decision.lane, "agentic");
  assert.equal(decision.reason, "image-follow-up");
});

test("attachment-aware fallback titles avoid generic image titles", () => {
  const title = titleFromPromptAndAttachments("what is this an image of", [
    { name: "sample-brand.png", kind: "image" },
  ]);
  assert.equal(title, "Sample Brand image");
  assert.equal(isGenericChatTitle("image"), true);
  assert.equal(isGenericChatTitle(title), false);
});
