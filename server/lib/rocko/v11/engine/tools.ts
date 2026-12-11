import { fetchPageText } from "../../../agent-tools";
import { isWebSearchConfigured, searchWeb } from "../../../web-search";
import {
  cachedMcpSandbox,
  configuredMcpServers,
  getMcpSandbox,
  getUserMcpSandbox,
  type McpServerConfig,
  type RockoMcpTool,
} from "../../../mcp/client";
import {
  downloadSandboxFile,
  isSandboxConfigured,
  listSandboxFiles,
  readSandboxFile,
  runSandboxCommand,
  writeSandboxFile,
} from "../../../sandbox";
import { calculate } from "./calculator";
import {
  composioTrace,
  composioTraceSummary,
  isComposioTool,
} from "./composio-trace";
import type {
  SourceRef,
  ToolOutcome,
  ToolRegistry,
  ToolRunContext,
  ToolSpec,
} from "./types";

type McpSandbox = NonNullable<ReturnType<typeof cachedMcpSandbox>>;

export interface DefaultToolRegistryOptions {
  searchBudget: number;
  pageBudget: number;
  toolBudget: number;
  plannedTools: boolean;
  location?: string | null;
  sandboxKey?: string;
  attachmentTexts?: { name: string; text: string }[];
  /** Per-user MCP servers selected for this turn (Account → MCP). */
  mcpServers?: McpServerConfig[];
  /** Token diet: expose only the tool categories this turn can use. */
  includeSearch?: boolean;
  includeRead?: boolean;
  includeSandbox?: boolean;
}

const SEARCH_SPEC: ToolSpec = {
  name: "web_search",
  description:
    "Search the public web for current or externally verifiable facts. Returns numbered sources to cite as [1], [2]. Use one short, specific query per call; batch independent queries in the same round.",
  parameters: {
    type: "object",
    properties: {
      query: { type: "string", description: "A focused search query of a few words." },
    },
    required: ["query"],
  },
  category: "knowledge",
};

const READ_SPEC: ToolSpec = {
  name: "read_page",
  description:
    "Read the full text of one public web page. Use it when a search snippet is not enough or the user supplied a link.",
  parameters: {
    type: "object",
    properties: {
      url: { type: "string", description: "The full http or https URL to open." },
    },
    required: ["url"],
  },
  category: "knowledge",
};

const CALCULATOR_SPEC: ToolSpec = {
  name: "calculator",
  description:
    "Evaluate exact arithmetic: numbers, + - * / % ** and parentheses. Use it instead of doing arithmetic in your head.",
  parameters: {
    type: "object",
    properties: {
      expression: {
        type: "string",
        description: "The arithmetic expression, for example (1200 * 1.2) / 3.",
      },
    },
    required: ["expression"],
  },
  category: "compute",
};

const SANDBOX_SPECS: ToolSpec[] = [
  {
    name: "sandbox_exec",
    description:
      "Run a shell command in the user's isolated sandbox. Use it to inspect attachments, run code, install packages, or check files. Commands run in the sandbox workspace and return stdout, stderr and the exit code.",
    parameters: {
      type: "object",
      properties: {
        command: { type: "string", description: "The shell command to run." },
        cwd: {
          type: "string",
          description: "Optional working directory inside the sandbox.",
        },
        timeout_ms: {
          type: "number",
          description: "Optional command timeout in milliseconds, up to 120000.",
        },
      },
      required: ["command"],
    },
    category: "sandbox",
  },
  {
    name: "sandbox_read_file",
    description:
      "Read a text file from the user's sandbox. Attachments are written into the sandbox workspace when available.",
    parameters: {
      type: "object",
      properties: {
        path: { type: "string", description: "Absolute path inside the sandbox." },
      },
      required: ["path"],
    },
    category: "sandbox",
  },
  {
    name: "sandbox_write_file",
    description:
      "Write a text file inside the user's sandbox. Creates parent directories automatically.",
    parameters: {
      type: "object",
      properties: {
        path: { type: "string", description: "Absolute path inside the sandbox." },
        content: { type: "string", description: "The file contents." },
      },
      required: ["path", "content"],
    },
    category: "sandbox",
  },
  {
    name: "sandbox_download_file",
    description:
      "Create a temporary download link for a file in the user's sandbox. Use it for generated CSV, PDF, image, zip or code bundle files the user should keep, then include the link in the final answer.",
    parameters: {
      type: "object",
      properties: {
        path: { type: "string", description: "Absolute path inside the sandbox." },
      },
      required: ["path"],
    },
    category: "sandbox",
  },
  {
    name: "sandbox_list_files",
    description:
      "List files in the user's sandbox. Use it to find uploaded attachments, project files or generated outputs.",
    parameters: {
      type: "object",
      properties: {
        path: {
          type: "string",
          description: "Directory to list. Defaults to /home/user.",
        },
      },
    },
    category: "sandbox",
  },
];

