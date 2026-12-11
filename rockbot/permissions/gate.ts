import type { PermissionDecision, ToolRisk } from "../../shared/rockbot/events";
import type { ToolSpec } from "../models/client";
import { toolDefaultRisk, type PermissionAction } from "./rules";

export interface PermissionAskInput {
  tool: string;
  args: Record<string, unknown>;
  reason: string;
  risk: ToolRisk;
  spec: ToolSpec;
  callId: string;
  taskId?: string;
}

export interface PermissionAskResult {
  decision: PermissionDecision;
  /** Id of the UI request, when a human was asked. */
  requestId?: string;
}

export type PermissionAsk = (
  input: PermissionAskInput,
) => Promise<PermissionAskResult>;

export interface PermissionGateOptions {
  unattended?: boolean;
  sessionGrants?: Set<string>;
  autonomy?: "balanced" | "high";
}

function grantKey(tool: string, args: Record<string, unknown>): string {
  const target =
    (args.path as string | undefined) ??
    (args.command as string | undefined) ??
    (args.url as string | undefined) ??
    (args.instruction as string | undefined) ??
    "";
  return `${tool}:${target.slice(0, 160)}`;
}

/**
 * Allow / ask / deny for every tool call. `ask` pauses only the call that
 * raised it; the worker resumes with the user's decision.
 */
export class PermissionGate {
  private readonly grants: Set<string>;

  constructor(
    private readonly ask: PermissionAsk,
    private readonly options: PermissionGateOptions = {},
  ) {
    this.grants = options.sessionGrants ?? new Set<string>();
  }

  async check(
    spec: ToolSpec,
    args: Record<string, unknown>,
    callId = "",
    taskId?: string,
    riskOverride?: ToolRisk,
    metadata: {
      readOnly?: boolean;
      destructive?: boolean;
      forceAsk?: boolean;
      forceAskReason?: string;
    } = {},
  ): Promise<{
    decision: PermissionDecision;
    reason: string;
    requestId?: string;
  }> {
    const risk = riskOverride ?? (spec.function as { risk?: ToolRisk }).risk ?? "read";
    const assessment = toolDefaultRisk(
      spec.function.name,
      risk,
      args,
      this.options.autonomy ?? "balanced",
      metadata,
    );
    if (assessment.action === "allow") {
      return { decision: "allow_once", reason: assessment.reason };
    }
    if (assessment.action === "deny") {
      return { decision: "deny", reason: assessment.reason };
    }
    const key = grantKey(spec.function.name, args);
    if (this.grants.has(key)) {
      return { decision: "allow_session", reason: "Allowed for this session." };
    }
    if (this.options.unattended) {
      return {
        decision: "deny",
        reason: "Unattended mode denies anything that needs approval.",
      };
    }
    const result = await this.ask({
      tool: spec.function.name,
      args,
      reason: assessment.reason,
      risk,
      spec,
      callId,
      ...(taskId ? { taskId } : {}),
    });
    if (result.decision === "allow_session") this.grants.add(key);
    return {
      decision: result.decision,
      reason: assessment.reason,
      ...(result.requestId ? { requestId: result.requestId } : {}),
    };
  }

  grantForSession(tool: string, args: Record<string, unknown>): void {
    this.grants.add(grantKey(tool, args));
  }

  get sessionGrants(): string[] {
    return [...this.grants];
  }
}

export function decideAction(action: PermissionAction): PermissionDecision {
  if (action === "allow") return "allow_once";
  if (action === "deny") return "deny";
  return "deny";
}
