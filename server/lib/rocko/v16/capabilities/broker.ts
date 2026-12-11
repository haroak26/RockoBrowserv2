import type { Capability, BrokerInput, CapabilityContext, CapabilityExecution } from "./types";
import { toolSpecFor } from "./types";
import { createBuiltinCapabilities } from "./sources/builtins";
import { createMcpCapabilities } from "./sources/mcp";
import { createComposioCapabilities } from "./sources/composio";

import { confirmationFields, missingInputFields, validateArguments } from "./schema";
import { extractEvidence, verifiedWrite } from "./evidence";
import { sanitizeText } from "../display";
import { cleanModelName } from "./policy";
import { v16ToolShortlist } from "../config";

export const CORE_TOOL_NAMES = new Set([
  "web_search",
  "read_page",
  "view_image",
  "inspect_file",
  "list_attachments",
  "use_skill",
  "list_skills",
]);

const STOP = new Set([
  "the",
  "and",
  "for",
  "with",
  "from",
  "this",
  "that",
  "your",
  "you",
  "into",
  "about",
  "have",
  "has",
  "are",
  "was",
  "will",
  "can",
  "all",
  "any",
  "use",
  "using",
  "make",
  "get",
  "set",
  "new",
  "task",
  "work",
  "please",
  "help",
  "find",
  "read",
  "check",
  "get",
]);

function tokens(value: string): string[] {
  return value
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((token) => token.length >= 3 && !STOP.has(token));
}

function score(capability: Capability, text: string, words: Set<string>): number {
  let score = 0;
  const title = tokens(`${capability.display.title} ${capability.display.subtitle ?? ""}`);
  const name = tokens(capability.modelName);
  const description = tokens(capability.description);
  for (const token of title) if (words.has(token)) score += 4;
  for (const token of name) if (words.has(token)) score += 3;
  for (const token of description) if (words.has(token)) score += 1;
  const lower = text.toLowerCase();
  if (capability.display.title && lower.includes(capability.display.title.toLowerCase())) {
    score += 6;
  }
  if (capability.source === "composio" && title.some((token) => words.has(token))) {
    score += 2;
  }
  if (capability.source === "mcp" && title.some((token) => words.has(token))) {
    score += 2;
  }
  return score;
}

function uniqueModelNames(capabilities: Capability[]): Capability[] {
  const used = new Map<string, number>();
  for (const capability of capabilities) {
    const base = cleanModelName(capability.modelName, "connected_app");
    const count = used.get(base) ?? 0;
    used.set(base, count + 1);
    capability.modelName = count === 0 ? base : `${base}_${count + 1}`;
  }
  return capabilities;
}

export class ToolBroker {
  private capabilities: Capability[] = [];
  private byId = new Map<string, Capability>();
  private preferredToolkits: string[] = [];

  async collect(input: BrokerInput): Promise<Capability[]> {
    this.preferredToolkits = (input.requiredToolkits ?? [])
      .map((name) => name.trim().toLowerCase())
      .filter(Boolean);
    const capabilities: Capability[] = [
      ...createBuiltinCapabilities({
        owner: input.owner,
        files: input.files,
        skills: input.skills,
        location: input.location ?? null,
      }),
    ];

    const configs = [...input.mcpServers, ...input.connectorMcpServers];
    const composite = await createMcpCapabilities({
      owner: input.owner,
      configs,
      signal: input.signal,
      log: input.log,
    });
    capabilities.push(...composite.capabilities);

    if (composite.sandbox) {
      const useCase = input.tasks
        .map((task) => `${task.title}. ${task.goal}`)
        .join(" ")
        .slice(0, 700);
      const composio = await createComposioCapabilities({
        sandbox: composite.sandbox,
        owner: input.owner,
        useCase: `${useCase} ${input.message.slice(0, 300)}`,
        requiredToolkits: input.requiredToolkits ?? [],
        signal: input.signal,
        log: input.log,
      });
      capabilities.push(...composio);
    }

    const deduped = new Map<string, Capability>();
    for (const capability of capabilities) deduped.set(capability.id, capability);
    this.capabilities = uniqueModelNames([...deduped.values()]);
    this.byId = new Map(this.capabilities.map((capability) => [capability.id, capability]));
    return this.capabilities;
  }

  all(): Capability[] {
    return this.capabilities;
  }

