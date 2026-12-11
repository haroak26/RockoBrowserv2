import type { ToolRisk } from "../../shared/rockbot/events";

export type PermissionAction = "allow" | "ask" | "deny";

export interface RiskAssessment {
  action: PermissionAction;
  reason: string;
}

const DESTRUCTIVE_BASH = [
  /\brm\s+(?:-[a-z]*[rf][a-z]*\s+)+/i,
  /\bgit\s+push\b/i,
  /\bgit\s+reset\s+--hard\b/i,
  /\b(?:curl|wget)\b[^\n|]*\|\s*(?:ba)?sh\b/i,
  /\bmkfs\b/i,
  /\bdd\s+if=/i,
  /\bshutdown\b|\breboot\b/i,
  /\b(?:sudo|su)\b/i,
  /\b(?:npm|pnpm|yarn)\s+(?:install|add)\b/i,
  /\bpip(?:3)?\s+install\b/i,
  /\bdocker\b/i,
];

const EXTERNAL_SEND =
  /\b(?:send|post|publish|delete|remove|archive|pay|purchase|buy|book|reserve|invite|share|update|edit|create|schedule|draft|reply|forward)\b/i;

const DESTRUCTIVE_ACTION =
  /\b(?:delete|remove|archive|trash|cancel|revoke|clear|destroy|drop|deactivate|disable)\b/i;
const SEND_ACTION =
  /\b(?:send|reply|forward|publish|post|share|invite|notify|email|message|announce|broadcast|submit|deliver)\b/i;
const UPDATE_ACTION =
  /\b(?:update|edit|patch|modify|rename|move|reschedule|set|change|replace|put)\b/i;
const CREATE_ACTION =
  /\b(?:create|add|insert|new|draft|save|upload|make|generate)\b/i;
const COMMIT_ACTION =
  /\b(?:pay|payment|purchase|buy|book|reserve|order|refund|subscribe|checkout|charge|invoice|transaction)\b/i;
const READ_ACTION =
  /\b(?:get|list|search|find|read|fetch|lookup|describe|show|query|retrieve|download|export|whoami|profile)\b/i;

const RECIPIENT_KEYS = [
  "attendees",
  "guests",
  "invitees",
  "recipients",
  "to",
  "cc",
  "bcc",
  "email",
  "emails",
  "members",
  "users",
  "participants",
];

function hasRecipients(args: Record<string, unknown>): boolean {
  return RECIPIENT_KEYS.some((key) => {
    const value = args[key];
    if (Array.isArray(value)) return value.length > 0;
    if (typeof value === "string") return value.trim().length > 0;
    if (value && typeof value === "object") return Object.keys(value).length > 0;
    return value === true;
  });
}

function externalAction(
  tool: string,
  args: Record<string, unknown>,
): "read" | "create" | "draft" | "send" | "destructive" | "update" | "commit" | "unknown" {
  const name = tool.toLowerCase().replace(/[^a-z0-9]+/g, " ");
  const text = `${name} ${JSON.stringify(args).slice(0, 800).toLowerCase()}`;
  if (/\bdraft\b/i.test(name)) return "draft";
  if (DESTRUCTIVE_ACTION.test(name)) return "destructive";
  if (SEND_ACTION.test(name)) return "send";
  if (COMMIT_ACTION.test(name)) return "commit";
  if (UPDATE_ACTION.test(name)) return "update";
  if (READ_ACTION.test(name)) return "read";
  if (CREATE_ACTION.test(name)) return "create";
  if (DESTRUCTIVE_ACTION.test(text)) return "destructive";
  if (SEND_ACTION.test(text)) return "send";
  if (COMMIT_ACTION.test(text)) return "commit";
  if (UPDATE_ACTION.test(text)) return "update";
  if (READ_ACTION.test(text)) return "read";
  if (CREATE_ACTION.test(text)) return "create";
  return "unknown";
}

export function bashRisk(command: string): RiskAssessment {
  const clean = command.replace(/\s+/g, " ").trim();
  if (!clean) return { action: "deny", reason: "Empty command." };
  if (DESTRUCTIVE_BASH.some((pattern) => pattern.test(clean))) {
    return {
      action: "ask",
      reason: "This command can modify your machine, network or installed packages.",
    };
  }
  if (/\bsudo\b|\bmount\b|\bchown\b|\bchmod\s+777\b/i.test(clean)) {
    return { action: "ask", reason: "This command needs elevated access." };
  }
  if (/\b(?:cat|head|tail|less|more)\s+[^\n]*(?:\.env|id_rsa|credentials|secret)/i.test(clean)) {
    return { action: "deny", reason: "Reading credential files is blocked." };
  }
  return { action: "allow", reason: "Sandbox command." };
}

