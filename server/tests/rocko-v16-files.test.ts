import assert from "node:assert/strict";
import test from "node:test";
import {
  attachmentPath,
  findWorkspaceFile,
  workspaceManifest,
  type V16File,
} from "../lib/rocko/v16/workspace";

function file(overrides: Partial<V16File> = {}): V16File {
  return {
    id: "att_1",
    name: "report.pdf",
    type: "application/pdf",
    size: 2_048,
    kind: "file",
    url: "https://example.com/report.pdf",
    turn: 2,
    path: "/home/user/rocko/files/2-att_1-report.pdf",
    ...overrides,
  };
}

test("attachment paths are stable and sanitized", () => {
  assert.equal(
    attachmentPath(
      { id: "att 1", name: "../../secret name?.pdf", type: "application/pdf", size: 1, kind: "file", url: "" },
      3,
    ),
    "/home/user/rocko/files/3-att1-..-..-secret-name-.pdf",
  );
});

test("the workspace manifest lists files without contents", () => {
  const manifest = workspaceManifest([
    file(),
    file({ id: "att_2", name: "photo.png", kind: "image", type: "image/png", size: 4_096, turn: 3 }),
  ]);
  assert.match(manifest, /CONVERSATION FILES/);
  assert.match(manifest, /report\.pdf/);
  assert.match(manifest, /photo\.png/);
  assert.match(manifest, /2 KB/);
  assert.match(manifest, /turn 3/);
  assert.ok(!manifest.includes("https://example.com"));
  assert.equal(workspaceManifest([]), "");
});

test("file lookup matches id, exact name and partial name", () => {
  const files = [
    file(),
    file({ id: "att_2", name: "photo.png", kind: "image", type: "image/png" }),
  ];
  assert.equal(findWorkspaceFile(files, "att_1")?.name, "report.pdf");
  assert.equal(findWorkspaceFile(files, "report.pdf")?.id, "att_1");
  assert.equal(findWorkspaceFile(files, "PHOTO")?.id, "att_2");
  assert.equal(findWorkspaceFile(files, "missing"), null);
  assert.equal(findWorkspaceFile(files, ""), null);
});
