import assert from "node:assert/strict";
import test from "node:test";
import {
  issueCodeTerminalTicket,
  verifyCodeTerminalTicket,
} from "../lib/rocko-code/terminal";

test("terminal tickets round-trip and expire", () => {
  const { ticket, expiresAt } = issueCodeTerminalTicket("ws-1", "user-1");
  assert.ok(expiresAt > Date.now());
  const verified = verifyCodeTerminalTicket(ticket);
  assert.equal(verified?.workspaceId, "ws-1");
  assert.equal(verified?.userId, "user-1");

  const expired = issueCodeTerminalTicket("ws-1", "user-1", -1000);
  assert.equal(verifyCodeTerminalTicket(expired.ticket), null);
});

test("terminal tickets reject tampering and other workspaces", () => {
  const { ticket } = issueCodeTerminalTicket("ws-1", "user-1");
  assert.equal(verifyCodeTerminalTicket(`${ticket}x`), null);
  const other = verifyCodeTerminalTicket(ticket);
  assert.equal(other?.workspaceId, "ws-1");
  const parts = ticket.split(".");
  const swapped = [parts[0], "ws-2", parts[2], parts[3], parts[4]].join(".");
  assert.equal(verifyCodeTerminalTicket(swapped), null);
});
