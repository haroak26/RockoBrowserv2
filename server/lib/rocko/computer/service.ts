import { createHash } from "node:crypto";
import type {
  ComputerController,
  ComputerSnapshot,
  ComputerStreamTarget,
} from "../../../../rockbot/computer/types";
import type { ComputerControl, ComputerSessionStatus } from "../../../../shared/rockbot/events";
import { computerConfig, isComputerConfigured } from "./config";
import { ComputerSessionController } from "./controller";
import type { ComputerDesktopSandbox } from "./controller";
import { createDaytonaComputerSandbox } from "./daytona";

interface ComputerRecord {
  controller: ComputerSessionController;
  sessionId: string;
  ownerKey: string;
  chatId: string;
  status: ComputerSessionStatus;
  control: ComputerControl;
  manualChangeAt: number | null;
  startedAt: number;
  lastUsedAt: number;
  idleTimer: ReturnType<typeof setTimeout> | null;
  controlWaiters: Set<() => void>;
}

export interface ComputerSessionView {
  session: ComputerSnapshot & {
    ownerKey: string;
    chatId: string;
    status: ComputerSessionStatus;
    control: ComputerControl;
    manualChangeAt?: number;
    lastUsedAt: number;
  };
  target: ComputerStreamTarget | null;
}

const recordsByKey = new Map<string, ComputerRecord>();
const recordsById = new Map<string, ComputerRecord>();

function keyFor(ownerKey: string, chatId: string): string {
  return `${ownerKey}::${chatId}`;
}

async function createComputerSandbox(input: {
  ownerKey: string;
  chatId: string;
  config: ReturnType<typeof computerConfig>;
}): Promise<ComputerDesktopSandbox> {
  return createDaytonaComputerSandbox(input);
}

export function computerSessionId(ownerKey: string, chatId: string): string {
  return `cmp_${createHash("sha256")
    .update(`${ownerKey}:${chatId}`)
    .digest("hex")
    .slice(0, 24)}`;
}

function clearIdle(record: ComputerRecord): void {
  if (record.idleTimer) {
    clearTimeout(record.idleTimer);
    record.idleTimer = null;
  }
}

function removeRecord(record: ComputerRecord): void {
  clearIdle(record);
  recordsByKey.delete(keyFor(record.ownerKey, record.chatId));
  recordsById.delete(record.sessionId);
}

function snapshotOf(record: ComputerRecord): ComputerSessionView["session"] {
  return {
    sessionId: record.sessionId,
    ownerKey: record.ownerKey,
    chatId: record.chatId,
    status: record.status,
    control: record.control,
    ...(record.manualChangeAt ? { manualChangeAt: record.manualChangeAt } : {}),
    startedAt: record.startedAt,
    lastUsedAt: record.lastUsedAt,
    expiresAt: record.lastUsedAt + computerConfig().timeoutMs,
  };
}

function scheduleIdle(record: ComputerRecord): void {
  clearIdle(record);
  if (record.control === "user") return;
  const config = computerConfig();
  record.idleTimer = setTimeout(() => {
    record.idleTimer = null;
    if (recordsById.get(record.sessionId) !== record) return;
    void record.controller.pause().catch(() => undefined);
    record.status = "paused";
  }, config.idleTimeoutMs);
  record.idleTimer.unref?.();
}

function resolveControlWaiters(record: ComputerRecord): void {
  for (const resolve of [...record.controlWaiters]) resolve();
  record.controlWaiters.clear();
}

function activeCount(ownerKey: string): number {
  let count = 0;
  for (const record of recordsByKey.values()) {
    if (record.ownerKey === ownerKey && record.status !== "ended" && record.status !== "error") {
      count += 1;
    }
  }
  return count;
}

export class ComputerSessionService {
  configured(): boolean {
    return isComputerConfigured();
  }

  sessionId(ownerKey: string, chatId: string): string {
    return computerSessionId(ownerKey, chatId);
  }

