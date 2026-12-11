import { useEffect, useRef } from "react";
import type { CodeServerEvent } from "@shared/rocko-code/types";
import { parseCodeEvent } from "./code-api";

function readBlock(block: string): string | null {
  const values: string[] = [];
  for (const rawLine of block.split("\n")) {
    const line = rawLine.endsWith("\r") ? rawLine.slice(0, -1) : rawLine;
    if (!line || line.startsWith(":")) continue;
    if (!line.startsWith("data:")) continue;
    let value = line.slice(5);
    if (value.startsWith(" ")) value = value.slice(1);
    values.push(value);
  }
  return values.length > 0 ? values.join("\n") : null;
}

export function useCodeStream(input: {
  workspaceId: string;
  sessionId: string | null;
  enabled: boolean;
  onEvent: (event: CodeServerEvent) => void;
  onConnected?: () => void;
  onIdle?: () => void;
}): void {
  const eventRef = useRef(input.onEvent);
  const connectedRef = useRef(input.onConnected);
  const idleRef = useRef(input.onIdle);
  eventRef.current = input.onEvent;
  connectedRef.current = input.onConnected;
  idleRef.current = input.onIdle;

  useEffect(() => {
    if (!input.enabled || !input.workspaceId) return;
    let cancelled = false;
    let controller = new AbortController();

    const sleep = (ms: number) =>
      new Promise<void>((resolve) => {
        const timer = window.setTimeout(resolve, ms);
        const abort = () => {
          window.clearTimeout(timer);
          resolve();
        };
        controller.signal.addEventListener("abort", abort, { once: true });
      });

    const connect = async () => {
      let delay = 1_500;
      while (!cancelled) {
        controller = new AbortController();
        const query = input.sessionId
          ? `?session=${encodeURIComponent(input.sessionId)}`
          : "";
        try {
          const response = await fetch(
            `/api/code/workspaces/${encodeURIComponent(input.workspaceId)}/events${query}`,
            {
              credentials: "same-origin",
              cache: "no-store",
              headers: { Accept: "text/event-stream" },
              signal: controller.signal,
            },
          );
          if (!response.ok || !response.body) {
            if (response.status === 401 || response.status === 404) return;
            throw new Error("stream unavailable");
          }
          delay = 1_500;
          const reader = response.body.getReader();
          const decoder = new TextDecoder();
          let buffer = "";
          for (;;) {
            const { done, value } = await reader.read();
            if (done || cancelled) break;
            buffer += decoder.decode(value, { stream: true });
            let boundary = buffer.indexOf("\n\n");
            while (boundary >= 0) {
              const block = buffer.slice(0, boundary);
              buffer = buffer.slice(boundary + 2);
              const data = readBlock(block);
              if (data) {
                const event = parseCodeEvent(data);
                if (event && event.type !== "heartbeat") {
                  eventRef.current(event);
                  if (event.type === "connected") connectedRef.current?.();
                  if (event.type === "session.idle") idleRef.current?.();
                }
              }
              boundary = buffer.indexOf("\n\n");
            }
          }
        } catch {
          if (cancelled) return;
        }
        if (cancelled) return;
        await sleep(delay);
        delay = Math.min(delay * 1.5, 10_000);
      }
    };

    void connect();
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [input.enabled, input.sessionId, input.workspaceId]);
}
