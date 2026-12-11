import type { Tool, ToolResult } from "../../../../rockbot/tools/base";
import { failure, stringArg, success } from "../../../../rockbot/tools/base";
import { codeEnabled, codeRuntimeConfigured } from "../../rocko-code/config";

const SIGNED_IN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export interface SendToCodeDeps {
  configured: () => boolean;
}

/**
 * Hand a plan to Rocko Code. The repository editor is the only editor now, so
 * the handoff carries the brief and opens the Code landing page where the user
 * picks the repository to work in.
 */
export function sendToCodeTool(
  options: { userId: string | null; chatId: string | null },
  deps: SendToCodeDeps = { configured: () => codeRuntimeConfigured() },
): Tool {
  let sent = false;

  return {
    spec: {
      name: "send_to_code",
      label: "Send to Rocko Code",
      description:
        "Hand the plan or brief to Rocko Code, the code editor. Use this only when the user asks to send the app, plan or brief to Rocko Code, build it there, or move the work from chat into Code. Pass a complete product brief: name, users, pages, data model, flows, design direction and acceptance expectations. The brief opens in Rocko Code where the user picks the repository to work in.",
      parameters: {
        type: "object",
        additionalProperties: false,
        required: ["name", "description"],
        properties: {
          name: {
            type: "string",
            description: "Short product name, at most 80 characters.",
          },
          description: {
            type: "string",
            description:
              "Complete build brief. Include the agreed plan, users, pages, data, flows and design direction.",
          },
        },
      },
      parallelSafe: false,
      risk: "write",
      defaultTimeoutS: 120,
      maxOutputChars: 4_000,
    },

    async run(args, ctx): Promise<ToolResult> {
      if (!options.userId || !SIGNED_IN.test(options.userId)) {
        return failure("Sign in to send this plan to Rocko Code, then ask again.");
      }
      if (!codeEnabled() || !deps.configured()) {
        return failure("Rocko Code is not configured on this deployment.");
      }
      if (sent) {
        return success("Rocko Code is already opening with this brief.");
      }

      const name = stringArg(args, "name")?.trim().slice(0, 80) ?? "";
      const description = stringArg(args, "description")?.trim().slice(0, 8_000) ?? "";
      if (!name || !description) {
        return failure("A product name and complete build brief are required.");
      }
      if (description.length < 40) {
        return failure("The build brief is too short. Include the pages, data, flows and design direction.");
      }

      sent = true;
      await ctx.emitter.emit(
        {
          type: "handoff",
          data: {
            target: "code",
            appName: name,
            href: "/build/code",
            brief: description,
            ...(options.chatId ? { chatId: options.chatId } : {}),
          },
        },
        ctx.taskId,
      );

      return success(
        `Sent "${name}" to Rocko Code. Pick the repository to work in and the brief is waiting for you.`,
      );
    },
  };
}
