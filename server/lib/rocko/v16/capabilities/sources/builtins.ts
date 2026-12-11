import sharp from "sharp";
import { fetchPageText } from "../../../../agent-tools";
import { isWebSearchConfigured, searchWeb } from "../../../../web-search";
import {
  downloadSandboxFile,
  isSandboxConfigured,
  runSandboxCommand,
  writeSandboxFile,
} from "../../../../sandbox";
import type { Capability, CapabilityContext, CapabilityResult } from "../types";
import type { V16File } from "../../workspace";
import {
  findWorkspaceFile,
  inspectWorkspaceFile,
  readWorkspaceBytes,
  syncAttachment,
  workspaceManifest,
} from "../../workspace";
import { imageBytesToDataUrl } from "../../media";
import { stepDisplay } from "../../display";

export interface BuiltinOptions {
  owner: string;
  files: V16File[];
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
  location?: string | null;
}

function stringArg(args: Record<string, unknown>, name: string): string {
  const value = args[name];
  return typeof value === "string" ? value.trim() : "";
}

function shortHost(value: string): string {
  try {
    return new URL(value).hostname.replace(/^www\./, "");
  } catch {
    return value.slice(0, 60);
  }
}

function clip(value: string, max: number): string {
  if (value.length <= max) return value;
  const head = Math.floor(max * 0.6);
  return `${value.slice(0, head)}\n… [trimmed] …\n${value.slice(-(max - head - 30))}`;
}

function failure(summary: string, content: string): CapabilityResult {
  return { ok: false, failure: true, summary, content, evidence: [] };
}

async function searchFiles(
  files: V16File[],
  query: string,
): Promise<V16File | null> {
  return findWorkspaceFile(files, query);
}

function workspaceTool(
  name: "list_attachments" | "view_image" | "inspect_file",
  options: BuiltinOptions,
): Capability {
  const files = options.files;
  return {
    id: `builtin:${name}`,
    source: "builtin",
    modelName: name,
    kind: name === "view_image" ? "image" : "file",
    risk: "read",
    display:
      name === "view_image"
        ? stepDisplay({ title: "Viewing the image", titleDone: "Viewed the image" })
        : name === "inspect_file"
          ? stepDisplay({ title: "Reading the file", titleDone: "Read the file" })
          : stepDisplay({ title: "Looking at the files", titleDone: "Looked at the files" }),
    description:
      name === "list_attachments"
        ? "List the files uploaded in this conversation with their names, kinds, turns and sandbox paths."
        : name === "view_image"
          ? "View an image uploaded in this conversation. You can crop or zoom for detail."
          : "Read the text content of a file uploaded in this conversation, including PDF and DOCX.",
    parameters:
      name === "list_attachments"
        ? { type: "object", properties: {} }
        : {
            type: "object",
            properties: {
              file: { type: "string", description: "Attachment name, id or sandbox path." },
              ...(name === "view_image"
                ? {
                    crop: {
                      type: "string",
                      description: "Optional crop as x,y,width,height in pixels.",
                    },
                    zoom: {
                      type: "number",
                      description: "Optional zoom factor between 1 and 4.",
                    },
                  }
                : {}),
            },
            required: ["file"],
          },
    async execute(args, _ctx: CapabilityContext): Promise<CapabilityResult> {
      if (name === "list_attachments") {
        if (files.length === 0) {
          return {
            ok: true,
            summary: "No files",
            content: "No files have been uploaded in this conversation.",
            evidence: [],
          };
        }
        return {
          ok: true,
          summary: `${files.length} file${files.length === 1 ? "" : "s"}`,
          content: workspaceManifest(files),
          evidence: [{ kind: "count", label: "Files", value: String(files.length) }],
        };
      }
      const query = stringArg(args, "file") || stringArg(args, "path");
      if (!query) return failure("No file", "A file name, id or sandbox path is required.");
      const file = await searchFiles(files, query);
      if (!file) {
        return failure(
          "File not found",
          `No attachment matches "${query}". Available files: ${
            files.map((entry) => entry.name).join(", ") || "none"
          }.`,
        );
      }
      if (name === "view_image") {
        if (file.kind !== "image") {
          return failure("Not an image", `"${file.name}" is not an image. Use inspect_file.`);
        }
        const bytes = await readWorkspaceBytes(options.owner, file);
        if (!bytes) return failure("Image unavailable", `Could not load "${file.name}".`);
        let view = Buffer.from(bytes);
        const crop = stringArg(args, "crop");
        if (crop) {
          const [x, y, width, height] = crop
            .split(",")
            .map((value) => Number.parseInt(value.trim(), 10));
          if ([x, y, width, height].every((value) => Number.isFinite(value) && value > 0)) {
            try {
              view = await sharp(view)
                .extract({
                  left: x as number,
                  top: y as number,
                  width: width as number,
                  height: height as number,
                })
                .toBuffer();
            } catch {
              // Fall back to the full image.
            }
          }
        }
        const zoom = Number(args.zoom);
        if (Number.isFinite(zoom) && zoom > 1) {
          try {
            const meta = await sharp(view).metadata();
            if (meta.width && meta.height) {
              const factor = Math.min(Math.max(zoom, 1), 4);
              view = await sharp(view)
                .resize({
                  width: Math.round(meta.width * factor),
                  height: Math.round(meta.height * factor),
                  fit: "inside",
                  withoutEnlargement: false,
                })
                .toBuffer();
            }
          } catch {
            // Keep the current view.
          }
        }
        const rendered = await imageBytesToDataUrl(new Uint8Array(view));
        if (!rendered) return failure("Unreadable image", `Could not decode "${file.name}".`);
        return {
          ok: true,
          summary: `${rendered.width}x${rendered.height}`,
          content: `Image: ${file.name} (${rendered.width}x${rendered.height}). Look carefully at labels, shapes and text; do not guess a brand from color alone.`,
          evidence: [],
          parts: [{ type: "image_url", image_url: { url: rendered.dataUrl } }],
        };
      }
      if (file.kind === "image") {
        return failure("Use view_image", `"${file.name}" is an image. Use view_image.`);
      }
      const inspected = await inspectWorkspaceFile(options.owner, file);
      if (!inspected.text?.trim()) {
        return failure("No readable text", `No readable text was found in "${file.name}".`);
      }
      return {
        ok: true,
        summary: `Read ${file.name}`,
        content: `FILE: ${file.name}\n${inspected.text.slice(0, 20_000)}`,
        evidence: [],
      };
    },
  };
}

