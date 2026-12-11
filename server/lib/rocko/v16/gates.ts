import { randomUUID } from "node:crypto";

export const GATE_TTL_MS = 5 * 60_000;

interface Gate {
  id: string;
  kind: "action" | "input";
  owner: string;
  turnId: string;
  timer: NodeJS.Timeout;
  resolve: (result: GateResult) => void;
}

export type GateResult =
  | { type: "approved" }
  | { type: "rejected" }
  | { type: "input"; values: Record<string, unknown> }
  | { type: "timeout" }
  | { type: "cancelled" };

const gates = new Map<string, Gate>();

function createGate(
  kind: "action" | "input",
  owner: string,
  turnId: string,
): { id: string; promise: Promise<GateResult> } {
  const id = `gate-${randomUUID()}`;
  let resolve!: (result: GateResult) => void;
  const promise = new Promise<GateResult>((done) => {
    resolve = done;
  });
  const timer = setTimeout(() => {
    const gate = gates.get(id);
    if (!gate) return;
    gates.delete(id);
    gate.resolve({ type: "timeout" });
  }, GATE_TTL_MS);
  timer.unref?.();
  gates.set(id, { id, kind, owner, turnId, timer, resolve });
  return { id, promise };
}

export function waitForAction(input: {
  owner: string;
  turnId: string;
}): { id: string; promise: Promise<GateResult> } {
  return createGate("action", input.owner, input.turnId);
}

export function waitForInput(input: {
  owner: string;
  turnId: string;
}): { id: string; promise: Promise<GateResult> } {
  return createGate("input", input.owner, input.turnId);
}

function finish(id: string, owner: string, result: GateResult): boolean {
  const gate = gates.get(id);
  if (!gate || gate.owner !== owner) return false;
  gates.delete(id);
  clearTimeout(gate.timer);
  gate.resolve(result);
  return true;
}

export function resolveAction(
  id: string,
  owner: string,
  approved: boolean,
): boolean {
  return finish(id, owner, approved ? { type: "approved" } : { type: "rejected" });
}

export function resolveInput(
  id: string,
  owner: string,
  values: Record<string, unknown>,
): boolean {
  return finish(id, owner, { type: "input", values });
}

export function cancelTurnGates(turnId: string): void {
  for (const [id, gate] of gates) {
    if (gate.turnId !== turnId) continue;
    gates.delete(id);
    clearTimeout(gate.timer);
    gate.resolve({ type: "cancelled" });
  }
}

export function gateCountForTests(): number {
  return gates.size;
}

export function resetGatesForTests(): void {
  for (const gate of gates.values()) clearTimeout(gate.timer);
  gates.clear();
}
