import { randomUUID } from "node:crypto";
import type { ToolResult } from "./base";
import type { ToolContext } from "./base";
import { validateArguments } from "./registry";
import type { ToolRegistry } from "./registry";
import { parseToolArguments } from "../models/fallback_parser";
import { stripEmDashes } from "../../shared/text";
import { fixTypos } from "../../shared/typos";

export interface ToolCallInput {
  callId: string;
  name: string;
  arguments: string;
}

export interface ExecutedCall {
  callId: string;
  name: string;
  args: Record<string, unknown>;
  result: ToolResult;
  durationMs: number;
  parallelGroup?: number;
  /** False when the row was intentionally kept out of the trace. */
  emitted?: boolean;
}

interface Batch {
  calls: ToolCallInput[];
  parallelGroup?: number;
}

function pathOf(call: ToolCallInput): string | null {
  try {
    const parsed = JSON.parse(call.arguments || "{}") as Record<string, unknown>;
    return typeof parsed.path === "string" ? parsed.path : null;
  } catch {
    return null;
  }
}

function conflicts(left: ToolCallInput, right: ToolCallInput): boolean {
  if (left.name === "bash" || right.name === "bash") return true;
  const leftPath = pathOf(left);
  const rightPath = pathOf(right);
  return Boolean(leftPath && rightPath && leftPath === rightPath);
}


export interface WriteAttempt {
  attempts: number;
  blocks: number;
  ok: boolean;
  readEpoch: number;
  lastOutcome: "ok" | "failed" | "ambiguous";
}

const WRITE_TARGET_KEYS = [
  "event_id",
  "eventId",
  "message_id",
  "messageId",
  "thread_id",
  "threadId",
  "file_id",
  "fileId",
  "page_id",
  "pageId",
  "issue_id",
  "issueId",
  "record_id",
  "recordId",
  "contact_id",
  "contactId",
  "meeting_id",
  "meetingId",
  "id",
];

const WRITE_CONTAINER_KEYS = [
  "calendar_id",
  "calendarId",
  "list_id",
  "listId",
  "board_id",
  "boardId",
  "channel",
  "channel_id",
  "channelId",
  "parent_id",
  "parentId",
  "space_id",
  "spaceId",
];

function readText(value: unknown): string | null {
  if (typeof value === "string" && value.trim()) return value.trim();
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  if (Array.isArray(value)) {
    const parts = value
      .map((entry) => readText(entry))
      .filter((entry): entry is string => Boolean(entry));
    return parts.length > 0 ? parts.join(",") : null;
  }
  const record = value && typeof value === "object"
    ? (value as Record<string, unknown>)
    : null;
  if (!record) return null;
  for (const key of [
    "dateTime",
    "datetime",
    "date",
    "value",
    "email",
    "address",
    "name",
    "title",
    "id",
  ]) {
    const found = readText(record[key]);
    if (found) return found;
  }
  return null;
}

function firstText(
  args: Record<string, unknown>,
  keys: string[],
): string | null {
  for (const key of keys) {
    const found = readText(args[key]);
    if (found) return found;
  }
  return null;
}

function normalizeText(value: string): string {
  return value.trim().toLowerCase().replace(/\s+/g, " ");
}

function normalizeTimestamp(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? normalizeText(value) : date.toISOString();
}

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

function semanticFallback(tool: string, args: Record<string, unknown>): string {
  try {
    return `${tool}:${JSON.stringify(stableValue(args))}`;
  } catch {
    return `${tool}:${String(args)}`;
  }
}

/**
 * Identity of a side effect, not of its exact payload. This is what stops the
 * same calendar event/email/target being written twice after a timeout, a
 * no-op success or a slightly changed retry.
 */
