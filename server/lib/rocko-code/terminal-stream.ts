import type { Server } from "node:http";
import { WebSocket, WebSocketServer } from "ws";
import { ensureShellRuntime } from "./opencode";
import { getCodeWorkspace } from "./workspaces";
import { verifyCodeTerminalTicket, type CodeTerminalTicket } from "./terminal";

const TERMINAL_PATH = /^\/api\/code\/workspaces\/([^/]+)\/terminal$/;
const MAX_PAYLOAD_BYTES = 512 * 1024;

type ClientMessage =
  | { type: "input"; data?: string }
  | { type: "resize"; cols?: number; rows?: number };

function encode(data: string): string {
  return Buffer.from(data, "utf8").toString("base64");
}

function decode(data: string): string {
  try {
    return Buffer.from(data, "base64").toString("utf8");
  } catch {
    return "";
  }
}

function send(client: WebSocket, payload: Record<string, unknown>): void {
  if (client.readyState !== WebSocket.OPEN) return;
  client.send(JSON.stringify(payload));
}

function reject(socket: import("node:stream").Duplex, status = 401): void {
  socket.write(`HTTP/1.1 ${status} Unauthorized\r\nConnection: close\r\n\r\n`);
  socket.destroy();
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Same-origin WebSocket bridge between the browser terminal and the workspace
 * sandbox. The socket is authorised with a short-lived ticket minted by the
 * authenticated HTTP route, so it never depends on cookie forwarding.
 */
export function registerCodeTerminalStream(server: Server): void {
  const wss = new WebSocketServer({
    noServer: true,
    maxPayload: MAX_PAYLOAD_BYTES,
  });

  server.on("upgrade", (req, socket, head) => {
    let url: URL;
    try {
      url = new URL(req.url ?? "", "http://localhost");
    } catch {
      return;
    }
    const match = TERMINAL_PATH.exec(url.pathname);
    if (!match?.[1]) return;
    const workspaceId = decodeURIComponent(match[1]);
    const ticket = url.searchParams.get("ticket") ?? "";
    const verified = verifyCodeTerminalTicket(ticket);
    if (!verified || verified.workspaceId !== workspaceId) {
      reject(socket);
      return;
    }
    wss.handleUpgrade(req, socket, head, (client) => {
      void connect(client, verified);
    });
  });
}

async function connect(client: WebSocket, ticket: CodeTerminalTicket): Promise<void> {
  let closed = false;
  let heartbeat: NodeJS.Timeout | null = null;

  const workspace = await getCodeWorkspace(ticket.userId, ticket.workspaceId);
  if (!workspace) {
    send(client, { type: "error", message: "This workspace no longer exists." });
    client.close(1008, "Workspace not found.");
    return;
  }

  let context;
  try {
    context = await ensureShellRuntime(workspace, ticket.userId);
  } catch (error) {
    send(client, {
      type: "error",
      message: messageOf(error) || "The sandbox is unavailable.",
    });
    client.close(1011, "The sandbox is unavailable.");
    return;
  }

  if (!context.openTerminal) {
    send(client, {
      type: "error",
      message: "This sandbox cannot host an interactive shell.",
    });
    client.close(1011, "No interactive shell.");
    return;
  }

  let terminal;
  try {
    terminal = await context.openTerminal({
      cols: 80,
      rows: 24,
      // Keep the prompt short and stable so long commands never wrap over the
      // cursor, and show a friendly "workspace/" instead of the full sandbox
      // path and workspace id.
      env: {
        PS1: "workspace/ $ ",
        PROMPT: "workspace/ $ ",
      },
    });
  } catch (error) {
    send(client, {
      type: "error",
      message: messageOf(error) || "The shell could not be opened.",
    });
    client.close(1011, "The shell could not be opened.");
    return;
  }

  const shutdown = () => {
    if (closed) return;
    closed = true;
    if (heartbeat) {
      clearInterval(heartbeat);
      heartbeat = null;
    }
    try {
      terminal.close();
    } catch {
      // The terminal is already gone.
    }
  };

  terminal.onData((chunk) => {
    send(client, { type: "output", data: encode(chunk) });
  });
  terminal.onExit((code) => {
    send(client, { type: "exit", code });
    shutdown();
    if (client.readyState === WebSocket.OPEN) {
      client.close(1000, "The shell exited.");
    }
  });

  client.on("message", (data, binary) => {
    if (closed) return;
    let parsed: ClientMessage | null = null;
    try {
      const text = binary
        ? Buffer.from(data as ArrayBuffer).toString("utf8")
        : String(data);
      parsed = JSON.parse(text) as ClientMessage;
    } catch {
      return;
    }
    if (!parsed || typeof parsed !== "object") return;
    if (parsed.type === "input") {
      const payload = typeof parsed.data === "string" ? decode(parsed.data) : "";
      if (!payload) return;
      try {
        terminal.write(payload);
      } catch {
        // The shell closed between the check and the write.
      }
      return;
    }
    if (parsed.type === "resize") {
      const cols = Math.min(Math.max(Math.floor(Number(parsed.cols) || 80), 20), 400);
      const rows = Math.min(Math.max(Math.floor(Number(parsed.rows) || 24), 5), 200);
      void terminal.resize(cols, rows);
    }
  });

  client.on("close", shutdown);
  client.on("error", shutdown);

  // Keep proxies from dropping an idle shell, and let a dead peer be noticed.
  heartbeat = setInterval(() => {
    if (client.readyState !== WebSocket.OPEN) return;
    try {
      client.ping();
    } catch {
      // The socket is going away; onclose/onerror will clean up.
    }
  }, 30_000);
  heartbeat.unref?.();

  send(client, { type: "ready", mode: context.kind === "daytona" ? "pty" : "line" });
}
