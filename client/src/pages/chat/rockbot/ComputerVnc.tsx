import { useCallback, useEffect, useRef } from "react";

interface RfbClient {
  disconnect(): void;
  viewOnly: boolean;
  scaleViewport: boolean;
  resizeSession: boolean;
  clipViewport: boolean;
  focusOnClick: boolean;
  qualityLevel: number;
  compressionLevel: number;
  showDotCursor: boolean;
  background: string;
  framebufferWidth: number;
  framebufferHeight: number;
  focus?(options?: FocusOptions): void;
  addEventListener(
    type: string,
    listener: (event: { detail?: { clean?: boolean; reason?: string } }) => void,
  ): void;
}

export function ComputerVnc({
  path,
  password,
  interactive = false,
  crisp = false,
  resizeSession = false,
  onReady,
  onError,
}: {
  path: string;
  password: string;
  interactive?: boolean;
  /** Crisp desktop: sharper JPEG with compression still on, not raw pixels. */
  crisp?: boolean;
  /** Ask the server to match the canvas size (Linux desktops). */
  resizeSession?: boolean;
  onReady?: (size?: { width: number; height: number }) => void;
  onError: (message: string) => void;
}) {
  const targetRef = useRef<HTMLDivElement | null>(null);
  const clientRef = useRef<RfbClient | null>(null);
  const interactiveRef = useRef(interactive);
  interactiveRef.current = interactive;

  // Keep the keyboard on noVNC's canvas. The wrapper used to be a tabindex=0
  // element, so a click could move focus onto it instead of the canvas and the
  // remote then only saw part of the key stream (Shift/modifiers in
  // particular), which is what made capitals and shortcuts drop.
  const focusClient = useCallback(() => {
    if (!interactiveRef.current) return;
    clientRef.current?.focus?.({ preventScroll: true });
  }, []);

  useEffect(() => {
    let cancelled = false;
    let connected = false;
    let timer: number | null = null;
    let layoutTimer: number | null = null;
    let client: RfbClient | null = null;
    const root = targetRef.current;

    // Some browsers/IMEs deliver Shift+letter as a lowercase `key` with
    // shiftKey=true; noVNC then sends the lowercase keysym and the remote
    // types lowercase. Rewrite those events to uppercase before noVNC's
    // canvas listener sees them. Caps Lock is forwarded exactly once per
    // physical press (macOS browsers otherwise toggle it twice).
    const isMacLike =
      /mac|iphone|ipad|ipod/i.test(navigator.platform) ||
      /macintosh|iphone|ipad|ipod/i.test(navigator.userAgent);
    const synthetic = (event: Event) => (event as Event & { __rocko?: boolean }).__rocko === true;
    const normalizeKeyboard = (event: KeyboardEvent) => {
      if (!interactive || synthetic(event)) return;
      const canvas = root?.querySelector("canvas");
      if (!canvas) return;
      if (event.code === "CapsLock" || event.key === "CapsLock") {
        event.preventDefault();
        event.stopPropagation();
        if (event.type !== "keydown" || event.repeat) return;
        const caps = new KeyboardEvent("keydown", {
          key: "CapsLock",
          code: "CapsLock",
          bubbles: true,
          cancelable: true,
          modifierCapsLock: event.getModifierState("CapsLock"),
        });
        (caps as KeyboardEvent & { __rocko?: boolean }).__rocko = true;
        canvas.dispatchEvent(caps);
        if (!isMacLike) {
          const release = new KeyboardEvent("keyup", {
            key: "CapsLock",
            code: "CapsLock",
            bubbles: true,
            cancelable: true,
            modifierCapsLock: event.getModifierState("CapsLock"),
          });
          (release as KeyboardEvent & { __rocko?: boolean }).__rocko = true;
          canvas.dispatchEvent(release);
        }
        return;
      }
      if (!event.shiftKey || event.isComposing) return;
      if (!/^[a-z]$/.test(event.key)) return;
      event.preventDefault();
      event.stopPropagation();
      const shifted = new KeyboardEvent("keydown", {
        key: event.key.toUpperCase(),
        code: event.code,
        location: event.location,
        bubbles: true,
        cancelable: true,
        ctrlKey: event.ctrlKey,
        altKey: event.altKey,
        metaKey: event.metaKey,
        shiftKey: true,
        repeat: event.repeat,
        modifierCapsLock: event.getModifierState("CapsLock"),
        modifierNumLock: event.getModifierState("NumLock"),
      });
      (shifted as KeyboardEvent & { __rocko?: boolean }).__rocko = true;
      canvas.dispatchEvent(shifted);
    };
    if (interactive) {
      root?.addEventListener("keydown", normalizeKeyboard, true);
      root?.addEventListener("keyup", normalizeKeyboard, true);
    }

    void import("@novnc/novnc")
      .then(({ default: RFB }) => {
        if (cancelled || !targetRef.current) return;
        const scheme = window.location.protocol === "https:" ? "wss" : "ws";
        const endpoint = /^(?:wss?|https?):\/\//i.test(path)
          ? path.replace(/^http/i, "ws")
          : `${scheme}://${window.location.host}${path}`;
        const rfb = new RFB(targetRef.current, endpoint, {
          credentials: { password },
          shared: true,
        }) as unknown as RfbClient;
        client = rfb;
        clientRef.current = rfb;
        rfb.viewOnly = !interactive;
        // With a resizable desktop, render the framebuffer 1:1 and let
        // SetDesktopSize match the canvas. CSS-scaling a 1080p stream down to
        // the panel is what made text look like a compressed screen recording.
        rfb.scaleViewport = !resizeSession;
        rfb.resizeSession = resizeSession;
        rfb.clipViewport = false;
        rfb.focusOnClick = interactive;
        rfb.showDotCursor = interactive;
        rfb.background = "transparent";
        // noVNC sends these levels to the VNC server. Quality drives JPEG
        // sharpness; compression drives server CPU. Crisp/interactive streams
        // (desktop, games) get the sharpest frames at light compression so
        // motion stays responsive; background previews stay cheap.
        rfb.qualityLevel = crisp || interactive ? 9 : 6;
        rfb.compressionLevel = crisp || interactive ? 1 : 4;
        timer = window.setTimeout(() => {
          if (!connected) {
            onError("The live screen is taking too long. Showing snapshots instead.");
          }
        }, 7_000);
        rfb.addEventListener("connect", () => {
          connected = true;
          if (timer !== null) {
            window.clearTimeout(timer);
            timer = null;
          }
          onReady?.({
            width: rfb.framebufferWidth,
            height: rfb.framebufferHeight,
          });
          if (resizeSession) {
            // Some guests accept the connection but ignore SetDesktopSize.
            // Fall back to scaling rather than cropping the desktop.
            layoutTimer = window.setTimeout(() => {
              const element = targetRef.current;
              if (cancelled || !element) return;
              const differs =
                Math.abs(rfb.framebufferWidth - element.clientWidth) > 2 ||
                Math.abs(rfb.framebufferHeight - element.clientHeight) > 2;
              if (differs) rfb.scaleViewport = true;
            }, 1_500);
          }
          if (interactive) {
            // Focus after the canvas has been laid out, not before.
            window.requestAnimationFrame(() => rfb.focus?.({ preventScroll: true }));
          }
        });
        rfb.addEventListener("disconnect", (event) => {
          if (event.detail?.clean !== true) {
            onError(event.detail?.reason || "The live screen disconnected.");
          }
        });
        rfb.addEventListener("securityfailure", () => {
          onError("The live screen could not be authenticated.");
        });
      })
      .catch(() => {
        onError("The live screen could not start.");
      });

    return () => {
      cancelled = true;
      if (timer !== null) window.clearTimeout(timer);
      if (layoutTimer !== null) window.clearTimeout(layoutTimer);
      root?.removeEventListener("keydown", normalizeKeyboard, true);
      root?.removeEventListener("keyup", normalizeKeyboard, true);
      client?.disconnect();
      client = null;
      clientRef.current = null;
    };
  }, [crisp, interactive, onError, onReady, password, path, resizeSession]);

  return (
    <div
      ref={targetRef}
      role="application"
      aria-label="Rocko's live computer screen"
      onPointerDown={focusClient}
      onMouseDown={focusClient}
      className="h-full w-full overflow-hidden bg-transparent outline-none"
    />
  );
}
