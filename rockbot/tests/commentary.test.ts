import assert from "node:assert/strict";
import test from "node:test";
import { EventBus, TurnEmitter } from "../events/bus";
import { MemoryEventStore } from "../events/store";
import type { RockbotEvent } from "../../shared/rockbot/events";

test("commentary streams before the full replay event", async () => {
  const bus = new EventBus("commentary", new MemoryEventStore());
  const emitter = new TurnEmitter(bus, "turn");
  const events: RockbotEvent[] = [];
  bus.subscribe((event) => events.push(event));
  await emitter.commentaryStream(
    "I'll write the story and check it.",
    "opening",
    {},
    { paceMs: 0, chunkWords: 2 },
  );
  assert.equal(events[0]?.type, "commentary");
  if (events[0]?.type === "commentary") {
    assert.equal(events[0].data.streaming, true);
    assert.equal(events[0].data.text, "");
  }
  const deltas = events.filter((event) => event.type === "commentary_delta");
  assert.ok(deltas.length > 1);
  const final = events[events.length - 1];
  assert.ok(final && final.type === "commentary");
  if (final.type === "commentary") {
    assert.equal(final.data.streaming, false);
    assert.equal(final.data.text, "I'll write the story and check it.");
    assert.equal(final.data.streamId, events[0]?.type === "commentary" ? events[0].data.streamId : "");
  }
});