export function semanticWriteKey(
  tool: string,
  args: Record<string, unknown>,
): string {
  const lower = tool.toLowerCase();
  const target = firstText(args, WRITE_TARGET_KEYS);
  if (
    target &&
    /(?:update|patch|edit|delete|remove|move|cancel|archive|rename|complete|set)/.test(
      lower,
    )
  ) {
    return `${tool}:target:${normalizeText(target)}`;
  }
  if (/(?:create|add|insert|schedule|book)/.test(lower)) {
    const title = firstText(args, ["summary", "title", "name", "subject"]);
    const start = firstText(args, [
      "start_time",
      "start_datetime",
      "startTime",
      "startDateTime",
      "start",
      "date",
      "when",
      "due_date",
      "dueDate",
    ]);
    const container = firstText(args, WRITE_CONTAINER_KEYS);
    const containerKey =
      container && normalizeText(container) !== "primary"
        ? normalizeText(container)
        : "";
    if (title || start) {
      return `${tool}:create:${normalizeText(title ?? "")}:${
        start ? normalizeTimestamp(start) : ""
      }:${containerKey}`;
    }
  }
  if (/(?:send|reply|forward|post|upload|share|invite)/.test(lower)) {
    const recipients = firstText(args, [
      "to",
      "recipients",
      "attendees",
      "guests",
      "invitees",
      "emails",
      "email",
      "channel",
    ]);
    const subject = firstText(args, ["subject", "title", "thread_id", "threadId"]);
    const body = firstText(args, ["body", "message", "text", "content", "description"]);
    if (recipients || subject) {
      return `${tool}:send:${normalizeText(recipients ?? "")}:${normalizeText(
        subject ?? "",
      )}:${normalizeText((body ?? "").slice(0, 500))}`;
    }
  }
  return semanticFallback(tool, args);
}

/**
 * Runs one step's tool calls. Independent read-only calls are grouped and run
 * with bounded concurrency; everything else runs in emitted order. Results
 * always come back in the original call order.
 */
const CONTENT_FIELDS = new Set([
  "body",
  "message",
  "text",
  "content",
  "description",
  "summary",
  "subject",
  "caption",
  "comment",
  "note",
  "notes",
  "new_string",
]);

const PROSE_FILE = /\.(?:md|markdown|txt|html|htm|eml|rst)$/i;

function cleanProse(value: string): string {
  return fixTypos(stripEmDashes(value));
}

function sanitizeUserContentArgs(
  tool: string,
  risk: string,
  readOnly: boolean | undefined,
  args: Record<string, unknown>,
): Record<string, unknown> {
  const proseFileTool = tool === "write" || tool === "append" || tool === "edit";
  if ((risk !== "external" || readOnly === true) && !proseFileTool) {
    return args;
  }
  if (proseFileTool && !PROSE_FILE.test(String(args.path ?? ""))) {
    return args;
  }
  const next = { ...args };
  for (const key of Object.keys(next)) {
    if (!CONTENT_FIELDS.has(key)) continue;
    const value = next[key];
    if (typeof value === "string" && value.trim()) {
      next[key] = cleanProse(value);
    }
  }
  return next;
}

export class ToolExecutor {
  constructor(
    private readonly registry: ToolRegistry,
    private readonly base: Omit<ToolContext, "callId" | "taskId"> & {
      taskId: string;
      concurrency: number;
      actionLedger?: Set<string>;
      failureLedger?: Map<string, number>;
      toolFailureLedger?: Map<string, number>;
      writeLedger?: Map<string, WriteAttempt>;
      readEpoch?: { value: number };
    },
  ) {}

  private partition(calls: ToolCallInput[]): Batch[] {
    const batches: Batch[] = [];
    let group: ToolCallInput[] = [];
    let groupIndex = 0;
    const flush = () => {
      if (group.length === 0) return;
      batches.push({
        calls: group,
        ...(group.length > 1 ? { parallelGroup: groupIndex } : {}),
      });
      groupIndex += 1;
      group = [];
    };
    for (const call of calls) {
      const tool = this.registry.get(call.name);
      const parallelSafe = tool?.spec.parallelSafe === true;
      if (!parallelSafe) {
        flush();
        batches.push({ calls: [call] });
        continue;
      }
      if (
        group.some(
          (entry) =>
            conflicts(entry, call) ||
            this.registry.get(entry.name)?.spec.parallelSafe !== true,
        )
      ) {
        flush();
      }
      group.push(call);
    }
    flush();
    return batches;
  }

