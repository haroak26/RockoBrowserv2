import { useEffect, useState, type ReactNode } from "react";

/**
 * Renders nothing for a grace period, then the loading UI. Mount it only while
 * something is actually loading; when the load wins the race it unmounts
 * before the timer fires, which removes spinner flashes from fast transitions.
 */
export function DelayedFallback({
  children,
  delayMs = 250,
}: {
  children: ReactNode;
  delayMs?: number;
}) {
  const [shown, setShown] = useState(false);

  useEffect(() => {
    if (delayMs <= 0) {
      setShown(true);
      return;
    }
    const timer = window.setTimeout(() => setShown(true), delayMs);
    return () => window.clearTimeout(timer);
  }, [delayMs]);

  return shown ? <>{children}</> : null;
}
