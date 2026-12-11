import { useCallback, useEffect, useRef, useState } from "react";
import { useLocation } from "wouter";
import { Play } from "lucide-react";
import { Button } from "@/components/button";
import { cn } from "@/lib/utils";
import { ComputerVnc } from "../rockbot/ComputerVnc";
import {
  loadBrowserSession,
  startBrowserSession,
  stopBrowserSession,
  type BrowserSessionView,
} from "./browser-api";

const POLL_MS = 1_000;

type Transport = "direct" | "proxy";

function osLabel(session: BrowserSessionView | null): string {
  return session?.os === "macos" ? "macOS" : "Linux";
}

export function BrowserPage() {
  const [, navigate] = useLocation();
  const [session, setSession] = useState<BrowserSessionView | null>(null);
  const [configured, setConfigured] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [justStopped, setJustStopped] = useState(false);
  const [fallback, setFallback] = useState(false);
  const [transport, setTransport] = useState<Transport>("direct");
  const [frameTick, setFrameTick] = useState(0);
  const [attempt, setAttempt] = useState(0);
  const [closing, setClosing] = useState<string[]>([]);
  const [stage, setStage] = useState({ width: 0, height: 0 });
  const [framebuffer, setFramebuffer] = useState<{ width: number; height: number } | null>(null);
  const [loaded, setLoaded] = useState(false);
  const autoStartedRef = useRef(false);
  const retryRef = useRef<number | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const logRef = useRef<HTMLDivElement | null>(null);

  const load = useCallback(async () => {
    try {
      const response = await loadBrowserSession();
      setConfigured(response.configured);
      setSession(response.session);
      setError(null);
      setLoaded(true);
    } catch (loadError) {
      setError(
        loadError instanceof Error ? loadError.message : "The browser is unavailable.",
      );
      setLoaded(true);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (!session || session.status !== "starting") return;
    const timer = window.setInterval(() => void load(), POLL_MS);
    return () => window.clearInterval(timer);
  }, [load, session]);

  const start = useCallback(async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    setFallback(false);
    setJustStopped(false);
    setClosing([]);
    setTransport("direct");
    try {
      const next = await startBrowserSession();
      setSession(next);
    } catch (startError) {
      setError(
        startError instanceof Error ? startError.message : "The browser could not start.",
      );
    } finally {
      setBusy(false);
    }
  }, [busy]);

  // Entering the browser starts a session immediately: no manual start page in
  // the normal flow. Stopping (or a failure) needs an explicit retry so we do
  // not resurrect a sandbox the user just deleted.
  useEffect(() => {
    if (!loaded || autoStartedRef.current) return;
    if (session || justStopped) {
      autoStartedRef.current = true;
      return;
    }
    if (!configured) return;
    autoStartedRef.current = true;
    void start();
  }, [configured, justStopped, loaded, session, start]);

  const stop = useCallback(async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    // Unwind the start log in reverse so the user sees where the session was
    // running and that the sandbox (and its cookies) is being removed.
    const region =
      [...(session?.logs ?? [])]
        .reverse()
        .map((line) => /Welcome to (.+?)(?: \(.+\))?$/i.exec(line)?.[1])
        .find(Boolean) ?? osLabel(session);
    setSession(null);
    setClosing([
      `Disconnecting from ${region}`,
      "Closing the live stream",
      "Deleting the sandbox and its Chrome profile",
    ]);
    try {
      await stopBrowserSession();
      setClosing([
        `Disconnected from ${region}`,
        "Sandbox deleted — cookies, history and sign-ins are gone",
      ]);
      setJustStopped(true);
      navigate("/welcome");
    } catch (stopError) {
      setError(
        stopError instanceof Error ? stopError.message : "The browser could not stop.",
      );
    } finally {
      setBusy(false);
    }
  }, [busy, navigate, session]);

  const live =
    session?.status === "live" && Boolean(session.path || session.direct);
  const starting = busy || session?.status === "starting";
  const failed = session?.status === "error";
  const logs = closing.length > 0 ? closing : (session?.logs ?? []);

  const endpoint =
    transport === "direct" && session?.direct
      ? session.direct
      : (session?.path ?? "");

  const reconnect = useCallback(() => {
    if (retryRef.current !== null) {
      window.clearTimeout(retryRef.current);
      retryRef.current = null;
    }
    setFallback(false);
    setAttempt((value) => value + 1);
  }, []);

  useEffect(() => {
    const element = logRef.current;
    if (element) element.scrollTop = element.scrollHeight;
  }, [logs, starting]);

  // A blocked edge socket (or a dropped one) falls back to the same-origin
  // proxy before giving up on the live view.
  const handleVncError = useCallback(() => {
    if (transport === "direct" && session?.path) {
      setTransport("proxy");
      setFallback(false);
      setAttempt((value) => value + 1);
      return;
    }
    setFallback(true);
    if (retryRef.current !== null) window.clearTimeout(retryRef.current);
    retryRef.current = window.setTimeout(() => {
      retryRef.current = null;
      setFallback(false);
      setAttempt((value) => value + 1);
    }, 4_000);
  }, [session?.path, transport]);

  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === "visible") reconnect();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [reconnect]);

  useEffect(
    () => () => {
      if (retryRef.current !== null) window.clearTimeout(retryRef.current);
    },
    [],
  );

  useEffect(() => {
    if (!live || !fallback) return;
    const timer = window.setInterval(() => setFrameTick((value) => value + 1), 900);
    return () => window.clearInterval(timer);
  }, [fallback, live]);

  const handleVncReady = useCallback(
    (size?: { width: number; height: number }) => {
      setError(null);
      if (size?.width && size.height) setFramebuffer(size);
    },
    [],
  );

  useEffect(() => {
    setFramebuffer(null);
  }, [session?.sessionId]);

  const resolutionX = framebuffer?.width || session?.resolution?.[0] || 1920;
  const resolutionY = framebuffer?.height || session?.resolution?.[1] || 1080;

  // Render the remote framebuffer at its aspect ratio, scaled to fill the
  // available panel so the browser is never a small box.
  useEffect(() => {
    if (!live) return;
    const element = stageRef.current;
    if (!element) return;
    const update = () => {
      // Use the content box: padding must not shrink the canvas, or noVNC
      // rescales every pixel by a fraction and the whole desktop looks soft.
      const computed = window.getComputedStyle(element);
      const availW =
        element.clientWidth -
        (parseFloat(computed.paddingLeft) || 0) -
        (parseFloat(computed.paddingRight) || 0);
      const availH =
        element.clientHeight -
        (parseFloat(computed.paddingTop) || 0) -
        (parseFloat(computed.paddingBottom) || 0);
      let width = Math.floor(resolutionX);
      let height = Math.floor(resolutionY);
      // Fill the panel: scale the remote framebuffer to the largest size that
      // keeps its aspect ratio, so the browser is never a small box floating in
      // empty space.
      if (availW > 0 && availH > 0) {
        const scale = Math.min(availW / resolutionX, availH / resolutionY);
        if (scale > 0) {
          width = Math.max(1, Math.floor(resolutionX * scale));
          height = Math.max(1, Math.floor(resolutionY * scale));
        }
      }
      setStage({ width, height });
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(element);
    return () => observer.disconnect();
  }, [live, resolutionX, resolutionY]);
  return (
    <div className="relative flex min-h-0 flex-1 flex-col bg-[var(--rocko-bg)]">
      {live && session ? (
        <div className="flex min-h-0 flex-1 flex-col">
          <div
            ref={stageRef}
            className="relative flex min-h-0 flex-1 items-center justify-center overflow-hidden bg-[var(--rocko-bg)]"
          >
            {stage.width > 0 ? (
              <div
                className="relative overflow-hidden bg-[var(--rocko-bg)]"
                style={{ width: stage.width, height: stage.height }}
              >
                {fallback ? (
                  <img
                    src={`/api/browser/frame?t=${frameTick}`}
                    alt="Rocko Browser"
                    className="h-full w-full object-contain"
                    referrerPolicy="no-referrer"
                    onError={() => setError("The browser preview could not load.")}
                  />
                ) : (
                  <ComputerVnc
                    key={`${session.sessionId}-${attempt}-${transport}`}
                    path={endpoint}
                    password={session.password}
                    interactive
                    crisp
                    resizeSession={session.os === "linux"}
                    onReady={handleVncReady}
                    onError={handleVncError}
                  />
                )}
              </div>
            ) : null}
          </div>
          {error || fallback ? (
            <p className="shrink-0 px-3 pb-2 text-[11px] text-[var(--rocko-muted)]">
              {error || "Live view unavailable — showing snapshots."}
            </p>
          ) : null}
        </div>
      ) : (
        <div className="relative flex min-h-0 flex-1 items-end bg-[var(--rocko-bg)]">
          <div className="w-full max-w-[560px] px-5 pb-16">
            <div
              ref={logRef}
              className="max-h-[46vh] overflow-y-auto overscroll-contain pr-1 font-mono text-[12px] leading-[1.7] text-[var(--rocko-muted)]"
            >
              {logs.length === 0 ? (
                <p className="text-[var(--rocko-faint)]">
                  {justStopped
                    ? "Sandbox deleted. Cookies, history and Google sign-ins are gone with it."
                    : configured
                      ? "Starting the sandbox…"
                      : "Each start creates a fresh, private cloud desktop for this account."}
                </p>
              ) : (
                <div className="flex flex-col gap-0.5">
                  {logs.map((line, index) => {
                    const newest = index === logs.length - 1;
                    return (
                      <span
                        key={`${line}-${index}`}
                        className={cn(
                          "block break-words text-[13px] leading-[1.6]",
                          newest && !failed && "text-[var(--rocko-ink-soft)]",
                        )}
                      >
                        {line}
                      </span>
                    );
                  })}
                </div>
              )}
              {starting ? (
                <span className="mt-1 inline-block h-[11px] w-[6px] animate-pulse bg-[var(--rocko-muted)]" />
              ) : null}
            </div>

            {error ? (
              <p className="mt-2 max-w-[520px] text-[11.5px] leading-relaxed text-[var(--rocko-danger)]">
                {error}
              </p>
            ) : null}

            {!starting ? (
              configured ? (
                failed || justStopped || (!session && error) ? (
                  <div className="mt-3 flex items-center gap-2">
                    <Button
                      type="button"
                      size="sm"
                      design="outline"
                      className="gap-1.5"
                      onClick={() => void start()}
                    >
                      <Play className="size-3" strokeWidth={2} />
                      {failed || (!session && error) ? "Try again" : "Start browser"}
                    </Button>
                    <span className="text-[11px] text-[var(--rocko-faint)]">
                      {justStopped
                        ? "Next start is a brand-new sandbox"
                        : `Fresh Chrome on a fresh ${osLabel(session)} VM`}
                    </span>
                  </div>
                ) : null
              ) : (
                <p className="mt-3 text-[11.5px] leading-relaxed text-[var(--rocko-muted)]">
                  Set <span className="font-mono text-[11px]">DAYTONA_API_KEY</span> to
                  host Chrome in a sandbox.
                </p>
              )
            ) : null}
          </div>
        </div>
      )}

      <div className="absolute bottom-3 right-3 z-10">
        {session ? (
          <Button
            type="button"
            size="md"
            design="destructive"
            className="uppercase tracking-[0.08em]"
            aria-label="Stop the browser and wipe its sandbox"
            title="Stop and wipe the sandbox"
            disabled={busy}
            onClick={() => void stop()}
          >
            Stop
          </Button>
        ) : null}
      </div>
    </div>
  );
}
