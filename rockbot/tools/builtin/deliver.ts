import path from "node:path";
import type { RockbotFileWire } from "../../../shared/rockbot/events";
import {
  failure,
  stringArg,
  success,
  type Tool,
  type ToolResult,
} from "../base";

const MIME: Record<string, string> = {
  ".md": "text/markdown",
  ".txt": "text/plain",
  ".csv": "text/csv",
  ".json": "application/json",
  ".html": "text/html",
  ".pdf": "application/pdf",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".svg": "image/svg+xml",
  ".py": "text/x-python",
  ".ts": "text/typescript",
  ".js": "text/javascript",
  ".zip": "application/zip",
  ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  ".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  ".pptx": "application/vnd.openxmlformats-officedocument.presentationml.presentation",
};

export function mimeFor(target: string): string {
  return MIME[path.extname(target).toLowerCase()] ?? "application/octet-stream";
}

export function sendFileTool(): Tool {
  return {
    spec: {
      name: "send_file",
      description:
        "Mark a finished workspace file as a deliverable. The user gets a card to open, copy or export it. Use it for reports, documents, images, bundles and any file the user asked to keep.",
      parameters: {
        type: "object",
        additionalProperties: false,
        required: ["path"],
        properties: {
          path: { type: "string" },
          display_name: { type: "string" },
        },
      },
      parallelSafe: true,
      risk: "write",
      defaultTimeoutS: 60,
      maxOutputChars: 2_000,
    },
    async run(args, ctx): Promise<ToolResult> {
      const target = stringArg(args, "path");
      if (!target) return failure("A path is required.");
      try {
        let size = 0;
        try {
          const content = await ctx.sandbox.readFile(target);
          size = new TextEncoder().encode(content).length;
        } catch {
          // Binary artifacts cannot always be read as text; the download is
          // still the source of truth.
        }
        const url = await ctx.sandbox.download(target);
        const name =
          stringArg(args, "display_name") ||
          path.posix.basename(target);
        const file: RockbotFileWire = {
          path: target,
          display_name: name,
          mime: mimeFor(target),
          size,
          url,
        };
        await ctx.emitter.emit(
          { type: "file", data: { ...file, taskId: ctx.taskId } },
          ctx.taskId,
        );
        return {
          ok: true,
          output: `Delivered ${name} (${file.size} bytes).`,
          artifacts: [file],
        };
      } catch (error) {
        return failure(
          `Could not deliver ${target}: ${
            error instanceof Error ? error.message.slice(0, 400) : "file not found"
          }`,
        );
      }
    },
  };
}