  async run(calls: ToolCallInput[]): Promise<ExecutedCall[]> {
    const batches = this.partition(calls);
    const results = new Map<string, ExecutedCall>();
    for (const batch of batches) {
      const runOne = (call: ToolCallInput) => this.runOne(call, batch.parallelGroup);
      if (batch.calls.length === 1) {
        const only = batch.calls[0] as ToolCallInput;
        const result = await runOne(only);
        results.set(only.callId, result);
        continue;
      }
      const executed = await mapWithConcurrency(
        batch.calls,
        Math.max(1, this.base.concurrency),
        runOne,
      );
      for (const result of executed) results.set(result.callId, result);
    }
    return calls
      .map((call) => results.get(call.callId))
      .filter((call): call is ExecutedCall => Boolean(call));
  }

  private actionKey(tool: string, args: Record<string, unknown>): string {
    const sorted = Object.keys(args)
      .sort()
      .map((key) => [key, args[key]] as const);
    return `${tool}:${JSON.stringify(sorted)}`;
  }

  private async runOne(
    call: ToolCallInput,
    parallelGroup?: number,
  ): Promise<ExecutedCall> {
    const startedAt = Date.now();
    const tool = this.registry.get(call.name);
    const argsParsed = parseToolArguments(call.arguments);
    const emitToolCall = async (): Promise<void> => {
      await this.base.emitter.emit(
        {
          type: "tool_call",
          data: {
            callId: call.callId,
            tool: call.name,
            ...(tool?.spec.label ? { label: tool.spec.label } : {}),
            args: argsParsed.ok ? argsParsed.value : {},
            ...(tool ? { risk: tool.spec.risk } : {}),
            ...(parallelGroup !== undefined ? { parallelGroup } : {}),
            taskId: this.base.taskId,
          },
        },
        this.base.taskId,
      );
    };
    if (!tool) {
      await emitToolCall();
      return this.finish(call, {}, {
        ok: false,
        output: `Unknown tool "${call.name}". Use only the tools in the current list.`,
      }, startedAt, parallelGroup);
    }
    if (!argsParsed.ok) {
      await emitToolCall();
      return this.finish(call, {}, {
        ok: false,
        output: `${argsParsed.error}. Retry with valid JSON arguments.`,
      }, startedAt, parallelGroup);
    }
    const validation = validateArguments(tool.spec.parameters, argsParsed.value, {
      strict: tool.spec.risk === "external" && tool.spec.readOnly !== true,
    });
    if (validation) {
      await emitToolCall();
      return this.finish(call, argsParsed.value, {
        ok: false,
        output: validation,
      }, startedAt, parallelGroup);
    }

    const cleanedArgs = sanitizeUserContentArgs(
      tool.spec.name,
      tool.spec.risk,
      tool.spec.readOnly,
      argsParsed.value,
    );
    argsParsed.value = cleanedArgs;
    const externalWrite = tool.spec.risk === "external" && !tool.spec.readOnly;
    const semanticKey = semanticWriteKey(tool.spec.name, cleanedArgs);
    const readEpoch = this.base.readEpoch?.value ?? 0;
    const prior = externalWrite
      ? this.base.writeLedger?.get(semanticKey)
      : undefined;
    if (prior) {
      const readSince = readEpoch > prior.readEpoch;
      let blockedMessage = "";
      if (prior.ok || prior.lastOutcome === "ok") {
        blockedMessage =
          "This write already succeeded this turn. Do not repeat it. Verify with a read if needed, then report the result.";
      } else if (!readSince) {
        blockedMessage = `STOP: this ${
          tool.spec.label ?? tool.spec.name
        } write may already have completed. Do not retry it. First verify the current state with a read action.`;
      } else if (prior.attempts >= 2) {
        blockedMessage = `STOP: this write has already been attempted ${prior.attempts} times. Do not retry it. Report the limitation honestly.`;
      }
      if (blockedMessage) {
        prior.blocks += 1;
        if (prior.blocks >= 2) {
          this.base.replan(
            `The ${tool.spec.label ?? tool.spec.name} write could not be verified. Do not repeat it; report the limitation or use a read-only check.`,
          );
        }
        return this.finish(call, argsParsed.value, {
          ok: false,
          output: blockedMessage,
        }, startedAt, parallelGroup, false, false);
      }
    }

    const ledger = this.base.actionLedger;
    const actionKey = this.actionKey(tool.spec.name, argsParsed.value);
    const key = externalWrite ? actionKey : null;
    const exactFailures = this.base.failureLedger?.get(actionKey) ?? 0;
    const toolFailures = this.base.toolFailureLedger?.get(tool.spec.name) ?? 0;
    if (exactFailures >= 2 || (externalWrite && toolFailures >= 3)) {
      this.base.replan(
        `The ${
          tool.spec.label ?? tool.spec.name
        } action has failed repeatedly (${Math.max(
          exactFailures,
          toolFailures,
        )} times). Stop retrying and choose a different approach.`,
      );
      return this.finish(call, argsParsed.value, {
        ok: false,
        output: `This action has failed ${
          Math.max(exactFailures, toolFailures)
        } times in a row. Do not retry it. Replan or use a different tool.`,
      }, startedAt, parallelGroup, false, false);
    }
    if (ledger && key && ledger.has(key)) {
      return this.finish(call, argsParsed.value, {
        ok: false,
        output:
          "This exact app action already succeeded this turn. Do not repeat it; verify the result or take a different action.",
      }, startedAt, parallelGroup, false, false);
    }
    await emitToolCall();
    const permission = await this.base.permissions.check(
      {
        type: "function",
        function: {
          name: tool.spec.name,
          description: tool.spec.description,
          parameters: tool.spec.parameters,
        },
      },
      argsParsed.value,
      call.callId,
      this.base.taskId,
      tool.spec.risk,
      {
        readOnly: tool.spec.readOnly,
        destructive: tool.spec.destructive,
        forceAsk: tool.spec.forceAsk,
        ...(tool.spec.forceAskReason
          ? { forceAskReason: tool.spec.forceAskReason }
          : {}),
      },
    );
    if (permission.decision !== "allow_once" && permission.decision !== "allow_session") {
      await this.base.emitter.emit(
        {
          type: "permission_decision",
          data: {
            id: permission.requestId ?? `perm_${randomUUID()}`,
            callId: call.callId,
            decision: permission.decision,
          },
        },
        this.base.taskId,
      );
      return this.finish(call, argsParsed.value, {
        ok: false,
        output: `Denied by the user: ${permission.reason}. Do not retry this exact action; explain the limitation or choose another approach.`,
      }, startedAt, parallelGroup);
    }
    if (permission.requestId) {
      await this.base.emitter.emit(
        {
          type: "permission_decision",
          data: {
            id: permission.requestId,
            callId: call.callId,
            decision: permission.decision,
          },
        },
        this.base.taskId,
      );
    }

    let writeAttempt: WriteAttempt | undefined;
    if (externalWrite && this.base.writeLedger) {
      writeAttempt = {
        attempts: (prior?.attempts ?? 0) + 1,
        blocks: prior?.blocks ?? 0,
        ok: false,
        readEpoch,
        lastOutcome: "ambiguous",
      };
      this.base.writeLedger.set(semanticKey, writeAttempt);
    }

    const controller = new AbortController();
    const onAbort = () => controller.abort();
    if (this.base.signal.aborted) controller.abort();
    this.base.signal.addEventListener("abort", onAbort, { once: true });
    const timeoutMs =
      Math.max(1, Number(argsParsed.value.timeout_s ?? tool.spec.defaultTimeoutS)) *
      1_000;
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, Math.min(timeoutMs, (tool.spec.maxTimeoutS ?? 300) * 1_000));
    timer.unref?.();
    let result: ToolResult;
    try {
      const ctx: ToolContext = {
        ...this.base,
        callId: call.callId,
        taskId: this.base.taskId,
        signal: controller.signal,
      };
      result = await tool.run(argsParsed.value, ctx);
    } catch (error) {
      result = {
        ok: false,
        output:
          error instanceof Error
            ? error.message.slice(0, 4_000)
            : "The tool failed.",
      };
    } finally {
      clearTimeout(timer);
      this.base.signal.removeEventListener("abort", onAbort);
    }
    if (timedOut) {
      result = {
        ok: false,
        output: `Tool timed out after ${Math.round(timeoutMs / 1_000)}s.${
          result?.output ? `\nPartial output:\n${result.output.slice(0, 4_000)}` : ""
        }${
          externalWrite
            ? "\n\nThis write may have completed before the timeout. Do not retry it until you verify the current state with a read action."
            : ""
        }`,
      };
    }
    if (ledger && key && result.ok) ledger.add(key);
    if (writeAttempt) {
      writeAttempt.readEpoch = readEpoch;
      if (result.ok) {
        writeAttempt.ok = true;
        writeAttempt.lastOutcome = "ok";
      } else if (/reported success but|may already have completed/i.test(result.output)) {
        writeAttempt.lastOutcome = "ambiguous";
      } else {
        writeAttempt.lastOutcome =
          /invalid|required|unknown argument|must be|not connected|unauthori[sz]ed|schema|status.?4/i.test(
            result.output,
          )
            ? "failed"
            : "ambiguous";
      }
    }
    if (result.ok && tool.spec.readOnly === true) {
      if (this.base.readEpoch) this.base.readEpoch.value += 1;
    }
    if (result.ok) {
      this.base.failureLedger?.delete(actionKey);
      this.base.toolFailureLedger?.delete(tool.spec.name);
    } else {
      this.base.failureLedger?.set(actionKey, exactFailures + 1);
      this.base.toolFailureLedger?.set(tool.spec.name, toolFailures + 1);
    }
    return this.finish(call, argsParsed.value, result, startedAt, parallelGroup);
  }

  private async finish(
    call: ToolCallInput,
    args: Record<string, unknown>,
    result: ToolResult,
    startedAt: number,
    parallelGroup?: number,
    emitResult = true,
    emittedCall = true,
  ): Promise<ExecutedCall> {
    let output = result.output;
    let truncated = result.truncated === true;
    let savedPath = result.savedPath;
    const maxChars = this.base.maxOutputChars;
    const maxLines = this.base.maxOutputLines;
    const lines = output.split("\n");
    if (!truncated && (output.length > maxChars || lines.length > maxLines)) {
      const clippedLines = lines.slice(0, maxLines).join("\n");
      const head = clippedLines.slice(0, maxChars);
      const omitted = Math.max(0, output.length - head.length);
      const callId = `${this.base.taskId}_${call.callId}`.replace(
        /[^a-zA-Z0-9_-]/g,
        "_",
      );
      const path = `${this.base.workspaceRoot}/.harness/outputs/${callId}.txt`;
      try {
        await this.base.sandbox.writeFile(path, output);
        savedPath = path;
      } catch {
        savedPath = undefined;
      }
      output = `${head}\n\n[truncated: ${omitted} chars omitted${
        savedPath ? `; full output saved to ${savedPath}` : ""
      }]`;
      truncated = true;
    }
    const durationMs = Math.max(0, Date.now() - startedAt);
    const eventOutput =
      output.length > 6_000
        ? `${output.slice(0, 6_000)}\n… [${output.length - 6_000} chars in full result]`
        : output;
    if (emitResult) {
      await this.base.emitter.emit(
        {
          type: "tool_result",
          data: {
            callId: call.callId,
            tool: call.name,
            ok: result.ok,
            output: eventOutput,
            truncated,
            durationMs,
            ...(savedPath ? { savedPath } : {}),
            ...(result.artifacts ? { artifacts: result.artifacts } : {}),
            taskId: this.base.taskId,
          },
        },
        this.base.taskId,
      );
    }
    return {
      callId: call.callId,
      name: call.name,
      args,
      result: { ...result, output, truncated, savedPath },
      durationMs,
      ...(parallelGroup !== undefined ? { parallelGroup } : {}),
      ...(emittedCall ? {} : { emitted: false }),
    };
  }
}

async function mapWithConcurrency<T, R>(
  values: T[],
  limit: number,
  run: (value: T) => Promise<R>,
): Promise<R[]> {
  const output: R[] = new Array(values.length);
  let next = 0;
  const workers = Array.from(
    { length: Math.min(limit, values.length) },
    async () => {
      while (true) {
        const index = next;
        next += 1;
        if (index >= values.length) return;
        output[index] = await run(values[index] as T);
      }
    },
  );
  await Promise.all(workers);
  return output;
}
