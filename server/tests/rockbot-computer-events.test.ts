import assert from "node:assert/strict";
import test from "node:test";
import type { RockbotEvent, RockbotEventBody } from "@shared/rockbot/events";
import {
  applyRockbotEvent,
  createRockbotView,
} from "../../client/src/pages/chat/rockbot/turnMachine";
import {
  signComputerToken,
  verifyComputerToken,
} from "../lib/rocko/computer/token";

function event(body: RockbotEventBody, seq: number): RockbotEvent {
  return {
    ...body,
    id: `evt_${seq}`,
    sessionId: "s1",
    turnId: "turn_1",
    taskId: null,
    seq,
    ts: 1_000 + seq,
  } as RockbotEvent;
}

test("computer session and step events reduce into a live view", () => {
  let view = createRockbotView();
  view = applyRockbotEvent(
    view,
    event(
      {
        type: "computer_session",
        data: {
          sessionId: "cmp_1",
          chatId: "chat_1",
          status: "starting",
          startedAt: 1_000,
        },
      },
      1,
    ),
  );
  assert.equal(view.computer?.status, "starting");
  assert.equal(view.computer?.sessionId, "cmp_1");

  view = applyRockbotEvent(
    view,
    event(
      {
        type: "computer_session",
        data: {
          sessionId: "cmp_1",
          chatId: "chat_1",
          status: "live",
          pageTitle: "Example Domain",
          summary: "A live browser is ready.",
        },
      },
      2,
    ),
  );
  assert.equal(view.computer?.status, "live");
  assert.equal(view.computer?.pageTitle, "Example Domain");
  assert.equal(view.computer?.steps.length, 0);

  view = applyRockbotEvent(
    view,
    event(
      {
        type: "computer_step",
        data: {
          sessionId: "cmp_1",
          step: 1,
          action: "open",
          summary: "Open example.com",
          ok: true,
          pageTitle: "Example Domain",
        },
      },
      3,
    ),
  );
  assert.equal(view.computer?.steps.length, 1);
  assert.equal(view.computer?.steps[0]?.summary, "Open example.com");
  assert.equal(view.computer?.steps[0]?.action, "open");

  view = applyRockbotEvent(
    view,
    event(
      {
        type: "computer_step",
        data: {
          sessionId: "cmp_1",
          step: 2,
          action: "click",
          summary: "Click (10, 20)",
          ok: false,
        },
      },
      4,
    ),
  );
  assert.equal(view.computer?.steps.length, 2);
  assert.equal(view.computer?.steps[1]?.ok, false);
  assert.equal(view.computer?.pageTitle, "Example Domain");

  view = applyRockbotEvent(
    view,
    event(
      {
        type: "computer_cursor",
        data: {
          sessionId: "cmp_1",
          x: 320,
          y: 200,
          width: 1280,
          height: 800,
          action: "click",
        },
      },
      5,
    ),
  );
  assert.deepEqual(view.computer?.cursor, {
    x: 320,
    y: 200,
    width: 1280,
    height: 800,
    action: "click",
  });
});

test("steps from another computer session are ignored", () => {
  let view = createRockbotView();
  view = applyRockbotEvent(
    view,
    event(
      {
        type: "computer_session",
        data: {
          sessionId: "cmp_1",
          chatId: "chat_1",
          status: "live",
        },
      },
      1,
    ),
  );
  view = applyRockbotEvent(
    view,
    event(
      {
        type: "computer_step",
        data: {
          sessionId: "cmp_2",
          step: 1,
          action: "open",
          summary: "Other session",
        },
      },
      2,
    ),
  );
  assert.equal(view.computer?.steps.length, 0);
});


test("computer stream tickets are scoped and tamper-proof", () => {
  const token = signComputerToken({
    chatId: "chat_1",
    sessionId: "cmp_1",
    ownerKey: "owner_1",
    ttlMs: 60_000,
  });
  const verified = verifyComputerToken(token);
  assert.ok(verified);
  assert.equal(verified.chatId, "chat_1");
  assert.equal(verified.sessionId, "cmp_1");
  assert.equal(verified.ownerKey, "owner_1");
  assert.equal(verified.control, "agent");

  const interactive = verifyComputerToken(
    signComputerToken({
      chatId: "chat_1",
      sessionId: "cmp_1",
      ownerKey: "owner_1",
      control: "user",
    }),
  );
  assert.equal(interactive?.control, "user");

  const tampered = `${token.slice(0, -1)}${token.endsWith("a") ? "b" : "a"}`;
  assert.equal(verifyComputerToken(tampered), null);
  assert.equal(
    verifyComputerToken(
      signComputerToken({
        chatId: "chat_1",
        sessionId: "cmp_1",
        ownerKey: "owner_1",
        ttlMs: -1,
      }),
    ),
    null,
  );
});
