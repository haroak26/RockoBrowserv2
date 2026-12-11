import assert from "node:assert/strict";
import test from "node:test";
import { blobPathname } from "../blob-storage";

test("blobPathname accepts both root-relative and absolute object URLs", () => {
  assert.equal(
    blobPathname("/api/objects/chat-attachments/2026-11-20/chart.png"),
    "chat-attachments/2026-11-20/chart.png",
  );
  assert.equal(
    blobPathname(
      "https://askrocko.com/api/objects/chat-attachments/2026-11-20/chart.png?x=1",
    ),
    "chat-attachments/2026-11-20/chart.png",
  );
  assert.equal(blobPathname("https://example.com/not-an-object.png"), null);
});
