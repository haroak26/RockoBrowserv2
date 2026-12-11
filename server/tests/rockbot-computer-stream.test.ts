import assert from "node:assert/strict";
import { createServer } from "node:http";
import test from "node:test";
import { WebSocket, WebSocketServer } from "ws";
import { registerComputerStream } from "../lib/rocko/computer/stream";
import { getComputerService } from "../lib/rocko/computer/service";
import { signComputerToken } from "../lib/rocko/computer/token";

function listen(server: ReturnType<typeof createServer>): Promise<number> {
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      if (!address || typeof address === "string") {
        reject(new Error("Could not bind the test server."));
        return;
      }
      resolve(address.port);
    });
  });
}

test("the first-party WebSocket proxy forwards noVNC frames", async () => {
  const upstream = new WebSocketServer({ port: 0, host: "127.0.0.1" });
  await new Promise<void>((resolve) => upstream.once("listening", resolve));
  upstream.on("connection", (socket) => {
    socket.on("message", (data, binary) => socket.send(data, { binary }));
  });
  const upstreamPort = (upstream.address() as { port: number }).port;

  const service = getComputerService();
  const original = service.streamTarget.bind(service);
  service.streamTarget = async () => ({
    wsUrl: `ws://127.0.0.1:${upstreamPort}`,
    password: "test-password",
  });

  const server = createServer();
  registerComputerStream(server);
  const serverPort = await listen(server);
  const token = signComputerToken({
    chatId: "chat-stream",
    sessionId: "cmp_stream",
    ownerKey: "owner-stream",
  });

  try {
    const client = new WebSocket(
      `ws://127.0.0.1:${serverPort}/api/chat/rockbot/computer/chat-stream/vnc?sessionId=cmp_stream&token=${encodeURIComponent(token)}`,
      ["binary"],
    );
    const reply = await new Promise<Buffer>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("Proxy echo timed out.")), 5_000);
      client.once("open", () => client.send(Buffer.from("hello")));
      client.once("message", (data) => {
        clearTimeout(timer);
        resolve(Buffer.isBuffer(data) ? data : Buffer.from(data as ArrayBuffer));
      });
      client.once("error", reject);
    });
    assert.equal(reply.toString(), "hello");
    client.close();
  } finally {
    service.streamTarget = original;
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await new Promise<void>((resolve) => upstream.close(() => resolve()));
  }
});