function builtinSearch(options: BuiltinOptions): Capability {
  return {
    id: "builtin:web_search",
    source: "builtin",
    modelName: "web_search",
    kind: "search",
    risk: "read",
    display: stepDisplay({ title: "Searching the web", titleDone: "Searched the web" }),
    description:
      "Search the public web for current or externally verifiable facts. Returns numbered sources you can cite.",
    parameters: {
      type: "object",
      properties: {
        query: { type: "string", description: "A focused search query." },
        max_results: {
          type: "integer",
          minimum: 1,
          maximum: 10,
          description: "How many results to return. Default 5.",
        },
      },
      required: ["query"],
    },
    async execute(args, ctx) {
      const query = stringArg(args, "query").slice(0, 200);
      if (!query) return failure("No query", "A search query is required.");
      if (!isWebSearchConfigured()) {
        return failure(
          "Search unavailable",
          "Web search is not configured. Do not invent current facts; state what could not be verified.",
        );
      }
      const requested = Number(args.max_results);
      const maxResults = Number.isFinite(requested)
        ? Math.min(Math.max(Math.floor(requested), 1), 10)
        : 5;
      const sources = await searchWeb(
        {
          objective: query,
          queries: [query],
          location: options.location ?? null,
          maxResults,
        },
        ctx.signal,
      );
      if (sources.length === 0) {
        return failure("No results", `No results for "${query}". Try a different query.`);
      }
      const notes = sources.map((source, index) => {
        return `[${index + 1}] ${source.title}\n${source.url}\n${(source.excerpt ?? "").slice(0, 500)}`;
      });
      return {
        ok: true,
        summary: `${sources.length} ${sources.length === 1 ? "source" : "sources"}`,
        content: `SEARCH RESULTS for "${query}" (cite as [n]):\n\n${notes.join("\n\n")}`,
        evidence: sources.slice(0, 6).map((source) => ({
          kind: "url" as const,
          label: source.title.slice(0, 80),
          value: source.url,
        })),
      };
    },
  };
}

