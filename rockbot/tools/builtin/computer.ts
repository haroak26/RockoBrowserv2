import type { ModelClient } from "../../models/client";
import type { ComputerControl } from "../../../shared/rockbot/events";
import type { ComputerController, ComputerSnapshot } from "../../computer/types";
import { runComputerOperator } from "../../computer/operator";
import {
  failure,
  numberArg,
  stringArg,
  success,
  type Tool,
  type ToolResult,
} from "../base";

const MAX_STEPS_CEILING = 40;

export interface ComputerToolDeps {
  configured: () => boolean;
  signedIn: () => boolean;
  sessionId: string;
  ownerKey: string;
  chatId: string;
  acquire: (input: {
    ownerKey: string;
    chatId: string;
  }) => Promise<ComputerController>;
  release: (controller: ComputerController) => void;
  sessionMeta: () => {
    exists: boolean;
    reused: boolean;
    manualChangeAt: number | null;
    control: ComputerControl | null;
  };
  waitForAgent: (
    signal: AbortSignal,
    sinceManualChangeAt?: number,
  ) => Promise<{
    waited: boolean;
    changed: boolean;
    note?: string;
    manualChangeAt?: number;
  }>;
  clients: ModelClient[];
  maxSteps: number;
  maxWallMs: number;
  planReasoning?: "none" | "low" | "medium" | "high" | "max";
  stepReasoning?: "none" | "low" | "medium" | "high" | "max";
  recoveryReasoning?: "none" | "low" | "medium" | "high" | "max";
  onUsage?: (usage: Record<string, number> | null, model: string) => void;
}

function clip(value: string, max: number): string {
  const clean = value.replace(/\s+/g, " ").trim();
  return clean.length > max ? `${clean.slice(0, max - 1)}…` : clean;
}

