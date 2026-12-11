import { useEffect, useRef, useState } from "react";

function initial(text: string, streaming: boolean): string {
  if (!streaming) return text;
  if (typeof window === "undefined") return text;
  return window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ? text : "";
}

/**
 * Smooth bursty model deltas into a visible stream. When the network falls
 * behind, the reveal rate accelerates so the text never lags for long.
 */
export function usePacedText(text: string, streaming: boolean): string {
  const [visible, setVisible] = useState(() => initial(text, streaming));
  const visibleRef = useRef(visible);
  const reducedRef = useRef(
    typeof window !== "undefined" &&
      Boolean(window.matchMedia?.("(prefers-reduced-motion: reduce)").matches),
  );

  useEffect(() => {
    if (reducedRef.current) {
      visibleRef.current = text;
      setVisible(text);
      return;
    }
    if (!text.startsWith(visibleRef.current)) {
      visibleRef.current = streaming ? "" : text;
      setVisible(visibleRef.current);
    }
  }, [text, streaming]);

  useEffect(() => {
    if (reducedRef.current) return;
    if (visibleRef.current.length >= text.length) return;
    let frame = 0;
    const tick = () => {
      const current = visibleRef.current.length;
      if (current >= text.length) return;
      const backlog = text.length - current;
      const step =
        backlog > 800
          ? Math.ceil(backlog / 4)
          : Math.max(2, Math.ceil(backlog / 12));
      let next = Math.min(text.length, current + step);
      const space = text.indexOf(" ", next);
      if (backlog > 8 && space !== -1 && space - next < 12) next = space + 1;
      visibleRef.current = text.slice(0, next);
      setVisible(visibleRef.current);
      frame = window.requestAnimationFrame(tick);
    };
    frame = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(frame);
  }, [text]);

  return visible;
}