  peek(ownerKey: string, chatId: string): {
    active: boolean;
    pageTitle?: string;
    lastSummary?: string;
  } | null {
    const record = recordsByKey.get(keyFor(ownerKey, chatId));
    if (!record) return null;
    return {
      active: record.status === "live" || record.status === "starting",
    };
  }

  async acquire(input: {
    ownerKey: string;
    chatId: string;
  }): Promise<ComputerController> {
    if (!this.configured()) {
      throw new Error("The computer is not configured on this deployment.");
    }
    const existing = recordsByKey.get(keyFor(input.ownerKey, input.chatId));
    if (existing) {
      return this.resumeRecord(existing);
    }
    const config = computerConfig();
    if (activeCount(input.ownerKey) >= config.maxSessionsPerOwner) {
      throw new Error(
        "The computer is already running in another chat. Stop it or wait for it to finish.",
      );
    }
    const sessionId = computerSessionId(input.ownerKey, input.chatId);
    const sandbox = await createComputerSandbox({
      ownerKey: input.ownerKey,
      chatId: input.chatId,
      config,
    });
    const controller = new ComputerSessionController(sandbox, sessionId, config);
    const record: ComputerRecord = {
      controller,
      sessionId,
      ownerKey: input.ownerKey,
      chatId: input.chatId,
      status: "starting",
      control: "agent",
      manualChangeAt: null,
      startedAt: Date.now(),
      lastUsedAt: Date.now(),
      idleTimer: null,
      controlWaiters: new Set(),
    };
    recordsByKey.set(keyFor(input.ownerKey, input.chatId), record);
    recordsById.set(sessionId, record);
    return controller;
  }

  release(controller: ComputerController): void {
    const record = recordsById.get(controller.sessionId);
    if (!record) return;
    record.lastUsedAt = Date.now();
    record.status = "live";
    if (record.control === "agent") scheduleIdle(record);
  }

  sessionMeta(ownerKey: string, chatId: string): {
    exists: boolean;
    reused: boolean;
    manualChangeAt: number | null;
    control: ComputerControl | null;
  } {
    const record = recordsByKey.get(keyFor(ownerKey, chatId));
    if (!record) {
      return { exists: false, reused: false, manualChangeAt: null, control: null };
    }
    return {
      exists: true,
      reused: true,
      manualChangeAt: record.manualChangeAt,
      control: record.control,
    };
  }

  async takeover(
    ownerKey: string,
    chatId: string,
  ): Promise<ComputerSessionView | null> {
    const record = recordsByKey.get(keyFor(ownerKey, chatId));
    if (!record || record.status === "ended" || record.status === "error") {
      return null;
    }
    await this.resumeRecord(record);
    record.control = "user";
    record.status = "live";
    record.lastUsedAt = Date.now();
    clearIdle(record);
    const target = await record.controller.streamTarget();
    return { session: snapshotOf(record), target };
  }

  async releaseControl(
    ownerKey: string,
    chatId: string,
  ): Promise<ComputerSessionView | null> {
    const record = recordsByKey.get(keyFor(ownerKey, chatId));
    if (!record || record.status === "ended" || record.status === "error") {
      return null;
    }
    record.control = "agent";
    record.manualChangeAt = Date.now();
    record.status = "live";
    record.lastUsedAt = Date.now();
    resolveControlWaiters(record);
    scheduleIdle(record);
    const target = await record.controller.streamTarget();
    return { session: snapshotOf(record), target };
  }

  async waitForAgent(
    ownerKey: string,
    chatId: string,
    signal: AbortSignal,
    sinceManualChangeAt = 0,
  ): Promise<{
    waited: boolean;
    changed: boolean;
    note?: string;
    manualChangeAt?: number;
  }> {
    const record = recordsByKey.get(keyFor(ownerKey, chatId));
    if (!record) return { waited: false, changed: false };
    const manualChanged = Boolean(
      record.manualChangeAt && record.manualChangeAt > sinceManualChangeAt,
    );
    if (record.control === "agent" && !manualChanged) {
      return { waited: false, changed: false };
    }
    if (record.control === "user") {
      await new Promise<void>((resolve) => {
        const done = () => {
          signal.removeEventListener("abort", done);
          record.controlWaiters.delete(done);
          resolve();
        };
        record.controlWaiters.add(done);
        if (signal.aborted) done();
        else signal.addEventListener("abort", done, { once: true });
      });
    }
    const changed = Boolean(
      record.manualChangeAt && record.manualChangeAt > sinceManualChangeAt,
    );
    return {
      waited: record.control === "agent",
      changed,
      ...(record.manualChangeAt
        ? { manualChangeAt: record.manualChangeAt }
        : {}),
      note: changed
        ? "The user manually used the browser. Re-observe the current page and continue from it. Do not reload, reopen the start URL, or reset the page."
        : "The user used the browser. Re-observe the current page before continuing.",
    };
  }

