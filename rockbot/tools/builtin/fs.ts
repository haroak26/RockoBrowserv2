import {
  failure,
  numberArg,
  stringArg,
  success,
  type Tool,
  type ToolResult,
} from "../base";

const MAX_READ_LINES = 2_000;
const MAX_WRITE_CHARS = 400_000;

function lineWindow(
  content: string,
  offset: number,
  limit: number,
): { text: string; total: number } {
  const lines = content.split("\n");
  const start = Math.max(1, offset);
  const end = Math.min(lines.length, start - 1 + Math.min(limit, MAX_READ_LINES));
  const slice = lines.slice(start - 1, end);
  const numbered = slice
    .map((line, index) => `${String(start + index).padStart(5, " ")}│ ${line}`)
    .join("\n");
  return { text: numbered, total: lines.length };
}

async function fileExists(ctx: Parameters<Tool["run"]>[1], path: string): Promise<boolean> {
  try {
    await ctx.sandbox.readFile(path);
    return true;
  } catch {
    return false;
  }
}

export function readTool(): Tool {
  return {
    spec: {
      name: "read",
      description:
        "Read a workspace file with line numbers. Supports offset and limit; caps at 2000 lines per call. Use it before editing, and use grep for large files.",
      parameters: {
        type: "object",
        additionalProperties: false,
        required: ["path"],
        properties: {
          path: { type: "string", description: "Path inside the workspace." },
          offset: { type: "number", description: "First line (1-based)." },
          limit: { type: "number", description: "Maximum lines." },
        },
      },
      parallelSafe: true,
      risk: "read",
      defaultTimeoutS: 30,
      maxOutputChars: 40_000,
    },
    async run(args, ctx): Promise<ToolResult> {
      const path = stringArg(args, "path");
      if (!path) return failure("A path is required.");
      try {
        const content = await ctx.sandbox.readFile(path);
        const offset = numberArg(args, "offset", 1);
        const limit = numberArg(args, "limit", MAX_READ_LINES);
        const { text, total } = lineWindow(content, offset, limit);
        ctx.files.read.add(path);
        return success(
          `${path} (${total} lines)\n${text || "(empty file)"}${
            total > offset - 1 + MAX_READ_LINES
              ? `\n\n[showing ${MAX_READ_LINES} of ${total} lines; use offset to continue]`
              : ""
          }`,
        );
      } catch (error) {
        return failure(
          `Could not read ${path}: ${
            error instanceof Error ? error.message.slice(0, 400) : "not found"
          }`,
        );
      }
    },
  };
}

export function writeTool(): Tool {
  return {
    spec: {
      name: "write",
      description:
        "Create or overwrite a workspace file. Read an existing file before overwriting it. For long documents, write a skeleton, then append sections with append instead of putting the whole document in one call.",
      parameters: {
        type: "object",
        additionalProperties: false,
        required: ["path", "content"],
        properties: {
          path: { type: "string" },
          content: { type: "string", description: "Full file contents." },
        },
      },
      parallelSafe: false,
      risk: "write",
      defaultTimeoutS: 60,
      maxOutputChars: 2_000,
    },
    async run(args, ctx): Promise<ToolResult> {
      const path = stringArg(args, "path");
      const content = stringArg(args, "content");
      if (!path || content === null) return failure("path and content are required.");
      if (content.length > MAX_WRITE_CHARS) {
        return failure(
          `The file is too large for one write (${content.length} chars). Split it into smaller writes.`,
        );
      }
      const isNew = !(await fileExists(ctx, path));
      if (!isNew && !ctx.files.read.has(path) && !ctx.files.written.has(path)) {
        return failure(
          `Read ${path} before overwriting it, or use edit for a targeted change.`,
        );
      }
      try {
        await ctx.sandbox.writeFile(path, content);
        ctx.files.written.add(path);
        return success(`Wrote ${content.length} chars to ${path}.`);
      } catch (error) {
        return failure(
          `Could not write ${path}: ${
            error instanceof Error ? error.message.slice(0, 400) : "write failed"
          }`,
        );
      }
    },
  };
}

export function appendTool(): Tool {
  return {
    spec: {
      name: "append",
      description:
        "Append text to a workspace file, creating it when missing. Use it for long documents: write a skeleton first, then append one section per call so no single tool call carries the whole file.",
      parameters: {
        type: "object",
        additionalProperties: false,
        required: ["path", "content"],
        properties: {
          path: { type: "string" },
          content: { type: "string", description: "Text to append to the end of the file." },
        },
      },
      parallelSafe: false,
      risk: "write",
      defaultTimeoutS: 60,
      maxOutputChars: 2_000,
    },
    async run(args, ctx): Promise<ToolResult> {
      const path = stringArg(args, "path");
      const content = stringArg(args, "content");
      if (!path || content === null) return failure("path and content are required.");
      if (content.length > MAX_WRITE_CHARS) {
        return failure(
          `The appended text is too large (${content.length} chars). Split it into smaller appends.`,
        );
      }
      let current = "";
      try {
        current = await ctx.sandbox.readFile(path);
      } catch {
        current = "";
      }
      try {
        await ctx.sandbox.writeFile(path, `${current}${content}`);
        ctx.files.written.add(path);
        return success(
          `Appended ${content.length} chars to ${path} (${current.length + content.length} total).`,
        );
      } catch (error) {
        return failure(
          `Could not append to ${path}: ${
            error instanceof Error ? error.message.slice(0, 400) : "write failed"
          }`,
        );
      }
    },
  };
}

export function editTool(): Tool {
  return {
    spec: {
      name: "edit",
      description:
        "Replace an exact string in a workspace file. Fails when the old string is not unique unless replace_all is true. Read the file first.",
      parameters: {
        type: "object",
        additionalProperties: false,
        required: ["path", "old_string", "new_string"],
        properties: {
          path: { type: "string" },
          old_string: { type: "string" },
          new_string: { type: "string" },
          replace_all: { type: "boolean" },
        },
      },
      parallelSafe: false,
      risk: "write",
      defaultTimeoutS: 30,
      maxOutputChars: 2_000,
    },
    async run(args, ctx): Promise<ToolResult> {
      const path = stringArg(args, "path");
      const oldString = stringArg(args, "old_string");
      const newString = stringArg(args, "new_string");
      const replaceAll = args.replace_all === true;
      if (!path || oldString === null || newString === null) {
        return failure("path, old_string and new_string are required.");
      }
      if (!ctx.files.read.has(path) && !ctx.files.written.has(path)) {
        return failure(`Read ${path} before editing it.`);
      }
      let content: string;
      try {
        content = await ctx.sandbox.readFile(path);
      } catch {
        return failure(`File not found: ${path}`);
      }
      const first = content.indexOf(oldString);
      if (first < 0) return failure(`The old string does not appear in ${path}.`);
      if (!replaceAll && content.indexOf(oldString, first + 1) >= 0) {
        return failure(
          "The old string appears more than once. Add more surrounding context or set replace_all.",
        );
      }
      const next = replaceAll
        ? content.split(oldString).join(newString)
        : `${content.slice(0, first)}${newString}${content.slice(first + oldString.length)}`;
      await ctx.sandbox.writeFile(path, next);
      ctx.files.written.add(path);
      const count = replaceAll ? content.split(oldString).length - 1 : 1;
      return success(`Edited ${path} (${count} replacement${count === 1 ? "" : "s"}).`);
    },
  };
}
