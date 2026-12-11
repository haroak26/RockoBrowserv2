import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from "react";
import { Terminal, type ITheme } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import "@xterm/xterm/css/xterm.css";
import { CircleAlert, LoaderCircle } from "lucide-react";
import { cn } from "@/lib/utils";
import { createCodeTerminalTicket } from "./code-api";

export type ShellStatus = "idle" | "connecting" | "live" | "closed" | "error";

interface TerminalMessage {
  type: "ready" | "output" | "exit" | "error";
  data?: string;
  code?: number;
  message?: string;
}

function decodeBase64(value: string): string {
  try {
    const binary = atob(value);
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index += 1) {
      bytes[index] = binary.charCodeAt(index);
    }
    return new TextDecoder().decode(bytes);
  } catch {
    return "";
  }
}

function encodeBase64(value: string): string {
  const bytes = new TextEncoder().encode(value);
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

/**
 * The shell is a light surface: read the Rocko tokens so it matches the
 * surrounding editor chrome instead of a fixed dark palette.
 */
function readTheme(element: HTMLElement): ITheme {
  const styles = getComputedStyle(element);
  const token = (name: string) => styles.getPropertyValue(name).trim();
  return {
    background: token("--rocko-surface"),
    foreground: token("--rocko-fg"),
    cursor: token("--rocko-fg"),
    cursorAccent: token("--rocko-surface"),
    selectionBackground: token("--rocko-selection"),
    black: token("--rocko-mid"),
    red: token("--rocko-danger-text"),
    green: token("--rocko-success-text"),
    yellow: token("--rocko-warning-text"),
    blue: token("--rocko-info-text"),
    magenta: token("--rocko-danger-text"),
    cyan: token("--rocko-info-text"),
    white: token("--rocko-ink-soft"),
    brightBlack: token("--rocko-faint"),
    brightRed: token("--rocko-danger"),
    brightGreen: token("--rocko-success"),
    brightYellow: token("--rocko-warning"),
    brightBlue: token("--rocko-info"),
    brightMagenta: token("--rocko-danger"),
    brightCyan: token("--rocko-info"),
    brightWhite: token("--rocko-fg"),
  };
}

export interface CodeShellHandle {
  /** Wipe the visible scrollback. */
  clear(): void;
  /** Drop the socket and open a fresh shell. */
  restart(): void;
}

/**
 * A live terminal for the workspace. It connects over a short-lived ticket,
 * renders ANSI output with xterm.js and streams keystrokes back to the
 * sandbox shell.
 */
export const CodeShell = forwardRef<CodeShellHandle, {
  workspaceId: string;
  active?: boolean;
  /** Reports the connection state so the panel can show it. */
  onStatus?: (status: ShellStatus, message: string | null) => void;
  className?: string;
}>(function CodeShell(
  { workspaceId, active = true, onStatus, className },
  ref,
) {
  const hostRef = useRef<HTMLDivElement>(null);
  const terminalRef = useRef<Terminal | null>(null);
  const fitRef = useRef<FitAddon | null>(null);
  const socketRef = useRef<WebSocket | null>(null);
  const [status, setStatus] = useState<ShellStatus>("idle");
  const [message, setMessage] = useState<string | null>(null);
  const [touched, setTouched] = useState(false);
  const activeRef = useRef(active);
  const retryRef = useRef<number | null>(null);
  const retryCountRef = useRef(0);

  useEffect(() => {
    activeRef.current = active;
  }, [active]);

  const connect = useCallback(async () => {
    if (retryRef.current !== null) {
      window.clearTimeout(retryRef.current);
      retryRef.current = null;
    }
    const host = hostRef.current;
    if (!host) return;
    socketRef.current?.close();
    socketRef.current = null;

    setStatus("connecting");
    setMessage(null);

    let ticket: string;
    try {
      const payload = await createCodeTerminalTicket(workspaceId);
      ticket = payload.ticket;
    } catch (error) {
      setStatus("error");
      setMessage(
        error instanceof Error ? error.message : "The shell could not be started.",
      );
      return;
    }

    const protocol = window.location.protocol === "https:" ? "wss" : "ws";
    const url = `${protocol}://${window.location.host}/api/code/workspaces/${encodeURIComponent(
      workspaceId,
    )}/terminal?ticket=${encodeURIComponent(ticket)}`;

    let socket: WebSocket;
    try {
      socket = new WebSocket(url);
    } catch {
      setStatus("error");
      setMessage("The shell could not be opened.");
      return;
    }
    socketRef.current = socket;

    socket.onopen = () => {
      retryCountRef.current = 0;
      setStatus("live");
      setMessage(null);
      const terminal = terminalRef.current;
      const fit = fitRef.current;
      if (terminal && fit) {
        try {
          fit.fit();
          socket.send(
            JSON.stringify({
              type: "resize",
              cols: terminal.cols,
              rows: terminal.rows,
            }),
          );
        } catch {
          // The terminal is not laid out yet; the next resize corrects it.
        }
      }
    };

    socket.onmessage = (event) => {
      let payload: TerminalMessage | null = null;
      try {
        payload = JSON.parse(String(event.data)) as TerminalMessage;
      } catch {
        return;
      }
      if (!payload) return;
      if (payload.type === "output") {
        const text = payload.data ? decodeBase64(payload.data) : "";
        if (text) terminalRef.current?.write(text);
        return;
      }
      if (payload.type === "ready") {
        setStatus("live");
        return;
      }
      if (payload.type === "exit") {
        setStatus("closed");
        terminalRef.current?.write(
          `\r\n\x1b[90m[process exited with code ${payload.code ?? 0}]\x1b[0m\r\n`,
        );
        return;
      }
      if (payload.type === "error") {
        setStatus("error");
        setMessage(payload.message ?? "The shell reported an error.");
      }
    };

    socket.onerror = () => {
      setStatus("error");
      setMessage("The shell connection failed.");
    };

    socket.onclose = () => {
      // A newer socket, or an intentional close, has already replaced this one.
      if (socketRef.current !== socket) return;
      socketRef.current = null;
      if (!activeRef.current) {
        setStatus((current) => (current === "error" ? current : "closed"));
        return;
      }
      if (retryCountRef.current >= 6) {
        setStatus("error");
        setMessage("The shell connection keeps dropping. Retry when you are ready.");
        return;
      }
      // Unexpected drop (paused sandbox, network blip, proxy timeout): reconnect
      // with backoff. The server boots/pauses the sandbox as needed.
      const delay = Math.min(1_000 * 2 ** retryCountRef.current, 8_000);
      retryCountRef.current += 1;
      setStatus("connecting");
      retryRef.current = window.setTimeout(() => {
        retryRef.current = null;
        void connect();
      }, delay);
    };
  }, [workspaceId]);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;

    const terminal = new Terminal({
      allowProposedApi: true,
      convertEol: false,
      cursorBlink: true,
      cursorStyle: "bar",
      cols: 80,
      rows: 24,
      fontFamily:
        'ui-monospace, SFMono-Regular, "SF Mono", Menlo, Consolas, monospace',
      fontSize: 12.5,
      lineHeight: 1.35,
      scrollback: 5_000,
      theme: readTheme(host),
    });
    const fit = new FitAddon();
    terminal.loadAddon(fit);
    terminal.open(host);
    terminalRef.current = terminal;
    fitRef.current = fit;

    const disposable = terminal.onData((data) => {
      setTouched(true);
      const socket = socketRef.current;
      if (!socket || socket.readyState !== WebSocket.OPEN) return;
      socket.send(JSON.stringify({ type: "input", data: encodeBase64(data) }));
    });

    const observer = new ResizeObserver(() => {
      try {
        fit.fit();
      } catch {
        // The host can be zero-sized while the panel is hidden.
      }
      // The theme follows the Rocko palette, so it is re-read on every layout
      // change in case the user switched presets while the terminal was open.
      terminal.options.theme = readTheme(host);
      const socket = socketRef.current;
      if (socket && socket.readyState === WebSocket.OPEN) {
        socket.send(
          JSON.stringify({ type: "resize", cols: terminal.cols, rows: terminal.rows }),
        );
      }
    });
    observer.observe(host);

    return () => {
      observer.disconnect();
      disposable.dispose();
      terminal.dispose();
      terminalRef.current = null;
      fitRef.current = null;
    };
  }, []);

  // Keep one shell session alive while the workspace is open: switching tabs
  // only hides the pane, it must not drop the PTY (cwd, history, processes).
  useEffect(() => {
    if (!active) return;
    const socket = socketRef.current;
    if (socket && socket.readyState <= WebSocket.OPEN) return;
    void connect();
  }, [active, connect]);

  useEffect(
    () => () => {
      if (retryRef.current !== null) {
        window.clearTimeout(retryRef.current);
        retryRef.current = null;
      }
      const socket = socketRef.current;
      socketRef.current = null;
      socket?.close();
    },
    [],
  );

  const clear = () => {
    terminalRef.current?.clear();
    terminalRef.current?.write("\x1b[2J\x1b[H");
  };

  useImperativeHandle(
    ref,
    () => ({
      clear,
      restart: () => {
        socketRef.current?.close();
        socketRef.current = null;
        void connect();
      },
    }),
    [connect],
  );

  useEffect(() => {
    onStatus?.(status, message);
  }, [message, onStatus, status]);

  return (
    <div className={cn("rocko-terminal flex min-h-0 flex-1 flex-col bg-[var(--rocko-surface)]", className)}>
      {message ? (
        <div className="flex shrink-0 items-center gap-2 border-b border-[var(--rocko-danger-border)] bg-[var(--rocko-danger-tint)] px-3 py-1.5 text-[11px] leading-relaxed text-[var(--rocko-danger-text)]">
          <CircleAlert className="size-3.5 shrink-0" strokeWidth={2} />
          <span className="min-w-0 flex-1 truncate">{message}</span>
          <button
            type="button"
            onClick={() => {
              socketRef.current?.close();
              socketRef.current = null;
              void connect();
            }}
            className="shrink-0 text-[11px] font-medium underline underline-offset-2"
          >
            Retry
          </button>
        </div>
      ) : null}
      <div className="relative min-h-0 flex-1">
        {status === "connecting" && !message ? (
          <div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center gap-2 bg-[var(--rocko-surface)]/80 text-[11.5px] text-[var(--rocko-mid)]">
            <LoaderCircle className="size-3.5 animate-spin" strokeWidth={2} />
            Starting the shell…
          </div>
        ) : null}
        {status === "live" && !message && !touched ? (
          <div className="pointer-events-none absolute right-3 top-2 z-10">
            <span className="rounded-full border border-[var(--rocko-border)] bg-[var(--rocko-surface)]/95 px-2.5 py-0.5 text-[10.5px] text-[var(--rocko-faint)] shadow-xs">
              Type a command and press Enter
            </span>
          </div>
        ) : null}
        <div ref={hostRef} className="h-full w-full px-2 py-1.5" />
      </div>
    </div>
  );
});
