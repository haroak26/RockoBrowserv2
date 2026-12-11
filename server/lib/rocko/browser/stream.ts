import type { Server } from "node:http";
import { WebSocket, WebSocketServer } from "ws";
import { verifyComputerToken } from "../computer/token";
import { browserStreamTarget } from "./session";

const STREAM_PATH = /^\/api\/browser\/vnc$/;
const MAX_BUFFERED = 128;

function reject(socket: import("node:stream").Duplex, status = 401): void {
  socket.write(`HTTP/1.1 ${status} Unauthorized\r\nConnection: close\r\n\r\n`);
  socket.destroy();
}

/**
 * Same-origin noVNC bridge for the Rocko Browser tab. The socket is authorised
 * by a short-lived HMAC ticket, so the page never needs the Daytona API key.
 * The client tries the direct edge socket first and falls back to this proxy.
 */
export function registerBrowserStream(server: Server): void {
  const wss = new WebSocketServer({
    noServer: true,
    handleProtocols: (protocols) =>
      protocols.has("binary") ? "binary" : [...protocols][0] ?? false,
    maxPayload: 8 * 1024 * 1024,
    perMessageDeflate: false,
  });

  server.on("upgrade", (req, socket, head) => {
    (socket as import("node:net").Socket).setNoDelay?.(true);
    let url: URL;
    try {
      url = new URL(req.url ?? "", "http://localhost");
    } catch {
      return;
    }
    if (!STREAM_PATH.test(url.pathname)) return;
    const token = url.searchParams.get("token") ?? "";
    const verified = verifyComputerToken(token);
    if (!verified || verified.chatId !== "__browser__") {
      reject(socket);
      return;
    }
    wss.handleUpgrade(req, socket, head, (client) => {
      void connect(client, verified.ownerKey, verified.sessionId);
    });
  });
}

async function connect(
  client: WebSocket,
  ownerKey: string,
  sessionId: string,
): Promise<void> {
  const target = browserStreamTarget(ownerKey, sessionId);
  if (!target) {
    client.close(1008, "No live browser session.");
    return;
  }

  const upstream = new WebSocket(target.wsUrl, ["binary"], {
    handshakeTimeout: 10_000,
    perMessageDeflate: false,
    headers: target.headers,
  });
  const pending: { data: Buffer; binary: boolean }[] = [];
  let upstreamOpen = false;
  let closed = false;

  const shutdown = (code = 1000, reason = "Browser stream closed.") => {
    if (closed) return;
    closed = true;
    if (
      client.readyState === WebSocket.OPEN ||
      client.readyState === WebSocket.CONNECTING
    ) {
      client.close(code, reason);
    }
    if (
      upstream.readyState === WebSocket.OPEN ||
      upstream.readyState === WebSocket.CONNECTING
    ) {
      upstream.close(code, reason);
    }
  };

  client.on("message", (data, binary) => {
    if (closed) return;
    const buffer = Buffer.isBuffer(data) ? data : Buffer.from(data as ArrayBuffer);
    if (!upstreamOpen) {
      if (pending.length < MAX_BUFFERED) pending.push({ data: buffer, binary });
      return;
    }
    if (upstream.readyState === WebSocket.OPEN) upstream.send(buffer, { binary });
  });
  client.on("close", () => shutdown(1000));
  client.on("error", () => shutdown(1011));

  upstream.on("open", () => {
    (upstream as unknown as { _socket?: import("node:net").Socket })._socket?.setNoDelay?.(
      true,
    );
    upstreamOpen = true;
    for (const item of pending.splice(0)) {
      if (upstream.readyState !== WebSocket.OPEN) break;
      upstream.send(item.data, { binary: item.binary });
    }
  });
  upstream.on("message", (data, binary) => {
    if (closed || client.readyState !== WebSocket.OPEN) return;
    const buffer = Buffer.isBuffer(data) ? data : Buffer.from(data as ArrayBuffer);
    client.send(buffer, { binary });
  });
  upstream.on("close", () => shutdown(1000, "The browser stream ended."));
  upstream.on("error", () => shutdown(1011, "The browser stream failed."));
}
