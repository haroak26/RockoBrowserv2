import type { ToolRisk, RockbotFileWire } from "../../shared/rockbot/events";
import type { TurnEmitter } from "../events/bus";
import type { Sandbox } from "../sandbox/types";
import type { ToolSpec } from "../models/client";
import type { PermissionGate } from "../permissions/gate";
import type { ConnectorRegistry } from "../connectors/registry";

export interface HarnessToolSpec {
  name: string;
  label?: string;
  description: string;
  parameters: Record<string, unknown>;
  parallelSafe: boolean;
  risk: ToolRisk;
  readOnly?: boolean;
  destructive?: boolean;
  /** Always ask before running, regardless of the generic risk heuristic. */
  forceAsk?: boolean;
  forceAskReason?: string;
  defaultTimeoutS: number;
  /** Optional per-tool ceiling above the executor's default 300s cap. */
  maxTimeoutS?: number;
  maxOutputChars: number;
}

export interface FileState {
  read: Set<string>;
  written: Set<string>;
}

export interface WebSearchResult {
  title: string;
  url: string;
  excerpt: string;
  publishDate?: string | null;
}

export interface WebProvider {
  search(
    query: string,
    options: { maxResults: number; signal?: AbortSignal },
  ): Promise<WebSearchResult[]>;
  fetch(url: string, signal?: AbortSignal): Promise<{ text: string; title?: string }>;
}

export interface ToolContext {
  sandbox: Sandbox;
  workspaceRoot: string;
  emitter: TurnEmitter;
  taskId: string;
  callId: string;
  signal: AbortSignal;
  permissions: PermissionGate;
  connectors: ConnectorRegistry;
  files: FileState;
  web?: WebProvider;
  maxOutputChars: number;
  maxOutputLines: number;
  /** Ask the TurnRunner for a replan. */
  replan(reason: string): void;
  /** Pause the turn for a real user decision. */
  askUser(input: {
    question: string;
    options: string[];
    callId: string;
  }): Promise<string>;
}

export interface ToolResult {
  ok: boolean;
  output: string;
  truncated?: boolean;
  savedPath?: string;
  artifacts?: RockbotFileWire[];
}

export interface Tool {
  spec: HarnessToolSpec;
  run(args: Record<string, unknown>, ctx: ToolContext): Promise<ToolResult>;
}

export function toProviderSpec(spec: HarnessToolSpec): ToolSpec {
  return {
    type: "function",
    function: {
      name: spec.name,
      description: spec.description,
      parameters: spec.parameters,
    },
  };
}

export function failure(message: string): ToolResult {
  return { ok: false, output: message };
}

export function success(output: string): ToolResult {
  return { ok: true, output };
}

export function stringArg(
  args: Record<string, unknown>,
  name: string,
): string | null {
  const value = args[name];
  return typeof value === "string" ? value : null;
}

export function numberArg(
  args: Record<string, unknown>,
  name: string,
  fallback: number,
): number {
  const value = args[name];
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

export function booleanArg(
  args: Record<string, unknown>,
  name: string,
  fallback = false,
): boolean {
  const value = args[name];
  return typeof value === "boolean" ? value : fallback;
}
