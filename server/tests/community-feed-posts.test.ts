import test from "node:test";
import assert from "node:assert/strict";
import { createCommunityPostSchema } from "@shared/community-posts";
import { normalizeCommunityPost } from "../../client/src/lib/community-api";
import { ANONYMOUS_AUTHOR_NAME } from "../lib/community/identity";

const image = {
  name: "screenshot.png",
  url: "/api/objects/community-attachments/c1/member-1700000000-abcd1234.png",
  kind: "image" as const,
  size: 2048,
};

test("a feed post accepts a title, a body and uploaded attachments", () => {
  const post = createCommunityPostSchema.parse({
    title: "Dark mode on the roadmap",
    body: "Please?",
    tag: "Feature request",
    attachments: [image],
  });
  assert.equal(post.title, "Dark mode on the roadmap");
  assert.equal(post.tag, "Feature request");
  assert.equal(post.attachments.length, 1);
  assert.equal(post.anonymous, false);
});

test("feed post fields fall back to sane defaults for older clients", () => {
  const post = createCommunityPostSchema.parse({ title: "Hello" });
  assert.equal(post.body, "");
  assert.equal(post.tag, "Feedback");
  assert.equal(post.anonymous, false);
  assert.deepEqual(post.attachments, []);
});

test("a feed post needs a title — the composer synthesises one from the body", () => {
  assert.equal(createCommunityPostSchema.safeParse({ title: "   " }).success, false);
  assert.equal(createCommunityPostSchema.safeParse({}).success, false);
});

test("feed post attachments must be uploaded, never blob URLs", () => {
  assert.equal(
    createCommunityPostSchema.safeParse({
      title: "hi",
      attachments: [{ ...image, url: "blob:http://localhost/abc-123" }],
    }).success,
    false,
  );
});

test("an anonymous feed post survives normalisation", () => {
  // The server masks the name before it ever leaves the database read path;
  // the flag is what tells the renderer to draw the placeholder avatar.
  const post = normalizeCommunityPost({
    id: "p1",
    title: "hi",
    body: "",
    tag: "Feedback",
    authorName: ANONYMOUS_AUTHOR_NAME,
    authorAvatarUrl: null,
    anonymous: true,
    votes: 1,
    createdAt: "2026-01-01T00:00:00.000Z",
  });
  assert.equal(post.anonymous, true);
  assert.equal(post.authorName, ANONYMOUS_AUTHOR_NAME);
  assert.equal(post.authorAvatarUrl, null);
});

test("normalisation defaults attachments to an empty list", () => {
  const post = normalizeCommunityPost({
    id: "p1",
    title: "hi",
    body: "",
    tag: "Feedback",
    authorName: "Ada",
    votes: 2,
    createdAt: "2026-01-01T00:00:00.000Z",
  });
  assert.deepEqual(post.attachments, []);
  assert.equal(post.anonymous, false);
  assert.equal(post.pinned, false);
});
