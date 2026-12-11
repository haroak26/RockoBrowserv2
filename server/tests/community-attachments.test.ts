import test from "node:test";
import assert from "node:assert/strict";
import {
  COMMUNITY_MAX_ATTACHMENTS,
  communityAttachmentSchema,
  createCommunityPostSchema,
} from "@shared/community-posts";
import { multerErrorMessage } from "../routes/helpers";

const image = {
  name: "screenshot.png",
  url: "/api/objects/community-attachments/g1/user-1-1700000000-abcd1234.png",
  kind: "image" as const,
  size: 2048,
};

test("post payloads accept uploaded attachments", () => {
  const post = createCommunityPostSchema.parse({
    title: "A post",
    body: "look",
    attachments: [image],
  });
  assert.equal(post.attachments.length, 1);
  assert.equal(post.attachments[0].url, image.url);
});

test("attachment lists default to empty so old clients keep working", () => {
  assert.deepEqual(
    createCommunityPostSchema.parse({ title: "A post", body: "hi" }).attachments,
    [],
  );
});

test("attachments must reference object storage, not a tab-scoped blob URL", () => {
  // blob: URLs are what the demo composer used to build. They only resolve in
  // the tab that created them, so they must never reach the database.
  assert.equal(
    createCommunityPostSchema.safeParse({
      title: "A post",
      body: "hi",
      attachments: [{ ...image, url: "blob:http://localhost/abc-123" }],
    }).success,
    false,
  );
  assert.equal(
    createCommunityPostSchema.safeParse({
      title: "A post",
      body: "hi",
      attachments: [{ ...image, url: "https://evil.example.com/x.png" }],
    }).success,
    false,
  );
});

test("attachment counts and sizes are capped", () => {
  const many = Array.from({ length: COMMUNITY_MAX_ATTACHMENTS + 1 }, (_, i) => ({
    ...image,
    url: `${image.url}?${i}`,
  }));
  assert.equal(
    createCommunityPostSchema.safeParse({ title: "A post", body: "hi", attachments: many }).success,
    false,
  );

  assert.equal(
    communityAttachmentSchema.safeParse({ ...image, size: 25 * 1024 * 1024 + 1 }).success,
    false,
  );
  assert.equal(communityAttachmentSchema.safeParse({ ...image, kind: "video" }).success, false);
});

test("oversized uploads surface a readable message instead of a bare 500", () => {
  const message = multerErrorMessage({ code: "LIMIT_FILE_SIZE" } as never);
  assert.match(message, /too large/i);
  assert.match(message, /25 MB/);
});