const PLANNED_SPECS: ToolSpec[] = [
  {
    name: "create_pdf",
    description:
      "NOT AVAILABLE in this build. Planned PDF document generation. Do not rely on it; calling it returns a notice.",
    parameters: {
      type: "object",
      properties: {
        title: { type: "string", description: "Document title." },
        body_markdown: { type: "string", description: "Document body in Markdown." },
      },
      required: ["title", "body_markdown"],
    },
    category: "artifact",
    planned: true,
  },
  {
    name: "create_slides",
    description:
      "NOT AVAILABLE in this build. Planned slide deck generation. Do not rely on it; calling it returns a notice.",
    parameters: {
      type: "object",
      properties: {
        title: { type: "string", description: "Deck title." },
        outline: { type: "string", description: "Slide outline, one slide per line." },
      },
      required: ["title", "outline"],
    },
    category: "artifact",
    planned: true,
  },
];

function firstLine(value: string): string {
  const line = value.split("\n").find((entry) => entry.trim());
  return (line ?? "").trim().slice(0, 160);
}

function clipToolOutput(value: string, max: number): string {
  if (value.length <= max) return value;
  const head = Math.floor(max * 0.58);
  const tail = Math.max(0, max - head - 80);
  return `${value.slice(0, head)}\n… [middle of the output trimmed] …\n${value.slice(-tail)}`;
}

function shortUrl(value: string): string {
  try {
    const url = new URL(value);
    return `${url.hostname.replace(/^www\./, "")}${url.pathname}`.slice(0, 80);
  } catch {
    return value.slice(0, 80);
  }
}

function stringArg(args: Record<string, unknown>, name: string): string {
  const value = args[name];
  return typeof value === "string" ? value.trim() : "";
}

function mcpSpec(tool: RockoMcpTool): ToolSpec {
  return {
    name: tool.wireName,
    description: tool.description,
    parameters: tool.inputSchema,
    category: "mcp",
  };
}

/**
 * Default universal registry. Knowledge, compute and sandbox tools are
 * live when configured; MCP tools bridge through the existing cached sandbox;
 * artifact generation remains registered as a planned category.
 */
