import type {
  Evidence,
  PendingInputField,
  StepDisplay,
  StepKind,
} from "@shared/rocko-v16/events";
import type { V16ToolSpec } from "../model";
import type { V16File } from "../workspace";

export type CapabilitySource = "builtin" | "mcp" | "composio" | "skill" | "project";

export type CapabilityRisk = "read" | "write_local" | "write_external" | "destructive";

export interface CapabilityResult {
  ok: boolean;
  summary: string;
  content: string;
  evidence: Evidence[];
  failure?: boolean;
  /** The provider succeeded but confirmation is incomplete. */
  warning?: string;
  /** The provider may have succeeded even though it returned an error. */
  ambiguous?: boolean;
  raw?: unknown;
  /** Optional multimodal parts (for image inspection). */
  parts?: unknown[];
}

export interface CapabilityContext {
  userId: string;
  turnId: string;
  taskId: string;
  stepId: string;
  signal: AbortSignal;
  timeZone?: string;
  emit: (event: unknown) => void;
  log: (line: string) => void;
  confirm: (input: {
    title: string;
    fields: { label: string; value: string }[];
    risk: "write_external" | "destructive";
    preview?: string;
  }) => Promise<boolean>;
  requestInput: (
    fields: PendingInputField[],
  ) => Promise<Record<string, unknown> | null>;
}

export interface Capability {
  id: string;
  source: CapabilitySource;
  /** Clean function name exposed to the model. Never the raw provider name. */
  modelName: string;
  display: StepDisplay;
  description: string;
  /** JSON Schema for the arguments. */
  parameters: Record<string, unknown>;
  kind: StepKind;
  annotations?: {
    readOnly?: boolean;
    destructive?: boolean;
    openWorld?: boolean;
  };
  risk: CapabilityRisk;
  execute(
    args: Record<string, unknown>,
    ctx: CapabilityContext,
  ): Promise<CapabilityResult>;
}

export interface CapabilityExecution {
  ok: boolean;
  summary: string;
  content: string;
  evidence: Evidence[];
  failure?: boolean;
  skipped?: boolean;
  error?: string;
  warning?: string;
  ambiguous?: boolean;
  parts?: unknown[];
}

export interface BrokerInput {
  userId: string;
  turnId: string;
  owner: string;
  message: string;
  tasks: { title: string; goal: string }[];
  skills: {
    id?: string;
    name: string;
    description?: string;
    instructions: string;
    enabled?: boolean;
    attachments?: {
      id?: string;
      name: string;
      type?: string;
      size?: number;
      kind?: "image" | "file";
      url?: string;
      text?: string;
    }[];
  }[];
  /** Display names of connected apps this turn depends on. */
  requiredToolkits?: string[];
  mcpServers: { name: string; url: string; headers?: Record<string, string> }[];
  connectorMcpServers: { name: string; url: string; headers?: Record<string, string> }[];
  files: V16File[];
  location?: string | null;
  signal: AbortSignal;
  log: (line: string) => void;
}

export function toolSpecFor(capability: Capability): V16ToolSpec {
  return {
    type: "function",
    function: {
      name: capability.modelName,
      description: capability.description,
      parameters: capability.parameters,
    },
  };
}