function builtinRead(): Capability {
  return {
    id: "builtin:read_page",
    source: "builtin",
    modelName: "read_page",
    kind: "read",
    risk: "read",
    display: stepDisplay({ title: "Reading the page", titleDone: "Read the page" }),
    description:
      "Read the main text of a public web page. Use it after a search or when the user provides a URL.",
    parameters: {
      type: "object",
      properties: {
        url: { type: "string", description: "The public page URL." },
      },
      required: ["url"],
    },
    async execute(args, ctx) {
      const url = stringArg(args, "url");
      if (!url) return failure("No URL", "A URL is required.");
      const page = await fetchPageText(url, ctx.signal);
      return {
        ok: true,
        summary: `${page.title || shortHost(page.url)} · ${page.text.length} chars`,
        content: `PAGE: ${page.title}\n${page.url}\n\n${page.text.slice(0, 2_600)}`,
        evidence: [{ kind: "url", label: "Page", value: page.url }],
      };
    },
  };
}

function builtinCommand(owner: string): Capability {
  return {
    id: "builtin:run_command",
    source: "builtin",
    modelName: "run_command",
    kind: "code",
    risk: "write_local",
    display: stepDisplay({ title: "Running a command", titleDone: "Ran a command" }),
    description:
      "Run a shell command in the user's isolated sandbox. Use it to inspect files, compute, or test generated code.",
    parameters: {
      type: "object",
      properties: {
        command: { type: "string", description: "The command to run." },
        cwd: { type: "string", description: "Optional working directory." },
        timeout_ms: { type: "integer", minimum: 1_000, maximum: 120_000 },
      },
      required: ["command"],
    },
    async execute(args, ctx) {
      if (!isSandboxConfigured()) {
        return failure("Sandbox unavailable", "The sandbox is not configured in this environment.");
      }
      const command = stringArg(args, "command");
      if (!command) return failure("No command", "A command is required.");
      const result = await runSandboxCommand(owner, {
        command,
        cwd: stringArg(args, "cwd") || undefined,
        timeoutMs: typeof args.timeout_ms === "number" ? args.timeout_ms : undefined,
        signal: ctx.signal,
      });
      const output = [result.stdout.trim(), result.stderr.trim()].filter(Boolean).join("\n\nSTDERR:\n");
      return {
        ok: result.exitCode === 0,
        ...(result.exitCode === 0 ? {} : { failure: true }),
        summary: `exit ${result.exitCode} · ${result.durationMs}ms`,
        content: `SANDBOX ${result.sandboxId} · exit ${result.exitCode}\n$ ${command}\n\n${clip(output, 8_000) || "(no output)"}`,
        evidence:
          result.exitCode === 0
            ? [{ kind: "success", label: "Command", value: "exit 0" }]
            : [],
      };
    },
  };
}

function builtinWrite(owner: string): Capability {
  return {
    id: "builtin:write_file",
    source: "builtin",
    modelName: "write_file",
    kind: "file",
    risk: "write_local",
    display: stepDisplay({ title: "Writing the file", titleDone: "Wrote the file" }),
    description: "Write a text file inside the user's sandbox.",
    parameters: {
      type: "object",
      properties: {
        path: { type: "string", description: "Absolute path inside the sandbox." },
        content: { type: "string", description: "File contents." },
      },
      required: ["path", "content"],
    },
    async execute(args) {
      if (!isSandboxConfigured()) {
        return failure("Sandbox unavailable", "The sandbox is not configured in this environment.");
      }
      const path = stringArg(args, "path");
      if (!path) return failure("No path", "A file path is required.");
      const written = await writeSandboxFile(owner, path, String(args.content ?? ""));
      return {
        ok: true,
        summary: written.path,
        content: `Wrote ${written.path} in sandbox ${written.sandboxId}.`,
        evidence: [{ kind: "success", label: "File", value: written.path }],
      };
    },
  };
}

function builtinDownload(owner: string): Capability {
  return {
    id: "builtin:download_file",
    source: "builtin",
    modelName: "download_file",
    kind: "file",
    risk: "read",
    display: stepDisplay({
      title: "Preparing the download",
      titleDone: "Prepared the download",
    }),
    description:
      "Create a temporary download link for a file in the user's sandbox, for generated documents or bundles.",
    parameters: {
      type: "object",
      properties: {
        path: { type: "string", description: "Absolute path inside the sandbox." },
      },
      required: ["path"],
    },
    async execute(args) {
      if (!isSandboxConfigured()) {
        return failure("Sandbox unavailable", "The sandbox is not configured in this environment.");
      }
      const path = stringArg(args, "path");
      if (!path) return failure("No path", "A file path is required.");
      const download = await downloadSandboxFile(owner, path);
      return {
        ok: true,
        summary: `link · ${download.path}`,
        content: `DOWNLOAD ${download.path} (expires in about 1 hour):\n${download.url}\nInclude this link in the final answer.`,
        evidence: [{ kind: "url", label: "Download", value: download.url }],
      };
    },
  };
}