export function createDefaultToolRegistry(
  options: DefaultToolRegistryOptions,
): ToolRegistry {
  let searches = 0;
  let pages = 0;
  let genericCalls = 0;
  let sandbox: McpSandbox | null = cachedMcpSandbox();
  let composioChain = 0;
  let activeComposioChain: string | null = null;
  const mcpConfigured =
    (options.mcpServers?.length ?? 0) > 0 || configuredMcpServers().length > 0;

  const sandboxOwner = options.sandboxKey || "anonymous";
  const sandboxAvailable = isSandboxConfigured();
  const specs = (): ToolSpec[] => [
    ...(options.includeSearch !== false ? [SEARCH_SPEC] : []),
    ...(options.includeRead !== false ? [READ_SPEC] : []),
    CALCULATOR_SPEC,
    ...(sandboxAvailable && options.includeSandbox !== false ? SANDBOX_SPECS : []),
    ...(sandbox ? sandbox.tools.map(mcpSpec) : []),
    ...(options.plannedTools ? PLANNED_SPECS : []),
  ];

  const availableNames = (): string => specs().map((spec) => spec.name).join(", ");

  const searchTool = async (
    args: Record<string, unknown>,
    ctx: ToolRunContext,
  ): Promise<ToolOutcome> => {
    const query = stringArg(args, "query").slice(0, 200);
    if (!query) return { ok: false, content: "A search query is required." };
    const queryKey = query.toLowerCase().replace(/\s+/g, " ").trim();
    if (ctx.seenQueries?.has(queryKey)) {
      return {
        ok: false,
        content:
          "That exact search already ran in this turn. Use the results already gathered or try a genuinely different angle.",
        summary: "Already searched",
      };
    }
    ctx.seenQueries?.add(queryKey);
    if (!isWebSearchConfigured()) {
      const id = ctx.nextId();
      ctx.emit({ type: "search_started", id, query });
      ctx.emit({
        type: "search_error",
        id,
        query,
        message: "Web search is not configured.",
      });
      return {
        ok: false,
        failure: true,
        content:
          "Web search is not configured in this environment. Do not invent current facts; tell the user you cannot verify them.",
        summary: "Search unavailable",
      };
    }
    if (searches >= options.searchBudget) {
      return {
        ok: false,
        content:
          "The search budget for this turn is exhausted. Answer with the evidence already gathered and state anything you could not verify.",
        summary: "Search budget reached",
      };
    }
    searches += 1;
    const id = ctx.nextId();
    ctx.emit({ type: "search_started", id, query });
    try {
      const sources = await searchWeb(
        {
          objective: ctx.objective.slice(0, 5_000),
          queries: [query],
          location: options.location ?? null,
        },
        ctx.signal,
      );
      ctx.sources.push(...sources);
      ctx.emit({ type: "search_results", id, query, sources });
      if (sources.length === 0) {
        return {
          ok: false,
          content: `No results for "${query}". Try one different query or answer from stable knowledge without inventing current facts.`,
          summary: "No results",
        };
      }
      const notes = sources.map((source, index) => {
        const number = ctx.sources.indexOf(source) + 1 || index + 1;
        return `[${number}] ${source.title}\n${source.url}\n${(source.excerpt ?? "").slice(0, 500)}`;
      });
      return {
        ok: true,
        content: `SEARCH RESULTS for "${query}" (cite as [n]):\n\n${notes.join("\n\n")}`,
        summary: `${sources.length} ${sources.length === 1 ? "source" : "sources"}`,
      };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      ctx.emit({ type: "search_error", id, query, message: message.slice(0, 200) });
      return {
        ok: false,
        failure: true,
        content: `Search failed: ${message.slice(0, 200)}. Do not invent facts; retry once with a different query or state what could not be verified.`,
        summary: "Search failed",
      };
    }
  };

  const readTool = async (
    args: Record<string, unknown>,
    ctx: ToolRunContext,
  ): Promise<ToolOutcome> => {
    const url = stringArg(args, "url");
    if (!url) return { ok: false, content: "A URL is required." };
    let pageKey = url.toLowerCase();
    try {
      pageKey = new URL(url).href.replace(/#.*$/, "").toLowerCase();
    } catch {
      // Keep the raw value; fetchPageText will reject it clearly.
    }
    if (ctx.seenPages?.has(pageKey)) {
      return {
        ok: true,
        content:
          "That page was already read in this turn. Use the text already in context instead of fetching it again.",
        summary: "Already read",
      };
    }
    if (pages >= options.pageBudget) {
      return {
        ok: false,
        content:
          "The page-read budget for this turn is exhausted. Answer with the pages already read.",
        summary: "Read budget reached",
      };
    }
    ctx.seenPages?.add(pageKey);
    pages += 1;
    const id = ctx.nextId();
    ctx.emit({ type: "tool_started", id, name: "read_page", label: shortUrl(url) });
    try {
      const page = await fetchPageText(url, ctx.signal);
      const text = page.text.slice(0, 2_600);
      ctx.pages.push({ url: page.url, title: page.title, chars: page.text.length });
      const summary = `${page.title || shortUrl(page.url)} · ${page.text.length} chars`;
      ctx.emit({ type: "tool_result", id, status: "done", summary });
      return {
        ok: true,
        content: `PAGE: ${page.title}\n${page.url}\n\n${text}`,
        summary,
      };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      ctx.emit({
        type: "tool_result",
        id,
        status: "error",
        summary: message.slice(0, 160),
      });
      return {
        ok: false,
        failure: true,
        content: `Could not read ${url}: ${message.slice(0, 200)}`,
        summary: "Page failed",
      };
    }
  };

  const calculatorTool = async (
    args: Record<string, unknown>,
    ctx: ToolRunContext,
  ): Promise<ToolOutcome> => {
    const expression = stringArg(args, "expression");
    const id = ctx.nextId();
    ctx.emit({ type: "tool_started", id, name: "calculator", label: expression.slice(0, 60) });
    try {
      const result = calculate(expression);
      const summary = `${result.value}`;
      ctx.emit({ type: "tool_result", id, status: "done", summary });
      return { ok: true, content: `${result.expression} = ${result.value}`, summary };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      ctx.emit({ type: "tool_result", id, status: "error", summary: message.slice(0, 160) });
      return { ok: false, content: `Calculator error: ${message}`, summary: "Invalid expression" };
    }
  };

  const sandboxTool = async (
    name: string,
    args: Record<string, unknown>,
    ctx: ToolRunContext,
  ): Promise<ToolOutcome> => {
    if (!sandboxAvailable) {
      return {
        ok: false,
        failure: true,
        content:
          "The sandbox is not configured. Add DAYTONA_API_KEY (or configure the Cloudflare bridge) to the API environment.",
        summary: "Sandbox unavailable",
      };
    }
    if (genericCalls >= options.toolBudget) {
      return {
        ok: false,
        content: "The tool budget for this turn is exhausted. Answer with what you have.",
        summary: "Tool budget reached",
      };
    }
    genericCalls += 1;
    const id = ctx.nextId();
    const command = stringArg(args, "command");
    const label =
      name === "sandbox_exec"
        ? command.slice(0, 80)
        : stringArg(args, "path") || "sandbox";
    ctx.emit({ type: "tool_started", id, name, label });
    const terminalTitle = "sandbox";
    const terminal = (lines: string[]) => {
      if (lines.length > 0) {
        ctx.emit({ type: "terminal", id, title: terminalTitle, lines });
      }
    };
    if (name === "sandbox_exec") {
      terminal([`$ ${command}`]);
    } else {
      terminal([`→ ${name} ${label}`]);
    }
    let streamBuffer = "";
    let streamStream: "out" | "err" = "out";
    const pushOutput = (stream: "out" | "err", data: string) => {
      if (stream !== streamStream && streamBuffer) {
        terminal(
          streamStream === "err"
            ? streamBuffer.split("\n").map((line) => `✗ ${line}`)
            : streamBuffer.split("\n"),
        );
        streamBuffer = "";
      }
      streamStream = stream;
      streamBuffer += data;
      const lines = streamBuffer.split("\n");
      streamBuffer = lines.pop() ?? "";
      if (lines.length > 0) {
        terminal(
          stream === "err"
            ? lines.map((line) => `✗ ${line}`)
            : lines,
        );
      }
    };
    const flushOutput = () => {
      if (!streamBuffer) return;
      terminal(
        streamStream === "err"
          ? [`✗ ${streamBuffer}`]
          : [streamBuffer],
      );
      streamBuffer = "";
    };
    try {
      if (name === "sandbox_exec") {
        const result = await runSandboxCommand(sandboxOwner, {
          command,
          cwd: stringArg(args, "cwd") || undefined,
          timeoutMs:
            typeof args.timeout_ms === "number" ? args.timeout_ms : undefined,
          signal: ctx.signal,
          onStdout: (data) => pushOutput("out", data),
          onStderr: (data) => pushOutput("err", data),
        });
        flushOutput();
        terminal([
          result.exitCode === 0
            ? `✓ exit 0 · ${result.durationMs}ms`
            : `✗ exit ${result.exitCode} · ${result.durationMs}ms`,
        ]);
        const summary = `exit ${result.exitCode} · ${result.durationMs}ms`;
        ctx.emit({
          type: "tool_result",
          id,
          status: result.exitCode === 0 ? "done" : "error",
          summary,
        });
        const output = [result.stdout.trim(), result.stderr.trim()]
          .filter(Boolean)
          .join("\n\nSTDERR:\n");
        return {
          ok: result.exitCode === 0,
          content: `SANDBOX ${result.sandboxId} · exit ${result.exitCode}\n$ ${stringArg(
            args,
            "command",
          )}\n\n${clipToolOutput(output, 8_000) || "(no output)"}`,
          summary,
        };
      }
      if (name === "sandbox_write_file") {
        const path = stringArg(args, "path");
        if (!path) throw new Error("A file path is required.");
        const written = await writeSandboxFile(
          sandboxOwner,
          path,
          String(args.content ?? ""),
        );
        terminal([`✓ wrote ${written.path}`]);
        ctx.emit({ type: "tool_result", id, status: "done", summary: path });
        return {
          ok: true,
          content: `Wrote ${written.path} in sandbox ${written.sandboxId}.`,
          summary: path,
        };
      }
      if (name === "sandbox_download_file") {
        const path = stringArg(args, "path");
        if (!path) throw new Error("A file path is required.");
        const download = await downloadSandboxFile(sandboxOwner, path);
        terminal([`✓ link ready · ${download.path}`]);
        ctx.emit({
          type: "tool_result",
          id,
          status: "done",
          summary: `link · ${download.path}`,
        });
        return {
          ok: true,
          content: `DOWNLOAD ${download.path} (sandbox ${download.sandboxId}, expires in about 1 hour):\n${download.url}\nInclude this link in the final answer.`,
          summary: `link · ${download.path}`,
        };
      }
      if (name === "sandbox_read_file") {
        const path = stringArg(args, "path");
        if (!path) throw new Error("A file path is required.");
        const file = await readSandboxFile(sandboxOwner, path);
        terminal([`✓ read ${file.path} · ${file.content.length} chars`]);
        ctx.emit({
          type: "tool_result",
          id,
          status: "done",
          summary: `${file.content.length} chars`,
        });
        return {
          ok: true,
          content: `FILE ${file.path} (sandbox ${file.sandboxId}):\n\n${file.content.slice(0, 12_000)}`,
          summary: `${file.content.length} chars`,
        };
      }
      const path = stringArg(args, "path") || "/home/user";
      const listing = await listSandboxFiles(sandboxOwner, path);
      terminal([
        `✓ ${listing.entries.length} ${listing.entries.length === 1 ? "entry" : "entries"} in ${listing.path}`,
      ]);
      ctx.emit({ type: "tool_result", id, status: "done", summary: path });
      const lines = listing.entries.map(
        (entry) => `${entry.type === "dir" ? "d" : "-"} ${entry.size} ${entry.path}`,
      );
      return {
        ok: true,
        content: `SANDBOX FILES ${listing.path} (sandbox ${listing.sandboxId}):\n${lines.join("\n") || "(empty)"}`,
        summary: `${listing.entries.length} entries`,
      };
    } catch (error) {
      flushOutput();
      const message = error instanceof Error ? error.message : String(error);
      terminal([`✗ ${message.slice(0, 160)}`]);
      ctx.emit({
        type: "tool_result",
        id,
        status: "error",
        summary: message.slice(0, 160),
      });
      return {
        ok: false,
        failure: true,
        content: `Sandbox ${name} failed: ${message.slice(0, 300)}`,
        summary: "Sandbox failed",
      };
    }
  };

  const nextComposioChain = (toolName: string): string => {
    const name = toolName.toUpperCase();
    const startsNew =
      !activeComposioChain ||
      name.includes("SEARCH_TOOLS") ||
      name.includes("SEARCH_SKILLS") ||
      name.includes("MANAGE_SKILL") ||
      name.includes("USE_SKILL");
    if (startsNew) {
      composioChain += 1;
      activeComposioChain = `composio_${composioChain}`;
    }
    const chain = activeComposioChain as string;
    if (
      name.includes("MULTI_EXECUTE") ||
      name.includes("PROXY_EXECUTE") ||
      name.includes("REMOTE_BASH") ||
      name.includes("REMOTE_WORKBENCH")
    ) {
      activeComposioChain = null;
    }
    return chain;
  };

  const mcpTool = async (
    name: string,
    args: Record<string, unknown>,
    ctx: ToolRunContext,
  ): Promise<ToolOutcome> => {
    const tool = sandbox?.tools.find((entry) => entry.wireName === name);
    if (!sandbox || !tool) {
      return {
        ok: false,
        content: `The MCP tool "${name}" is not connected. Available tools: ${availableNames()}.`,
        summary: "Not connected",
      };
    }
    if (genericCalls >= options.toolBudget) {
      return {
        ok: false,
        content: "The tool budget for this turn is exhausted. Answer with what you have.",
        summary: "Tool budget reached",
      };
    }
    genericCalls += 1;
    const id = ctx.nextId();
    const composio = isComposioTool(tool.name);
    const trace = composio ? composioTrace(tool.name, args) : null;
    const label = trace?.label ?? (composio ? "your connected apps" : `${tool.server}.${tool.name}`);
    const chain = composio ? nextComposioChain(tool.name) : undefined;
    ctx.emit({
      type: "tool_started",
      id,
      name,
      label,
      kind: "mcp",
      ...(trace ? { doneLabel: trace.doneLabel } : {}),
      ...(chain ? { chain } : {}),
    });
    const contentLabel = composio ? trace?.app ?? "connected apps" : label;
    try {
      const result = await sandbox.call(name, args, ctx.signal);
      const summary = result.isError
        ? trace
          ? composioTraceSummary(trace, true)
          : firstLine(result.text) || "MCP tool failed"
        : composio
          ? undefined
          : firstLine(result.text) || "Done";
      ctx.emit({
        type: "tool_result",
        id,
        status: result.isError ? "error" : "done",
        ...(summary ? { summary } : {}),
      });
      return {
        ok: !result.isError,
        content: `MCP ${contentLabel}:\n${result.text.slice(
          0,
          isComposioTool(tool.name) ? 12_000 : 6_000,
        )}`,
        ...(summary ? { summary } : {}),
      };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      ctx.emit({ type: "tool_result", id, status: "error", summary: message.slice(0, 160) });
      return {
        ok: false,
        failure: true,
        content: `MCP ${contentLabel} failed: ${message.slice(0, 200)}`,
        summary: "MCP call failed",
      };
    }
  };

  const plannedTool = async (
    name: string,
    ctx: ToolRunContext,
  ): Promise<ToolOutcome> => {
    const id = ctx.nextId();
    ctx.emit({ type: "tool_started", id, name, label: name });
    ctx.emit({
      type: "tool_result",
      id,
      status: "error",
      summary: "Not available in this build",
    });
    return {
      ok: false,
      content:
        "This capability is not enabled in this build. Continue without it; if the user asked for a downloadable file, say it is not available yet.",
      summary: "Not available",
    };
  };

  const gatedTool = (label: string): ToolOutcome => ({
    ok: false,
    content: `The ${label} tool is not enabled for this turn. Answer with the evidence you have and state any limitation plainly.`,
    summary: "Not enabled",
  });

  return {
    specs,
    async prepare(input) {
      if (
        sandboxAvailable &&
        options.includeSandbox !== false &&
        options.attachmentTexts &&
        options.attachmentTexts.length > 0
      ) {
        try {
          for (const attachment of options.attachmentTexts) {
            const safeName = attachment.name
              .replace(/[^a-zA-Z0-9._-]+/g, "-")
              .replace(/^-+|-+$/g, "")
              .slice(0, 120) || "attachment.txt";
            await writeSandboxFile(
              sandboxOwner,
              `/home/user/attachments/${safeName}`,
              attachment.text,
            );
          }
          input.log(
            `sandbox attachments ${options.attachmentTexts.length} file(s)`,
          );
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          input.log(`sandbox attachment upload failed: ${message}`);
        }
      }
      if (sandbox) return;
      const userServers = options.mcpServers ?? [];
      if (!mcpConfigured && userServers.length === 0) {
        if (input.mcpWanted || input.hasConnectors) {
          input.log("mcp no servers configured");
        }
        return;
      }
      if (userServers.length === 0 && !input.mcpWanted && !input.hasConnectors) return;
      sandbox =
        userServers.length > 0
          ? await getUserMcpSandbox(
              options.sandboxKey || "anonymous",
              userServers,
              input.log,
              input.signal,
            )
          : await getMcpSandbox(input.log, input.signal);
      input.log(
        `mcp ${sandbox ? `${sandbox.tools.length} tools` : "unavailable"}${
          userServers.length > 0 ? ` · ${userServers.length} user server(s)` : ""
        }`,
      );
    },
    async execute(name, args, ctx) {
      if (name === "web_search") {
        if (options.includeSearch === false) return gatedTool("web search");
        return searchTool(args, ctx);
      }
      if (name === "read_page") {
        if (options.includeRead === false) return gatedTool("page reader");
        return readTool(args, ctx);
      }
      if (name === "calculator") return calculatorTool(args, ctx);
      if (name.startsWith("sandbox_")) {
        if (options.includeSandbox === false) return gatedTool("sandbox");
        return sandboxTool(name, args, ctx);
      }
      if (PLANNED_SPECS.some((spec) => spec.name === name)) {
        return plannedTool(name, ctx);
      }
      return mcpTool(name, args, ctx);
    },
  };
}
