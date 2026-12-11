import type { ComputerControl, ComputerSessionStatus } from "../../shared/rockbot/events";

export interface ComputerSnapshot {
  sessionId: string;
  status: ComputerSessionStatus;
  startedAt: number;
  expiresAt?: number;
  pageTitle?: string;
  pageUrl?: string;
  control?: ComputerControl;
}

export type ComputerClickKind = "left" | "double" | "right";

export interface ComputerStreamTarget {
  wsUrl: string;
  password: string;
  headers?: Record<string, string>;
}

export interface ComputerCursor {
  x: number;
  y: number;
  width: number;
  height: number;
  action?: string;
}

export interface ComputerFrame {
  dataUrl: string;
  /** Width and height of the image the model sees. */
  width: number;
  height: number;
  /** Real desktop size used for mouse input. */
  screenWidth: number;
  screenHeight: number;
}

export interface ComputerController {
  readonly sessionId: string;
  acquire(): Promise<ComputerSnapshot>;
  streamTarget(): Promise<ComputerStreamTarget>;
  moveMouse(x: number, y: number): Promise<void>;
  pageTitle(): Promise<string | null>;
  accessibilityTree?(): Promise<string | null>;
  screenSize(): Promise<{ width: number; height: number }>;
  screenshot(): Promise<Uint8Array>;
  screenshotDataUrl(): Promise<ComputerFrame>;
  open(url: string): Promise<void>;
  click(x: number, y: number, kind: ComputerClickKind): Promise<void>;
  type(text: string): Promise<void>;
  press(keys: string | string[]): Promise<void>;
  scroll(direction: "up" | "down", amount: number): Promise<void>;
  wait(ms: number): Promise<void>;
  stop(): Promise<void>;
}

export interface ComputerOperatorStep {
  step: number;
  action:
    | "open"
    | "click"
    | "move"
    | "type"
    | "key"
    | "scroll"
    | "wait"
    | "confirm"
    | "observe";
  summary: string;
  ok: boolean;
  pageTitle?: string;
}

export interface ComputerOperatorResult {
  status: "done" | "blocked" | "failed";
  summary: string;
  steps: number;
  verified: boolean;
  pageTitle?: string;
  pageUrl?: string;
}