function isPrivateHost(host: string): boolean {
  const clean = host.toLowerCase().replace(/^\[|\]$/g, "");
  return (
    clean === "localhost" ||
    clean === "::1" ||
    clean.endsWith(".localhost") ||
    /^127\./.test(clean) ||
    /^10\./.test(clean) ||
    /^192\.168\./.test(clean) ||
    /^169\.254\./.test(clean) ||
    /^172\.(?:1[6-9]|2\d|3[01])\./.test(clean) ||
    clean.endsWith(".internal")
  );
}

export function toolDefaultRisk(
  tool: string,
  risk: ToolRisk,
  args: Record<string, unknown>,
  autonomy: "balanced" | "high" = "balanced",
  metadata: {
    readOnly?: boolean;
    destructive?: boolean;
    forceAsk?: boolean;
    forceAskReason?: string;
  } = {},
): RiskAssessment {
  if (metadata.forceAsk === true && metadata.readOnly !== true) {
    return {
      action: "ask",
      reason:
        metadata.forceAskReason ??
        "This action can interact with the outside world and needs approval.",
    };
  }
  if (tool === "bash") return bashRisk(String(args.command ?? ""));
  if (tool === "web_fetch") {
    const raw = String(args.url ?? "");
    try {
      const url = new URL(raw);
      if (url.protocol !== "http:" && url.protocol !== "https:") {
        return { action: "deny", reason: "Only public http and https pages." };
      }
      if (isPrivateHost(url.hostname)) {
        return { action: "deny", reason: "Private and local hosts are blocked." };
      }
      if (autonomy === "high") {
        return { action: "allow", reason: "Autonomous read of a public page." };
      }
    } catch {
      return { action: "deny", reason: "Enter a valid public URL." };
    }
    return {
      action: "ask",
      reason: "Fetches a page from the open web.",
    };
  }
  if (risk === "external") {
    if (metadata.readOnly === true) {
      return { action: "allow", reason: "Read-only connected-app call." };
    }
    if (metadata.destructive === true) {
      return {
        action: "ask",
        reason: "This action deletes, archives or otherwise changes existing data.",
      };
    }
    const action = externalAction(tool, args);
    if (action === "read") {
      return { action: "allow", reason: "Read-only connected-app call." };
    }
    if (autonomy === "balanced") {
      if (
        EXTERNAL_SEND.test(
          `${tool.replace(/[^a-zA-Z0-9]+/g, " ")} ${JSON.stringify(args).slice(0, 220)}`,
        )
      ) {
        return {
          action: "ask",
          reason: "This action changes or sends something in a connected app.",
        };
      }
      return { action: "allow", reason: "Read-only connected-app call." };
    }
    if (action === "draft") {
      return { action: "allow", reason: "Creates a draft without sending it." };
    }
    if (action === "create") {
      if (hasRecipients(args)) {
        return {
          action: "ask",
          reason: "This creates something that notifies or includes other people.",
        };
      }
      return {
        action: "allow",
        reason: "Creates a new item without notifying anyone.",
      };
    }
    if (action === "send") {
      return {
        action: "ask",
        reason: "This sends or publishes something to other people.",
      };
    }
    if (action === "destructive") {
      return {
        action: "ask",
        reason: "This deletes, archives or cancels existing data.",
      };
    }
    if (action === "commit") {
      return {
        action: "ask",
        reason: "This commits money, a booking or an external reservation.",
      };
    }
    if (action === "update") {
      return {
        action: "ask",
        reason: "This changes existing data.",
      };
    }
    return {
      action: "ask",
      reason: "This is an unrecognised connected-app write, so it needs approval.",
    };
  }
  if (risk === "network") {
    return { action: "allow", reason: "Network tool." };
  }
  if (risk === "exec" || risk === "write") {
    return { action: "allow", reason: "Sandbox write/exec." };
  }
  return { action: "allow", reason: "Read-only tool." };
}
