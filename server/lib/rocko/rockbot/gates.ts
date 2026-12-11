import { randomUUID } from "node:crypto";
import type { PermissionDecision } from "@shared/rockbot/events";

function gateTtlMs(): number {
  const parsed = Number.parseInt(process.env.ROCKBOT_GATE_TTL_MS ?? "", 10);
  return Number.isFinite(parsed) && parsed >= 10_000
    ? Math.min(parsed, 24 * 60 * 60_000)
    : 30 * 60_000;
}

const GATE_TTL_MS = gateTtlMs();

interface Gate<T> {
  id: string;
  owner: string;
  turnId: string;
  timer: NodeJS.Timeout;
  resolve: (result: T) => void;
}

export type PermissionGateResult =
  | { type: "decision"; decision: PermissionDecision }
  | { type: "timeout" }
  | { type: "cancelled" };

export type InputGateResult =
  | { type: "answer"; answer: string }
  | { type: "timeout" }
  | { type: "cancelled" };

const permissionGates = new Map<string, Gate<PermissionGateResult>>();
const inputGates = new Map<string, Gate<InputGateResult>>();

function createGate<T>(
  map: Map<string, Gate<T>>,
  owner: string,
  turnId: string,
  timeout: T,
): { id: string; promise: Promise<T> } {
  const id = `gate_${randomUUID()}`;
  let resolve!: (result: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  const timer = setTimeout(() => {
    const gate = map.get(id);
    if (!gate) return;
    map.delete(id);
    gate.resolve(timeout);
  }, GATE_TTL_MS);
  timer.unref?.();
  map.set(id, { id, owner, turnId, timer, resolve });
  return { id, promise };
}

export function waitForPermission(input: {
  owner: string;
  turnId: string;
}): { id: string; promise: Promise<PermissionGateResult> } {
  return createGate(permissionGates, input.owner, input.turnId, { type: "timeout" });
}

export function waitForUserInput(input: {
  owner: string;
  turnId: string;
}): { id: string; promise: Promise<InputGateResult> } {
  return createGate(inputGates, input.owner, input.turnId, { type: "timeout" });
}

function finish<T>(
  map: Map<string, Gate<T>>,
  id: string,
  owner: string,
  result: T,
): boolean {
  const gate = map.get(id);
  if (!gate || gate.owner !== owner) return false;
  map.delete(id);
  clearTimeout(gate.timer);
  gate.resolve(result);
  return true;
}

export function resolvePermission(
  id: string,
  owner: string,
  decision: PermissionDecision,
): boolean {
  return finish(permissionGates, id, owner, { type: "decision", decision });
}

export function resolveUserInput(
  id: string,
  owner: string,
  answer: string,
): boolean {
  return finish(inputGates, id, owner, { type: "answer", answer });
}

export function cancelTurnGates(turnId: string): void {
  for (const [id, gate] of permissionGates) {
    if (gate.turnId !== turnId) continue;
    permissionGates.delete(id);
    clearTimeout(gate.timer);
    gate.resolve({ type: "cancelled" });
  }
  for (const [id, gate] of inputGates) {
    if (gate.turnId !== turnId) continue;
    inputGates.delete(id);
    clearTimeout(gate.timer);
    gate.resolve({ type: "cancelled" });
  }
}

export function gateCountForTests(): number {
  return permissionGates.size + inputGates.size;
}

export function resetGatesForTests(): void {
  for (const gate of permissionGates.values()) clearTimeout(gate.timer);
  for (const gate of inputGates.values()) clearTimeout(gate.timer);
  permissionGates.clear();
  inputGates.clear();
}
