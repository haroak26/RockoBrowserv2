import type { RockbotToolView } from "./turnMachine";

function baseName(value: string): string {
  const clean = value.replace(/\\/g, "/").split("/").filter(Boolean);
  return clean[clean.length - 1] ?? value;
}

function host(value: string): string {
  try {
    return new URL(value).hostname.replace(/^www\./, "");
  } catch {
    return value;
  }
}

function words(value: string): string {
  return value
    .replace(/[_-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function sentence(value: string): string {
  const clean = words(value);
  if (!clean) return "";
  return clean.charAt(0).toUpperCase() + clean.slice(1);
}

function clip(value: string, max = 80): string {
  const clean = value.replace(/\s+/g, " ").trim();
  return clean.length > max ? `${clean.slice(0, max - 1)}…` : clean;
}

function stringArg(args: Record<string, unknown>, key: string): string {
  const value = args[key];
  return typeof value === "string" ? value : "";
}

/** A human verb for a built-in tool, without exposing harness names. */
function builtinLabel(tool: string, args: Record<string, unknown>): string | null {
  const target = stringArg(args, "path");
  switch (tool) {
    case "read":
      return target ? `Read ${clip(baseName(target), 56)}` : "Read a file";
    case "write":
      return target ? `Write ${clip(baseName(target), 56)}` : "Write a file";
    case "edit":
      return target ? `Edit ${clip(baseName(target), 56)}` : "Edit a file";
    case "bash": {
      const command = stringArg(args, "command");
      return command ? `Run ${clip(command, 64)}` : "Run a command";
    }
    case "glob": {
      const pattern = stringArg(args, "pattern");
      return pattern ? `Find files matching ${clip(pattern, 48)}` : "Find files";
    }
    case "grep": {
      const pattern = stringArg(args, "pattern");
      return pattern ? `Search for ${clip(pattern, 48)}` : "Search files";
    }
    case "web_search": {
      const query = stringArg(args, "query");
      return query ? `Search the web for ${clip(query, 56)}` : "Search the web";
    }
    case "web_fetch": {
      const url = stringArg(args, "url");
      return url ? `Read ${host(url)}` : "Read a web page";
    }
    case "send_file": {
      const path = stringArg(args, "path");
      const name = stringArg(args, "display_name") || (path ? baseName(path) : "");
      return name ? `Deliver ${clip(name, 56)}` : "Deliver a file";
    }
    case "view_image": {
      const file = stringArg(args, "file") || stringArg(args, "path");
      return file ? `View ${clip(baseName(file), 56)}` : "View an image";
    }
    case "send_to_code": {
      const name = stringArg(args, "name");
      return name ? `Send ${clip(name, 52)} to Rocko Code` : "Send to Rocko Code";
    }
    case "computer": {
      const instruction = stringArg(args, "instruction");
      return instruction
        ? `Use the computer: ${clip(instruction, 58)}`
        : "Use the computer";
    }
    case "todo":
      return "Update the checklist";
    case "replan":
      return "Reconsider the plan";
    case "ask_user":
      return "Ask you a question";
    case "tool_search":
      return "Search connected tools";
    case "tool_load": {
      const names = Array.isArray(args.names) ? args.names.length : 0;
      return names > 0 ? `Load ${names} ${names === 1 ? "app tool" : "app tools"}` : "Load app tools";
    }
    default:
      return null;
  }
}

/** Connector aliases (`gmail__send_email`) become "Gmail · Send email". */
function connectorLabel(tool: string): string | null {
  if (!tool.includes("__")) return null;
  const [namespace, ...rest] = tool.split("__");
  if (!namespace || rest.length === 0) return null;
  return `${sentence(namespace)} · ${sentence(rest.join(" "))}`;
}

export function toolHeadline(tool: RockbotToolView): string {
  const builtin = builtinLabel(tool.tool, tool.args);
  if (builtin) return builtin;
  const connector = connectorLabel(tool.tool);
  if (connector) return connector;
  return sentence(tool.tool.replace(/[^a-zA-Z0-9]+/g, " ")) || "Tool";
}

export function toolDetail(tool: RockbotToolView): string {
  const target =
    stringArg(tool.args, "path") ||
    stringArg(tool.args, "url") ||
    stringArg(tool.args, "query");
  if (!target) return "";
  if (toolHeadline(tool).includes(clip(target, 24))) return "";
  return clip(target, 96);
}