  async view(
    ownerKey: string,
    chatId: string,
    sessionId?: string | null,
  ): Promise<ComputerSessionView | null> {
    const record = recordsByKey.get(keyFor(ownerKey, chatId));
    if (!record) return null;
    if (sessionId && record.sessionId !== sessionId) return null;
    if (record.status === "paused" || record.status === "ended" || record.status === "error") {
      return { session: snapshotOf(record), target: null };
    }
    record.lastUsedAt = Date.now();
    const target = await record.controller.streamTarget();
    record.status = "live";
    scheduleIdle(record);
    return { session: snapshotOf(record), target };
  }

  async resume(ownerKey: string, chatId: string): Promise<ComputerSessionView | null> {
    const record = recordsByKey.get(keyFor(ownerKey, chatId));
    if (!record) return null;
    await this.resumeRecord(record);
    const target = await record.controller.streamTarget();
    record.status = "live";
    record.lastUsedAt = Date.now();
    scheduleIdle(record);
    return { session: snapshotOf(record), target };
  }

  async streamTarget(
    ownerKey: string,
    chatId: string,
    sessionId: string,
    control: ComputerControl = "agent",
  ): Promise<ComputerStreamTarget | null> {
    const record = recordsByKey.get(keyFor(ownerKey, chatId));
    if (!record || record.sessionId !== sessionId) return null;
    if (record.status === "paused" || record.status === "ended" || record.status === "error") {
      return null;
    }
    if (control === "user" && record.control !== "user") return null;
    record.lastUsedAt = Date.now();
    scheduleIdle(record);
    return record.controller.streamTarget();
  }

  async frame(ownerKey: string, chatId: string): Promise<Uint8Array | null> {
    const record = recordsByKey.get(keyFor(ownerKey, chatId));
    if (!record || record.status === "paused" || record.status === "ended") return null;
    record.lastUsedAt = Date.now();
    scheduleIdle(record);
    return record.controller.screenshot();
  }

  async stop(ownerKey: string, chatId: string): Promise<boolean> {
    const record = recordsByKey.get(keyFor(ownerKey, chatId));
    if (!record) return false;
    record.status = "ended";
    record.control = "agent";
    resolveControlWaiters(record);
    removeRecord(record);
    await record.controller.stop().catch(() => undefined);
    return true;
  }

  async shutdown(): Promise<void> {
    const records = [...recordsById.values()];
    recordsById.clear();
    recordsByKey.clear();
    await Promise.all(records.map((record) => record.controller.stop().catch(() => undefined)));
  }

  private async resumeRecord(record: ComputerRecord): Promise<ComputerController> {
    if (record.status === "live" || record.status === "starting") {
      record.lastUsedAt = Date.now();
      return record.controller;
    }
    if (record.status === "ended" || record.status === "error") {
      throw new Error("This computer session has ended. Start a new computer task.");
    }
    const config = computerConfig();
    const sandbox = await createComputerSandbox({
      ownerKey: record.ownerKey,
      chatId: record.chatId,
      config,
    });
    record.controller = new ComputerSessionController(sandbox, record.sessionId, config);
    record.status = "starting";
    record.lastUsedAt = Date.now();
    clearIdle(record);
    return record.controller;
  }
}

let service: ComputerSessionService | null = null;

export function getComputerService(): ComputerSessionService {
  if (!service) service = new ComputerSessionService();
  return service;
}