function builtinSkills(options: BuiltinOptions): Capability[] {
  const skills = options.skills.filter((skill) => skill.enabled !== false);
  const list: Capability = {
    id: "builtin:list_skills",
    source: "skill",
    modelName: "list_skills",
    kind: "skill",
    risk: "read",
    display: stepDisplay({ title: "Checking your skills", titleDone: "Checked your skills" }),
    description: "List the user's saved skills and their one-line descriptions.",
    parameters: { type: "object", properties: {} },
    async execute() {
      return {
        ok: true,
        summary: `${skills.length} skill${skills.length === 1 ? "" : "s"}`,
        content:
          skills.length === 0
            ? "No saved skills are enabled."
            : skills
                .map(
                  (skill) =>
                    `- ${skill.name}: ${skill.description || skill.instructions.slice(0, 120)}`,
                )
                .join("\n"),
        evidence: [],
      };
    },
  };
  const use: Capability = {
    id: "builtin:use_skill",
    source: "skill",
    modelName: "use_skill",
    kind: "skill",
    risk: "read",
    display: stepDisplay({ title: "Using the skill", titleDone: "Used the skill" }),
    description:
      "Load a saved skill by name. Returns its instructions and any attachment paths.",
    parameters: {
      type: "object",
      properties: {
        name: { type: "string", description: "Skill name." },
      },
      required: ["name"],
    },
    async execute(args) {
      const wanted = stringArg(args, "name").toLowerCase();
      const skill = skills.find(
        (entry) =>
          entry.name.toLowerCase() === wanted ||
          (entry.id && entry.id.toLowerCase() === wanted),
      );
      if (!skill) {
        return failure(
          "Skill not found",
          `No skill named "${wanted}". Available: ${skills.map((entry) => entry.name).join(", ") || "none"}.`,
        );
      }
      const lines = [`SKILL: ${skill.name}`, skill.instructions];
      for (const attachment of skill.attachments ?? []) {
        const safeSkill = skill.name.replace(/[^a-zA-Z0-9._-]+/g, "-");
        const safeAttachment = attachment.name.replace(/[^a-zA-Z0-9._-]+/g, "-");
        const path = `/home/user/rocko/skills/${safeSkill}/${safeAttachment}`;
        try {
          if (attachment.text?.trim()) {
            await writeSandboxFile(options.owner, path, attachment.text);
          } else if (attachment.url) {
            const file = await syncAttachment(
              options.owner,
              {
                id: attachment.id ?? `skill-${skill.name}-${attachment.name}`,
                name: attachment.name,
                type: attachment.type ?? "application/octet-stream",
                size: attachment.size ?? 0,
                kind: attachment.kind ?? "file",
                url: attachment.url,
                ...(attachment.text ? { text: attachment.text } : {}),
              },
              0,
            );
            lines.push(`Attachment ${attachment.name}: ${file.path}`);
            continue;
          }
          lines.push(`Attachment ${attachment.name}: ${path}`);
        } catch {
          lines.push(`Attachment ${attachment.name}: could not be copied into the workspace`);
        }
      }
      return {
        ok: true,
        summary: `Loaded ${skill.name}`,
        content: lines.join("\n"),
        evidence: [],
      };
    },
  };
  return [list, use];
}

export function createBuiltinCapabilities(options: BuiltinOptions): Capability[] {
  return [
    ...(isWebSearchConfigured() ? [builtinSearch(options)] : []),
    builtinRead(),
    ...(options.files.length > 0
      ? [
          workspaceTool("list_attachments", options),
          workspaceTool("view_image", options),
          workspaceTool("inspect_file", options),
        ]
      : []),
    ...(isSandboxConfigured()
      ? [builtinCommand(options.owner), builtinWrite(options.owner), builtinDownload(options.owner)]
      : []),
    ...(options.skills.length > 0 ? builtinSkills(options) : []),
  ];
}
