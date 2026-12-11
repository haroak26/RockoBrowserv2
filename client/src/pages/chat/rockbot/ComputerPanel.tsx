import { useCallback, useEffect, useRef, useState } from "react";
import { Loader2, Monitor, Square } from "lucide-react";
import type {
  ComputerControl,
  ComputerSessionStatus,
} from "@shared/rockbot/events";
import { Button, IconButton } from "@/components/button";
import { Card, RockoModal } from "@/components/rocko";
import { cn } from "@/lib/utils";
import type {
  RockbotComputerCursorView,
  RockbotComputerView,
} from "./turnMachine";
import { ComputerVnc } from "./ComputerVnc";
import {
  computerFrameUrl,
  computerStepLabel,
  fetchComputerView,
  releaseComputer,
  resumeComputer,
  stopComputer,
  takeoverComputer,
  type ComputerApiView,
} from "./computer-api";

function statusLabel(
  status: ComputerSessionStatus,
  control: ComputerControl,
): string {
  if (control === "user") return "You're in control";
  if (status === "live") return "Live";
  if (status === "starting") return "Starting";
  if (status === "paused") return "Paused";
  if (status === "error") return "Error";
  return "Ended";
}

function statusDotClass(
  status: ComputerSessionStatus,
  control: ComputerControl,
): string {
  if (control === "user") return "bg-[var(--rocko-info)]";
  if (status === "live") return "bg-[var(--rocko-success)]";
  if (status === "starting") return "bg-[var(--rocko-info)] animate-pulse";
  if (status === "paused") return "bg-[var(--rocko-warning)]";
  if (status === "error") return "bg-[var(--rocko-danger)]";
  return "bg-[var(--rocko-ghost)]";
}

function CursorOverlay({ cursor }: { cursor: RockbotComputerCursorView }) {
  const left = Math.min(100, Math.max(0, (cursor.x / Math.max(1, cursor.width)) * 100));
  const top = Math.min(100, Math.max(0, (cursor.y / Math.max(1, cursor.height)) * 100));
  return (
    <span
      aria-hidden
      className="pointer-events-none absolute z-10 -translate-x-[3px] -translate-y-[2px] transition-[left,top] duration-300 ease-spring"
      style={{ left: `${left}%`, top: `${top}%` }}
    >
      <svg
        width="20"
        height="20"
        viewBox="0 0 24 24"
        fill="none"
      >
        <path
          d="M4 2.2 20 12.4l-7.1 1.7-2.6 7.1L4 2.2Z"
          fill="var(--rocko-accent)"
          stroke="var(--rocko-bg)"
          strokeWidth="1.7"
          strokeLinejoin="round"
        />
      </svg>
    </span>
  );
}

