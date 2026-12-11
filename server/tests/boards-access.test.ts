import test from "node:test";
import assert from "node:assert/strict";
import {
  canModerate,
  canParticipate,
  canReadBoard,
  canReadThread,
  type BoardViewer,
} from "../lib/boards/access";

const viewer = (overrides: Partial<BoardViewer> = {}): BoardViewer => ({
  userId: null,
  role: null,
  isTeam: false,
  workspaceMemberId: null,
  ...overrides,
});

test("team reads every board, including drafts", () => {
  const team = viewer({ isTeam: true, role: "owner" });
  assert.equal(canReadBoard(team, { status: "draft", visibility: "private" }, null), true);
  assert.equal(canReadThread(team, { status: "draft", visibility: "private" }, null, { visibility: "internal" }), true);
});

test("draft boards are team-only", () => {
  const member = viewer({ workspaceMemberId: "m1" });
  assert.equal(canReadBoard(member, { status: "draft", visibility: "public" }, { role: "member", status: "active" }), false);
});

test("public boards are readable without a membership", () => {
  assert.equal(canReadBoard(viewer(), { status: "active", visibility: "public" }, null), true);
});

test("private boards need an active membership", () => {
  const board = { status: "active" as const, visibility: "private" as const };
  assert.equal(canReadBoard(viewer({ workspaceMemberId: "m1" }), board, null), false);
  assert.equal(
    canReadBoard(viewer({ workspaceMemberId: "m1" }), board, { role: "member", status: "invited" }),
    false,
  );
  assert.equal(
    canReadBoard(viewer({ workspaceMemberId: "m1" }), board, { role: "member", status: "active" }),
    true,
  );
});

test("internal threads stay team-only inside public boards", () => {
  const board = { status: "active" as const, visibility: "public" as const };
  assert.equal(canReadThread(viewer(), board, null, { visibility: "public" }), true);
  assert.equal(canReadThread(viewer(), board, null, { visibility: "internal" }), false);
});

test("posting follows the board policy and terminal member states", () => {
  const membersBoard = { status: "active" as const, posting: "members" as const };
  assert.equal(canParticipate(viewer(), { ...membersBoard, status: "archived" }, null), false);
  assert.equal(canParticipate(viewer(), { ...membersBoard, posting: "team" }, { role: "member", status: "active" }), false);
  assert.equal(
    canParticipate(viewer({ workspaceMemberId: "m1" }), membersBoard, { role: "member", status: "removed" }),
    false,
  );
  assert.equal(
    canParticipate(viewer({ workspaceMemberId: "m1" }), membersBoard, { role: "member", status: "active" }),
    true,
  );
});

test("moderators keep the room clean", () => {
  assert.equal(canModerate(viewer(), { role: "member", status: "active" }), false);
  assert.equal(canModerate(viewer(), { role: "moderator", status: "active" }), true);
  assert.equal(canModerate(viewer(), { role: "moderator", status: "removed" }), false);
  assert.equal(canModerate(viewer({ isTeam: true }), null), true);
});
