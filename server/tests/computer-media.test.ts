import assert from "node:assert/strict";
import test from "node:test";
import sharp from "sharp";
import { imageBytesToDataUrl } from "../lib/rocko/v16/media";

test("computer screenshots report the encoded image size for coordinate scaling", async () => {
  const bytes = await sharp({
    create: {
      width: 1280,
      height: 800,
      channels: 3,
      background: "#ffffff",
    },
  })
    .png()
    .toBuffer();
  const rendered = await imageBytesToDataUrl(bytes, 1024);
  assert.ok(rendered);
  assert.equal(rendered.width, 1280);
  assert.equal(rendered.height, 800);
  assert.equal(rendered.renderedWidth, 1024);
  assert.equal(rendered.renderedHeight, 640);
});