export function computerTool(deps: ComputerToolDeps): Tool {
  return {
    spec: {
      name: "computer",
      label: "Use the computer",
      description:
        "Control a real cloud Chrome browser in the Daytona desktop. Use it when the user asks Rocko to use a computer or browser, or when a website task has no connected-app tool. Pass one complete instruction, optionally a public start URL and a step budget. The tool runs its own screenshot/action loop and returns what it actually verified. The user sees a live preview in chat. Never use it for local files, shell, code, or apps that already have tools. One computer task at a time.",
      parameters: {
        type: "object",
        additionalProperties: false,
        required: ["instruction"],
        properties: {
          instruction: {
            type: "string",
            description:
              "A complete, self-contained outcome for the browser, including any details, filters, quantities or data to collect.",
          },
          start_url: {
            type: "string",
            description:
              "Optional public http or https URL to open before starting.",
          },
          max_steps: {
            type: "integer",
            minimum: 1,
            maximum: MAX_STEPS_CEILING,
            description: "Optional step budget. Defaults to the server limit.",
          },
        },
      },
      parallelSafe: false,
      risk: "exec",
      readOnly: false,
      forceAsk: true,
      forceAskReason:
        "Rocko will control a cloud browser and can view and interact with websites as you.",
      defaultTimeoutS: 600,
      maxTimeoutS: 600,
      maxOutputChars: 12_000,
    },

    async run(args, ctx): Promise<ToolResult> {
      if (!deps.configured()) {
        return failure(
          "The computer is not configured on this deployment. Add DAYTONA_API_KEY and enable ROCKO_COMPUTER_ENABLED.",
        );
      }
      if (!deps.signedIn()) {
        return failure("Sign in to let Rocko use the computer.");
      }
      const instruction = stringArg(args, "instruction")?.trim().slice(0, 4_000) ?? "";
      if (!instruction) {
        return failure("A complete browser instruction is required.");
      }
      const meta = deps.sessionMeta();
      const startUrl = meta.reused
        ? ""
        : stringArg(args, "start_url")?.trim() ?? "";
      const operatorInstruction = meta.manualChangeAt
        ? `${instruction}\n\nThe user manually used the browser in this chat. Start from the current page. Do not reload it or reopen a previous start URL.`
        : instruction;
      const maxSteps = Math.max(
        1,
        Math.min(
          deps.maxSteps,
          MAX_STEPS_CEILING,
          Math.round(numberArg(args, "max_steps", deps.maxSteps)),
        ),
      );

      await ctx.emitter.emit(
        {
          type: "computer_session",
          data: {
            sessionId: deps.sessionId,
            chatId: deps.chatId,
            status: "starting",
            startedAt: Date.now(),
            ...(meta.control ? { control: meta.control } : {}),
          },
        },
        ctx.taskId,
      );

      let controller: ComputerController;
      try {
        controller = await deps.acquire({
          ownerKey: deps.ownerKey,
          chatId: deps.chatId,
        });
      } catch (error) {
        const message =
          error instanceof Error
            ? error.message.slice(0, 400)
            : "The computer could not start.";
        await ctx.emitter.emit(
          {
            type: "computer_session",
            data: {
              sessionId: deps.sessionId,
              chatId: deps.chatId,
              status: "error",
              startedAt: Date.now(),
              message,
            },
          },
          ctx.taskId,
        );
        return failure(`The computer could not start: ${message}`);
      }

      let thoughtStream: Awaited<
        ReturnType<typeof ctx.emitter.beginCommentary>
      > | null = null;
      const closeThought = async (text?: string) => {
        if (!thoughtStream) return;
        const stream = thoughtStream;
        thoughtStream = null;
        await stream.end(text).catch(() => undefined);
      };

      let lastManualChangeAt = meta.manualChangeAt ?? 0;
      try {
        const snapshot = await controller.acquire();
        await ctx.emitter.emit(
          {
            type: "computer_session",
            data: {
              sessionId: controller.sessionId,
              chatId: deps.chatId,
              status: "live",
              startedAt: snapshot.startedAt,
              ...(snapshot.expiresAt ? { expiresAt: snapshot.expiresAt } : {}),
              ...(snapshot.pageUrl ? { pageUrl: snapshot.pageUrl } : {}),
              ...(meta.control ? { control: meta.control } : {}),
              summary: "A live browser is ready. You can watch every action here.",
            },
          },
          ctx.taskId,
        );

        const result = await runComputerOperator({
          controller,
          clients: deps.clients,
          instruction: operatorInstruction,
          ...(startUrl ? { startUrl } : {}),
          maxSteps,
          maxWallMs: deps.maxWallMs,
          ...(deps.planReasoning ? { planReasoning: deps.planReasoning } : {}),
          ...(deps.stepReasoning ? { stepReasoning: deps.stepReasoning } : {}),
          ...(deps.recoveryReasoning
            ? { recoveryReasoning: deps.recoveryReasoning }
            : {}),
          signal: ctx.signal,
          ...(deps.onUsage ? { onUsage: deps.onUsage } : {}),
          beforeStep: async () => {
            const gate = await deps.waitForAgent(
              ctx.signal,
              lastManualChangeAt,
            );
            if (gate.manualChangeAt) {
              lastManualChangeAt = gate.manualChangeAt;
            }
            if (gate.waited || gate.changed) {
              await ctx.emitter.commentary(
                "You're back in charge. I'm looking at your current page.",
                "note",
                { taskId: ctx.taskId },
              );
            }
            return gate;
          },
          onStep: async (step) => {
            await ctx.emitter.emit(
              {
                type: "computer_step",
                data: {
                  sessionId: controller.sessionId,
                  step: step.step,
                  action: step.action,
                  summary: clip(step.summary, 240),
                  ok: step.ok,
                },
              },
              ctx.taskId,
            );
          },
          onThoughtDelta: async (delta) => {
            if (!delta) return;
            thoughtStream ??= await ctx.emitter.beginCommentary("note", {
              taskId: ctx.taskId,
            });
            await thoughtStream.delta(delta);
          },
          onThoughtEnd: async (text) => {
            if (!thoughtStream && !text.trim()) return;
            thoughtStream ??= await ctx.emitter.beginCommentary("note", {
              taskId: ctx.taskId,
            });
            await closeThought(text);
          },
          onCursor: async (cursor) => {
            await ctx.emitter.emit(
              {
                type: "computer_cursor",
                data: {
                  sessionId: controller.sessionId,
                  x: cursor.x,
                  y: cursor.y,
                  width: cursor.width,
                  height: cursor.height,
                  ...(cursor.action ? { action: cursor.action } : {}),
                },
              },
              ctx.taskId,
            );
          },
          confirm: async ({ summary }) => {
            const decision = await ctx.permissions.check(
              {
                type: "function",
                function: {
                  name: "computer_confirm",
                  description:
                    "Approve a sensitive action the computer is about to take in the browser.",
                  parameters: {
                    type: "object",
                    additionalProperties: false,
                    properties: {
                      summary: { type: "string" },
                      page_title: { type: "string" },
                    },
                  },
                },
              },
              {
                summary,
              },
              `${ctx.callId}_confirm`,
              ctx.taskId,
              "external",
              { destructive: true },
            );
            return (
              decision.decision === "allow_once" ||
              decision.decision === "allow_session"
            );
          },
        });

        await closeThought();
        await ctx.emitter.emit(
          {
            type: "computer_session",
            data: {
              sessionId: controller.sessionId,
              chatId: deps.chatId,
              status: "live",
              summary: clip(result.summary, 300),
            },
          },
          ctx.taskId,
        );

        const report = [
          `Status: ${result.status}`,
          `Summary: ${result.summary}`,
          `Steps: ${result.steps}`,
          `Verified: ${result.verified ? "yes" : "no"}`,
        ].join("\n");

        return result.status === "done" ? success(report) : failure(report);
      } catch (error) {
        await closeThought();
        const message =
          error instanceof Error
            ? error.message.slice(0, 400)
            : "The computer task failed.";
        await ctx.emitter.emit(
          {
            type: "computer_session",
            data: {
              sessionId: controller.sessionId,
              chatId: deps.chatId,
              status: "error",
              message,
            },
          },
          ctx.taskId,
        );
        return failure(`The computer task failed: ${message}`);
      } finally {
        deps.release(controller);
      }
    },
  };
}
