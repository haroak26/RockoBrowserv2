import type { Server } from "node:http";
import { WebSocket, WebSocketServer } from "ws";
import { getComputerService } from "./service";
import { verifyComputerToken } from "./token";

const STREAM_PATH = /^\/api\/chat\/rockbot\/computer\/([^/]+)\/vnc$/;
const MAX_BUFFERED = 64;

function reject(socket: import("node:stream").Duplex, status = 401): void {
  socket.write(`HTTP/1.1 ${status} Unauthorized\r\nConnection: close\r\n\r\n`);
  socket.destroy();
}

export function registerComputerStream(server: Server): void {
  const wss = new WebSocketServer({
    noServer: true,
    handleProtocols: (protocols) =>
      protocols.has("binary") ? "binary" : [...protocols][0] ?? false,
    maxPayload: 8 * 1024 * 1024,
    // RFB frames are already compressed and latency-sensitive; per-message
    // deflate just adds CPU and buffering.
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
    const match = STREAM_PATH.exec(url.pathname);
    if (!match?.[1]) return;
    const chatId = decodeURIComponent(match[1]);
    const token = url.searchParams.get("token") ?? "";
    const sessionId = url.searchParams.get("sessionId") ?? "";
    const verified = verifyComputerToken(token);
    if (
      !verified ||
      verified.chatId !== chatId ||
      (sessionId && verified.sessionId !== sessionId)
    ) {
      reject(socket);
      return;
    }
    wss.handleUpgrade(req, socket, head, (client) => {
      void connect(client, verified);
    });
  });
}

async function connect(
  client: WebSocket,
  auth: {
    chatId: string;
    sessionId: string;
    ownerKey: string;
    control: "agent" | "user";
  },
): Promise<void> {
  let target;
  try {
    target = await getComputerService().streamTarget(
      auth.ownerKey,
      auth.chatId,
      auth.sessionId,
      auth.control,
    );
  } catch {
    client.close(1011, "The computer stream is unavailable.");
    return;
  }
  if (!target) {
    client.close(1008, "No live computer session.");
    return;
  }

  const upstream = new WebSocket(target.wsUrl, ["binary"], {
    handshakeTimeout: 10_000,
    perMessageDeflate: false,
    ...(target.headers ? { headers: target.headers } : {}),
  });
  const pending: { data: Buffer; binary: boolean }[] = [];
  let upstreamOpen = false;
  let closed = false;

  const shutdown = (code = 1000, reason = "Computer stream closed.") => {
    if (closed) return;
    closed = true;
    if (client.readyState === WebSocket.OPEN || client.readyState === WebSocket.CONNECTING) {
      client.close(code, reason);
    }
    if (upstream.readyState === WebSocket.OPEN || upstream.readyState === WebSocket.CONNECTING) {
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
    (upstream as unknown as { _socket?: import("node:net").Socket })._socket?.setNoDelay?.(true);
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
