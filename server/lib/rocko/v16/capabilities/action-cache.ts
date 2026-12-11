import type { Capability, CapabilityExecution } from "./types";

function stableValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stableValue);
  if (value && typeof value === "object") {
    const record = value as Record<string, unknown>;
    return Object.fromEntries(
      Object.keys(record)
        .sort()
        .map((key) => [key, stableValue(record[key])]),
    );
  }
  return value;
}

export function actionKey(
  capabilityId: string,
  args: Record<string, unknown>,
): string {
  try {
    return `${capabilityId}:${JSON.stringify(stableValue(args))}`;
  } catch {
    return `${capabilityId}:${String(args)}`;
  }
}

export function isWriteRisk(risk: Capability["risk"] | undefined): boolean {
  return risk === "write_external" || risk === "destructive";
}

export function isReadRisk(risk: Capability["risk"] | undefined): boolean {
  return risk === "read";
}

/**
 * Per-turn safety cache.
 *
 * - A read that already ran is reused instead of shown as a duplicate step.
 * - An identical write is blocked until a read has happened since the last
 *   write, so ambiguous results cannot cause duplicate side effects.
 */
export class TurnActionCache {
  private writes = new Map<string, CapabilityExecution>();
  private reads = new Map<string, CapabilityExecution>();
  private readSinceWrite = false;

  cachedRead(key: string): CapabilityExecution | null {
    return this.reads.get(key) ?? null;
  }

  writeBlocker(key: string): CapabilityExecution | null {
    const prior = this.writes.get(key);
    if (!prior) return null;
    if (prior.skipped) return null;
    return this.readSinceWrite ? null : prior;
  }

  recordWrite(key: string, execution: CapabilityExecution): void {
    this.writes.set(key, execution);
    this.readSinceWrite = false;
    this.reads.clear();
  }

  recordRead(key: string, execution: CapabilityExecution): void {
    this.reads.set(key, execution);
    this.readSinceWrite = true;
  }
}