  shortlist(
    capabilities: Capability[],
    task: { title: string; goal: string },
    message: string,
    max = v16ToolShortlist(),
    requiredToolkits: string[] = [],
  ): Capability[] {
    if (capabilities.length <= max) return capabilities;
    const text = `${task.title} ${task.goal} ${message}`;
    const words = new Set(tokens(text));
    const core = capabilities.filter((capability) => CORE_TOOL_NAMES.has(capability.modelName));
    const preferred = new Set([
      ...this.preferredToolkits,
      ...requiredToolkits
        .map((name) => name.trim().toLowerCase())
        .filter(Boolean),
    ]);
    const isPreferred = (capability: Capability): boolean => {
      if (preferred.size === 0) return false;
      const haystack = `${capability.display.title} ${
        capability.display.subtitle ?? ""
      } ${capability.description}`.toLowerCase();
      for (const name of preferred) {
        if (!name) continue;
        if (haystack.includes(name)) return true;
        if (
          name
            .split(/\s+/)
            .filter((word) => word.length >= 4 && word !== "google")
            .some((word) => haystack.includes(word))
        ) {
          return true;
        }
      }
      return false;
    };
    const scored = capabilities
      .filter((capability) => !CORE_TOOL_NAMES.has(capability.modelName))
      .map((capability) => ({
        capability,
        score: score(capability, text, words) + (isPreferred(capability) ? 20 : 0),
      }))
      .sort((left, right) => right.score - left.score);
    const selected = new Map<string, Capability>();
    for (const capability of core) selected.set(capability.id, capability);
    // Required app tools are never dropped by the shortlist budget: a basic
    // "check my calendar" must expose the calendar actions every time.
    for (const entry of scored) {
      if (isPreferred(entry.capability)) {
        selected.set(entry.capability.id, entry.capability);
      }
    }
    const limit = Math.min(32, Math.max(max, core.length + selected.size));
    for (const entry of scored) {
      if (selected.size >= limit) break;
      if (entry.score > 0) selected.set(entry.capability.id, entry.capability);
    }
    if (selected.size < Math.min(8, limit)) {
      for (const entry of scored) {
        if (selected.size >= Math.min(8, limit)) break;
        selected.set(entry.capability.id, entry.capability);
      }
    }
    return [...selected.values()];
  }

  specs(capabilities: Capability[]) {
    return capabilities.map((capability) =>
      toolSpecFor({
        ...capability,
        modelName: cleanModelName(capability.modelName, "connected_app"),
      }),
    );
  }

  capability(id: string): Capability | null {
    return this.byId.get(id) ?? null;
  }

  async execute(
    capabilityId: string,
    args: Record<string, unknown>,
    ctx: CapabilityContext,
  ): Promise<CapabilityExecution> {
    const capability = this.byId.get(capabilityId);
    if (!capability) {
      return {
        ok: false,
        failure: true,
        summary: "Action unavailable",
        content: "That action is not available. Use another action or explain the limitation.",
        evidence: [],
        error: "The action is not available.",
      };
    }

    let merged = { ...args };
    let validation = validateArguments(capability.parameters, merged);
    if (!validation.ok) {
      const fields = missingInputFields(capability.parameters, merged);
      if (fields.length === 0) {
        return {
          ok: false,
          failure: true,
          summary: "Invalid action input",
          content: `The action arguments are invalid: ${validation.error}. Fix them and retry.`,
          evidence: [],
          error: validation.error,
        };
      }
      const values = await ctx.requestInput(fields);
      if (!values) {
        return {
          ok: false,
          skipped: true,
          summary: "Needs input",
          content: "The user did not provide the missing details. Do not retry the same action.",
          evidence: [],
        };
      }
      merged = { ...merged, ...values };
      validation = validateArguments(capability.parameters, merged);
      if (!validation.ok) {
        return {
          ok: false,
          failure: true,
          summary: "Invalid action input",
          content: `The action arguments are still invalid: ${validation.error}.`,
          evidence: [],
          error: validation.error,
        };
      }
    }

    if (
      capability.risk === "write_external" ||
      capability.risk === "destructive"
    ) {
      const approved = await ctx.confirm({
        title: sanitizeText(
          capability.display.titleDone ?? capability.display.title,
          100,
        ),
        fields: confirmationFields(merged),
        risk: capability.risk,
        preview: sanitizeText(JSON.stringify(merged).slice(0, 500), 500),
      });
      if (!approved) {
        return {
          ok: false,
          skipped: true,
          summary: "Cancelled",
          content:
            "The user cancelled this action. Do not claim it happened. Choose another approach or close the task.",
          evidence: [],
        };
      }
    }

    let result;
    try {
      result = await capability.execute(merged, ctx);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return {
        ok: false,
        failure: true,
        summary: "Action failed",
        content: `The action failed: ${message.slice(0, 300)}. Do not claim it succeeded.`,
        evidence: [],
        error: message.slice(0, 300),
      };
    }

    const evidence = result.evidence.length > 0 ? result.evidence : extractEvidence(result.raw);
    const verification = verifiedWrite({
      risk: capability.risk,
      evidence,
      result: result.raw ?? result.content,
      args: merged,
      ok: result.ok,
    });
    const ok = result.ok && verification.ok;
    const summary = result.summary || (ok ? "Done" : "Action failed");
    return {
      ok,
      ...(ok ? {} : { failure: true }),
      ...(verification.ambiguous ? { ambiguous: true } : {}),
      ...(verification.warning ? { warning: verification.warning } : {}),
      summary,
      content: [
        result.content,
        verification.error ? `VERIFICATION: ${verification.error}` : "",
        verification.warning ? `WARNING: ${verification.warning}` : "",
      ]
        .filter(Boolean)
        .join("\n\n"),
      evidence: verification.evidence,
      ...(verification.error ? { error: verification.error } : {}),
      ...(result.parts ? { parts: result.parts } : {}),
    };
  }
}