export function ComputerPanel({
  computer,
  live,
  className,
}: {
  computer: RockbotComputerView;
  live: boolean;
  className?: string;
}) {
  const [api, setApi] = useState<ComputerApiView | null>(null);
  const [missing, setMissing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fallback, setFallback] = useState(false);
  const [previewMode, setPreviewMode] = useState<"live" | "snapshots">("live");
  const [frameTick, setFrameTick] = useState(0);
  const [busy, setBusy] = useState(false);
  const [stopped, setStopped] = useState(false);
  const [takeoverOpen, setTakeoverOpen] = useState(false);
  const [localControl, setLocalControl] = useState<ComputerControl | null>(null);
  const [stream, setStream] = useState<ComputerApiView["view"]>(null);
  const [framebuffer, setFramebuffer] = useState<{ width: number; height: number } | null>(
    null,
  );
  const streamRef = useRef<ComputerApiView["view"]>(null);

  const chatId = computer.chatId;
  const sessionId = computer.sessionId;
  const control: ComputerControl =
    localControl ?? api?.session.control ?? computer.control ?? "agent";
  const status: ComputerSessionStatus = stopped
    ? "ended"
    : computer.status === "error"
      ? "error"
      : api?.session.status === "paused"
        ? "paused"
        : api?.session.status === "ended" || api?.session.status === "error"
          ? api.session.status
          : computer.status;
  const active = status === "live" || status === "starting";
  const viewLive = status === "live" && !missing && !stopped;
  const livePreview = previewMode === "live" && !fallback && Boolean(stream);
  const snapshotPreview = viewLive && !livePreview;
  const currentStep = computerStepLabel(computer);
  const frameUrl = computerFrameUrl(chatId, frameTick);

  useEffect(() => {
    streamRef.current = null;
    setStream(null);
    setApi(null);
    setMissing(false);
    setError(null);
    setFallback(false);
    setPreviewMode("live");
    setStopped(false);
    setLocalControl(null);
    setFramebuffer(null);
  }, [chatId, sessionId]);

  useEffect(() => {
    let cancelled = false;
    let timer: number | null = null;
    const load = async () => {
      try {
        const next = await fetchComputerView(chatId, sessionId);
        if (cancelled) return;
        if (!next) {
          setMissing(true);
          return;
        }
        setMissing(false);
        setApi(next);
        if (next.session.status === "paused" || next.session.status === "ended") {
          streamRef.current = null;
          setStream(null);
        } else if (next.view && !streamRef.current) {
          streamRef.current = next.view;
          setStream(next.view);
        }
        setError(null);
      } catch (loadError) {
        if (cancelled) return;
        setError(
          loadError instanceof Error
            ? loadError.message
            : "The computer preview is unavailable.",
        );
      }
    };
    void load();
    const intervalMs = missing ? 2_000 : 12_000;
    timer = window.setInterval(() => {
      if (document.visibilityState === "visible") void load();
    }, intervalMs);
    return () => {
      cancelled = true;
      if (timer !== null) window.clearInterval(timer);
    };
  }, [chatId, missing, sessionId]);

  useEffect(() => {
    if (!snapshotPreview || status !== "live") return;
    const timer = window.setInterval(
      () => setFrameTick((value) => value + 1),
      900,
    );
    return () => window.clearInterval(timer);
  }, [snapshotPreview, status]);

  const handleVncReady = useCallback(
    (size?: { width: number; height: number }) => {
      setFallback(false);
      setError(null);
      if (size?.width && size.height) setFramebuffer(size);
    },
    [],
  );

  const handleVncError = useCallback(() => {
    setFallback(true);
    setError(null);
  }, []);

  const handleTakeover = useCallback(async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const next = await takeoverComputer(chatId);
      setApi(next);
      setLocalControl("user");
      setStopped(false);
      setFallback(false);
      setPreviewMode("live");
      streamRef.current = next.view;
      setStream(next.view);
      setTakeoverOpen(false);
    } catch (takeoverError) {
      setError(
        takeoverError instanceof Error
          ? takeoverError.message
          : "The computer could not be taken over.",
      );
    } finally {
      setBusy(false);
    }
  }, [busy, chatId]);

  const handleRelease = useCallback(async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const next = await releaseComputer(chatId);
      setApi(next);
      setLocalControl("agent");
      setFallback(false);
      streamRef.current = next.view;
      setStream(next.view);
    } catch (releaseError) {
      setError(
        releaseError instanceof Error
          ? releaseError.message
          : "The computer could not be returned to Rocko.",
      );
    } finally {
      setBusy(false);
    }
  }, [busy, chatId]);

  const handleStop = useCallback(async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await stopComputer(chatId);
      setStopped(true);
      setApi(null);
      streamRef.current = null;
      setStream(null);
    } catch (stopError) {
      setError(
        stopError instanceof Error
          ? stopError.message
          : "The computer could not be stopped.",
      );
    } finally {
      setBusy(false);
    }
  }, [busy, chatId]);

  const handleResume = useCallback(async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const next = await resumeComputer(chatId);
      setApi(next);
      setStopped(false);
      setFallback(false);
      streamRef.current = next.view;
      setStream(next.view);
    } catch (resumeError) {
      setError(
        resumeError instanceof Error
          ? resumeError.message
          : "The computer could not resume.",
      );
    } finally {
      setBusy(false);
    }
  }, [busy, chatId]);

  const canTakeOver = viewLive && !fallback && control === "agent";
  const canStop = active || status === "paused";

  return (
    <>
      <Card
        className={cn(
          "relative overflow-hidden p-0",
          viewLive || active ? undefined : "min-h-[160px]",
          className,
        )}
        style={
          viewLive || active
            ? {
                aspectRatio: framebuffer
                  ? `${framebuffer.width} / ${framebuffer.height}`
                  : "16 / 10",
              }
            : undefined
        }
      >
        {viewLive && livePreview && stream ? (
          <ComputerVnc
            path={stream.path}
            password={stream.password}
            interactive={localControl === "user"}
            onReady={handleVncReady}
            onError={handleVncError}
          />
        ) : viewLive && snapshotPreview ? (
          <img
            src={frameUrl}
            alt="Rocko's computer screen"
            className="h-full w-full object-contain"
            referrerPolicy="no-referrer"
            onError={() => setError("The preview could not load.")}
          />
        ) : viewLive ? (
          <div className="grid h-full place-items-center px-6 py-8 text-center">
            <div className="max-w-[280px]">
              <span className="mx-auto grid size-10 place-items-center rounded-[12px] bg-[var(--rocko-fill)] text-[var(--rocko-muted)]">
                <Loader2 className="size-4 animate-spin" strokeWidth={1.8} />
              </span>
              <p className="mt-2 text-[12.5px] font-medium text-[var(--rocko-ink-soft)]">
                Getting the browser ready
              </p>
              <p className="mt-1 text-[11.5px] leading-relaxed text-[var(--rocko-muted)]">
                {currentStep}
              </p>
            </div>
          </div>
        ) : (
          <div className="grid min-h-[160px] place-items-center px-6 py-8 text-center">
            <div className="max-w-[300px]">
              <span className="mx-auto grid size-10 place-items-center rounded-[12px] bg-[var(--rocko-fill)] text-[var(--rocko-muted)]">
                {status === "starting" || busy || (live && missing) ? (
                  <Loader2 className="size-4 animate-spin" strokeWidth={1.8} />
                ) : (
                  <Monitor className="size-4" strokeWidth={1.8} />
                )}
              </span>
              <p className="mt-2 text-[12.5px] font-medium text-[var(--rocko-ink-soft)]">
                {status === "starting"
                  ? "Starting the browser"
                  : status === "paused"
                    ? "Computer paused"
                    : status === "error"
                      ? "The computer hit a problem"
                      : stopped
                        ? "The computer session ended"
                        : missing
                          ? "Preview unavailable"
                          : "The computer session ended"}
              </p>
              <p className="mt-1 text-[11.5px] leading-relaxed text-[var(--rocko-muted)]">
                {error || currentStep}
              </p>
              {status === "paused" && !stopped ? (
                <Button
                  type="button"
                  design="secondary"
                  size="xs"
                  className="mt-3"
                  onClick={() => void handleResume()}
                  disabled={busy}
                >
                  Resume
                </Button>
              ) : null}
            </div>
          </div>
        )}

        {viewLive && computer.cursor ? (
          <CursorOverlay cursor={computer.cursor} />
        ) : null}

        {viewLive ? (
          <div className="pointer-events-none absolute inset-x-0 top-0 flex items-start justify-end gap-1 p-2">
            <div className="pointer-events-auto flex items-center gap-1 rounded-[9px] border border-[var(--rocko-border)] bg-[var(--rocko-surface)] p-0.5 shadow-xs">
              {control === "user" ? (
                <button
                  type="button"
                  onClick={() => void handleRelease()}
                  disabled={busy}
                  className="rounded-[7px] px-2.5 py-1.5 text-[11px] font-medium text-[var(--rocko-fg)] transition-colors hover:bg-[var(--rocko-hover-fill)] disabled:opacity-50"
                >
                  Give back to Rocko
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => setTakeoverOpen(true)}
                  disabled={!canTakeOver || busy}
                  className="rounded-[7px] px-2.5 py-1.5 text-[11px] font-medium text-[var(--rocko-ink-soft)] transition-colors hover:bg-[var(--rocko-hover-fill)] disabled:opacity-40"
                >
                  Take over
                </button>
              )}
              {canStop ? (
                <IconButton
                  design="ghost"
                  size="xs"
                  aria-label="Stop the computer"
                  title="Stop"
                  onClick={() => void handleStop()}
                  disabled={busy}
                  className="text-[var(--rocko-muted)]"
                >
                  <Square className="size-3" strokeWidth={2} />
                </IconButton>
              ) : null}
            </div>
          </div>
        ) : null}

        {viewLive ? (
          <div className="pointer-events-none absolute inset-x-0 bottom-0 flex items-end justify-between gap-2 p-2">
            <div className="pointer-events-auto flex items-center gap-1">
              <span className="inline-flex items-center gap-1.5 rounded-full border border-[var(--rocko-border)] bg-[var(--rocko-surface)] px-2 py-1 text-[10px] font-medium text-[var(--rocko-mid-soft)] shadow-xs">
                <span
                  aria-hidden
                  className={cn("size-1.5 rounded-full", statusDotClass(status, control))}
                />
                {statusLabel(status, control)}
              </span>
              {stream ? (
                <button
                  type="button"
                  onClick={() => {
                    setPreviewMode(livePreview ? "snapshots" : "live");
                    setFallback(false);
                    setFrameTick((value) => value + 1);
                  }}
                  className="rounded-full border border-[var(--rocko-border)] bg-[var(--rocko-surface)] px-2 py-1 text-[10px] font-medium text-[var(--rocko-mid-soft)] shadow-xs transition-colors hover:bg-[var(--rocko-hover-fill)]"
                >
                  {livePreview ? "Snapshots" : "Live"}
                </button>
              ) : null}
            </div>
            <span className="pointer-events-none max-w-[70%] truncate rounded-full bg-[var(--rocko-surface)] px-2 py-1 text-[10px] text-[var(--rocko-faint)] shadow-xs">
              {error || currentStep}
            </span>
          </div>
        ) : null}
      </Card>

      <RockoModal
        open={takeoverOpen}
        onClose={() => setTakeoverOpen(false)}
        labelledBy="rocko-computer-takeover-title"
        className="w-full max-w-[420px] p-5"
      >
        <h2
          id="rocko-computer-takeover-title"
          className="text-[15px] font-medium text-[var(--rocko-fg)]"
        >
          Take over the browser?
        </h2>
        <p className="mt-1.5 text-[12.5px] leading-relaxed text-[var(--rocko-muted)]">
          Rocko will pause while you click and type. When you're done, choose
          Give back to Rocko and it will pick up from the current page.
        </p>
        <div className="mt-4 flex items-center justify-end gap-2">
          <Button
            type="button"
            design="ghost"
            size="sm"
            onClick={() => setTakeoverOpen(false)}
            disabled={busy}
          >
            Cancel
          </Button>
          <Button
            type="button"
            design="primary"
            size="sm"
            onClick={() => void handleTakeover()}
            disabled={busy}
          >
            Take over
          </Button>
        </div>
      </RockoModal>
    </>
  );
}
